import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { prisma } from "@cadb/db";
import { authenticate, requireRole } from "../../middleware/authenticate.js";
import { generateClaimNumber } from "../../utils/claimNumber.js";
import { hasAnyPermission, hasPermission, isCustomRole } from "../../utils/permissions.js";
import { recordAudit, describeEmployee } from "../../utils/auditLog.js";
import { notifyClaimEvent } from "../../utils/notify/index.js";
import type { JwtPayload } from "@cadb/types";
import { createWriteStream, mkdirSync, unlinkSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { randomUUID } from "crypto";
import { pipeline } from "stream/promises";

const __dirname = dirname(fileURLToPath(import.meta.url));
const RECEIPTS_DIR = join(__dirname, "../../../uploads/receipts");
mkdirSync(RECEIPTS_DIR, { recursive: true });

const RECEIPT_THRESHOLD_KEY = "claim_receipt_threshold";
const DEFAULT_THRESHOLD = 250;

async function getReceiptThreshold(): Promise<number> {
  const s = await prisma.appSetting.findUnique({ where: { key: RECEIPT_THRESHOLD_KEY } });
  return s ? parseFloat(s.value) : DEFAULT_THRESHOLD;
}

const createClaimSchema = z.object({
  claimType: z.string().min(1),
  title: z.string().min(1),
  description: z.string().optional(),
  claimedAmount: z.number().positive(),
  // YYYY-MM-DD — the day the expense was incurred. Can't be in the future
  // (checked against the IST calendar date in the handler).
  expenseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

/** Today's calendar date in IST as YYYY-MM-DD, so a 1 a.m. claim isn't judged against UTC's yesterday. */
function todayIST(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

/**
 * May the caller force-cancel or delete anyone's claim? Super Admin and HR only —
 * the same two roles that approve claims in the first place.
 *
 * Deliberately does NOT consult the permission matrix: custom roles already
 * carry a `canDelete` grant on CLAIMS that never did anything, so honouring it
 * here would silently hand permanent-delete power to existing roles nobody
 * re-reviewed. See the matching note in leaves.ts.
 */
async function canOverrideClaims(user: JwtPayload): Promise<boolean> {
  return user.role === "SUPER_ADMIN" || user.role === "HR_ADMIN";
}

/**
 * May the caller read every employee's claim? Backs /admin/all and the org-wide
 * records browser at Employees → Claims.
 *
 * The CLAIMS / EMP_LEAVES clause is the pre-existing rule and stays, so roles that
 * already reached the all-claims view keep it. EMP_ALL_CLAIMS is the grant the
 * permission matrix now hands out for this on purpose, and it is honoured for
 * built-in roles too — it is a new module, denied for everyone until granted.
 */
export async function canSeeAllClaims(user: JwtPayload): Promise<boolean> {
  return user.role === "SUPER_ADMIN" || user.role === "HR_ADMIN"
    || (isCustomRole(user.role) && await hasAnyPermission(user, ["CLAIMS", "EMP_LEAVES"], "canView"))
    || await hasPermission(user, "EMP_ALL_CLAIMS", "canView");
}

/**
 * May the caller review claims — approve, reject, and mark paid? Super Admin and HR
 * as before, plus whoever the matrix grants EMP_ALL_CLAIMS approval to.
 *
 * Reading the all-claims list is deliberately a weaker grant: a role can be given
 * visibility over everyone's claims without being able to decide any of them.
 */
export async function canReviewClaims(user: JwtPayload): Promise<boolean> {
  return user.role === "SUPER_ADMIN" || user.role === "HR_ADMIN"
    || await hasPermission(user, "EMP_ALL_CLAIMS", "canApprove");
}

/** 403 unless the caller may review claims. Inline so the reason can be specific. */
async function guardReview(user: JwtPayload, reply: FastifyReply): Promise<boolean> {
  if (await canReviewClaims(user)) return true;
  reply.status(403).send({ success: false, error: "Insufficient permissions", statusCode: 403 });
  return false;
}

/** Removes a claim's receipt files from disk. Best-effort — a missing file is fine. */
function unlinkReceipts(receipts: { fileUrl: string }[]) {
  for (const receipt of receipts) {
    try {
      unlinkSync(join(__dirname, "../../../uploads", receipt.fileUrl.replace("/uploads/", "")));
    } catch { /* file may already be gone */ }
  }
}

/** One-liner for the audit trail — readable after the row itself is gone. */
function summariseClaim(claim: any): string {
  return `${describeEmployee(claim.employee)} · ${claim.claimNumber} · ${claim.claimType} · ₹${claim.claimedAmount} · "${claim.title}" · was ${claim.status}`;
}

export async function claimRoutes(fastify: FastifyInstance) {
  fastify.addHook("preHandler", authenticate);

  // ── Create claim (draft) ──────────────────────────────────────────────────
  fastify.post("/", async (request, reply) => {
    const user = request.user as JwtPayload;
    const parsed = createClaimSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ success: false, error: "Validation failed", statusCode: 400 });
    }
    const claimTypeCfg = await prisma.claimTypeConfig.findUnique({ where: { name: parsed.data.claimType } });
    if (!claimTypeCfg || !claimTypeCfg.isActive) {
      return reply.status(400).send({ success: false, error: "Invalid or inactive claim type", statusCode: 400 });
    }
    const { expenseDate, ...rest } = parsed.data;
    const expense = new Date(`${expenseDate}T00:00:00.000Z`);
    if (Number.isNaN(expense.getTime()) || expense.toISOString().slice(0, 10) !== expenseDate) {
      return reply.status(400).send({ success: false, error: "Invalid expense date", statusCode: 400 });
    }
    if (expenseDate > todayIST()) {
      return reply.status(400).send({ success: false, error: "Expense date cannot be in the future", statusCode: 400 });
    }
    const data = await prisma.reimbursementClaim.create({
      data: { claimNumber: generateClaimNumber(), employeeId: user.sub, ...rest, expenseDate: expense, status: "DRAFT" },
      include: { receipts: true },
    });
    return reply.status(201).send({ success: true, data });
  });

  // ── Get my claims ─────────────────────────────────────────────────────────
  fastify.get("/my", async (request, reply) => {
    const user = request.user as JwtPayload;
    const data = await prisma.reimbursementClaim.findMany({
      where: { employeeId: user.sub },
      include: { receipts: true },
      orderBy: { createdAt: "desc" },
    });
    return reply.send({ success: true, data });
  });

  // ── Get receipt threshold ─────────────────────────────────────────────────
  fastify.get("/threshold", async (_request, reply) => {
    const threshold = await getReceiptThreshold();
    return reply.send({ success: true, data: { threshold } });
  });

  // ── Update receipt threshold (admin only) ──────────────────────────────────
  fastify.patch("/threshold", { preHandler: requireRole("SUPER_ADMIN", "HR_ADMIN") }, async (request, reply) => {
    const body = request.body as { threshold?: number };
    if (!body?.threshold || body.threshold < 0) {
      return reply.status(400).send({ success: false, error: "Valid threshold amount required", statusCode: 400 });
    }
    await prisma.appSetting.upsert({
      where: { key: RECEIPT_THRESHOLD_KEY },
      create: { key: RECEIPT_THRESHOLD_KEY, value: String(body.threshold) },
      update: { value: String(body.threshold) },
    });
    return reply.send({ success: true, data: { threshold: body.threshold } });
  });

  // ── Get all claims (admin) with optional status/type filter ──────────────
  fastify.get("/admin/all", async (request, reply) => {
    const user = request.user as JwtPayload;
    if (!await canSeeAllClaims(user)) {
      return reply.status(403).send({ success: false, error: "Forbidden", statusCode: 403 });
    }
    const q = request.query as Record<string, string>;
    const where: any = {};
    if (q.status) where.status = q.status;
    if (q.claimType) where.claimType = q.claimType;
    if (q.employeeId) where.employeeId = q.employeeId;

    const data = await prisma.reimbursementClaim.findMany({
      where,
      include: {
        employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true, department: { select: { name: true } } } },
        receipts: true,
        approver: { select: { id: true, firstName: true, lastName: true } },
      },
      orderBy: { createdAt: "desc" },
    });
    return reply.send({ success: true, data });
  });

  // ── Get single claim ──────────────────────────────────────────────────────
  fastify.get("/:id", async (request, reply) => {
    const user = request.user as JwtPayload;
    const { id } = request.params as { id: string };
    // Anyone who can browse every claim can open any one of them; everyone else
    // is scoped to their own, so a bare id is not a way round the list gate.
    const seesAll = await canSeeAllClaims(user);

    const claim = await prisma.reimbursementClaim.findFirst({
      where: seesAll ? { id } : { id, employeeId: user.sub },
      include: {
        receipts: true,
        employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
        approver: { select: { id: true, firstName: true, lastName: true } },
      },
    });
    if (!claim) return reply.status(404).send({ success: false, error: "Claim not found", statusCode: 404 });
    return reply.send({ success: true, data: claim });
  });

  // ── Upload receipt for a claim ────────────────────────────────────────────
  fastify.post("/:id/receipts", async (request, reply) => {
    const user = request.user as JwtPayload;
    const { id } = request.params as { id: string };
    const isAdmin = user.role === "SUPER_ADMIN" || user.role === "HR_ADMIN";

    const claim = await prisma.reimbursementClaim.findFirst({
      where: isAdmin ? { id } : { id, employeeId: user.sub, status: "DRAFT" },
    });
    if (!claim) {
      return reply.status(404).send({ success: false, error: "Claim not found or not editable", statusCode: 404 });
    }

    const data = await request.file();
    if (!data) return reply.status(400).send({ success: false, error: "No file uploaded", statusCode: 400 });

    const allowed = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
    if (!allowed.includes(data.mimetype)) {
      return reply.status(400).send({ success: false, error: "Only images (JPG/PNG) and PDF allowed", statusCode: 400 });
    }

    const ext = data.mimetype === "application/pdf" ? ".pdf"
      : data.mimetype === "image/png" ? ".png"
      : data.mimetype === "image/webp" ? ".webp"
      : ".jpg";
    const fileName = `receipt_${randomUUID()}${ext}`;
    const filePath = join(RECEIPTS_DIR, fileName);

    await pipeline(data.file, createWriteStream(filePath));

    const receipt = await prisma.claimReceipt.create({
      data: {
        claimId: id,
        fileName: data.filename,
        fileUrl: `/uploads/receipts/${fileName}`,
        mimeType: data.mimetype,
        amount: 0,
      },
    });
    return reply.status(201).send({ success: true, data: receipt });
  });

  // ── Delete a claim ────────────────────────────────────────────────────────
  // Employees may bin their own drafts; Super Admin / HR may delete any claim at
  // any stage. Either way the record is snapshotted to the audit log first,
  // because deletion leaves nothing else behind.
  fastify.delete("/:id", async (request, reply) => {
    const user = request.user as JwtPayload;
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { reason?: string };
    const reason = body.reason?.trim();
    const isOverride = await canOverrideClaims(user);

    const claim = await prisma.reimbursementClaim.findFirst({
      where: isOverride ? { id } : { id, employeeId: user.sub, status: "DRAFT" },
      include: {
        receipts: true,
        employee: { select: { firstName: true, lastName: true, employeeCode: true } },
      },
    });
    if (!claim) {
      return reply.status(404).send({
        success: false,
        error: isOverride ? "Claim not found" : "Draft claim not found",
        statusCode: 404,
      });
    }
    // Deleting someone else's record needs a stated reason; binning your own
    // untouched draft does not.
    if (isOverride && claim.employeeId !== user.sub && !reason) {
      return reply.status(400).send({ success: false, error: "A reason is required", statusCode: 400 });
    }

    unlinkReceipts(claim.receipts);
    await prisma.reimbursementClaim.delete({ where: { id } });

    await recordAudit({
      request,
      action: "DELETE",
      entity: "ReimbursementClaim",
      entityId: id,
      summary: summariseClaim(claim),
      oldValues: claim,
      newValues: { reason: reason ?? "Draft removed by owner" },
    });

    return reply.send({ success: true, data: null });
  });

  // ── Withdraw own claim ────────────────────────────────────────────────────
  //   DRAFT / SUBMITTED → cancelled outright; nobody has approved it yet.
  //   APPROVED          → parks in CANCELLATION_PENDING for the approver to sign off.
  //   PAID              → the money is already out; only an admin override can undo it.
  fastify.patch("/:id/cancel", async (request, reply) => {
    const user = request.user as JwtPayload;
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { reason?: string };
    const reason = body.reason?.trim() || null;

    const claim = await prisma.reimbursementClaim.findFirst({ where: { id, employeeId: user.sub } });
    if (!claim) return reply.status(404).send({ success: false, error: "Claim not found", statusCode: 404 });

    if (claim.status === "DRAFT" || claim.status === "SUBMITTED") {
      const updated = await prisma.reimbursementClaim.update({
        where: { id },
        data: { status: "CANCELLED", cancelReason: reason, cancelledAt: new Date() },
        include: { receipts: true },
      });
      return reply.send({ success: true, data: updated, message: "Claim cancelled" });
    }

    if (claim.status === "APPROVED") {
      if (!reason) {
        return reply.status(400).send({
          success: false,
          error: "Please give a reason — an approved claim can only be cancelled with the approver's sign-off",
          statusCode: 400,
        });
      }
      const updated = await prisma.reimbursementClaim.update({
        where: { id },
        data: {
          status: "CANCELLATION_PENDING",
          cancelReason: reason,
          cancelRequestedAt: new Date(),
          cancelRejectionNote: null,
        },
        include: { receipts: true },
      });
      await notifyClaimEvent("CLAIM_CANCEL_REQUESTED", updated);

      return reply.send({
        success: true,
        data: updated,
        message: "Cancellation requested — awaiting the approver's decision",
      });
    }

    return reply.status(400).send({
      success: false,
      error: claim.status === "CANCELLATION_PENDING"
        ? "A cancellation request is already awaiting approval"
        : claim.status === "PAID"
        ? "This claim has already been paid out — ask HR to reverse it"
        : `Cannot cancel a claim that is already ${claim.status.toLowerCase()}`,
      statusCode: 400,
    });
  });

  // ── Approver decides on a withdrawal request ──────────────────────────────
  fastify.patch("/:id/cancellation-decision", { preHandler: requireRole("SUPER_ADMIN", "HR_ADMIN") }, async (request, reply) => {
    const user = request.user as JwtPayload;
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { action?: string; note?: string };

    if (body.action !== "APPROVED" && body.action !== "REJECTED") {
      return reply.status(400).send({ success: false, error: "action must be APPROVED or REJECTED", statusCode: 400 });
    }

    const claim = await prisma.reimbursementClaim.findFirst({ where: { id, status: "CANCELLATION_PENDING" } });
    if (!claim) {
      return reply.status(404).send({
        success: false,
        error: "No cancellation request awaiting a decision on this claim",
        statusCode: 404,
      });
    }

    if (body.action === "REJECTED") {
      if (!body.note?.trim()) {
        return reply.status(400).send({ success: false, error: "A note is required when declining a cancellation", statusCode: 400 });
      }
      const updated = await prisma.reimbursementClaim.update({
        where: { id },
        data: {
          status: "APPROVED",
          cancelApproverId: user.sub,
          cancelRejectionNote: body.note.trim(),
          cancelRequestedAt: null,
        },
      });
      return reply.send({ success: true, data: updated, message: "Cancellation declined — claim stands approved" });
    }

    const updated = await prisma.reimbursementClaim.update({
      where: { id },
      data: {
        status: "CANCELLED",
        cancelApproverId: user.sub,
        cancelledAt: new Date(),
        cancelRejectionNote: null,
      },
    });
    return reply.send({ success: true, data: updated, message: "Claim cancelled" });
  });

  // ── Admin: withdrawal requests awaiting a decision ────────────────────────
  fastify.get("/cancellation-requests", { preHandler: requireRole("SUPER_ADMIN", "HR_ADMIN") }, async (_request, reply) => {
    const data = await prisma.reimbursementClaim.findMany({
      where: { status: "CANCELLATION_PENDING" },
      include: {
        employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true, department: { select: { name: true } } } },
        receipts: true,
        approver: { select: { id: true, firstName: true, lastName: true } },
      },
      orderBy: { cancelRequestedAt: "asc" },
    });
    return reply.send({ success: true, data });
  });

  // ── Admin override: cancel any claim outright, whatever its state ─────────
  fastify.patch("/:id/admin-cancel", async (request, reply) => {
    const user = request.user as JwtPayload;
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { reason?: string };
    const reason = body.reason?.trim();

    if (!await canOverrideClaims(user)) {
      return reply.status(403).send({ success: false, error: "Forbidden", statusCode: 403 });
    }
    if (!reason) {
      return reply.status(400).send({ success: false, error: "A reason is required", statusCode: 400 });
    }

    const claim = await prisma.reimbursementClaim.findUnique({
      where: { id },
      include: { employee: { select: { firstName: true, lastName: true, employeeCode: true } } },
    });
    if (!claim) return reply.status(404).send({ success: false, error: "Claim not found", statusCode: 404 });
    if (claim.status === "CANCELLED") {
      return reply.status(400).send({ success: false, error: "This claim is already cancelled", statusCode: 400 });
    }

    const updated = await prisma.reimbursementClaim.update({
      where: { id },
      data: {
        status: "CANCELLED",
        cancelReason: reason,
        cancelApproverId: user.sub,
        cancelledAt: new Date(),
        cancelRequestedAt: null,
      },
    });

    await recordAudit({
      request,
      action: "FORCE_CANCEL",
      entity: "ReimbursementClaim",
      entityId: id,
      summary: summariseClaim(claim),
      oldValues: claim,
      newValues: { reason },
    });

    return reply.send({ success: true, data: updated, message: "Claim cancelled" });
  });

  // ── Delete a receipt ──────────────────────────────────────────────────────
  fastify.delete("/:id/receipts/:rid", async (request, reply) => {
    const user = request.user as JwtPayload;
    const { id, rid } = request.params as { id: string; rid: string };
    const isAdmin = user.role === "SUPER_ADMIN" || user.role === "HR_ADMIN";

    const claim = await prisma.reimbursementClaim.findFirst({
      where: isAdmin ? { id } : { id, employeeId: user.sub, status: "DRAFT" },
    });
    if (!claim) return reply.status(404).send({ success: false, error: "Claim not found or not editable", statusCode: 404 });

    const receipt = await prisma.claimReceipt.findFirst({ where: { id: rid, claimId: id } });
    if (!receipt) return reply.status(404).send({ success: false, error: "Receipt not found", statusCode: 404 });

    // Delete file from disk
    try {
      const filePath = join(__dirname, "../../../uploads", receipt.fileUrl.replace("/uploads/", ""));
      unlinkSync(filePath);
    } catch { /* file may already be gone */ }

    await prisma.claimReceipt.delete({ where: { id: rid } });
    return reply.send({ success: true, data: null });
  });

  // ── Submit claim for approval ──────────────────────────────────────────────
  fastify.patch("/:id/submit", async (request, reply) => {
    const user = request.user as JwtPayload;
    const { id } = request.params as { id: string };

    const claim = await prisma.reimbursementClaim.findFirst({
      where: { id, employeeId: user.sub, status: "DRAFT" },
      include: { receipts: true },
    });
    if (!claim) return reply.status(404).send({ success: false, error: "Claim not found", statusCode: 404 });

    // Enforce receipt requirement — by threshold OR by claim type flag
    const [threshold, claimTypeCfg] = await Promise.all([
      getReceiptThreshold(),
      prisma.claimTypeConfig.findUnique({ where: { name: claim.claimType } }),
    ]);
    const needsDoc = claimTypeCfg?.requiresDocument || claim.claimedAmount > threshold;
    if (needsDoc && claim.receipts.length === 0) {
      const reason = claimTypeCfg?.requiresDocument
        ? `${claimTypeCfg.label} claims always require a supporting document.`
        : `Claims above ₹${threshold.toLocaleString("en-IN")} require at least one supporting document.`;
      return reply.status(400).send({ success: false, error: reason, statusCode: 400 });
    }

    const updated = await prisma.reimbursementClaim.update({
      where: { id },
      data: { status: "SUBMITTED" },
      include: { receipts: true },
    });

    // Notified on submit, not on create: a DRAFT is private to its author and
    // nobody needs to hear about one.
    await notifyClaimEvent("CLAIM_SUBMITTED", updated);

    return reply.send({ success: true, data: updated, message: "Claim submitted for approval" });
  });

  // ── Admin: get pending claims ──────────────────────────────────────────────
  fastify.get("/pending", async (request, reply) => {
    if (!await guardReview(request.user as JwtPayload, reply)) return;
    const data = await prisma.reimbursementClaim.findMany({
      where: { status: "SUBMITTED" },
      include: {
        employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true, department: { select: { name: true } } } },
        receipts: true,
      },
      orderBy: { createdAt: "asc" },
    });
    return reply.send({ success: true, data });
  });

  // ── Admin: approve / reject ────────────────────────────────────────────────
  fastify.patch("/:id/decision", async (request, reply) => {
    const { id } = request.params as { id: string };
    const user = request.user as JwtPayload;
    if (!await guardReview(user, reply)) return;
    const body = request.body as { action: "APPROVED" | "REJECTED"; approvedAmount?: number; note?: string };

    if (!body.action || !["APPROVED", "REJECTED"].includes(body.action)) {
      return reply.status(400).send({ success: false, error: "action must be APPROVED or REJECTED", statusCode: 400 });
    }
    if (body.action === "REJECTED" && !body.note?.trim()) {
      return reply.status(400).send({ success: false, error: "Rejection note is required", statusCode: 400 });
    }

    const claim = await prisma.reimbursementClaim.findFirst({ where: { id, status: "SUBMITTED" } });
    if (!claim) return reply.status(404).send({ success: false, error: "Claim not found", statusCode: 404 });

    const updated = await prisma.reimbursementClaim.update({
      where: { id },
      data: {
        status: body.action,
        approverId: user.sub,
        approvedAmount: body.action === "APPROVED" ? (body.approvedAmount ?? claim.claimedAmount) : null,
        approvedAt: body.action === "APPROVED" ? new Date() : null,
        rejectedAt: body.action === "REJECTED" ? new Date() : null,
        rejectionNote: body.action === "REJECTED" ? body.note : (body.note ?? null),
      },
      include: {
        employee: { select: { id: true, firstName: true, lastName: true } },
        receipts: true,
      },
    });

    await notifyClaimEvent(body.action === "APPROVED" ? "CLAIM_APPROVED" : "CLAIM_REJECTED", updated);

    return reply.send({ success: true, data: updated });
  });

  // ── Admin: mark as paid ───────────────────────────────────────────────────
  fastify.patch("/:id/pay", async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!await guardReview(request.user as JwtPayload, reply)) return;
    const claim = await prisma.reimbursementClaim.findFirst({ where: { id, status: "APPROVED" } });
    if (!claim) return reply.status(404).send({ success: false, error: "Approved claim not found", statusCode: 404 });

    const updated = await prisma.reimbursementClaim.update({
      where: { id },
      data: { status: "PAID", paidAt: new Date() },
    });

    await notifyClaimEvent("CLAIM_PAID", updated);

    return reply.send({ success: true, data: updated });
  });
}
