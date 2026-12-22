import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import type { Prisma } from "@cadb/partner-db";
import { partnerDb } from "../../db.js";
import { hashPassword, readablePassword, requireAdmin } from "../../lib/auth.js";
import { recordAdminAudit } from "../../lib/audit.js";
import { schoolMap } from "../../lib/cadbLookups.js";
import { resolveAccess } from "../../lib/partnerAccess.js";
import { normalizePermission, REPORTS } from "../../lib/reportCatalog.js";
import { permissionSchema } from "./roles.js";

const email = z.string().trim().toLowerCase().email().max(200);
const level = z.enum(["FULL", "SUMMARY", "BENCHMARK"]);

const createBody = z.object({
  partnerId: z.string().min(1),
  roleId: z.string().min(1),
  name: z.string().trim().min(2).max(120),
  email,
});

const updateBody = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  email: email.optional(),
  roleId: z.string().min(1).optional(),
  isActive: z.boolean().optional(),
});

const grantsBody = z.object({
  projects: z
    .array(
      z.object({
        projectId: z.string().min(1),
        schools: z.array(z.object({ schoolId: z.string().min(1), level })).min(1, "Pick at least one school, or remove the project.").max(300),
      }),
    )
    .max(100),
});

const overridesBody = z.object({ overrides: z.array(permissionSchema).max(REPORTS.length) });

const copyBody = z.object({ fromUserId: z.string().min(1), includeRole: z.boolean().default(true) });

const listQuery = z.object({
  partnerId: z.string().min(1).optional(),
  projectId: z.string().min(1).optional(),
  roleId: z.string().min(1).optional(),
  status: z.enum(["active", "inactive"]).optional(),
  search: z.string().trim().max(100).optional(),
});

type Tx = Prisma.TransactionClient;
type GrantSet = z.infer<typeof grantsBody>["projects"];

const notFound = (reply: FastifyReply) => reply.status(404).send({ error: "User not found." });

/** A user's grants in the same shape the grants endpoint accepts, for audit before/after. */
async function currentGrants(userId: string, tx: Tx = partnerDb): Promise<GrantSet> {
  const grants = await tx.partnerProjectGrant.findMany({
    where: { userId },
    include: { schoolGrants: { orderBy: { schoolId: "asc" } } },
    orderBy: { projectId: "asc" },
  });
  return grants.map((g) => ({ projectId: g.projectId, schools: g.schoolGrants.map((s) => ({ schoolId: s.schoolId, level: s.level })) }));
}

async function currentOverrides(userId: string, tx: Tx = partnerDb) {
  const rows = await tx.partnerUserOverride.findMany({ where: { userId }, orderBy: { reportKey: "asc" } });
  return rows.map(({ userId: _u, ...r }) => r);
}

/**
 * Check a full replacement grant set for one user. Projects must belong to the
 * user's partner, schools must be in the project, and an archived project can
 * only stay on a user who already had it (so it can still be removed or
 * narrowed, never newly given). Returns an error message or null.
 */
async function validateGrants(partnerId: string, userId: string | null, projects: GrantSet): Promise<string | null> {
  const ids = projects.map((p) => p.projectId);
  if (new Set(ids).size !== ids.length) return "A project is listed twice.";
  for (const p of projects) {
    const schoolIds = p.schools.map((s) => s.schoolId);
    if (new Set(schoolIds).size !== schoolIds.length) return "A school is listed twice in one project.";
  }
  if (!ids.length) return null;

  const [found, existing] = await Promise.all([
    partnerDb.project.findMany({ where: { id: { in: ids } }, include: { schools: { select: { schoolId: true } } } }),
    userId ? partnerDb.partnerProjectGrant.findMany({ where: { userId }, select: { projectId: true } }) : [],
  ]);
  const byId = new Map(found.map((p) => [p.id, p]));
  const had = new Set(existing.map((g) => g.projectId));

  for (const g of projects) {
    const project = byId.get(g.projectId);
    if (!project || project.partnerId !== partnerId) return "A project doesn't belong to this user's partner.";
    if (project.status === "ARCHIVED" && !had.has(project.id)) return `“${project.internalName}” is archived and can't be granted.`;
    const inProject = new Set(project.schools.map((s) => s.schoolId));
    if (g.schools.some((s) => !inProject.has(s.schoolId))) return `A school isn't part of “${project.internalName}”.`;
  }
  return null;
}

