import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Prisma } from "@cadb/partner-db";
import { partnerDb } from "../../db.js";
import { requireAdmin } from "../../lib/auth.js";
import { recordAdminAudit } from "../../lib/audit.js";
import {
  DATA_GROUP_KEYS,
  DATA_GROUPS,
  defaultRolePermissions,
  normalizePermission,
  REPORT_KEYS,
  REPORTS,
  type ReportPermission,
} from "../../lib/reportCatalog.js";

export const permissionSchema = z.object({
  reportKey: z.enum(REPORT_KEYS),
  canView: z.boolean(),
  canDownload: z.boolean(),
  dataGroups: z.array(z.enum(DATA_GROUP_KEYS)).max(DATA_GROUP_KEYS.length),
});

const permissionsSchema = z
  .array(permissionSchema)
  .max(REPORTS.length)
  .refine((rows) => new Set(rows.map((r) => r.reportKey)).size === rows.length, "A report is listed twice.");

const createBody = z.object({
  partnerId: z.string().min(1),
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(300).optional(),
  /** Start from another role of the same partner instead of the defaults. */
  copyFromRoleId: z.string().min(1).optional(),
});

const updateBody = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  description: z.string().trim().max(300).nullable().optional(),
  permissions: permissionsSchema.optional(),
});

const listQuery = z.object({ partnerId: z.string().min(1).optional() });

type Tx = Prisma.TransactionClient;

/** One row per catalog report, in catalog order, with missing reports denied. */
export function fullPermissionSet(rows: ReportPermission[]): ReportPermission[] {
  const byKey = new Map(rows.map((r) => [r.reportKey, r]));
  return REPORTS.map((r) =>
    normalizePermission(byKey.get(r.key) ?? { reportKey: r.key, canView: false, canDownload: false, dataGroups: [] }),
  );
}

async function writePermissions(tx: Tx, roleId: string, rows: ReportPermission[]) {
  await tx.partnerRolePermission.deleteMany({ where: { roleId } });
  await tx.partnerRolePermission.createMany({ data: fullPermissionSet(rows).map((p) => ({ roleId, ...p })) });
}

async function loadRole(id: string) {
  const role = await partnerDb.partnerRole.findUnique({
    where: { id },
    include: { permissions: true, partner: { select: { id: true, name: true } }, _count: { select: { users: true } } },
  });
  if (!role) return null;
  const { permissions, _count, ...rest } = role;
  return { ...rest, userCount: _count.users, permissions: fullPermissionSet(permissions) };
}

export async function adminRoleRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAdmin);

  // The catalog the console draws its matrix from, so the two can't drift.
  app.get("/report-catalog", async () => ({ reports: REPORTS, dataGroups: DATA_GROUPS }));

  app.get("/roles", async (request) => {
    const q = listQuery.parse(request.query);
    const roles = await partnerDb.partnerRole.findMany({
      where: { partnerId: q.partnerId },
      orderBy: [{ partner: { name: "asc" } }, { name: "asc" }],
      include: { permissions: true, partner: { select: { id: true, name: true } }, _count: { select: { users: true } } },
    });
    return roles.map(({ permissions, _count, ...r }) => ({ ...r, userCount: _count.users, permissions: fullPermissionSet(permissions) }));
  });

  app.get<{ Params: { id: string } }>("/roles/:id", async (request, reply) => {
    return (await loadRole(request.params.id)) ?? reply.status(404).send({ error: "Role not found." });
  });

  app.post("/roles", async (request, reply) => {
    const body = createBody.parse(request.body);
    const partner = await partnerDb.partner.findUnique({ where: { id: body.partnerId } });
    if (!partner || partner.isArchived) return reply.status(400).send({ error: "Choose an active partner." });
    if (await partnerDb.partnerRole.findUnique({ where: { partnerId_name: { partnerId: partner.id, name: body.name } } })) {
      return reply.status(409).send({ error: `${partner.name} already has a role called “${body.name}”.` });
    }

    let start = defaultRolePermissions();
    if (body.copyFromRoleId) {
      const source = await partnerDb.partnerRole.findUnique({ where: { id: body.copyFromRoleId }, include: { permissions: true } });
      if (!source || source.partnerId !== partner.id) return reply.status(400).send({ error: "Copy from a role of the same partner." });
      start = source.permissions;
    }

    const id = await partnerDb.$transaction(async (tx) => {
      const role = await tx.partnerRole.create({ data: { partnerId: partner.id, name: body.name, description: body.description || null } });
      await writePermissions(tx, role.id, start);
      await recordAdminAudit(
        request.admin!.id, "partnerRole.create", "PartnerRole", role.id,
        { after: { ...role, copiedFrom: body.copyFromRoleId ?? null, permissions: fullPermissionSet(start) } }, tx,
      );
      return role.id;
    });
    return reply.status(201).send(await loadRole(id));
  });

  app.patch<{ Params: { id: string } }>("/roles/:id", async (request, reply) => {
    const body = updateBody.parse(request.body);
    const before = await loadRole(request.params.id);
    if (!before) return reply.status(404).send({ error: "Role not found." });
    if (body.name && body.name !== before.name) {
      const clash = await partnerDb.partnerRole.findUnique({ where: { partnerId_name: { partnerId: before.partnerId, name: body.name } } });
      if (clash) return reply.status(409).send({ error: `This partner already has a role called “${body.name}”.` });
    }

    await partnerDb.$transaction(async (tx) => {
      if (body.name !== undefined || body.description !== undefined) {
        await tx.partnerRole.update({
          where: { id: before.id },
          data: { name: body.name, description: body.description === undefined ? undefined : body.description || null },
        });
      }
      if (body.permissions) await writePermissions(tx, before.id, body.permissions);
      const after = { name: body.name ?? before.name, description: body.description === undefined ? before.description : body.description || null,
        permissions: body.permissions ? fullPermissionSet(body.permissions) : before.permissions };
      await recordAdminAudit(request.admin!.id, "partnerRole.update", "PartnerRole", before.id,
        { before: { name: before.name, description: before.description, permissions: before.permissions }, after }, tx);
    });
    return loadRole(before.id);
  });

  app.delete<{ Params: { id: string } }>("/roles/:id", async (request, reply) => {
    const before = await loadRole(request.params.id);
    if (!before) return reply.status(404).send({ error: "Role not found." });
    if (before.userCount > 0) {
      return reply.status(409).send({ error: `${before.userCount} user(s) have this role. Move them to another role first.` });
    }
    await partnerDb.$transaction(async (tx) => {
      await tx.partnerRole.delete({ where: { id: before.id } });
      await recordAdminAudit(request.admin!.id, "partnerRole.delete", "PartnerRole", before.id, { before }, tx);
    });
    return reply.status(204).send();
  });
}
