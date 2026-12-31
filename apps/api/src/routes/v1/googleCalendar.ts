import type { FastifyInstance } from "fastify";
import { prisma } from "@cadb/db";
import { authenticate } from "../../middleware/authenticate.js";
import type { JwtPayload } from "@cadb/types";
import { google } from "googleapis";
import { createHmac, timingSafeEqual } from "crypto";

/**
 * OAuth `state`: "<employeeId>.<expiry ms>.<hmac>". Deliberately not a JWT —
 * anything signed with the JWT key passes `authenticate`, and this value
 * travels through the browser and Google.
 */
const STATE_TTL_MS = 10 * 60 * 1000;
const stateMac = (payload: string) =>
  createHmac("sha256", `gcal-state:${process.env.JWT_SECRET ?? ""}`).update(payload).digest("base64url");

function signState(employeeId: string): string {
  const payload = `${employeeId}.${Date.now() + STATE_TTL_MS}`;
  return `${payload}.${stateMac(payload)}`;
}

function readState(state: string | undefined): string | null {
  const parts = (state ?? "").split(".");
  if (parts.length !== 3) return null;
  const [employeeId, exp, mac] = parts;
  const want = Buffer.from(stateMac(`${employeeId}.${exp}`));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  if (!(Number(exp) > Date.now())) return null;
  return employeeId;
}

function makeOAuthClient() {
  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI
  );
}

export async function googleCalendarRoutes(fastify: FastifyInstance) {
  // ── Initiate OAuth flow ─────────────────────────────────────────────────────
  // Returns Google's consent URL as JSON: the page fetches it with the login
  // token (a bare link cannot carry one) and then navigates there.
  // `state` is short-lived and signed, not a raw employee id — otherwise
  // anyone could finish a consent with their own Google account and a
  // colleague's id, and receive that colleague's private to-dos.
  fastify.get(
    "/calendar/connect",
    { preHandler: authenticate },
    async (request, reply) => {
      const user = request.user as JwtPayload;
      const oauth2Client = makeOAuthClient();
      const state = signState(user.sub);
      const url = oauth2Client.generateAuthUrl({
        access_type: "offline",
        scope: ["https://www.googleapis.com/auth/calendar.events"],
        prompt: "consent",
        state,
      });
      return reply.send({ success: true, data: { url } });
    }
  );

  // ── OAuth callback ──────────────────────────────────────────────────────────
  fastify.get(
    "/calendar/callback",
    async (request, reply) => {
      const { code, state } = request.query as { code?: string; state?: string; error?: string };
      const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3001";

      const employeeId = readState(state);

      if (!code || !employeeId) {
        return reply.redirect(`${appUrl}/dashboard/loop?calendar=error`);
      }

      const oauth2Client = makeOAuthClient();
      let tokens;
      try {
        ({ tokens } = await oauth2Client.getToken(code));
      } catch {
        return reply.redirect(`${appUrl}/dashboard/loop?calendar=error`);
      }
      if (!tokens.refresh_token || !tokens.access_token) {
        return reply.redirect(`${appUrl}/dashboard/loop?calendar=error`);
      }

      await prisma.googleCalendarConnection.upsert({
        where: { employeeId },
        create: {
          employeeId,
          accessToken: tokens.access_token,
          refreshToken: tokens.refresh_token,
          expiresAt: new Date(tokens.expiry_date ?? Date.now() + 3600 * 1000),
        },
        update: {
          accessToken: tokens.access_token,
          refreshToken: tokens.refresh_token,
          expiresAt: new Date(tokens.expiry_date ?? Date.now() + 3600 * 1000),
        },
      });

      return reply.redirect(`${appUrl}/dashboard/loop?calendar=connected`);
    }
  );

  // ── Disconnect Google Calendar ──────────────────────────────────────────────
  fastify.delete(
    "/calendar/disconnect",
    { preHandler: authenticate },
    async (request, reply) => {
      const user = request.user as JwtPayload;
      await prisma.googleCalendarConnection.deleteMany({ where: { employeeId: user.sub } });
      return reply.send({ success: true, data: null });
    }
  );

  // ── Connection status ───────────────────────────────────────────────────────
  fastify.get(
    "/calendar/status",
    { preHandler: authenticate },
    async (request, reply) => {
      const user = request.user as JwtPayload;
      const conn = await prisma.googleCalendarConnection.findUnique({
        where: { employeeId: user.sub },
        select: { calendarId: true, createdAt: true },
      });
      return reply.send({ success: true, data: { connected: !!conn, calendarId: conn?.calendarId ?? null } });
    }
  );
}
