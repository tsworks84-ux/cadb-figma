"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Search, X } from "lucide-react";
import { resolvePhotoUrl } from "@/lib/utils";
import type { LoopPriority, LoopStatus, MeetingStatus, Person } from "./api";

export const BRAND = "#2C3E7C";

const SELECT_CHEVRON =
  "url(\"data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 8' fill='none' stroke='%239ca3af' stroke-width='1.75' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M1 1.5 6 6.5 11 1.5'/%3E%3C/svg%3E\")";

/** Native selects ignore padding; draw our own chevron so they match the inputs beside them. */
export const selectStyle: React.CSSProperties = {
  backgroundImage: SELECT_CHEVRON,
  backgroundRepeat: "no-repeat",
  backgroundPosition: "right 0.75rem center",
  backgroundSize: "12px 8px",
};

export const inputCls =
  "w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 placeholder:text-gray-400 focus:border-[#2C3E7C] focus:outline-none focus:ring-1 focus:ring-[#2C3E7C]";
export const selectCls = `${inputCls} appearance-none pr-9`;

export const STATUS_META: Record<LoopStatus, { label: string; pill: string; dot: string }> = {
  TODO:        { label: "To do",       pill: "bg-gray-100 text-gray-700",      dot: "bg-gray-400" },
  IN_PROGRESS: { label: "In progress", pill: "bg-blue-50 text-blue-700",       dot: "bg-blue-500" },
  BLOCKED:     { label: "Blocked",     pill: "bg-amber-50 text-amber-800",     dot: "bg-amber-500" },
  DONE:        { label: "Done",        pill: "bg-emerald-50 text-emerald-700", dot: "bg-emerald-500" },
  CANCELLED:   { label: "Cancelled",   pill: "bg-gray-50 text-gray-400 line-through", dot: "bg-gray-300" },
};

export const PRIORITY_META: Record<LoopPriority, { label: string; cls: string }> = {
  URGENT: { label: "Urgent", cls: "bg-red-50 text-red-700 ring-1 ring-red-100" },
  HIGH:   { label: "High",   cls: "bg-orange-50 text-orange-700 ring-1 ring-orange-100" },
  MEDIUM: { label: "Medium", cls: "bg-slate-50 text-slate-600 ring-1 ring-slate-200" },
  LOW:    { label: "Low",    cls: "bg-white text-gray-500 ring-1 ring-gray-200" },
};

export const OPEN: LoopStatus[] = ["TODO", "IN_PROGRESS", "BLOCKED"];

export function StatusPill({ status }: { status: LoopStatus }) {
  const m = STATUS_META[status];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ${m.pill}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${m.dot}`} />
      {m.label}
    </span>
  );
}

export function PriorityBadge({ priority }: { priority: LoopPriority }) {
  const m = PRIORITY_META[priority];
  return <span className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${m.cls}`}>{m.label}</span>;
}

export const personName = (p: Pick<Person, "firstName" | "lastName"> | null | undefined) =>
  p ? `${p.firstName ?? ""} ${p.lastName ?? ""}`.trim() : "Someone";

export function Avatar({ person, size = 28 }: { person: Person; size?: number }) {
  const src = resolvePhotoUrl(person.photoUrl);
  const initials = `${person.firstName?.[0] ?? ""}${person.lastName?.[0] ?? ""}`.toUpperCase();
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={personName(person)} title={personName(person)} className="shrink-0 rounded-full object-cover ring-2 ring-white" style={{ width: size, height: size }} />
  ) : (
    <span
      title={personName(person)}
      className="inline-flex shrink-0 items-center justify-center rounded-full bg-[#2C3E7C]/10 font-semibold text-[#2C3E7C] ring-2 ring-white"
      style={{ width: size, height: size, fontSize: Math.max(10, size * 0.38) }}
    >
      {initials || "?"}
    </span>
  );
}

export function AvatarStack({ people, max = 3, size = 24 }: { people: Person[]; max?: number; size?: number }) {
  if (people.length === 0) return <span className="text-xs text-gray-400">Unassigned</span>;
  const shown = people.slice(0, max);
  return (
    <span className="flex items-center -space-x-1.5" title={people.map(personName).join(", ")}>
      {shown.map((p) => <Avatar key={p.id} person={p} size={size} />)}
      {people.length > max && (
        <span className="inline-flex items-center justify-center rounded-full bg-gray-100 text-[10px] font-semibold text-gray-600 ring-2 ring-white" style={{ width: size, height: size }}>
          +{people.length - max}
        </span>
      )}
    </span>
  );
}

