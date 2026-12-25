"use client";

import clsx from "clsx";
import { BarChart3, LayoutDashboard, LogOut, Menu, School, UserCircle, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { authCall } from "@/lib/api";
import { useFilters } from "@/lib/filters";
import { EmptyState, Spinner } from "./ui";

/** "#7A2E8E" → "122 46 142", and a darker step for hover states. */
function rgb(hex: string | null | undefined, factor = 1) {
  if (!hex || !/^#[0-9a-f]{6}$/i.test(hex)) return null;
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => Math.round(c * factor)).join(" ");
}

function useBrandColour(hex: string | null | undefined) {
  useEffect(() => {
    const base = rgb(hex);
    const dark = rgb(hex, 0.8);
    if (!base || !dark) return;
    document.documentElement.style.setProperty("--brand", base);
    document.documentElement.style.setProperty("--brand-dark", dark);
  }, [hex]);
}

function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const { me, project, carry } = useFilters();
  const reports = new Set(me?.reports.map((r) => r.key));
  const schools = project?.schools.filter((s) => s.named) ?? [];
  const items = [
    { href: "/", label: "Overview", icon: LayoutDashboard, show: reports.has("school_overview"), active: pathname === "/" },
    {
      href: "/compare",
      label: "Compare schools",
      icon: BarChart3,
      show: reports.has("group_benchmark") && (project?.schools.length ?? 0) > 1,
      active: pathname.startsWith("/compare"),
    },
  ];
  const linkClass = (active: boolean) =>
    clsx(
      "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium",
      active ? "bg-brand-soft text-brand-dark" : "text-ink-soft hover:bg-canvas hover:text-ink",
    );
  return (
    <nav className="flex flex-col gap-0.5" aria-label="Main">
      {items
        .filter((i) => i.show)
        .map(({ href, label, icon: Icon, active }) => (
          <Link key={href} href={`${href}${carry()}`} onClick={onNavigate} className={linkClass(active)} aria-current={active ? "page" : undefined}>
            <Icon className="h-4 w-4 shrink-0" aria-hidden />
            {label}
          </Link>
        ))}
      {reports.has("school_overview") && schools.length > 0 && (
        <>
          <p className="mt-4 px-3 pb-1 text-xs font-medium uppercase tracking-wide text-ink-muted">Schools</p>
          {schools.map((s) => {
            const active = pathname.startsWith(`/schools/${s.schoolId}`);
            return (
              <Link key={s.schoolId} href={`/schools/${s.schoolId}${carry()}`} onClick={onNavigate} className={linkClass(active)} aria-current={active ? "page" : undefined}>
                <School className="h-4 w-4 shrink-0" aria-hidden />
                <span className="truncate">{s.label}</span>
              </Link>
            );
          })}
        </>
      )}
    </nav>
  );
}

function Footer({ onNavigate }: { onNavigate?: () => void }) {
  const { me } = useFilters();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const signOut = async () => {
    setBusy(true);
    await authCall("/api/auth/logout", {}).catch(() => undefined);
    router.replace("/login");
  };
  return (
    <div className="flex flex-col gap-1 border-t border-line pt-3">
      <Link href="/account" onClick={onNavigate} className="flex items-center gap-3 rounded-md px-3 py-2 text-sm text-ink-soft hover:bg-canvas hover:text-ink">
        <UserCircle className="h-4 w-4 shrink-0" aria-hidden />
        <span className="min-w-0">
          <span className="block truncate font-medium text-ink">{me?.user.name ?? "Account"}</span>
          {me && <span className="block truncate text-xs text-ink-muted">{me.user.email}</span>}
        </span>
      </Link>
      <button onClick={signOut} disabled={busy} className="flex items-center gap-3 rounded-md px-3 py-2 text-left text-sm text-ink-soft hover:bg-canvas hover:text-ink">
        <LogOut className="h-4 w-4 shrink-0" aria-hidden /> Sign out
      </button>
    </div>
  );
}

function Brand() {
  const { me } = useFilters();
  return (
    <div className="px-3">
      <p className="truncate text-sm font-semibold text-ink">{me?.partner.displayName ?? " "}</p>
      <p className="text-xs text-ink-muted">School dashboard</p>
    </div>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const router = useRouter();
  const { me } = useFilters();
  useBrandColour(me?.partner.brandColor);

  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (me?.user.mustChangePassword && pathname !== "/account") router.replace("/account");
  }, [me, pathname, router]);

  let body = children;
  if (!me) body = <Spinner />;
  else if (me.blockedReason && pathname !== "/account") body = <EmptyState title="Nothing to show yet">{me.blockedReason}</EmptyState>;

  return (
    <div className="min-h-screen lg:flex">
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col gap-6 border-r border-line bg-white px-3 py-5 lg:flex">
        <Brand />
        <div className="flex-1 overflow-y-auto">
          <NavLinks />
        </div>
        <Footer />
      </aside>

      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-line bg-white px-4 lg:hidden">
        <p className="truncate text-sm font-semibold text-ink">{me?.partner.displayName ?? ""}</p>
        <button onClick={() => setOpen(true)} className="rounded-md p-2 text-ink-soft hover:bg-canvas" aria-label="Open menu" aria-expanded={open}>
          <Menu className="h-5 w-5" />
        </button>
      </header>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-ink/40" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col gap-6 bg-white px-3 py-4 shadow-xl">
            <div className="flex items-center justify-between">
              <Brand />
              <button onClick={() => setOpen(false)} className="rounded-md p-2 text-ink-soft hover:bg-canvas" aria-label="Close menu">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto">
              <NavLinks onNavigate={() => setOpen(false)} />
            </div>
            <Footer onNavigate={() => setOpen(false)} />
          </aside>
        </div>
      )}

      <main className="min-w-0 flex-1 px-4 py-5 sm:px-6 lg:px-8 lg:py-8">
        <div className="mx-auto max-w-6xl">{body}</div>
      </main>
    </div>
  );
}