async function writeGrants(tx: Tx, userId: string, projects: GrantSet, grantedById: string) {
  const keep = projects.map((p) => p.projectId);
  // Removing a project grant cascades to its school grants.
  await tx.partnerProjectGrant.deleteMany({ where: { userId, projectId: { notIn: keep } } });
  for (const p of projects) {
    await tx.partnerProjectGrant.upsert({
      where: { userId_projectId: { userId, projectId: p.projectId } },
      create: { userId, projectId: p.projectId, grantedById },
      update: {},
    });
  }
  await tx.partnerSchoolGrant.deleteMany({ where: { userId } });
  const rows = projects.flatMap((p) => p.schools.map((s) => ({ userId, projectId: p.projectId, schoolId: s.schoolId, level: s.level })));
  if (rows.length) await tx.partnerSchoolGrant.createMany({ data: rows });
}

async function writeOverrides(tx: Tx, userId: string, overrides: z.infer<typeof permissionSchema>[]) {
  await tx.partnerUserOverride.deleteMany({ where: { userId } });
  if (overrides.length) {
    await tx.partnerUserOverride.createMany({ data: overrides.map((o) => ({ userId, ...normalizePermission(o) })) });
  }
}

/** Sign a user out everywhere. Used on deactivation, password reset and email change. */
const revokeSessions = (tx: Tx, userId: string) =>
  tx.partnerSession.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });

async function loadUser(id: string) {
  const user = await partnerDb.partnerUser.findUnique({
    where: { id },
    include: {
      partner: { select: { id: true, name: true, displayName: true, isArchived: true } },
      role: { select: { id: true, name: true } },
      overrides: { orderBy: { reportKey: "asc" } },
      projectGrants: {
        include: {
          project: { select: { id: true, internalName: true, displayName: true, type: true, status: true, schools: { select: { schoolId: true } } } },
          schoolGrants: true,
        },
      },
    },
  });
  if (!user) return null;

  const schoolIds = [...new Set(user.projectGrants.flatMap((g) => g.project.schools.map((s) => s.schoolId)))];
  const [schools, access] = await Promise.all([schoolMap(schoolIds), resolveAccess(user.id)]);
  const schoolName = (id: string) => schools.get(id)?.name ?? null;

  return {
    id: user.id,
    name: user.name,
    email: user.email,
    isActive: user.isActive,
    mustChangePassword: user.mustChangePassword,
    lastLoginAt: user.lastLoginAt,
    createdAt: user.createdAt,
    partner: user.partner,
    role: user.role,
    overrides: user.overrides.map(({ userId: _u, ...o }) => o),
    grants: user.projectGrants
      .map((g) => {
        const levels = new Map(g.schoolGrants.map((s) => [s.schoolId, s.level]));
        return {
          projectId: g.project.id,
          internalName: g.project.internalName,
          displayName: g.project.displayName,
          type: g.project.type,
          status: g.project.status,
          grantedAt: g.grantedAt,
          // Every school in the project, granted or not, so the console can offer the rest.
          schools: g.project.schools
            .map((s) => ({ schoolId: s.schoolId, name: schoolName(s.schoolId), level: levels.get(s.schoolId) ?? null }))
            .sort((a, b) => (a.name ?? "").localeCompare(b.name ?? "")),
        };
      })
      .sort((a, b) => a.internalName.localeCompare(b.internalName)),
    access,
  };
}

