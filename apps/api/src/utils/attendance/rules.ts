import { prisma, type AttendanceMode, type AttendancePunch } from "@cadb/db";
import { IN_FORCE_LEAVE_STATUSES } from "../leave.js";

/**
 * Staff attendance: how a day is judged.
 *
 *   FACULTY      first class start / last class end at the centre they checked in
 *                at (Schedule rows for that centre's city). No class → no late mark.
 *   FIXED_HOURS  the employee's own in/out override, else the centre's defaults.
 *   REMOTE       work from home: a punch at least every 2 hours from IN to OUT.
 *
 * No grace: 09:30:59 against a 09:30 start is on time, 09:31 is late (whole minutes).
 * Status is computed on read, never stored, so editing the schedule afterwards
 * re-judges the day rather than leaving a stale verdict behind.
 *
 * All times are IST. India has no daylight saving, so a fixed +05:30 is exact.
 */

export const IST_OFFSET_MIN = 330;
export const REMOTE_PUNCH_INTERVAL_MIN = 120;

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
export const isHHMM = (s: unknown): s is string => typeof s === "string" && HHMM.test(s);

/** "2026-11-28" for the IST calendar day containing `d`. */
export function istDay(d: Date): string {
  return new Date(d.getTime() + IST_OFFSET_MIN * 60_000).toISOString().slice(0, 10);
}

/** The value Prisma stores in a `@db.Date` column for an IST day string. */
export function dayToDate(ymd: string): Date {
  return new Date(`${ymd}T00:00:00.000Z`);
}

/** The instant of "HH:MM" IST on `ymd`. */
export function istInstant(ymd: string, hhmm: string): Date {
  const [y, m, d] = ymd.split("-").map(Number);
  const [h, mi] = hhmm.split(":").map(Number);
  return new Date(Date.UTC(y, m - 1, d, h, mi) - IST_OFFSET_MIN * 60_000);
}

/** "09:42" IST. */
export function istTime(d: Date): string {
  return new Date(d.getTime() + IST_OFFSET_MIN * 60_000).toISOString().slice(11, 16);
}

/**
 * Calendar day of a leave / holiday boundary. Those columns are plain DateTimes
 * written as UTC midnight by some paths and IST midnight (18:30Z the day before)
 * by others; shifting by 12h lands both on the intended day.
 */
export function boundaryDay(d: Date): string {
  return new Date(d.getTime() + 12 * 3_600_000).toISOString().slice(0, 10);
}

export function eachDay(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = dayToDate(from).getTime(); t <= dayToDate(to).getTime(); t += 86_400_000) {
    out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}

/** Whole minutes from b to a, flooring both to the minute first (the no-grace rule). */
function minutesAfter(a: Date, b: Date): number {
  return Math.floor(a.getTime() / 60_000) - Math.floor(b.getTime() / 60_000);
}

/** Great-circle distance in metres. */
export function haversineM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6_371_000;
  const rad = (x: number) => (x * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(a)));
}

export type CentreGeo = {
  id: string; name: string; cityId: string | null;
  latitude: number | null; longitude: number | null; geofenceRadiusM: number;
  defaultInTime: string | null; defaultOutTime: string | null;
};

/** Nearest centre that has coordinates, or null if none are configured. */
export function nearestCentre(centres: CentreGeo[], lat: number, lng: number) {
  let best: { centre: CentreGeo; distanceM: number } | null = null;
  for (const c of centres) {
    if (c.latitude == null || c.longitude == null) continue;
    const distanceM = haversineM(lat, lng, c.latitude, c.longitude);
    if (!best || distanceM < best.distanceM) best = { centre: c, distanceM };
  }
  return best;
}

// ─── Mode ────────────────────────────────────────────────────────────────────

export type ModeInputs = {
  attendanceMode: AttendanceMode | null;
  workLocation: string | null;
  teaches: boolean;
  designation?: { title: string } | null;
};

/** Designations that mean "teaches", even before any class is on the schedule. */
const FACULTY_TITLE = /faculty|teacher|lecturer|professor|tutor/i;

/**
 * Automatic mode, unless HR has set one. A faculty member with no classes yet must
 * still be FACULTY (no class → no late mark), so the designation counts, not
 * only the schedule.
 */
export function effectiveMode(e: ModeInputs): AttendanceMode {
  if (e.attendanceMode) return e.attendanceMode;
  if (e.teaches || (e.designation && FACULTY_TITLE.test(e.designation.title))) return "FACULTY";
  if (e.workLocation && /remote|wfh|work from home/i.test(e.workLocation)) return "REMOTE";
  return "FIXED_HOURS";
}

/** Which of `employeeIds` have ever been the faculty on a scheduled class. */
export async function teachingSet(employeeIds: string[]): Promise<Set<string>> {
  if (employeeIds.length === 0) return new Set();
  const rows = await prisma.schedule.groupBy({
    by: ["employeeId"],
    where: { employeeId: { in: employeeIds } },
  });
  return new Set(rows.map((r) => r.employeeId!).filter(Boolean));
}