// ─── due dates ───────────────────────────────────────────────────────────────
// A date-only deadline is stored as 23:59:59 IST; the API does the conversion.

const IST = "Asia/Kolkata";
const dayKey = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: IST }); // YYYY-MM-DD

export function isEndOfDay(iso: string): boolean {
  const t = new Date(iso).toLocaleTimeString("en-GB", { timeZone: IST, hour: "2-digit", minute: "2-digit" });
  return t === "23:59";
}

/** The YYYY-MM-DD (IST) for a date input, and the HH:MM time unless the deadline is end-of-day. */
export function splitDue(iso: string | null): { date: string; time: string } {
  if (!iso) return { date: "", time: "" };
  const d = new Date(iso);
  return {
    date: dayKey(d),
    time: isEndOfDay(iso) ? "" : d.toLocaleTimeString("en-GB", { timeZone: IST, hour: "2-digit", minute: "2-digit" }),
  };
}

/** What the API takes: "YYYY-MM-DD" for a whole day, or a full ISO instant when a time was given. */
export function joinDue(date: string, time: string): string | null {
  if (!date) return null;
  if (!time) return date;
  return new Date(`${date}T${time}:00+05:30`).toISOString();
}

export function isOverdue(t: { dueDate: string | null; status: LoopStatus }): boolean {
  return !!t.dueDate && OPEN.includes(t.status) && new Date(t.dueDate).getTime() < Date.now();
}

export function dueLabel(iso: string | null): string {
  if (!iso) return "No due date";
  const d = new Date(iso);
  const today = dayKey(new Date());
  const key = dayKey(d);
  const tomorrow = dayKey(new Date(Date.now() + 86400000));
  const yesterday = dayKey(new Date(Date.now() - 86400000));
  const time = isEndOfDay(iso) ? "" : `, ${d.toLocaleTimeString("en-IN", { timeZone: IST, hour: "numeric", minute: "2-digit" })}`;
  if (key === today) return `Today${time}`;
  if (key === tomorrow) return `Tomorrow${time}`;
  if (key === yesterday) return `Yesterday${time}`;
  const sameYear = key.slice(0, 4) === today.slice(0, 4);
  return d.toLocaleDateString("en-IN", { timeZone: IST, day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) }) + time;
}

