import { NextResponse, type NextRequest } from "next/server";
import { callApi, clientIp, SESSION_COOKIE } from "@/lib/server-api";

// Forwards the dashboard's reads to the data service with the session token
// from the httpOnly cookie. The dashboard is view-only: GET passes through,
// and the only write is changing your own password.

type Ctx = { params: Promise<{ path: string[] }> };

const WRITES = new Set(["auth/change-password"]);
const BLOCKED = new Set(["auth/login", "auth/logout", "brand"]);

async function forward(req: NextRequest, ctx: Ctx) {
  const { path } = await ctx.params;
  if (path.some((p) => p === ".." || p === "." || p.includes("/") || p.includes("\\"))) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const joined = path.map(encodeURIComponent).join("/");
  if (BLOCKED.has(joined)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (req.method !== "GET") {
    if (!WRITES.has(joined)) return NextResponse.json({ error: "Not found" }, { status: 404 });
    // Browsers won't send a custom header cross-site without CORS, which this app never allows.
    if (req.headers.get("x-requested-with") !== "dashboard") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const token = req.cookies.get(SESSION_COOKIE)?.value;
  if (!token) return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });

  const res = await callApi(`/${joined}${req.nextUrl.search}`, {
    method: req.method,
    body: req.method === "GET" ? undefined : await req.text(),
    token,
    ip: clientIp(req),
    userAgent: req.headers.get("user-agent") ?? undefined,
  });

  const text = res.status === 204 ? null : await res.text();
  const out = new NextResponse(text, { status: res.status, headers: text ? { "content-type": "application/json" } : undefined });
  if (res.status === 401) out.cookies.delete(SESSION_COOKIE);
  return out;
}

export const GET = forward;
export const POST = forward;
