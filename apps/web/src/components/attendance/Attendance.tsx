"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  AlertTriangle, ChevronLeft, ChevronRight, Clock, Download, MapPin, MapPinned, Plus, Trash2, X,
} from "lucide-react";
import { api } from "@/lib/api";
import { FIELD, SelectField } from "@/components/resources/shared";

// ─── Types (mirror apps/api/src/utils/attendance/rules.ts) ────────────────────

export type DayStatus =
  | "ON_TIME" | "LATE" | "NO_BASIS" | "ABSENT" | "ON_LEAVE" | "HOLIDAY" | "WEEKLY_OFF" | "UPCOMING";
type Mode = "FACULTY" | "FIXED_HOURS" | "REMOTE";

export type DayResult = {
  date: string; status: DayStatus; mode: Mode;
  inAt: string | null; outAt: string | null;
  expectedStart: string | null; expectedEnd: string | null;
  lateMinutes: number; earlyMinutes: number; maxGapMinutes: number | null;
  centreId: string | null; flags: string[]; punchCount: number;
};

type Punch = {
  id: string; date: string; type: "IN" | "OUT" | "PUNCH"; at: string;
  latitude: number | null; longitude: number | null; distanceM: number | null;
  offSite: boolean; flags: string[]; source: "WHATSAPP" | "MANUAL"; note: string | null;
  placeName: string | null; placeAddress: string | null;
  centre: { id: string; name: string } | null;
  createdBy: { firstName: string; lastName: string } | null;
};

type EmployeeAttendance = {
  employee: { id: string; firstName: string; lastName: string; employeeCode: string };
  settings: { mode: Mode | null; effectiveMode: Mode; inTime: string | null; outTime: string | null };
  days: DayResult[];
  punches: Punch[];
};

export type AttendanceAuthority = {
  canViewTeam: boolean; canViewAll: boolean; canManage: boolean; canDelete: boolean; reportCount: number;
};

export function useAttendanceAuthority() {
  return useQuery<AttendanceAuthority>({
    queryKey: ["attendance-authority"],
    queryFn: () => api.get("/api/v1/attendance/authority").then((r) => r.data.data),
    staleTime: 5 * 60 * 1000,
  });
}

// ─── Presentation helpers ─────────────────────────────────────────────────────

export const STATUS_META: Record<DayStatus, { label: string; cell: string; dot: string; pill: string }> = {
  ON_TIME:    { label: "On time",    cell: "bg-emerald-50 border-emerald-300 text-emerald-800", dot: "bg-emerald-500", pill: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  LATE:       { label: "Late", cell: "bg-red-50 border-red-300 text-red-800", dot: "bg-red-500", pill: "bg-red-50 text-red-700 border-red-200" },
  NO_BASIS:   { label: "Present, no timing", cell: "bg-slate-100 border-slate-300 text-slate-700", dot: "bg-slate-400", pill: "bg-slate-100 text-slate-700 border-slate-200" },
  ABSENT:     { label: "No punch",   cell: "bg-white border-gray-200 text-gray-400", dot: "bg-gray-300", pill: "bg-white text-gray-600 border-gray-200" },
  ON_LEAVE:   { label: "On leave",   cell: "bg-sky-50 border-sky-200 text-sky-700", dot: "bg-sky-400", pill: "bg-sky-50 text-sky-700 border-sky-200" },
  HOLIDAY:    { label: "Holiday",    cell: "bg-amber-50 border-amber-200 text-amber-700", dot: "bg-amber-400", pill: "bg-amber-50 text-amber-700 border-amber-200" },
  WEEKLY_OFF: { label: "Weekly off", cell: "bg-gray-50 border-gray-100 text-gray-400", dot: "bg-gray-200", pill: "bg-gray-50 text-gray-500 border-gray-200" },
  UPCOMING:   { label: "Upcoming",   cell: "bg-white border-gray-100 text-gray-300", dot: "bg-gray-100", pill: "bg-white text-gray-400 border-gray-100" },
};

const MODE_LABEL: Record<Mode, string> = {
  FACULTY: "Faculty: judged on first and last class",
  FIXED_HOURS: "Fixed hours",
  REMOTE: "Work from home: punch every 2 hours",
};

const FLAG_LABEL: Record<string, string> = {
  LATE_IN: "Late in", EARLY_OUT: "Early exit", MISSED_PUNCH: "Missed 2-hour punch",
  NO_OUT: "No OUT", OFF_SITE: "Off-site", PICKED_PLACE: "Picked place, not GPS",
};

const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];

/** "09:42" in IST, whatever the viewer's own time zone. */
type Place = { name: string | null; address: string | null };

/** Short place label for tables: the picked place's name, else the first two parts of the address. */
function shortPlace(p: Place | null | undefined) {
  if (!p) return null;
  return p.name || (p.address ? p.address.split(",").slice(0, 2).join(",").trim() : null);
}

export function istTime(iso: string | null) {
  if (!iso) return "—";
  return new Date(iso).toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false });
}

export function todayIST() {
  return new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
}

function shiftDay(ymd: string, n: number) {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function fmtDistance(m: number | null) {
  if (m == null) return null;
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${m} m`;
}

/**
 * Hours logged on a day: first IN → last OUT. Today with no OUT yet counts up to now ("so far");
 * a past day with no OUT has no end, so nothing is shown (the NO_OUT flag already says why).
 */
function loggedHours(d: DayResult | null | undefined, isToday: boolean): { text: string; ongoing: boolean } | null {
  if (!d?.inAt) return null;
  const end = d.outAt ? new Date(d.outAt).getTime() : isToday ? Date.now() : null;
  if (end == null) return null;
  const mins = Math.max(0, Math.round((end - new Date(d.inAt).getTime()) / 60_000));
  return { text: `${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, "0")}m`, ongoing: !d.outAt };
}

function HoursCell({ h }: { h: ReturnType<typeof loggedHours> }) {
  if (!h) return <>—</>;
  return <>{h.text}{h.ongoing && <span className="ml-1 text-xs font-normal text-gray-400">so far</span>}</>;
}

function fmtDay(ymd: string) {
  return new Date(`${ymd}T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });
}

