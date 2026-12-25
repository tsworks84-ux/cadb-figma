import "server-only";
import type { NextRequest } from "next/server";

// Server-side only. The browser never learns where the data service is or the
// secret this server uses to call it; it only talks to this app's /api routes.

export const SESSION_COOKIE = "pw_session";

const apiUrl = () => {
  const url = process.env.PARTNER_API_URL;
  if (!url) throw new Error("PARTNER_API_URL is not set");
  return url.replace(/\/$/, "");
};

const secret = () => {
  const s = process.env.PARTNER_SERVICE_SECRET;
  if (!s) throw new Error("PARTNER_SERVICE_SECRET is not set");
  return s;
};

export const cookieSecure = () => process.env.COOKIE_SECURE !== "false";

// The visitor's address as the reverse proxy saw it. X-Real-IP is set (and
// overwritten) by nginx; failing that, the LAST X-Forwarded-For entry is the
// one the nearest proxy appended. The first entry is whatever the browser
// sent, so trusting it would let anyone pick a fresh address per request and
// slip past the sign-in rate limit.
export const clientIp = (req: NextRequest) =>
  req.headers.get("x-real-ip")?.trim() || req.headers.get("x-forwarded-for")?.split(",").pop()?.trim() || "";

/** The host name the visitor used, without a port, for per-partner branding and sign-in. */
export const siteHost = (host: string | null) => (host ?? "").split(":")[0].toLowerCase().slice(0, 253);

export async function callApi(
  path: string,
  init: { method?: string; body?: string; token?: string; ip?: string; userAgent?: string } = {},
) {
  const headers: Record<string, string> = { "x-service-secret": secret() };
  if (init.body !== undefined) headers["content-type"] = "application/json";
  if (init.token) headers.authorization = `Bearer ${init.token}`;
  if (init.ip) headers["x-forwarded-for"] = init.ip;
  if (init.userAgent) headers["user-agent"] = init.userAgent;
  return fetch(`${apiUrl()}/partner/v1${path}`, { method: init.method ?? "GET", headers, body: init.body, cache: "no-store" });
}

export interface Brand {
  displayName: string | null;
  brandColor: string | null;
}

export async function brandFor(host: string): Promise<Brand> {
  try {
    const res = await callApi(`/brand?domain=${encodeURIComponent(host)}`);
    if (res.ok) return (await res.json()) as Brand;
  } catch {
    // Fall through to the neutral default.
  }
  return { displayName: null, brandColor: null };
}
