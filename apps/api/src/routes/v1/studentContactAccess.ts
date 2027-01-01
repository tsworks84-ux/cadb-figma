import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "@cadb/db";
import type { JwtPayload } from "@cadb/types";
import { authenticate, requireRole } from "../../middleware/authenticate.js";
import { STUDENT_CONTACT_MODULE } from "../../utils/permissions.js";

/**
 * Who may see student contact details (module STU_CONTACT), and who did.
 *
 * Roles are granted from Roles & Permissions like any module. This file covers the
 * other two halves, both Super Admin only:
 *   - grants to named people (EmployeePermissionGrant), on top of their role;
 *   - the access log: every reveal, every change of the details, every grant.
 */

const LOG_ACTIONS = [
  "STUDENT_CONTACT_VIEWED",
  "STUDENT_CONTACT_UPDATED",
  "STUDENT_CONTACT_GRANT",
  "STUDENT_CONTACT_ROLE_ACCESS",
] as const;

const employeeSelect = {
  id: true, employeeCode: true, firstName: true, lastName: true, role: true,
  designation: { select: { title: true } },
} as const;

export async function studentContactAccessRoutes(fastify: FastifyInstance) {
  fastify.addHook("preHandler", authenticate);
  fastify.addHook("preHandler", requireRole("SUPER_ADMIN"));

  // Roles holding the module, and people holding it in their own name.
  fastify.get("/", async (_request, reply) => {
    const [roles, grants] = await Promise.all([
      prisma.rolePermission.findMany({
        where: { module: STUDENT_CONTACT_MODULE, role: { not: "SUPER_ADMIN" }, OR: [{ canView: true }, { canEdit: true }] },
        select: { role: true, canView: true, canEdit: true },
        orderBy: { role: "asc" },
      }),
      prisma.employeePermissionGrant.findMany({
        where: { module: STUDENT_CONTACT_MODULE },
        select: { employeeId: true, canView: true, canEdit: true, createdAt: true, updatedAt: true, employee: { select: employeeSelect } },
        orderBy: { createdAt: "asc" },
      }),
    ]);
    return reply.send({ success: true, data: { roles, grants } });
  });

  // Grant, change or (both off) revoke one person's access.
  fastify.put("/grants/:employeeId", async (request, reply) => {
    const { employeeId } = request.params as { employeeId: string };
    const parsed = z.object({ canView: z.boolean(), canEdit: z.boolean() }).safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ success: false, error: "Validation failed", statusCode: 400 });
    // Editing details you cannot see makes no sense, so edit implies view.
    const canEdit = parsed.data.canEdit;
    const canView = parsed.data.canView || canEdit;

    const employee = await prisma.employee.findFirst({
      where: { id: employeeId, deletedAt: null },
      select: { id: true, employeeCode: true, firstName: true, lastName: true },
    });
    if (!employee) return reply.status(404).send({ success: false, error: "Employee not found", statusCode: 404 });

    const actor = (request.user as JwtPayload).sub;
    const key = { employeeId_module: { employeeId, module: STUDENT_CONTACT_MODULE } };
    if (!canView) {
      await prisma.employeePermissionGrant.deleteMany({ where: { employeeId, module: STUDENT_CONTACT_MODULE } });
    } else {
      await prisma.employeePermissionGrant.upsert({
        where: key,
        create: { employeeId, module: STUDENT_CONTACT_MODULE, canView, canEdit, grantedById: actor },
        update: { canView, canEdit, grantedById: actor },
      });
    }

    const who = `${employee.firstName} ${employee.lastName} (${employee.employeeCode})`;
    await prisma.auditLog.create({
      data: {
        employeeId: actor,
        action:     "STUDENT_CONTACT_GRANT",
        entity:     "Employee",
        entityId:   employee.id,
        summary:    canView
          ? `Granted student contact details to ${who}: ${canEdit ? "view and edit" : "view only"}`
          : `Revoked student contact details from ${who}`,
        newValues:  { canView, canEdit },
        ipAddress:  request.ip,
        userAgent:  request.headers["user-agent"] ?? null,
      },
    });
    return reply.send({ success: true, data: { employeeId, canView, canEdit } });
  });

  // Access log, newest first.
  fastify.get("/log", async (request, reply) => {
    const q = request.query as { page?: string; limit?: string; studentId?: string; actorId?: string };
    const take = Math.min(Math.max(parseInt(q.limit ?? "50") || 50, 1), 200);
    const page = Math.max(parseInt(q.page ?? "1") || 1, 1);
    const where: any = { action: { in: [...LOG_ACTIONS] } };
    if (q.studentId) where.AND = [{ entity: "Student", entityId: q.studentId }];
    if (q.actorId)   where.employeeId = q.actorId;

    const [rows, total] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * take,
        take,
        select: {
          id: true, action: true, entity: true, entityId: true, summary: true, createdAt: true, ipAddress: true,
          actor: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
        },
      }),
      prisma.auditLog.count({ where }),
    ]);
    return reply.send({ success: true, data: rows, meta: { total, page, limit: take } });
  });
}