export function FlagChips({ flags }: { flags: string[] }) {
  if (!flags.length) return null;
  return (
    <div className="flex flex-wrap gap-1">
      {flags.map((f) => (
        <span key={f} className={`rounded border px-1.5 py-0.5 text-[11px] font-medium ${
          f === "OFF_SITE" || f === "PICKED_PLACE" || f === "NO_OUT"
            ? "border-amber-200 bg-amber-50 text-amber-700"
            : "border-red-200 bg-red-50 text-red-700"
        }`}>{FLAG_LABEL[f] ?? f}</span>
      ))}
    </div>
  );
}

function verdict(d: DayResult): string {
  if (d.mode === "REMOTE") {
    return d.maxGapMinutes != null ? `Longest gap between punches: ${d.maxGapMinutes} min (limit 120)` : "";
  }
  if (d.status === "NO_BASIS") {
    return d.mode === "FACULTY" ? "No class scheduled at this centre, so no late mark" : "No in/out time set, so no late mark";
  }
  const parts: string[] = [];
  if (d.expectedStart) parts.push(`Expected ${d.expectedStart}–${d.expectedEnd}`);
  if (d.lateMinutes) parts.push(`late by ${d.lateMinutes} min`);
  if (d.earlyMinutes) parts.push(`left ${d.earlyMinutes} min early`);
  return parts.join(" · ");
}

// ─── Month calendar (My Attendance + profile tab) ─────────────────────────────

/**
 * One employee's month. Without `employeeId` it shows the viewer's own (/me).
 * `canManage` adds per-employee settings and manual punches (EMP_ATTENDANCE edit).
 */