export function ago(iso: string): string {
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

// ─── meeting times (IST) ─────────────────────────────────────────────────────

export const MEETING_STATUS_META: Record<MeetingStatus, { label: string; pill: string }> = {
  SCHEDULED: { label: "Scheduled", pill: "bg-blue-50 text-blue-700" },
  HELD:      { label: "Held",      pill: "bg-emerald-50 text-emerald-700" },
  CANCELLED: { label: "Cancelled", pill: "bg-gray-100 text-gray-500 line-through" },
};

export const istDayKey = (iso: string | Date) => dayKey(new Date(iso));

/** "10:00 am" in IST. */
export const istTime = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-IN", { timeZone: IST, hour: "numeric", minute: "2-digit" });

/** "Today, 10:00 am – 11:00 am" / "Fri 2 Jan, 10:00 am". */
export function meetingWhenLabel(startsAt: string, endsAt?: string | null): string {
  const day = dueLabel(startsAt).replace(/,.*$/, "");
  const weekday = new Date(startsAt).toLocaleDateString("en-IN", { timeZone: IST, weekday: "short" });
  const dayPart = /^(Today|Tomorrow|Yesterday)$/.test(day) ? day : `${weekday} ${day}`;
  return `${dayPart}, ${istTime(startsAt)}${endsAt ? ` – ${istTime(endsAt)}` : ""}`;
}

/** Date and HH:MM (IST) of an instant, for date/time inputs. */
export function splitInstant(iso: string | null | undefined): { date: string; time: string } {
  if (!iso) return { date: "", time: "" };
  const d = new Date(iso);
  return { date: dayKey(d), time: d.toLocaleTimeString("en-GB", { timeZone: IST, hour: "2-digit", minute: "2-digit" }) };
}

/** An IST date + time back to an ISO instant. */
export const joinInstant = (date: string, time: string) => new Date(`${date}T${time || "00:00"}:00+05:30`).toISOString();

/** Add days to a YYYY-MM-DD. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00+05:30`);
  d.setUTCDate(d.getUTCDate() + days);
  return dayKey(d);
}

// ─── people picker ───────────────────────────────────────────────────────────

/** Multi-select over everyone on staff: chips for the chosen, a search box, a dropdown list. */
export function PeoplePicker({
  people, value, onChange, exclude = [], placeholder = "Add people…", autoFocus,
}: {
  people: Person[];
  value: string[];
  onChange: (ids: string[]) => void;
  /** Ids that may not be picked here (e.g. already picked in the other role). */
  exclude?: string[];
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const byId = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const chosen = value.map((id) => byId.get(id)).filter(Boolean) as Person[];

  useEffect(() => {
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const matches = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const skip = new Set(exclude);
    return people
      .filter((p) => !skip.has(p.id))
      .filter((p) => !needle || `${p.firstName} ${p.lastName} ${p.employeeCode} ${p.department ?? ""}`.toLowerCase().includes(needle))
      .slice(0, 40);
  }, [people, q, exclude]);

  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);

  return (
    <div ref={box} className="relative">
      <div
        onClick={() => { input.current?.focus(); setOpen(true); }}
        className="flex min-h-[40px] cursor-text flex-wrap items-center gap-1.5 rounded-md border border-gray-300 bg-white px-2 py-1.5 focus-within:border-[#2C3E7C] focus-within:ring-1 focus-within:ring-[#2C3E7C]">
        {chosen.map((p) => (
          <span key={p.id} className="inline-flex items-center gap-1 rounded-full bg-[#2C3E7C]/10 py-0.5 pl-0.5 pr-1.5 text-xs font-medium text-[#2C3E7C]">
            <Avatar person={p} size={18} />
            {personName(p)}
            <button type="button" onClick={(e) => { e.stopPropagation(); toggle(p.id); }} className="ml-0.5 rounded-full p-0.5 hover:bg-[#2C3E7C]/20 active:bg-[#2C3E7C]/30" aria-label={`Remove ${personName(p)}`}>
              <X size={11} />
            </button>
          </span>
        ))}
        <div className="flex min-w-[8rem] flex-1 items-center gap-1">
          <Search size={14} className="shrink-0 text-gray-400" />
          <input
            ref={input}
            value={q}
            autoFocus={autoFocus}
            onChange={(e) => { setQ(e.target.value); setOpen(true); }}
            onFocus={() => setOpen(true)}
            onKeyDown={(e) => {
              if (e.key === "Enter") { e.preventDefault(); if (matches[0]) { toggle(matches[0].id); setQ(""); setOpen(false); } }
              if (e.key === "Backspace" && !q && value.length) onChange(value.slice(0, -1));
              if (e.key === "Escape") setOpen(false);
            }}
            placeholder={chosen.length ? "" : placeholder}
            className="w-full border-0 bg-transparent p-0.5 text-sm outline-none placeholder:text-gray-400"
          />
        </div>
      </div>
      {open && (
        <div className="absolute z-30 mt-1 max-h-64 w-full overflow-y-auto rounded-md border border-gray-200 bg-white py-1 shadow-lg">
          {matches.length === 0 && <p className="px-3 py-2 text-sm text-gray-400">No one matches “{q}”</p>}
          {matches.map((p) => {
            const on = value.includes(p.id);
            return (
              <button
                key={p.id}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                // Close after a pick so the list doesn't sit over the rest of the form;
                // clicking the box again opens it for another person.
                onClick={() => { toggle(p.id); setQ(""); setOpen(false); }}
                className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-gray-50 active:bg-gray-100"
              >
                <Avatar person={p} size={26} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-gray-900">{personName(p)}</span>
                  <span className="block truncate text-xs text-gray-500">
                    {[p.designation, p.department].filter(Boolean).join(" · ") || p.employeeCode}
                  </span>
                </span>
                {on && <Check size={16} className="shrink-0 text-[#2C3E7C]" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/**
 * Overlays render at the document root: the dashboard shell animates its
 * content with a transform, and a transformed ancestor turns `position: fixed`
 * into "fixed to that ancestor", which pushed panels down and under the header.
 */
export function Portal({ children }: { children: React.ReactNode }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted ? createPortal(children, document.body) : null;
}