export async function adminPartnerUserRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAdmin);

  app.get("/partner-users", async (request) => {
    const q = listQuery.parse(request.query);
    const users = await partnerDb.partnerUser.findMany({
      where: {
        partnerId: q.partnerId,
        roleId: q.roleId,
        isActive: q.status === undefined ? undefined : q.status === "active",
        ...(q.projectId ? { projectGrants: { some: { projectId: q.projectId } } } : {}),
        ...(q.search
          ? { OR: [{ name: { contains: q.search, mode: "insensitive" } }, { email: { contains: q.search, mode: "insensitive" } }] }
          : {}),
      },
      orderBy: [{ isActive: "desc" }, { name: "asc" }],
      take: 500,
      include: {
        partner: { select: { id: true, name: true } },
        role: { select: { id: true, name: true } },
        projectGrants: { select: { projectId: true, _count: { select: { schoolGrants: true } } } },
      },
    });
    return users.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      isActive: u.isActive,
      mustChangePassword: u.mustChangePassword,
      lastLoginAt: u.lastLoginAt,
      partner: u.partner,
      role: u.role,
      projectCount: u.projectGrants.length,
      schoolCount: u.projectGrants.reduce((n, g) => n + g._count.schoolGrants, 0),
    }));
  });

  app.get<{ Params: { id: string } }>("/partner-users/:id", async (request, reply) => {
    return (await loadUser(request.params.id)) ?? notFound(reply);
  });

  // Invite: the user is created with a temporary password shown once to the
  // admin, who passes it on. They must change it at first sign-in.
  app.post("/partner-users", async (request, reply) => {
    const body = createBody.parse(request.body);
    const [partner, role, clash] = await Promise.all([
      partnerDb.partner.findUnique({ where: { id: body.partnerId } }),
      partnerDb.partnerRole.findUnique({ where: { id: body.roleId } }),
      partnerDb.partnerUser.findUnique({ where: { email: body.email } }),
    ]);
    if (!partner || partner.isArchived) return reply.status(400).send({ error: "Choose an active partner." });
    if (!role || role.partnerId !== partner.id) return reply.status(400).send({ error: "Choose one of this partner's roles." });
    if (clash) return reply.status(409).send({ error: "A partner user with that email already exists." });

    const temporaryPassword = readablePassword();
    const passwordHash = await hashPassword(temporaryPassword);
    const user = await partnerDb.$transaction(async (tx) => {
      const created = await tx.partnerUser.create({
        data: { partnerId: partner.id, roleId: role.id, name: body.name, email: body.email, passwordHash, mustChangePassword: true },
      });
      const { passwordHash: _h, ...safe } = created;
      await recordAdminAudit(request.admin!.id, "partnerUser.create", "PartnerUser", created.id, { after: safe }, tx);
      return created;
    });
    return reply.status(201).send({ user: await loadUser(user.id), temporaryPassword });
  });

  app.patch<{ Params: { id: string } }>("/partner-users/:id", async (request, reply) => {
    const body = updateBody.parse(request.body);
    const before = await partnerDb.partnerUser.findUnique({ where: { id: request.params.id } });
    if (!before) return notFound(reply);

    if (body.roleId && body.roleId !== before.roleId) {
      const role = await partnerDb.partnerRole.findUnique({ where: { id: body.roleId } });
      if (!role || role.partnerId !== before.partnerId) return reply.status(400).send({ error: "Choose one of this partner's roles." });
    }
    if (body.email && body.email !== before.email) {
      if (await partnerDb.partnerUser.findUnique({ where: { email: body.email } })) {
        return reply.status(409).send({ error: "A partner user with that email already exists." });
      }
    }

    const signOut = (body.isActive === false && before.isActive) || (body.email !== undefined && body.email !== before.email);
    await partnerDb.$transaction(async (tx) => {
      const after = await tx.partnerUser.update({ where: { id: before.id }, data: body });
      if (signOut) await revokeSessions(tx, before.id);
      const strip = ({ passwordHash: _h, ...u }: typeof before) => u;
      const action = body.isActive === false && before.isActive ? "partnerUser.deactivate"
        : body.isActive === true && !before.isActive ? "partnerUser.reactivate" : "partnerUser.update";
      await recordAdminAudit(request.admin!.id, action, "PartnerUser", before.id, { before: strip(before), after: strip(after) }, tx);
    });
    return loadUser(before.id);
  });

  app.post<{ Params: { id: string } }>("/partner-users/:id/reset-password", async (request, reply) => {
    const user = await partnerDb.partnerUser.findUnique({ where: { id: request.params.id } });
    if (!user) return notFound(reply);
    if (!user.isActive) return reply.status(409).send({ error: "Reactivate this user before resetting their password." });

    const temporaryPassword = readablePassword();
    const passwordHash = await hashPassword(temporaryPassword);
    await partnerDb.$transaction(async (tx) => {
      await tx.partnerUser.update({ where: { id: user.id }, data: { passwordHash, mustChangePassword: true } });
      await revokeSessions(tx, user.id);
      await recordAdminAudit(request.admin!.id, "partnerUser.password.reset", "PartnerUser", user.id, {}, tx);
    });
    return { temporaryPassword };
  });

  app.put<{ Params: { id: string } }>("/partner-users/:id/grants", async (request, reply) => {
    const { projects } = grantsBody.parse(request.body);
    const user = await partnerDb.partnerUser.findUnique({ where: { id: request.params.id } });
    if (!user) return notFound(reply);
    const problem = await validateGrants(user.partnerId, user.id, projects);
    if (problem) return reply.status(400).send({ error: problem });

    await partnerDb.$transaction(async (tx) => {
      const before = await currentGrants(user.id, tx);
      await writeGrants(tx, user.id, projects, request.admin!.id);
      await recordAdminAudit(request.admin!.id, "partnerUser.grants.set", "PartnerUser", user.id, { before, after: await currentGrants(user.id, tx) }, tx);
    });
    return loadUser(user.id);
  });

  app.put<{ Params: { id: string } }>("/partner-users/:id/overrides", async (request, reply) => {
    const { overrides } = overridesBody.parse(request.body);
    if (new Set(overrides.map((o) => o.reportKey)).size !== overrides.length) {
      return reply.status(400).send({ error: "A report is listed twice." });
    }
    const user = await partnerDb.partnerUser.findUnique({ where: { id: request.params.id } });
    if (!user) return notFound(reply);

    await partnerDb.$transaction(async (tx) => {
      const before = await currentOverrides(user.id, tx);
      await writeOverrides(tx, user.id, overrides);
      await recordAdminAudit(request.admin!.id, "partnerUser.overrides.set", "PartnerUser", user.id, { before, after: await currentOverrides(user.id, tx) }, tx);
    });
    return loadUser(user.id);
  });

  // Make one user's access match another's: grants and overrides, and the role
  // unless told otherwise. Replaces what the target had.
  app.post<{ Params: { id: string } }>("/partner-users/:id/copy-access", async (request, reply) => {
    const body = copyBody.parse(request.body);
    if (body.fromUserId === request.params.id) return reply.status(400).send({ error: "Pick a different user to copy from." });
    const [user, from] = await Promise.all([
      partnerDb.partnerUser.findUnique({ where: { id: request.params.id } }),
      partnerDb.partnerUser.findUnique({ where: { id: body.fromUserId } }),
    ]);
    if (!user) return notFound(reply);
    if (!from || from.partnerId !== user.partnerId) return reply.status(400).send({ error: "Copy from a user of the same partner." });

    // Archived projects are not copied: they can't be newly granted.
    const fromGrants = await partnerDb.partnerProjectGrant.findMany({
      where: { userId: from.id, project: { status: "ACTIVE" } },
      include: { schoolGrants: true },
    });
    const projects: GrantSet = fromGrants
      .filter((g) => g.schoolGrants.length > 0)
      .map((g) => ({ projectId: g.projectId, schools: g.schoolGrants.map((s) => ({ schoolId: s.schoolId, level: s.level })) }));
    const overrides = await currentOverrides(from.id);

    await partnerDb.$transaction(async (tx) => {
      const before = { roleId: user.roleId, grants: await currentGrants(user.id, tx), overrides: await currentOverrides(user.id, tx) };
      if (body.includeRole) await tx.partnerUser.update({ where: { id: user.id }, data: { roleId: from.roleId } });
      await writeGrants(tx, user.id, projects, request.admin!.id);
      await writeOverrides(tx, user.id, overrides);
      const after = { roleId: body.includeRole ? from.roleId : user.roleId, grants: await currentGrants(user.id, tx), overrides: await currentOverrides(user.id, tx) };
      await recordAdminAudit(request.admin!.id, "partnerUser.access.copy", "PartnerUser", user.id, { before, after: { ...after, copiedFrom: from.id } }, tx);
    });
    return loadUser(user.id);
  });

  // What partner users did on the dashboard: sign-ins, views, downloads.
  const activityQuery = z.object({
    userId: z.string().min(1).optional(),
    partnerId: z.string().min(1).optional(),
    action: z.enum(["LOGIN", "VIEW", "DOWNLOAD"]).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(10).max(100).default(50),
  });
  app.get("/partner-activity", async (request) => {
    const q = activityQuery.parse(request.query);
    const where = { userId: q.userId, action: q.action, ...(q.partnerId ? { user: { partnerId: q.partnerId } } : {}) };
    const [total, rows] = await Promise.all([
      partnerDb.partnerAccessLog.count({ where }),
      partnerDb.partnerAccessLog.findMany({
        where,
        orderBy: { at: "desc" },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: { user: { select: { id: true, name: true, email: true, partner: { select: { name: true } } } } },
      }),
    ]);
    return { total, page: q.page, pageSize: q.pageSize, rows };
  });
}