// ─── Day evaluation (pure) ───────────────────────────────────────────────────

export type DayStatus =
  | "ON_TIME"   // green
  | "LATE"      // red: late arrival, early departure, or (remote) a missed 2-hour punch
  | "NO_BASIS"  // punched, but nothing to judge against (faculty with no class, no hours set)
  | "ABSENT"    // no punch on a working day
  | "ON_LEAVE" | "HOLIDAY" | "WEEKLY_OFF" | "UPCOMING";

export type PunchLite = Pick<AttendancePunch, "type" | "at" | "centreId" | "offSite" | "flags">;

export type DayResult = {
  date: string;
  status: DayStatus;
  mode: AttendanceMode;
  inAt: string | null;
  outAt: string | null;
  expectedStart: string | null; // "HH:MM"
  expectedEnd: string | null;
  lateMinutes: number;
  earlyMinutes: number;
  maxGapMinutes: number | null; // REMOTE only
  centreId: string | null;
  /** LATE_IN, EARLY_OUT, MISSED_PUNCH, NO_OUT, OFF_SITE, PICKED_PLACE */
  flags: string[];
  punchCount: number;
};

export type DayContext = {
  date: string;
  mode: AttendanceMode;
  punches: PunchLite[]; // any order
  /** Classes that day: [start, end] instants, already filtered to the right centre. */
  classes: { start: Date; end: Date }[];
  /** FIXED_HOURS: "HH:MM" in/out (employee override ?? centre default). */
  fixed: { in: string; out: string } | null;
  now: Date;
};

export function evaluateDay(ctx: DayContext): DayResult {
  const punches = [...ctx.punches].sort((a, b) => a.at.getTime() - b.at.getTime());
  const today = istDay(ctx.now);
  const isPast = ctx.date < today;

  const base: DayResult = {
    date: ctx.date, status: "ABSENT", mode: ctx.mode,
    inAt: null, outAt: null, expectedStart: null, expectedEnd: null,
    lateMinutes: 0, earlyMinutes: 0, maxGapMinutes: null, centreId: null,
    flags: [], punchCount: punches.length,
  };

  if (punches.length === 0) {
    return { ...base, status: ctx.date > today ? "UPCOMING" : "ABSENT" };
  }

  const firstIn = punches.find((p) => p.type === "IN") ?? punches[0];
  const outs = punches.filter((p) => p.type === "OUT");
  const lastOut = outs.length ? outs[outs.length - 1] : null;
  const flags = new Set<string>();
  if (punches.some((p) => p.offSite)) flags.add("OFF_SITE");
  if (punches.some((p) => p.flags.includes("PICKED_PLACE"))) flags.add("PICKED_PLACE");
  if (!lastOut && isPast) flags.add("NO_OUT");

  const r: DayResult = {
    ...base,
    inAt: firstIn.at.toISOString(),
    outAt: lastOut?.at.toISOString() ?? null,
    centreId: firstIn.centreId,
  };

  let start: Date | null = null;
  let end: Date | null = null;

  if (ctx.mode === "REMOTE") {
    // Every consecutive gap from the first punch to OUT (or to now, for today).
    const stop = lastOut?.at ?? (ctx.date === today ? ctx.now : punches[punches.length - 1].at);
    const times = punches.filter((p) => p.at <= stop).map((p) => p.at);
    if (stop > times[times.length - 1]) times.push(stop);
    let maxGap = 0;
    for (let i = 1; i < times.length; i++) maxGap = Math.max(maxGap, minutesAfter(times[i], times[i - 1]));
    r.maxGapMinutes = maxGap;
    if (maxGap > REMOTE_PUNCH_INTERVAL_MIN) flags.add("MISSED_PUNCH");
    r.flags = [...flags];
    r.status = flags.has("MISSED_PUNCH") ? "LATE" : "ON_TIME";
    return r;
  }

  if (ctx.mode === "FACULTY") {
    if (ctx.classes.length) {
      start = new Date(Math.min(...ctx.classes.map((c) => c.start.getTime())));
      end = new Date(Math.max(...ctx.classes.map((c) => c.end.getTime())));
    }
  } else if (ctx.fixed) {
    start = istInstant(ctx.date, ctx.fixed.in);
    end = istInstant(ctx.date, ctx.fixed.out);
  }

  if (!start || !end) {
    r.flags = [...flags];
    r.status = "NO_BASIS";
    return r;
  }

  r.expectedStart = istTime(start);
  r.expectedEnd = istTime(end);
  r.lateMinutes = Math.max(0, minutesAfter(firstIn.at, start));
  if (lastOut) r.earlyMinutes = Math.max(0, minutesAfter(end, lastOut.at));
  if (r.lateMinutes > 0) flags.add("LATE_IN");
  if (r.earlyMinutes > 0) flags.add("EARLY_OUT");
  r.flags = [...flags];
  r.status = r.lateMinutes > 0 || r.earlyMinutes > 0 ? "LATE" : "ON_TIME";
  return r;
}

