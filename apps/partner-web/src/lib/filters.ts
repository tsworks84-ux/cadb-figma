"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo } from "react";
import { useMe } from "./queries";

// The chosen project and period live in the URL, so a page can be bookmarked
// or shared within the team and the back button behaves.

export type Preset = "30d" | "90d" | "ay" | "custom";

export const PRESETS: { key: Exclude<Preset, "custom">; label: string }[] = [
  { key: "30d", label: "Last 30 days" },
  { key: "90d", label: "Last 90 days" },
  { key: "ay", label: "Since 1 April" },
];

const todayIST = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const minusDays = (d: string, n: number) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() - n);
  return x.toISOString().slice(0, 10);
};
const isDate = (s: string | null | undefined): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);

export function windowFor(preset: Preset, from?: string | null, to?: string | null) {
  const today = todayIST();
  if (preset === "custom" && isDate(from) && isDate(to)) return { from, to };
  if (preset === "90d") return { from: minusDays(today, 89), to: today };
  if (preset === "ay") {
    const y = Number(today.slice(0, 4));
    const start = today.slice(5) >= "04-01" ? `${y}-04-01` : `${y - 1}-04-01`;
    return { from: start, to: today };
  }
  return { from: minusDays(today, 29), to: today };
}

export function useFilters() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const { data: me } = useMe();

  const projects = me?.projects ?? [];
  const asked = params.get("project");
  const project = projects.find((p) => p.projectId === asked) ?? projects[0] ?? null;
  const rawPreset = params.get("period") as Preset | null;
  const preset: Preset = rawPreset && ["30d", "90d", "ay", "custom"].includes(rawPreset) ? rawPreset : "30d";
  const window = useMemo(() => windowFor(preset, params.get("from"), params.get("to")), [preset, params]);

  const set = useCallback(
    (next: Record<string, string | null>) => {
      const q = new URLSearchParams(params.toString());
      for (const [k, v] of Object.entries(next)) (v == null ? q.delete(k) : q.set(k, v));
      router.replace(`${pathname}?${q.toString()}`, { scroll: false });
    },
    [params, pathname, router],
  );

  /** Query string to carry the current project and period onto another page. */
  const carry = (extra: Record<string, string> = {}) => {
    const q = new URLSearchParams();
    if (project) q.set("project", project.projectId);
    q.set("period", preset);
    if (preset === "custom") {
      q.set("from", window.from);
      q.set("to", window.to);
    }
    for (const [k, v] of Object.entries(extra)) q.set(k, v);
    return `?${q.toString()}`;
  };

  /** Query string for the data service. */
  const apiQuery = (extra: Record<string, string> = {}) => {
    const q = new URLSearchParams({ projectId: project?.projectId ?? "", from: window.from, to: window.to, ...extra });
    return `?${q.toString()}`;
  };

  return { me, projects, project, preset, window, set, carry, apiQuery };
}