export function AttendanceMonth({ employeeId, canManage = false, canDelete = false }: {
  employeeId?: string; canManage?: boolean; canDelete?: boolean;
}) {
  const today = todayIST();
  const [ym, setYm] = useState(today.slice(0, 7));
  const [selected, setSelected] = useState<string | null>(today);

  const [y, m] = ym.split("-").map(Number);
  const from = `${ym}-01`;
  const to = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);

  const key = ["attendance", employeeId ?? "me", from, to];
  const { data, isLoading, error } = useQuery<EmployeeAttendance>({
    queryKey: key,
    queryFn: () => api.get(employeeId ? `/api/v1/attendance/employee/${employeeId}` : "/api/v1/attendance/me", { params: { from, to } })
      .then((r) => r.data.data),
  });

  const summary = useMemo(() => {
    const s: Partial<Record<DayStatus, number>> = {};
    for (const d of data?.days ?? []) s[d.status] = (s[d.status] ?? 0) + 1;
    return s;
  }, [data]);

  // Monday-first grid; leading blanks for the 1st's weekday.
  const lead = (new Date(`${from}T00:00:00Z`).getUTCDay() + 6) % 7;
  const day = data?.days.find((d) => d.date === selected) ?? null;
  const dayPunches = (data?.punches ?? []).filter((p) => p.date === selected);

  function move(n: number) {
    const d = new Date(Date.UTC(y, m - 1 + n, 1));
    setYm(d.toISOString().slice(0, 7));
    setSelected(null);
  }

  if ((error as any)?.response?.status === 403) {
    return <p className="rounded-lg border border-gray-200 bg-white p-6 text-sm text-gray-500">You don&apos;t have access to this employee&apos;s attendance.</p>;
  }

  return (
    <div className="space-y-4">
      {!employeeId && <HowToCard />}

      <div className="rounded-lg border border-gray-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 px-4 py-3">
          <div className="flex items-center gap-2">
            <button onClick={() => move(-1)} className="rounded-md border border-gray-200 p-1.5 hover:bg-gray-50" aria-label="Previous month"><ChevronLeft size={16} /></button>
            <h3 className="min-w-[9rem] text-center text-sm font-semibold text-gray-900">{MONTHS[m - 1]} {y}</h3>
            <button onClick={() => move(1)} disabled={ym >= today.slice(0, 7)} className="rounded-md border border-gray-200 p-1.5 hover:bg-gray-50 disabled:opacity-40" aria-label="Next month"><ChevronRight size={16} /></button>
          </div>
          {data && <span className="text-xs text-gray-500">{MODE_LABEL[data.settings.effectiveMode]}</span>}
        </div>

        <div className="flex flex-wrap gap-2 px-4 pt-3">
          {(["ON_TIME", "LATE", "NO_BASIS", "ABSENT", "ON_LEAVE"] as DayStatus[]).map((s) => (
            <span key={s} className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${STATUS_META[s].pill}`}>
              <span className={`h-2 w-2 rounded-full ${STATUS_META[s].dot}`} />
              {STATUS_META[s].label}: {summary[s] ?? 0}
            </span>
          ))}
        </div>

        <div className="p-3 sm:p-4">
          <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-medium uppercase text-gray-400">
            {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <div key={d} className="py-1">{d}</div>)}
          </div>
          {isLoading ? (
            <div className="py-16 text-center text-sm text-gray-400">Loading…</div>
          ) : (
            <div className="grid grid-cols-7 gap-1">
              {Array.from({ length: lead }).map((_, i) => <div key={`b${i}`} />)}
              {(data?.days ?? []).map((d) => (
                <button
                  key={d.date}
                  onClick={() => setSelected(d.date)}
                  className={`flex aspect-square flex-col items-center justify-center rounded-md border text-xs sm:aspect-auto sm:h-16 sm:items-start sm:justify-between sm:p-1.5 ${STATUS_META[d.status].cell} ${selected === d.date ? "ring-2 ring-[#2C3E7C] ring-offset-1" : ""}`}
                >
                  <span className="font-semibold">{Number(d.date.slice(8))}</span>
                  {d.inAt && <span className="hidden text-[10px] leading-tight sm:block">{istTime(d.inAt)}{d.outAt ? `–${istTime(d.outAt)}` : ""}</span>}
                  {!d.inAt && <span className={`mt-0.5 h-1.5 w-1.5 rounded-full sm:hidden ${STATUS_META[d.status].dot}`} />}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {selected && day && (
        <DayDetail
          day={day} punches={dayPunches} canDelete={canDelete}
          onClose={() => setSelected(null)}
        />
      )}

      {canManage && employeeId && data && (
        <div className="grid gap-4 lg:grid-cols-2">
          <EmployeeSettingsCard employeeId={employeeId} settings={data.settings} />
          <ManualPunchCard employeeId={employeeId} defaultDate={selected ?? today} />
        </div>
      )}
    </div>
  );
}

function HowToCard() {
  return (
    <div className="rounded-lg border border-[#2C3E7C]/20 bg-[#2C3E7C]/5 p-4 text-sm text-gray-700">
      <p className="font-medium text-gray-900">How to mark attendance</p>
      <p className="mt-1">
        WhatsApp <b>IN</b> to the CADB number when you arrive and share your current location when asked.
        Send <b>OUT</b> the same way when you leave. Working from home? Send <b>PUNCH</b> at least every 2 hours.
      </p>
    </div>
  );
}

function DayDetail({ day, punches, canDelete, onClose }: {
  day: DayResult; punches: Punch[]; canDelete: boolean; onClose: () => void;
}) {
  const qc = useQueryClient();
  const del = useMutation({
    mutationFn: (id: string) => api.delete(`/api/v1/attendance/punches/${id}`, { data: { reason: "Removed from profile" } }),
    onSuccess: () => { toast.success("Punch removed"); qc.invalidateQueries({ queryKey: ["attendance"] }); qc.invalidateQueries({ queryKey: ["attendance-team"] }); },
    onError: (e: any) => toast.error(e?.response?.data?.error ?? "Could not remove punch"),
  });

  return (
    <div className="rounded-lg border border-gray-200 bg-white">
      <div className="flex items-start justify-between gap-3 border-b border-gray-100 px-4 py-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="text-sm font-semibold text-gray-900">{fmtDay(day.date)}</h4>
            <span className={`rounded-full border px-2 py-0.5 text-xs font-medium ${STATUS_META[day.status].pill}`}>{STATUS_META[day.status].label}</span>
          </div>
          <p className="mt-1 text-xs text-gray-500">{verdict(day)}</p>
        </div>
        <button onClick={onClose} className="rounded p-1 text-gray-400 hover:bg-gray-100" aria-label="Close"><X size={16} /></button>
      </div>
      <div className="space-y-2 px-4 py-3">
        <FlagChips flags={day.flags} />
        {punches.length === 0 ? (
          <p className="text-sm text-gray-400">No punches this day.</p>
        ) : (
          <ul className="divide-y divide-gray-100">
            {punches.map((p) => (
              <li key={p.id} className="flex items-start justify-between gap-3 py-2">
                <div className="flex items-start gap-3">
                  <span className={`mt-0.5 w-14 shrink-0 rounded px-1.5 py-0.5 text-center text-[11px] font-semibold ${
                    p.type === "IN" ? "bg-emerald-100 text-emerald-800" : p.type === "OUT" ? "bg-gray-200 text-gray-700" : "bg-indigo-100 text-indigo-800"
                  }`}>{p.type}</span>
                  <div className="text-sm">
                    <p className="font-medium text-gray-900">{istTime(p.at)}
                      {p.centre && <span className="font-normal text-gray-500"> · {p.centre.name}{p.distanceM != null ? ` (${fmtDistance(p.distanceM)})` : ""}</span>}
                    </p>
                    {(p.placeName || p.placeAddress) && (
                      <p className="mt-0.5 break-words text-xs text-gray-700">
                        {p.placeName && <span className="font-medium">{p.placeName}</span>}
                        {p.placeName && p.placeAddress && <span className="text-gray-400"> · </span>}
                        {p.placeAddress && <span className="text-gray-600">{p.placeAddress}</span>}
                      </p>
                    )}
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-gray-500">
                      {p.latitude != null && p.longitude != null && (
                        <a href={`https://www.google.com/maps?q=${p.latitude},${p.longitude}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[#2C3E7C] hover:underline">
                          <MapPin size={12} /> Map
                        </a>
                      )}
                      {p.offSite && <span className="text-amber-700">Off-site</span>}
                      {p.flags.includes("PICKED_PLACE") && <span className="text-amber-700">Picked place</span>}
                      {p.source === "MANUAL" && (
                        <span>Manual{p.createdBy ? ` by ${p.createdBy.firstName} ${p.createdBy.lastName}` : ""}{p.note ? `: ${p.note}` : ""}</span>
                      )}
                    </div>
                  </div>
                </div>
                {canDelete && (
                  <button
                    onClick={() => { if (confirm("Remove this punch? This is recorded in the deletion log.")) del.mutate(p.id); }}
                    className="rounded p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600" aria-label="Remove punch"
                  ><Trash2 size={14} /></button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function EmployeeSettingsCard({ employeeId, settings }: { employeeId: string; settings: EmployeeAttendance["settings"] }) {
  const qc = useQueryClient();
  const [mode, setMode] = useState<string>(settings.mode ?? "");
  const [inTime, setIn] = useState(settings.inTime ?? "");
  const [outTime, setOut] = useState(settings.outTime ?? "");

  const save = useMutation({
    mutationFn: () => api.patch(`/api/v1/attendance/employee/${employeeId}/settings`, {
      mode: mode || null, inTime: inTime || null, outTime: outTime || null,
    }),
    onSuccess: () => { toast.success("Attendance settings saved"); qc.invalidateQueries({ queryKey: ["attendance"] }); qc.invalidateQueries({ queryKey: ["attendance-team"] }); },
    onError: (e: any) => toast.error(e?.response?.data?.error ?? "Could not save"),
  });

  return (
    <div className="rounded-lg border border-gray-200 bg-white p-4">
      <h4 className="text-sm font-semibold text-gray-900">Attendance rules</h4>
      <p className="mt-0.5 text-xs text-gray-500">Currently: {MODE_LABEL[settings.effectiveMode]}</p>
      <div className="mt-3 space-y-3">
        <label className="block text-xs font-medium text-gray-600">Mode
          <SelectField
            className="mt-1"
            value={mode}
            onChange={setMode}
            placeholder={`Automatic (${settings.mode ? "detect" : MODE_LABEL[settings.effectiveMode].split(":")[0]})`}
            options={[
              { value: "FACULTY", label: "Faculty: first/last class from the schedule" },
              { value: "FIXED_HOURS", label: "Fixed hours: centre defaults or the times below" },
              { value: "REMOTE", label: "Work from home: punch every 2 hours" },
            ]}
          />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-xs font-medium text-gray-600">In time
            <input type="time" value={inTime} onChange={(e) => setIn(e.target.value)} className={`${FIELD} mt-1`} />
          </label>
          <label className="block text-xs font-medium text-gray-600">Out time
            <input type="time" value={outTime} onChange={(e) => setOut(e.target.value)} className={`${FIELD} mt-1`} />
          </label>
        </div>
        <p className="text-xs text-gray-400">Leave the times blank to use the centre&apos;s default hours. They only apply to fixed-hours staff.</p>
        <button onClick={() => save.mutate()} disabled={save.isPending}
          className="w-full rounded-md px-4 py-2 text-sm font-medium text-white disabled:opacity-60 sm:w-auto" style={{ backgroundColor: "#2C3E7C" }}>
          {save.isPending ? "Saving…" : "Save"}
        </button>
      </div>
    </div>
  );
}

function ManualPunchCard({ employeeId, defaultDate }: { employeeId: string; defaultDate: string }) {
  const qc = useQueryClient();
  const [type, setType] = useState("IN");
  const [date, setDate] = useState(defaultDate);
  const [time, setTime] = useState("");
  const [note, setNote] = useState("");

  const add = useMutation({
    mutationFn: () => api.post(`/api/v1/attendance/employee/${employeeId}/punches`, {
      type, at: `${date}T${time}:00+05:30`, note,
    }),
    onSuccess: () => {
      toast.success("Punch added");
      setTime(""); setNote("");
      qc.invalidateQueries({ queryKey: ["attendance"] });
      qc.invalidateQueries({ queryKey: ["attendance-team"] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error ?? "Could not add punch"),
  });

  return (
    <div className="rounded-lg border border-gray-200 bg-white p-4">
      <h4 className="text-sm font-semibold text-gray-900">Add a punch manually</h4>
      <p className="mt-0.5 text-xs text-gray-500">For corrections, e.g. the employee&apos;s phone was dead. Marked as manual, with your name.</p>
      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <SelectField value={type} onChange={setType} options={[{ value: "IN", label: "IN" }, { value: "OUT", label: "OUT" }, { value: "PUNCH", label: "PUNCH" }]} />
        <input type="date" value={date} max={todayIST()} onChange={(e) => setDate(e.target.value)} className={FIELD} />
        <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className={`${FIELD} col-span-2 sm:col-span-1`} />
      </div>
      <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Reason (required)" className={`${FIELD} mt-3`} />
      <button onClick={() => add.mutate()} disabled={add.isPending || !time || note.trim().length < 3}
        className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-md px-4 py-2 text-sm font-medium text-white disabled:opacity-50 sm:w-auto" style={{ backgroundColor: "#2C3E7C" }}>
        <Plus size={16} /> {add.isPending ? "Adding…" : "Add punch"}
      </button>
    </div>
  );
}

// ─── Team daily analytics ─────────────────────────────────────────────────────

type TeamRow = {
  employee: { id: string; firstName: string; lastName: string; employeeCode: string; department: { name: string } | null; designation: { title: string } | null };
  day: DayResult | null;
  centreName: string | null;
  inPlace: Place | null;
  outPlace: Place | null;
};

export function TeamAttendance({ authority }: { authority: AttendanceAuthority }) {
  const [view, setView] = useState<"daily" | "register" | "centres" | "failures">("daily");
  return (
    <div className="space-y-4">
      {authority.canViewAll && (
        <div className="flex gap-1 overflow-x-auto rounded-lg border border-gray-200 bg-white p-1 sm:inline-flex">
          {([["daily", "Daily"], ["register", "Monthly register"], ["centres", "Centres & hours"], ["failures", "Failed attempts"]] as const)
            .filter(([id]) => id !== "centres" || authority.canManage)
            .map(([id, label]) => (
              <button key={id} onClick={() => setView(id)}
                className={`whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium ${view === id ? "bg-[#2C3E7C] text-white" : "text-gray-600 hover:bg-gray-50"}`}>
                {label}
              </button>
            ))}
        </div>
      )}
      {view === "daily" && <DailyTeam />}
      {view === "register" && authority.canViewAll && <AttendanceRegister />}
      {view === "centres" && <CentreSettings />}
      {view === "failures" && <FailureLog />}
    </div>
  );
}

function DailyTeam() {
  const today = todayIST();
  const [date, setDate] = useState(today);
  const [filter, setFilter] = useState<DayStatus | "ALL">("ALL");
  const [q, setQ] = useState("");

  const { data, isLoading } = useQuery<{ rows: TeamRow[]; summary: Partial<Record<DayStatus, number>> }>({
    queryKey: ["attendance-team", date],
    queryFn: () => api.get("/api/v1/attendance/team", { params: { date } }).then((r) => r.data.data),
    refetchInterval: date === today ? 60_000 : false,
  });

  const rows = (data?.rows ?? []).filter((r) =>
    (filter === "ALL" || r.day?.status === filter) &&
    (!q || `${r.employee.firstName} ${r.employee.lastName} ${r.employee.employeeCode}`.toLowerCase().includes(q.toLowerCase())),
  );

  return (
    <div className="rounded-lg border border-gray-200 bg-white">
      <div className="flex flex-col gap-3 border-b border-gray-100 p-4 md:flex-row md:items-center md:justify-between">
        <div className="flex items-center gap-2">
          <button onClick={() => setDate(shiftDay(date, -1))} className="rounded-md border border-gray-200 p-1.5 hover:bg-gray-50" aria-label="Previous day"><ChevronLeft size={16} /></button>
          <input type="date" value={date} max={today} onChange={(e) => e.target.value && setDate(e.target.value)} className={`${FIELD} w-auto`} />
          <button onClick={() => setDate(shiftDay(date, 1))} disabled={date >= today} className="rounded-md border border-gray-200 p-1.5 hover:bg-gray-50 disabled:opacity-40" aria-label="Next day"><ChevronRight size={16} /></button>
        </div>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or code" className={`${FIELD} md:w-64`} />
      </div>

      <div className="flex flex-wrap gap-2 px-4 pt-3">
        <button onClick={() => setFilter("ALL")} className={`rounded-full border px-2.5 py-1 text-xs font-medium ${filter === "ALL" ? "border-[#2C3E7C] bg-[#2C3E7C] text-white" : "border-gray-200 text-gray-600"}`}>
          All: {data?.rows.length ?? 0}
        </button>
        {(["ON_TIME", "LATE", "NO_BASIS", "ABSENT", "ON_LEAVE", "HOLIDAY", "WEEKLY_OFF"] as DayStatus[])
          .filter((s) => (data?.summary[s] ?? 0) > 0 || s === "ON_TIME" || s === "LATE")
          .map((s) => (
            <button key={s} onClick={() => setFilter(filter === s ? "ALL" : s)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${STATUS_META[s].pill} ${filter === s ? "ring-2 ring-[#2C3E7C] ring-offset-1" : ""}`}>
              <span className={`h-2 w-2 rounded-full ${STATUS_META[s].dot}`} />
              {STATUS_META[s].label}: {data?.summary[s] ?? 0}
            </button>
          ))}
      </div>

      {isLoading ? (
        <div className="py-16 text-center text-sm text-gray-400">Loading…</div>
      ) : rows.length === 0 ? (
        <div className="py-16 text-center text-sm text-gray-400">Nobody matches.</div>
      ) : (
        <>
          {/* Phones: cards */}
          <ul className="divide-y divide-gray-100 md:hidden">
            {rows.map((r) => (
              <li key={r.employee.id} className="p-4">
                <div className="flex items-start justify-between gap-2">
                  <Link href={`/dashboard/employees/${r.employee.id}?tab=attendance`} className="font-medium text-gray-900 hover:underline">
                    {r.employee.firstName} {r.employee.lastName}
                  </Link>
                  {r.day && <span className={`shrink-0 rounded-full border px-2 py-0.5 text-xs font-medium ${STATUS_META[r.day.status].pill}`}>{STATUS_META[r.day.status].label}</span>}
                </div>
                <p className="text-xs text-gray-500">{r.employee.employeeCode}{r.employee.department ? ` · ${r.employee.department.name}` : ""}</p>
                {r.day?.inAt && (
                  <p className="mt-1 text-sm text-gray-700">
                    <Clock size={12} className="mr-1 inline" />{istTime(r.day.inAt)} – {istTime(r.day.outAt)}
                    {loggedHours(r.day, date === today) && <span className="font-medium text-gray-900"> · <HoursCell h={loggedHours(r.day, date === today)} /></span>}
                    {r.centreName && <span className="text-gray-500"> · {r.centreName}</span>}
                  </p>
                )}
                {(r.inPlace || r.outPlace) && (
                  <p className="break-words text-xs text-gray-500">
                    <MapPin size={11} className="mr-1 inline" />
                    {shortPlace(r.inPlace) ?? "—"}
                    {r.outPlace && shortPlace(r.outPlace) !== shortPlace(r.inPlace) ? ` → ${shortPlace(r.outPlace)}` : ""}
                  </p>
                )}
                {r.day && <p className="text-xs text-gray-500">{verdict(r.day)}</p>}
                {r.day && <div className="mt-1"><FlagChips flags={r.day.flags} /></div>}
              </li>
            ))}
          </ul>

          {/* Desktop: table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[58rem] text-sm">
              <thead>
                <tr className="border-b border-gray-100 text-left text-xs uppercase text-gray-500">
                  <th className="px-4 py-2 font-medium">Employee</th>
                  <th className="px-4 py-2 font-medium">Status</th>
                  <th className="px-4 py-2 font-medium">In</th>
                  <th className="px-4 py-2 font-medium">Out</th>
                  <th className="px-4 py-2 font-medium">Hours</th>
                  <th className="px-4 py-2 font-medium">Expected</th>
                  <th className="px-4 py-2 font-medium">Centre</th>
                  <th className="px-4 py-2 font-medium">Flags</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {rows.map((r) => (
                  <tr key={r.employee.id} className="hover:bg-gray-50">
                    <td className="px-4 py-2.5">
                      <Link href={`/dashboard/employees/${r.employee.id}?tab=attendance`} className="font-medium text-gray-900 hover:underline">
                        {r.employee.firstName} {r.employee.lastName}
                      </Link>
                      <p className="text-xs text-gray-500">{r.employee.employeeCode}{r.employee.department ? ` · ${r.employee.department.name}` : ""}</p>
                    </td>
                    <td className="px-4 py-2.5">
                      {r.day && <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium ${STATUS_META[r.day.status].pill}`}>
                        <span className={`h-2 w-2 rounded-full ${STATUS_META[r.day.status].dot}`} />{STATUS_META[r.day.status].label}
                      </span>}
                    </td>
                    <td className={`px-4 py-2.5 ${r.day?.lateMinutes ? "font-medium text-red-700" : "text-gray-700"}`}>
                      {istTime(r.day?.inAt ?? null)}{r.day?.lateMinutes ? ` (+${r.day.lateMinutes}m)` : ""}
                      {r.inPlace && <p className="max-w-[14rem] truncate text-xs font-normal text-gray-500" title={[r.inPlace.name, r.inPlace.address].filter(Boolean).join(" · ")}>{shortPlace(r.inPlace)}</p>}
                    </td>
                    <td className={`px-4 py-2.5 ${r.day?.earlyMinutes ? "font-medium text-red-700" : "text-gray-700"}`}>
                      {istTime(r.day?.outAt ?? null)}{r.day?.earlyMinutes ? ` (−${r.day.earlyMinutes}m)` : ""}
                      {r.outPlace && <p className="max-w-[14rem] truncate text-xs font-normal text-gray-500" title={[r.outPlace.name, r.outPlace.address].filter(Boolean).join(" · ")}>{shortPlace(r.outPlace)}</p>}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 font-medium text-gray-900">
                      <HoursCell h={loggedHours(r.day, date === today)} />
                    </td>
                    <td className="px-4 py-2.5 text-gray-500">
                      {r.day?.mode === "REMOTE"
                        ? (r.day.maxGapMinutes != null ? `WFH · max gap ${r.day.maxGapMinutes}m` : "WFH")
                        : r.day?.expectedStart ? `${r.day.expectedStart}–${r.day.expectedEnd}` : "—"}
                    </td>
                    <td className="px-4 py-2.5 text-gray-500">{r.centreName ?? "—"}</td>
                    <td className="px-4 py-2.5">{r.day && <FlagChips flags={r.day.flags} />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

// ─── Monthly register (Employees → Attendance) ────────────────────────────────

type RegisterDay = Pick<DayResult, "status" | "inAt" | "outAt" | "lateMinutes" | "earlyMinutes" | "flags">;
type RegisterRow = {
  employee: TeamRow["employee"];
  days: RegisterDay[];
};

/** Two-letter cell codes; the colours come from STATUS_META so the register matches the calendar. */
const REGISTER_CODE: Record<DayStatus, string> = {
  ON_TIME: "P", LATE: "LT", NO_BASIS: "P", ABSENT: "A", ON_LEAVE: "LV", HOLIDAY: "H", WEEKLY_OFF: "WO", UPCOMING: "",
};

/** Header and body share one grid so the pinned totals line up column for column. */
const TOTALS_GRID = "grid w-[17rem] grid-cols-[3rem_3rem_3rem_3rem_5rem] text-right";

function minutesWorked(d: RegisterDay) {
  if (!d.inAt || !d.outAt) return 0;
  return Math.max(0, Math.round((new Date(d.outAt).getTime() - new Date(d.inAt).getTime()) / 60_000));
}

function fmtMinutes(mins: number) {
  return mins ? `${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, "0")}m` : "—";
}

function registerTotals(days: RegisterDay[]) {
  const t = { present: 0, late: 0, absent: 0, leave: 0, minutes: 0 };
  for (const d of days) {
    if (d.status === "ON_TIME" || d.status === "LATE" || d.status === "NO_BASIS") t.present++;
    if (d.status === "LATE") t.late++;
    if (d.status === "ABSENT") t.absent++;
    if (d.status === "ON_LEAVE") t.leave++;
    t.minutes += minutesWorked(d); // completed days only: a day with no OUT has no end
  }
  return t;
}

function cellTitle(date: string, d: RegisterDay) {
  const parts = [fmtDay(date), STATUS_META[d.status].label];
  if (d.inAt) parts.push(`${istTime(d.inAt)} – ${istTime(d.outAt)}`);
  if (d.lateMinutes) parts.push(`late ${d.lateMinutes}m`);
  if (d.earlyMinutes) parts.push(`left ${d.earlyMinutes}m early`);
  if (d.flags.length) parts.push(d.flags.map((f) => FLAG_LABEL[f] ?? f).join(", "));
  return parts.join(" · ");
}

function csvCell(v: string | number) {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * Everyone on staff × every day of one month, with per-person totals. Whole-organisation
 * view: needs EMP_ATTENDANCE view (the API enforces it). Cells are plain spans rather than
 * links: ~6,000 <Link>s would set off a prefetch storm, so only the name opens the profile.
 */
export function AttendanceRegister() {
  const today = todayIST();
  const [ym, setYm] = useState(today.slice(0, 7));
  const [q, setQ] = useState("");
  const [dept, setDept] = useState("");

  const [y, m] = ym.split("-").map(Number);
  const { data, isLoading, error } = useQuery<{ from: string; to: string; rows: RegisterRow[] }>({
    queryKey: ["attendance-register", ym],
    queryFn: () => api.get("/api/v1/attendance/register", { params: { month: ym } }).then((r) => r.data.data),
    refetchInterval: ym === today.slice(0, 7) ? 5 * 60_000 : false,
  });

  const dates = useMemo(() => (data ? eachDate(data.from, data.to) : []), [data]);
  const departments = useMemo(
    () => [...new Set((data?.rows ?? []).map((r) => r.employee.department?.name).filter(Boolean) as string[])].sort(),
    [data],
  );
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (data?.rows ?? [])
      .filter((r) => !dept || r.employee.department?.name === dept)
      .filter((r) => !needle || `${r.employee.firstName} ${r.employee.lastName} ${r.employee.employeeCode}`.toLowerCase().includes(needle))
      .map((r) => ({ ...r, totals: registerTotals(r.days) }));
  }, [data, q, dept]);

  const overall = useMemo(() => rows.reduce(
    (a, r) => ({ present: a.present + r.totals.present, late: a.late + r.totals.late, absent: a.absent + r.totals.absent, leave: a.leave + r.totals.leave }),
    { present: 0, late: 0, absent: 0, leave: 0 },
  ), [rows]);

  function move(n: number) {
    setYm(new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7));
  }

  function exportCsv() {
    const header = ["Employee", "Code", "Department", ...dates.map((d) => d.slice(8)), "Present", "Late", "Absent", "Leave", "Hours"];
    const lines = rows.map((r) => [
      `${r.employee.firstName} ${r.employee.lastName}`, r.employee.employeeCode, r.employee.department?.name ?? "",
      ...r.days.map((d) => {
        const code = REGISTER_CODE[d.status];
        return d.inAt ? `${code} ${istTime(d.inAt)}-${istTime(d.outAt)}` : code;
      }),
      r.totals.present, r.totals.late, r.totals.absent, r.totals.leave, fmtMinutes(r.totals.minutes).replace("—", ""),
    ]);
    const csv = [header, ...lines].map((l) => l.map(csvCell).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `attendance-${ym}${dept ? `-${dept.replace(/\W+/g, "-")}` : ""}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  if ((error as any)?.response?.status === 403) {
    return <p className="rounded-lg border border-gray-200 bg-white p-6 text-sm text-gray-500">The monthly register needs view access on Attendance.</p>;
  }

  return (
    <div className="rounded-lg border border-gray-200 bg-white">
      <div className="flex flex-col gap-3 border-b border-gray-100 p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-2">
          <button onClick={() => move(-1)} className="rounded-md border border-gray-200 p-1.5 hover:bg-gray-50" aria-label="Previous month"><ChevronLeft size={16} /></button>
          <h3 className="min-w-[9rem] text-center text-sm font-semibold text-gray-900">{MONTHS[m - 1]} {y}</h3>
          <button onClick={() => move(1)} disabled={ym >= today.slice(0, 7)} className="rounded-md border border-gray-200 p-1.5 hover:bg-gray-50 disabled:opacity-40" aria-label="Next month"><ChevronRight size={16} /></button>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <SelectField value={dept} onChange={setDept} placeholder="All departments"
            options={departments.map((d) => ({ value: d, label: d }))} className="sm:w-52" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or code" className={`${FIELD} sm:w-56`} />
          <button onClick={exportCsv} disabled={!rows.length}
            className="inline-flex items-center justify-center gap-2 rounded-md border border-gray-200 px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-40">
            <Download size={15} /> CSV
          </button>
        </div>
      </div>

      {/* Legend + headline totals */}
      <div className="flex flex-col gap-2 px-4 pt-3 md:flex-row md:items-center md:justify-between">
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-gray-500">
          {(["ON_TIME", "LATE", "NO_BASIS", "ABSENT", "ON_LEAVE", "HOLIDAY", "WEEKLY_OFF"] as DayStatus[]).map((s) => (
            <span key={s} className="inline-flex items-center gap-1">
              <span className={`inline-flex h-4 min-w-[1.25rem] items-center justify-center rounded border px-0.5 text-[9px] font-semibold ${STATUS_META[s].cell}`}>{REGISTER_CODE[s]}</span>
              {STATUS_META[s].label}
            </span>
          ))}
        </div>
        <p className="text-xs text-gray-500">
          {rows.length} people · {overall.present} present-days · {overall.late} late · {overall.absent} no-punch · {overall.leave} on leave
        </p>
      </div>

      {isLoading ? (
        <div className="py-16 text-center text-sm text-gray-400">Loading…</div>
      ) : rows.length === 0 ? (
        <div className="py-16 text-center text-sm text-gray-400">Nobody matches.</div>
      ) : (
        <>
          {/* Phones: one card per person, the month as a strip of squares */}
          <ul className="mt-3 divide-y divide-gray-100 md:hidden">
            {rows.map((r) => (
              <li key={r.employee.id} className="p-4">
                <Link href={`/dashboard/employees/${r.employee.id}?tab=attendance`} className="font-medium text-gray-900 hover:underline">
                  {r.employee.firstName} {r.employee.lastName}
                </Link>
                <p className="text-xs text-gray-500">{r.employee.employeeCode}{r.employee.department ? ` · ${r.employee.department.name}` : ""}</p>
                <p className="mt-1 text-xs text-gray-700">
                  <span className="font-medium">{r.totals.present}</span> present · <span className={r.totals.late ? "font-medium text-red-700" : ""}>{r.totals.late} late</span> · {r.totals.absent} no punch · {r.totals.leave} leave · {fmtMinutes(r.totals.minutes)}
                </p>
                <div className="mt-2 flex flex-wrap gap-0.5">
                  {r.days.map((d, i) => (
                    <span key={dates[i]} title={cellTitle(dates[i], d)} className={`h-3.5 w-3.5 rounded-sm border ${STATUS_META[d.status].cell}`} />
                  ))}
                </div>
              </li>
            ))}
          </ul>

          {/* Desktop: the register grid, name column pinned */}
          <div className="mt-3 hidden max-h-[70vh] overflow-auto md:block">
            <table className="border-separate border-spacing-0 text-xs">
              <thead className="sticky top-0 z-20 bg-white">
                <tr className="text-gray-500">
                  <th className="sticky left-0 z-30 min-w-[13rem] border-b border-gray-100 bg-white px-4 py-2 text-left font-medium uppercase">Employee</th>
                  {dates.map((d) => {
                    const wd = new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", weekday: "narrow" });
                    return (
                      <th key={d} className={`border-b border-gray-100 px-0.5 py-1 text-center font-medium ${d === today ? "text-[#2C3E7C]" : ""}`}>
                        <div className="text-[10px] font-normal">{wd}</div>
                        <div className={d === today ? "rounded bg-[#2C3E7C] text-white" : ""}>{Number(d.slice(8))}</div>
                      </th>
                    );
                  })}
                  <th className="sticky right-0 z-30 border-b border-l border-gray-200 bg-white px-3 py-2 font-medium uppercase">
                    <div className={TOTALS_GRID}>
                      <span>Pres.</span><span>Late</span><span title="No punch">Abs.</span><span>Leave</span><span>Hours</span>
                    </div>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.employee.id} className="group">
                    <td className="sticky left-0 z-10 border-b border-gray-50 bg-white px-4 py-1.5 group-hover:bg-gray-50">
                      <Link href={`/dashboard/employees/${r.employee.id}?tab=attendance`} prefetch={false} className="block max-w-[13rem] truncate text-sm font-medium text-gray-900 hover:underline">
                        {r.employee.firstName} {r.employee.lastName}
                      </Link>
                      <p className="max-w-[13rem] truncate text-[11px] text-gray-500">{r.employee.employeeCode}{r.employee.department ? ` · ${r.employee.department.name}` : ""}</p>
                    </td>
                    {r.days.map((d, i) => (
                      <td key={dates[i]} className="border-b border-gray-50 px-0.5 py-1.5 group-hover:bg-gray-50">
                        <span title={cellTitle(dates[i], d)}
                          className={`flex h-6 w-7 items-center justify-center rounded border text-[10px] font-semibold ${STATUS_META[d.status].cell}`}>
                          {REGISTER_CODE[d.status]}
                        </span>
                      </td>
                    ))}
                    <td className="sticky right-0 z-10 border-b border-l border-gray-100 border-l-gray-200 bg-white px-3 py-1.5 text-sm group-hover:bg-gray-50">
                      <div className={TOTALS_GRID}>
                        <span className="font-medium text-gray-900">{r.totals.present}</span>
                        <span className={r.totals.late ? "font-medium text-red-700" : "text-gray-500"}>{r.totals.late}</span>
                        <span className="text-gray-500">{r.totals.absent}</span>
                        <span className="text-gray-500">{r.totals.leave}</span>
                        <span className="whitespace-nowrap text-gray-700">{fmtMinutes(r.totals.minutes)}</span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="px-4 py-3 text-[11px] text-gray-400">Hours count only days with both an IN and an OUT. Hover a cell for punch times.</p>
        </>
      )}
    </div>
  );
}

function eachDate(from: string, to: string) {
  const out: string[] = [];
  for (let d = from; d <= to; d = shiftDay(d, 1)) out.push(d);
  return out;
}

// ─── Centres: geofence + default hours ────────────────────────────────────────

type CentreRow = {
  id: string; name: string; latitude: number | null; longitude: number | null; geofenceRadiusM: number;
  defaultInTime: string | null; defaultOutTime: string | null; city: { name: string } | null;
};

function CentreSettings() {
  const { data = [], isLoading } = useQuery<CentreRow[]>({
    queryKey: ["attendance-centres"],
    queryFn: () => api.get("/api/v1/attendance/centres").then((r) => r.data.data),
  });
  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-gray-200 bg-white p-4 text-sm text-gray-600">
        <p>
          Each centre needs its coordinates for the location check. In Google Maps, right-click the building and click the
          numbers at the top to copy them, then paste them here. Default hours apply to non-teaching staff who don&apos;t have their own.
        </p>
      </div>
      {isLoading ? <div className="py-10 text-center text-sm text-gray-400">Loading…</div>
        : data.length === 0 ? <div className="rounded-lg border border-gray-200 bg-white py-10 text-center text-sm text-gray-400">No active centres. Add them under Academics → Settings.</div>
        : <div className="grid gap-3 lg:grid-cols-2">{data.map((c) => <CentreCard key={c.id} centre={c} />)}</div>}
    </div>
  );
}

function CentreCard({ centre }: { centre: CentreRow }) {
  const qc = useQueryClient();
  const [coords, setCoords] = useState(centre.latitude != null ? `${centre.latitude}, ${centre.longitude}` : "");
  const [radius, setRadius] = useState(String(centre.geofenceRadiusM));
  const [inT, setIn] = useState(centre.defaultInTime ?? "");
  const [outT, setOut] = useState(centre.defaultOutTime ?? "");

  const save = useMutation({
    mutationFn: () => {
      let latitude: number | null = null, longitude: number | null = null;
      if (coords.trim()) {
        const parts = coords.split(/[,\s]+/).filter(Boolean).map(Number);
        if (parts.length !== 2 || parts.some((n) => !Number.isFinite(n))) throw new Error("Coordinates should look like 12.9116, 77.6474");
        [latitude, longitude] = parts;
      }
      return api.patch(`/api/v1/attendance/centres/${centre.id}`, {
        latitude, longitude, geofenceRadiusM: Number(radius) || 200,
        defaultInTime: inT || null, defaultOutTime: outT || null,
      });
    },
    onSuccess: () => { toast.success(`${centre.name} saved`); qc.invalidateQueries({ queryKey: ["attendance-centres"] }); qc.invalidateQueries({ queryKey: ["attendance-team"] }); },
    onError: (e: any) => toast.error(e?.response?.data?.error ?? e?.message ?? "Could not save"),
  });

  return (
    <div className="rounded-lg border border-gray-200 bg-white p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h4 className="text-sm font-semibold text-gray-900">{centre.name}</h4>
          <p className="text-xs text-gray-500">{centre.city?.name ?? "No city set: faculty here are judged on all their classes that day"}</p>
        </div>
        {centre.latitude == null
          ? <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs text-amber-700"><AlertTriangle size={12} /> No location</span>
          : <a href={`https://www.google.com/maps?q=${centre.latitude},${centre.longitude}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-[#2C3E7C] hover:underline"><MapPinned size={12} /> View</a>}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <label className="col-span-2 block text-xs font-medium text-gray-600">Coordinates (lat, lng)
          <input value={coords} onChange={(e) => setCoords(e.target.value)} placeholder="12.9116, 77.6474" className={`${FIELD} mt-1`} />
        </label>
        <label className="col-span-2 block text-xs font-medium text-gray-600 sm:col-span-1">Geofence radius (m)
          <input type="number" min={25} max={5000} value={radius} onChange={(e) => setRadius(e.target.value)} className={`${FIELD} mt-1`} />
        </label>
        <div className="col-span-2 grid grid-cols-2 gap-3 sm:col-span-1">
          <label className="block text-xs font-medium text-gray-600">Default in
            <input type="time" value={inT} onChange={(e) => setIn(e.target.value)} className={`${FIELD} mt-1`} />
          </label>
          <label className="block text-xs font-medium text-gray-600">Default out
            <input type="time" value={outT} onChange={(e) => setOut(e.target.value)} className={`${FIELD} mt-1`} />
          </label>
        </div>
      </div>
      <button onClick={() => save.mutate()} disabled={save.isPending}
        className="mt-3 w-full rounded-md px-4 py-2 text-sm font-medium text-white disabled:opacity-60 sm:w-auto" style={{ backgroundColor: "#2C3E7C" }}>
        {save.isPending ? "Saving…" : "Save"}
      </button>
    </div>
  );
}

// ─── Failed attempts ──────────────────────────────────────────────────────────

const REASON_LABEL: Record<string, string> = {
  UNKNOWN_NUMBER: "Number not linked to any employee",
  NO_LOCATION: "Didn't share a location (twice)",
  FORWARDED: "Forwarded location (twice)",
  TIMED_OUT: "Location not shared within 15 min",
  SEND_FAILED: "CADB's WhatsApp reply couldn't be sent",
  ERROR: "Server error while recording",
};

function FailureLog() {
  const today = todayIST();
  const [from, setFrom] = useState(shiftDay(today, -6));
  const [to, setTo] = useState(today);
  const { data = [], isLoading } = useQuery<any[]>({
    queryKey: ["attendance-failures", from, to],
    queryFn: () => api.get("/api/v1/attendance/failures", { params: { from, to } }).then((r) => r.data.data),
  });

  return (
    <div className="rounded-lg border border-gray-200 bg-white">
      <div className="flex flex-wrap items-center gap-2 border-b border-gray-100 p-4">
        <input type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} className={`${FIELD} w-auto`} />
        <span className="text-sm text-gray-400">to</span>
        <input type="date" value={to} min={from} max={today} onChange={(e) => e.target.value && setTo(e.target.value)} className={`${FIELD} w-auto`} />
      </div>
      {isLoading ? <div className="py-10 text-center text-sm text-gray-400">Loading…</div>
        : data.length === 0 ? <div className="py-10 text-center text-sm text-gray-400">No failed attempts in this period.</div>
        : (
          <ul className="divide-y divide-gray-100">
            {data.map((f) => (
              <li key={f.id} className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-medium text-gray-900">
                    {f.employee ? `${f.employee.firstName} ${f.employee.lastName}` : f.phone}
                    {f.action && <span className="ml-2 rounded bg-gray-100 px-1.5 py-0.5 text-[11px] font-semibold text-gray-600">{f.action}</span>}
                  </p>
                  <p className="text-xs text-gray-500">{REASON_LABEL[f.reason] ?? f.reason}{f.employee ? ` · ${f.phone}` : ""}</p>
                </div>
                <span className="text-xs text-gray-400">
                  {new Date(f.createdAt).toLocaleString("en-GB", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                </span>
              </li>
            ))}
          </ul>
        )}
    </div>
  );
}
