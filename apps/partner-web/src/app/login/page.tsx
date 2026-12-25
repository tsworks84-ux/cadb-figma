import { headers } from "next/headers";
import { brandFor, siteHost } from "@/lib/server-api";
import { LoginForm } from "./login-form";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const brand = await brandFor(siteHost((await headers()).get("host")));
  const colour = brand.brandColor && /^#[0-9a-f]{6}$/i.test(brand.brandColor) ? brand.brandColor : null;
  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6">
          {colour && <div className="mb-4 h-1.5 w-12 rounded-full" style={{ background: colour }} aria-hidden />}
          <h1 className="text-xl font-semibold text-ink">{brand.displayName ? `${brand.displayName} Dashboard` : "School Dashboard"}</h1>
          <p className="mt-1 text-sm text-ink-muted">Sign in with the email your administrator registered.</p>
        </div>
        <div className="rounded-lg border border-line bg-white p-5 shadow-sm">
          <LoginForm colour={colour} />
        </div>
      </div>
    </main>
  );
}
