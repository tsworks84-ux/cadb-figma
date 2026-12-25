import type { FastifyReply, FastifyRequest } from "fastify";
import { partnerDb } from "../db.js";
import { hashToken } from "./auth.js";
import { accessForRequest, type EffectiveAccess } from "./partnerAccess.js";

// Partner users (principals, management) sign in to partner-web. Their
// sessions are separate from admin sessions: an admin token is rejected here
// and a partner token is rejected by requireAdmin, because each looks only in
// its own session table.

export interface PartnerContext {
  userId: string;
  partnerId: string;
  name: string;
  email: string;
  mustChangePassword: boolean;
  sessionId: string;
  /** Re-read from the database on every request, so a revoked grant applies at once. */
  access: EffectiveAccess;
}

declare module "fastify" {
  interface FastifyRequest {
    partner?: PartnerContext;
  }
}

const PASSWORD_CHANGE_ALLOWED = new Set(["/partner/v1/me", "/partner/v1/auth/change-password", "/partner/v1/auth/logout"]);

export async function requirePartner(request: FastifyRequest, reply: FastifyReply) {
  const header = request.headers.authorization ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) return reply.status(401).send({ error: "Sign in to continue." });

  const session = await partnerDb.partnerSession.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: { include: { partner: { select: { isArchived: true } } } } },
  });
  const now = new Date();
  if (!session || session.revokedAt || session.expiresAt <= now || !session.user.isActive || session.user.partner.isArchived) {
    return reply.status(401).send({ error: "Your session has ended. Sign in again." });
  }

  const access = await accessForRequest(session.userId);
  if (!access) return reply.status(401).send({ error: "Your session has ended. Sign in again." });

  const user = session.user;
  request.partner = {
    userId: user.id,
    partnerId: user.partnerId,
    name: user.name,
    email: user.email,
    mustChangePassword: user.mustChangePassword,
    sessionId: session.id,
    access,
  };

  const path = request.routeOptions.url ?? request.url.split("?")[0];
  if (user.mustChangePassword && !PASSWORD_CHANGE_ALLOWED.has(path)) {
    return reply.status(403).send({ error: "Change your password before continuing.", code: "PASSWORD_CHANGE_REQUIRED" });
  }
}
