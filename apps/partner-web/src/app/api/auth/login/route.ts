import { NextResponse, type NextRequest } from "next/server";
import { callApi, clientIp, cookieSecure, SESSION_COOKIE, siteHost } from "@/lib/server-api";

// Signs in and keeps the session token in an httpOnly cookie, so page scripts
// can never read it. The host name goes along so that, on a partner's own
// domain, only that partner's users can sign in.
export async function POST(req: NextRequest) {
  if (req.headers.get("x-requested-with") !== "dashboard") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const input = (await req.json().catch(() => ({}))) as { email?: unknown; password?: unknown };
  const res = await callApi("/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: input.email, password: input.password, domain: siteHost(req.headers.get("host")) || undefined }),
    ip: clientIp(req),
    userAgent: req.headers.get("user-agent") ?? undefined,
  });
  const data = await res.json().catch(() => ({ error: "Sign-in failed. Try again." }));
  if (!res.ok) return NextResponse.json({ error: data.error ?? "Sign-in failed. Try again." }, { status: res.status });

  const out = NextResponse.json({ mustChangePassword: data.mustChangePassword });
  out.cookies.set(SESSION_COOKIE, data.token, { httpOnly: true, secure: cookieSecure(), sameSite: "strict", path: "/", maxAge: data.expiresInSeconds });
  return out;
}