// ─── Loading ─────────────────────────────────────────────────────────────────

export async function loadCentres(): Promise<CentreGeo[]> {
  return prisma.centre.findMany({
    where: { isActive: true },
    select: {
      id: true, name: true, cityId: true, latitude: true, longitude: true,
      geofenceRadiusM: true, defaultInTime: true, defaultOutTime: true,
    },
  });
}

/**
 * Day results for several employees over [from, to] (IST day strings), with
 * leave, holidays and each person's own weekly off day laid over days with no punch.
 */
export async function computeAttendance(employeeIds: string[], from: string, to: string, now = new Date()) {
  if (employeeIds.length === 0) return new Map<string, DayResult[]>();

  const rangeStart = istInstant(from, "00:00");
  const rangeEnd = new Date(istInstant(to, "00:00").getTime() + 86_400_000);

  const [employees, teaches, centres, punches, schedules, leaves, holidays] = await Promise.all([
    prisma.employee.findMany({
      where: { id: { in: employeeIds } },
      select: {
        id: true, attendanceMode: true, attendanceInTime: true, attendanceOutTime: true, workLocation: true,
        weeklyOffDay: true,
        designation: { select: { title: true } },
      },
    }),
    teachingSet(employeeIds),
    loadCentres(),
    prisma.attendancePunch.findMany({
      where: { employeeId: { in: employeeIds }, date: { gte: dayToDate(from), lte: dayToDate(to) } },
      select: { employeeId: true, date: true, type: true, at: true, centreId: true, offSite: true, flags: true },
    }),
    prisma.schedule.findMany({
      where: {
        employeeId: { in: employeeIds },
        status: { not: "CANCELLED" },
        startTime: { gte: rangeStart, lt: rangeEnd },
      },
      select: { employeeId: true, locationId: true, startTime: true, endTime: true },
    }),
    prisma.leaveApplication.findMany({
      where: {
        employeeId: { in: employeeIds },
        status: { in: IN_FORCE_LEAVE_STATUSES },
        fromDate: { lt: rangeEnd },
        toDate: { gte: new Date(rangeStart.getTime() - 86_400_000) },
      },
      select: { employeeId: true, fromDate: true, toDate: true },
    }),
    prisma.holiday.findMany({
      where: { fromDate: { lt: rangeEnd }, toDate: { gte: new Date(rangeStart.getTime() - 86_400_000) } },
      select: { fromDate: true, toDate: true },
    }),
  ]);

  const centreById = new Map(centres.map((c) => [c.id, c]));
  const holidayDays = new Set<string>();
  for (const h of holidays) for (const d of eachDay(boundaryDay(h.fromDate), boundaryDay(h.toDate))) holidayDays.add(d);

  const days = eachDay(from, to);
  const out = new Map<string, DayResult[]>();

  for (const e of employees) {
    const mode = effectiveMode({ ...e, teaches: teaches.has(e.id) });
    const myPunches = punches.filter((p) => p.employeeId === e.id);
    const myClasses = schedules.filter((s) => s.employeeId === e.id);
    const leaveDays = new Set<string>();
    for (const l of leaves.filter((l) => l.employeeId === e.id)) {
      for (const d of eachDay(boundaryDay(l.fromDate), boundaryDay(l.toDate))) leaveDays.add(d);
    }

    out.set(e.id, days.map((date) => {
      const dayPunches = myPunches.filter((p) => p.date.toISOString().slice(0, 10) === date);
      const firstIn = [...dayPunches].sort((a, b) => a.at.getTime() - b.at.getTime())
        .find((p) => p.type === "IN") ?? dayPunches[0];
      const centre = firstIn?.centreId ? centreById.get(firstIn.centreId) : undefined;

      // Faculty: only classes at the centre's city. If we can't place them (no centres
      // with coordinates yet, or a centre with no city) every class that day counts.
      const classes = myClasses
        .filter((s) => istDay(s.startTime) === date)
        .filter((s) => !centre?.cityId || s.locationId === centre.cityId)
        .map((s) => ({ start: s.startTime, end: s.endTime }));

      const fixedIn = e.attendanceInTime ?? centre?.defaultInTime ?? null;
      const fixedOut = e.attendanceOutTime ?? centre?.defaultOutTime ?? null;

      const result = evaluateDay({
        date, mode, punches: dayPunches, classes, now,
        fixed: fixedIn && fixedOut ? { in: fixedIn, out: fixedOut } : null,
      });

      if (result.punchCount === 0 && result.status === "ABSENT") {
        if (leaveDays.has(date)) result.status = "ON_LEAVE";
        else if (holidayDays.has(date)) result.status = "HOLIDAY";
        else if (dayToDate(date).getUTCDay() === e.weeklyOffDay) result.status = "WEEKLY_OFF";
      }
      return result;
    }));
  }
  return out;
}

/** One employee, one day — used for the WhatsApp confirmation. */
export async function computeDay(employeeId: string, date: string) {
  const m = await computeAttendance([employeeId], date, date);
  return m.get(employeeId)?.[0] ?? null;
}
