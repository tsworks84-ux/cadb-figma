import { prisma } from "@cadb/db";
import type { JwtPayload } from "@cadb/types";
import type { FastifyRequest } from "fastify";
import { canUseEmployeeRecord } from "./employeeAccess.js";
import { loadTaskAccess } from "./loop.js";
import { hasLeaveAuthorityOver } from "../routes/v1/leaves.js";
import { canSeeAllClaims, canReviewClaims } from "../routes/v1/claims.js";

/**
 * Who may fetch a file under /uploads. The files used to be served to anyone with
 * the URL, so a leaked link to an Aadhaar scan opened without a login.
 *
 *   - "public":       profile photos. They sit in <img> tags across the app (and the
 *                     student portal), which can't send a token, and every signed-in
 *                     user already sees them.
 *   - "unauthorized": no valid access token (refresh tokens don't count).
 *   - "forbidden":    signed in, but the record the file belongs to is out of reach.
 *   - "ok":           serve it, privately.
 *
 * `url` is the stored form, "/uploads/<file>", which is what every model column holds.
 */
export type UploadVerdict = "public" | "ok" | "unauthorized" | "forbidden";

interface StudentToken { sub: string; userType: "STUDENT" }

export async function uploadAccess(request: FastifyRequest, url: string): Promise<UploadVerdict> {
  const base = url.split("/").pop() ?? "";
  if (base.startsWith("photo_") || base.startsWith("student_photo_")) return "public";
  // A passport photo is uploaded as a document and then doubles as the profile picture.
  const [empPhoto, stuPhoto] = await Promise.all([
    prisma.employee.findFirst({ where: { photoUrl: url }, select: { id: true } }),
    prisma.student.findFirst({ where: { photoUrl: url }, select: { id: true } }),
  ]);
  if (empPhoto || stuPhoto) return "public";

  let token: Partial<JwtPayload & StudentToken>;
  try {
    token = await request.jwtVerify();
  } catch {
    return "unauthorized";
  }

  if (token.userType === "STUDENT") {
    return (await studentMayOpen(token.sub!, url)) ? "ok" : "forbidden";
  }
  // Refresh tokens are signed with the same key but carry no role — not a login.
  if (!token.role || !token.sub) return "unauthorized";
  return (await staffMayOpen(token as JwtPayload, url)) ? "ok" : "forbidden";
}

/**
 * Personal files follow the record they belong to, and Loop task files follow the
 * task; everything else (policies, announcements, assignment / feedback attachments) is organisation material
 * that any signed-in staff member may open, as before.
 */
async function staffMayOpen(user: JwtPayload, url: string): Promise<boolean> {
  // Loop attachments follow the task: only people who can see it may open them.
  const loopFile = await prisma.loopAttachment.findFirst({ where: { url }, select: { taskId: true } });
  if (loopFile) return (await loadTaskAccess(user, loopFile.taskId)) !== null;

  const [doc, qual, cert, leave, receipt] = await Promise.all([
    prisma.employeeDocument.findFirst({ where: { fileUrl: url }, select: { employeeId: true } }),
    prisma.qualification.findFirst({ where: { documentUrl: url }, select: { employeeId: true } }),
    prisma.certification.findFirst({ where: { documentUrl: url }, select: { employeeId: true } }),
    prisma.leaveApplication.findFirst({ where: { documentUrl: url }, select: { employeeId: true } }),
    prisma.claimReceipt.findFirst({ where: { fileUrl: url }, select: { claim: { select: { employeeId: true } } } }),
  ]);

  // A leave's supporting document is also an EmployeeDocument row, so whoever may
  // decide the leave (supervisor, HoD, HR, matrix grant) can open it without needing
  // Documents access to the whole profile.
  if (leave && (leave.employeeId === user.sub || await hasLeaveAuthorityOver(user, leave.employeeId, "canView"))) {
    return true;
  }
  if (receipt) {
    const owner = receipt.claim.employeeId;
    if (owner === user.sub || await canSeeAllClaims(user) || await canReviewClaims(user)) return true;
  }
  const holder = doc?.employeeId ?? qual?.employeeId ?? cert?.employeeId;
  if (holder && await canUseEmployeeRecord(user, holder, "EMP_DOCUMENTS", "canView")) return true;

  const personal = doc || qual || cert || leave || receipt;
  return !personal;
}

/** Students reach only their own portal's files. */
async function studentMayOpen(studentId: string, url: string): Promise<boolean> {
  const [assignment, submission, message] = await Promise.all([
    prisma.assignment.findFirst({ where: { attachmentUrl: url }, select: { id: true } }),
    prisma.assignmentSubmission.findFirst({ where: { attachmentUrl: url, studentId }, select: { id: true } }),
    prisma.feedbackMessage.findFirst({ where: { attachmentUrl: url, feedback: { studentId } }, select: { id: true } }),
  ]);
  return !!(assignment || submission || message);
}
