import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { partnerDb } from "../../db.js";
import { config } from "../../config.js";
import { hashPassword, hashToken, newToken, PASSWORD_MIN, verifyPassword } from "../../lib/auth.js";
import { logAccess } from "../../lib/accessLog.js";
import { requirePartner } from "../../lib/partnerAuth.js";
import { reportByKey } from "../../lib/reportCatalog.js";
import { projectScope } from "../../lib/scope.js";

const domain = z.string().trim().toLowerCase().max(253).optional();

const loginBody = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  password: z.string().min(1).max(200),
  // The host the user signed in on, as partner-web's server saw it.
  domain,
});

const changePasswordBody = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(PASSWORD_MIN, `Use at least ${PASSWORD_MIN} characters.`).max(200),
});

const DUMMY_HASH = hashPassword(newToken());
const BAD_LOGIN = "That email and password don't match an active account.";

/** The partner a host name belongs to, if any partner has claimed it. */
const partnerForDomain = (host: string | undefined) =>
  host ? partnerDb.partner.findFirst({ where: { domain: host, isArchived: false }, select: { id: true, displayName: true, brandColor: true } }) : null;

export async function partnerAuthRoutes(app: FastifyInstance) {
  // Branding for the sign-in page, before anyone is signed in. Unknown hosts
  // get a neutral default rather than an error, so nothing is learned by
  // trying host names.
  app.get("/brand", async (request) => {
    const { domain: host } = z.object({ domain }).parse(request.query);
    const partner = await partnerForDomain(host);
    return { displayName: partner?.displayName ?? null, brandColor: partner?.brandColor ?? null };
  });

  app.post(
    "/auth/login",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const { email, password, domain: host } = loginBody.parse(request.body);
      const user = await partnerDb.partnerUser.findUnique({
        where: { email },
        include: { partner: { select: { isArchived: true } } },
      });
      const ok = await verifyPassword(password, user?.passwordHash ?? (await DUMMY_HASH));
      if (!user || !ok || !user.isActive || user.partner.isArchived) {
        return reply.status(401).send({ error: BAD_LOGIN });
      }
      // On a partner's own domain, only that partner's users may sign in.
      const sitePartner = await partnerForDomain(host);
      if (sitePartner && sitePartner.id !== user.partnerId) return reply.status(401).send({ error: BAD_LOGIN });

      const token = newToken();
      await partnerDb.$transaction([
        partnerDb.partnerSession.create({
          data: {
            userId: user.id,
            tokenHash: hashToken(token),
            ip: request.ip,
            userAgent: request.headers["user-agent"]?.slice(0, 300),
            expiresAt: new Date(Date.now() + config.partnerSessionHours * 3600_000),
          },
        }),
        partnerDb.partnerUser.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } }),
      ]);
      await logAccess(request, { action: "LOGIN" }, user.id);

      return { token, expiresInSeconds: config.partnerSessionHours * 3600, mustChangePassword: user.mustChangePassword };
    },
  );

  app.post("/auth/logout", { preHandler: requirePartner }, async (request) => {
    await partnerDb.partnerSession.update({ where: { id: request.partner!.sessionId }, data: { revokedAt: new Date() } });
    return { ok: true };
  });

  app.post("/auth/change-password", { preHandler: requirePartner }, async (request, reply) => {
    const { currentPassword, newPassword } = changePasswordBody.parse(request.body);
    const me = request.partner!;
    const user = await partnerDb.partnerUser.findUniqueOrThrow({ where: { id: me.userId } });
    if (!user.passwordHash || !(await verifyPassword(currentPassword, user.passwordHash))) {
      return reply.status(400).send({ error: "Your current password is not correct." });
    }
    if (currentPassword === newPassword) {
      return reply.status(400).send({ error: "Choose a password different from your current one." });
    }
    await partnerDb.$transaction([
      partnerDb.partnerUser.update({ where: { id: me.userId }, data: { passwordHash: await hashPassword(newPassword), mustChangePassword: false } }),
      // Sign out every other session; this one stays.
      partnerDb.partnerSession.updateMany({
        where: { userId: me.userId, revokedAt: null, id: { not: me.sessionId } },
        data: { revokedAt: new Date() },
      }),
    ]);
    return { ok: true };
  });

  // Who the user is, what they may open, and how the dashboard should look.
  app.get("/me", { preHandler: requirePartner }, async (request) => {
    const me = request.partner!;
    const partner = await partnerDb.partner.findUniqueOrThrow({ where: { id: me.partnerId }, select: { displayName: true, brandColor: true } });
    const projects = me.mustChangePassword
      ? []
      : await Promise.all(
          me.access.projects.map(async (p) => {
            const scope = await projectScope(me, p.projectId);
            return {
              projectId: scope.projectId,
              displayName: scope.displayName,
              type: scope.type,
              // Benchmark schools carry no id: the same id in another project or
              // another user's view would tie "School 2" back to a real school.
              schools: scope.schools.map(({ schoolId, label, level, named, city }) => ({ schoolId: named ? schoolId : null, label, level, named, city })),
            };
          }),
        );
    return {
      user: { name: me.name, email: me.email, mustChangePassword: me.mustChangePassword },
      partner,
      blockedReason: me.access.blockedReason ? "Your account has no access yet. Contact your administrator." : null,
      projects,
      reports: me.access.reports
        .filter((r) => r.canView)
        .map((r) => ({ key: r.reportKey, name: reportByKey.get(r.reportKey)?.name ?? r.reportKey, canDownload: r.canDownload, dataGroups: r.dataGroups })),
    };
  });
}
