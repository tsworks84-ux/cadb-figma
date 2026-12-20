import { prisma, type AttendancePunchType } from "@cadb/db";
import { toE164 } from "../phone.js";
import { sendLocationRequest, sendText, type SendResult } from "./whatsapp.js";
import { fillPunchAddress } from "./geocode.js";
import {
  computeDay, dayToDate, effectiveMode, istDay, istTime, loadCentres, nearestCentre,
  REMOTE_PUNCH_INTERVAL_MIN, teachingSet, type DayResult,
} from "./rules.js";

/**
 * The WhatsApp attendance conversation.
 *
 *   employee: IN            → CADB: [Send location] button
 *   employee: <location>    → CADB records the punch, replies with the verdict
 *
 * Anything that goes wrong while a location is awaited (a text instead of a
 * location, a forwarded location) gets ONE retry: CADB explains and asks again.
 * A second failure is written to AttendanceFailure and the employee is told.
 * Off-site locations are not failures — they are recorded and flagged for HR.
 */

/** How long a location request stays open. */
const PENDING_TTL_MIN = 15;
/** Failed tries allowed for one IN/OUT before it is logged and abandoned. */
const MAX_ATTEMPTS = 2;

const LEFT_STATUSES = ["TERMINATED", "RESIGNED", "RETIRED", "EXITED"] as const;

export type InboundMessage = {
  id: string;
  from: string; // digits, no "+"
  timestamp: string; // unix seconds
  type: string;
  text?: { body?: string };
  location?: { latitude: number; longitude: number; name?: string; address?: string };
  context?: { forwarded?: boolean; frequently_forwarded?: boolean };
};

type Emp = {
  id: string; firstName: string;
  attendanceMode: any; workLocation: string | null; designation: { title: string } | null;
};

/**
 * Employee whose WhatsApp override, official or personal number matches. Numbers
 * are free text in the database, so they are normalised here rather than in SQL.
 * Opt-out is deliberately ignored: it governs notices WE send, and here the
 * employee is the one starting the conversation.
 */
export async function findEmployeeByPhone(phone: string): Promise<Emp | null> {
  const candidates = await prisma.employee.findMany({
    where: {
      deletedAt: null,
      status: { notIn: [...LEFT_STATUSES] },
      OR: [{ whatsappNumber: { not: null } }, { officialPhone: { not: null } }, { personalPhone: { not: null } }],
    },
    select: {
      id: true, firstName: true, attendanceMode: true, workLocation: true,
      designation: { select: { title: true } },
      whatsappNumber: true, officialPhone: true, personalPhone: true,
    },
  });
  // The explicit WhatsApp override wins over a shared or recycled office line.
  for (const field of ["whatsappNumber", "officialPhone", "personalPhone"] as const) {
    const hit = candidates.find((c) => toE164(c[field]) === phone);
    if (hit) return hit;
  }
  return null;
}

async function logFailure(phone: string, employeeId: string | null, action: AttendancePunchType | null, reason: string, detail?: unknown) {
  try {
    await prisma.attendanceFailure.create({
      data: { phone, employeeId, action, reason, detail: detail == null ? undefined : JSON.parse(JSON.stringify(detail)) },
    });
  } catch (err) {
    console.error("Attendance: could not record failure", err);
  }
}

/** Send, and if even the retry fails, log it — there is no other way to reach them. */
async function reply(phone: string, employeeId: string | null, action: AttendancePunchType | null, send: () => Promise<SendResult>) {
  const res = await send();
  if (!res.ok) await logFailure(phone, employeeId, action, "SEND_FAILED", { error: res.error });
  return res.ok;
}

const ACTION_WORD: Record<AttendancePunchType, string> = { IN: "IN", OUT: "OUT", PUNCH: "punch" };

function parseCommand(body: string | undefined): AttendancePunchType | "HELP" | null {
  const w = (body ?? "").trim().toUpperCase().replace(/[^A-Z ]/g, "").split(/\s+/)[0];
  if (w === "IN" || w === "CHECKIN") return "IN";
  if (w === "OUT" || w === "CHECKOUT") return "OUT";
  if (w === "PUNCH" || w === "P") return "PUNCH";
  if (w === "HELP" || w === "HI" || w === "HELLO") return "HELP";
  return null;
}

const HELP_TEXT =
  "CADB attendance:\n• Send *IN* when you reach work\n• Send *OUT* when you leave\n" +
  "• Working from home? Send *PUNCH* at least every 2 hours\nEach time, share your current location when asked.";

export async function handleInbound(msg: InboundMessage): Promise<void> {
  const phone = toE164(`+${msg.from}`);
  if (!phone) return;
  const now = new Date();

  // Meta re-delivers webhooks it thinks were missed; act on each message once.
  const existing = await prisma.attendanceConversation.findUnique({ where: { phone } });
  if (existing?.lastMessageId === msg.id) return;
  const convo = await prisma.attendanceConversation.upsert({
    where: { phone },
    create: { phone, lastInboundAt: now, lastMessageId: msg.id },
    update: { lastInboundAt: now, lastMessageId: msg.id },
  });

  const employee = await findEmployeeByPhone(phone);
  if (!employee) {
    // This number used to be the Doubt Clinic, so students still write to it. Only
    // an actual attendance attempt from an unknown number is answered and logged;
    // anything else is ignored, so the failure log isn't flooded with doubts.
    const cmd = msg.type === "text" ? parseCommand(msg.text?.body) : null;
    const isAttempt = msg.type === "location" || cmd === "IN" || cmd === "OUT" || cmd === "PUNCH";
    if (!isAttempt) return;
    await logFailure(phone, null, null, "UNKNOWN_NUMBER", { type: msg.type, text: msg.text?.body });
    await reply(phone, null, null, () => sendText(phone,
      "This number isn't linked to any employee in CADB, so attendance can't be recorded. " +
      "Please ask HR to add it as your WhatsApp number on your profile."));
    return;
  }
  if (convo.employeeId !== employee.id) {
    await prisma.attendanceConversation.update({ where: { phone }, data: { employeeId: employee.id } });
  }

  const pending = convo.pendingAction;
  const pendingExpired = pending && convo.pendingSince
    && now.getTime() - convo.pendingSince.getTime() > PENDING_TTL_MIN * 60_000;

  // ── A command ────────────────────────────────────────────────────────────
  if (msg.type === "text" || msg.type === "button") {
    const cmd = parseCommand(msg.text?.body);
    if (cmd === "IN" || cmd === "OUT" || cmd === "PUNCH") {
      await startAction(phone, employee, cmd);
      return;
    }
    if (pending && !pendingExpired && cmd !== "HELP") {
      await failedAttempt(phone, employee.id, pending, convo.attempts, "NO_LOCATION",
        "That was a text message, not a location.");
      return;
    }
    await reply(phone, employee.id, null, () => sendText(phone, `Hi ${employee.firstName}! ${HELP_TEXT}`));
    return;
  }

  // ── A location ───────────────────────────────────────────────────────────
  if (msg.type === "location" && msg.location) {
    if (!pending) {
      await reply(phone, employee.id, null, () => sendText(phone,
        "Got your location, but I don't know what it's for. Send *IN* or *OUT* first, then share your location."));
      return;
    }
    if (pendingExpired) {
      await clearPending(phone);
      await logFailure(phone, employee.id, pending, "TIMED_OUT", { pendingSince: convo.pendingSince });
      await reply(phone, employee.id, pending, () => sendText(phone,
        `Your ${ACTION_WORD[pending]} request expired (location not shared within ${PENDING_TTL_MIN} minutes). ` +
        `Please send *${pending}* again.`));
      return;
    }
    if (msg.context?.forwarded || msg.context?.frequently_forwarded) {
      await failedAttempt(phone, employee.id, pending, convo.attempts, "FORWARDED",
        "A forwarded location can't be used.");
      return;
    }
    await recordPunch(phone, employee, pending, msg);
    return;
  }

  // ── Anything else (photo, sticker, voice note…) ───────────────────────────
  if (pending && !pendingExpired) {
    await failedAttempt(phone, employee.id, pending, convo.attempts, "NO_LOCATION",
      "That wasn't a location.");
    return;
  }
  await reply(phone, employee.id, null, () => sendText(phone, HELP_TEXT));
}

async function clearPending(phone: string) {
  await prisma.attendanceConversation.update({
    where: { phone },
    data: { pendingAction: null, pendingSince: null, attempts: 0 },
  });
}

async function startAction(phone: string, employee: Emp, requested: AttendancePunchType) {
  let action = requested;
  const teaches = await teachingSet([employee.id]);
  const mode = effectiveMode({ ...employee, teaches: teaches.has(employee.id) });

  // Work from home: a second IN while already in is just the 2-hourly punch.
  if (mode === "REMOTE" && action === "IN") {
    const last = await prisma.attendancePunch.findFirst({
      where: { employeeId: employee.id, date: dayToDate(istDay(new Date())) },
      orderBy: { at: "desc" },
    });
    if (last && last.type !== "OUT") action = "PUNCH";
  }

  await prisma.attendanceConversation.update({
    where: { phone },
    data: { pendingAction: action, pendingSince: new Date(), attempts: 0 },
  });

  const ok = await reply(phone, employee.id, action, () => sendLocationRequest(phone,
    `📍 To record your ${ACTION_WORD[action]}, tap *Send location* and share your *current* location.`));
  if (!ok) await clearPending(phone);
}

async function failedAttempt(
  phone: string, employeeId: string, action: AttendancePunchType, attemptsSoFar: number, reason: string, why: string,
) {
  const attempts = attemptsSoFar + 1;
  if (attempts < MAX_ATTEMPTS) {
    await prisma.attendanceConversation.update({ where: { phone }, data: { attempts } });
    await reply(phone, employeeId, action, () => sendLocationRequest(phone,
      `${why} Please try again: tap *Send location* and share your current location.`));
    return;
  }
  await clearPending(phone);
  await logFailure(phone, employeeId, action, reason, { attempts });
  await reply(phone, employeeId, action, () => sendText(phone,
    `❌ Your ${ACTION_WORD[action]} could not be recorded after ${MAX_ATTEMPTS} tries. ` +
    `This has been logged for HR. Send *${action}* to start again.`));
}

async function recordPunch(phone: string, employee: Emp, action: AttendancePunchType, msg: InboundMessage) {
  const { latitude, longitude, name, address } = msg.location!;
  const ts = Number(msg.timestamp);
  const at = Number.isFinite(ts) && ts > 0 ? new Date(ts * 1000) : new Date();
  const date = istDay(at);

  // Work from home is not geofenced: the location is kept, but there is no centre
  // to be "near", and being far from one is the point.
  const teaches = await teachingSet([employee.id]);
  const remote = effectiveMode({ ...employee, teaches: teaches.has(employee.id) }) === "REMOTE";
  const near = remote ? null : nearestCentre(await loadCentres(), latitude, longitude);
  const offSite = near ? near.distanceM > near.centre.geofenceRadiusM : false;
  const flags: string[] = [];
  // A named place means the pin was chosen from a list, not taken from GPS.
  if (name || address) flags.push("PICKED_PLACE");

  const create = () => prisma.attendancePunch.create({
    data: {
      employeeId: employee.id, date: dayToDate(date), type: action, at, latitude, longitude,
      centreId: near?.centre.id ?? null, distanceM: near?.distanceM ?? null, offSite, flags,
      placeName: name?.trim() || null, placeAddress: address?.trim() || null,
      source: "WHATSAPP", waMessageId: msg.id,
    },
    select: { id: true },
  });

  let punchId: string;
  try {
    try {
      punchId = (await create()).id;
    } catch (err: any) {
      if (err?.code === "P2002") return; // this message was already recorded
      await new Promise((r) => setTimeout(r, 1000));
      punchId = (await create()).id;
    }
  } catch (err: any) {
    if (err?.code === "P2002") return;
    await clearPending(phone);
    await logFailure(phone, employee.id, action, "ERROR", { error: String(err?.message ?? err), latitude, longitude });
    await reply(phone, employee.id, action, () => sendText(phone,
      `❌ Something went wrong recording your ${ACTION_WORD[action]}. It has been logged for HR — please send *${action}* again.`));
    return;
  }

  await prisma.attendanceConversation.update({
    where: { phone },
    data: { pendingAction: null, pendingSince: null, attempts: 0, reminderSentAt: null },
  });

  const day = await computeDay(employee.id, date).catch(() => null);
  const lines = [
    `✅ ${ACTION_WORD[action].replace(/^p/, "P")} recorded at ${istTime(at)}` +
      (near ? `, ${near.centre.name} (${fmtDistance(near.distanceM)} away).` : "."),
  ];
  const verdict = day ? verdictLine(action, day, at) : null;
  if (verdict) lines.push(verdict);
  if (offSite && near) {
    lines.push(`⚠️ You're ${fmtDistance(near.distanceM)} from the nearest centre (${near.centre.name}), so this is flagged for HR.`);
  }
  await reply(phone, employee.id, action, () => sendText(phone, lines.join("\n")));

  // Address lookup after the reply, so Google never slows a punch down.
  void fillPunchAddress(punchId);
}

function fmtDistance(m: number) {
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${m} m`;
}

function verdictLine(action: AttendancePunchType, day: DayResult, at: Date): string | null {
  if (day.mode === "REMOTE") {
    if (action === "OUT") return "Have a good evening!";
    const due = new Date(at.getTime() + REMOTE_PUNCH_INTERVAL_MIN * 60_000);
    return `Working from home: next *PUNCH* due by ${istTime(due)}. Send *OUT* when you finish.`;
  }
  if (day.status === "NO_BASIS") {
    return day.mode === "FACULTY"
      ? "No class is scheduled for you at this centre today, so there's no late mark."
      : "No start/end time is set for you yet, so there's no late mark.";
  }
  const label = day.mode === "FACULTY" ? ["First class", "Last class ends"] : ["Start time", "End time"];
  if (action === "IN") {
    return day.lateMinutes > 0
      ? `${label[0]} ${day.expectedStart} — late by ${day.lateMinutes} min.`
      : `${label[0]} ${day.expectedStart} — on time.`;
  }
  if (action === "OUT") {
    return day.earlyMinutes > 0
      ? `${label[1]} ${day.expectedEnd} — leaving ${day.earlyMinutes} min early.`
      : `${label[1]} ${day.expectedEnd} — have a good evening!`;
  }
  return null;
}

/**
 * Work-from-home nudge: ~10 minutes before a 2-hour punch falls due, once per
 * gap. Free-form is allowed because their last message was within 24 hours.
 */
export async function runRemotePunchReminders(now = new Date()): Promise<number> {
  const today = dayToDate(istDay(now));
  const punches = await prisma.attendancePunch.findMany({
    where: { date: today },
    orderBy: { at: "asc" },
    select: { employeeId: true, type: true, at: true },
  });
  const last = new Map<string, { type: string; at: Date }>();
  for (const p of punches) last.set(p.employeeId, p);

  const dueIds = [...last.entries()]
    .filter(([, p]) => p.type !== "OUT" && now.getTime() - p.at.getTime() >= (REMOTE_PUNCH_INTERVAL_MIN - 10) * 60_000)
    .map(([id]) => id);
  if (dueIds.length === 0) return 0;

  const [employees, teaches, convos] = await Promise.all([
    prisma.employee.findMany({
      where: { id: { in: dueIds } },
      select: { id: true, attendanceMode: true, workLocation: true, designation: { select: { title: true } } },
    }),
    teachingSet(dueIds),
    prisma.attendanceConversation.findMany({ where: { employeeId: { in: dueIds } } }),
  ]);

  let sent = 0;
  for (const e of employees) {
    if (effectiveMode({ ...e, teaches: teaches.has(e.id) }) !== "REMOTE") continue;
    const lastAt = last.get(e.id)!.at;
    const convo = convos
      .filter((c) => c.employeeId === e.id && c.lastInboundAt && now.getTime() - c.lastInboundAt.getTime() < 23.5 * 3_600_000)
      .sort((a, b) => b.lastInboundAt!.getTime() - a.lastInboundAt!.getTime())[0];
    if (!convo) continue;
    if (convo.reminderSentAt && convo.reminderSentAt > lastAt) continue;

    const due = new Date(lastAt.getTime() + REMOTE_PUNCH_INTERVAL_MIN * 60_000);
    await prisma.attendanceConversation.update({ where: { phone: convo.phone }, data: { reminderSentAt: now } });
    const ok = await reply(convo.phone, e.id, "PUNCH", () => sendText(convo.phone,
      `⏰ Your next work-from-home punch is due by ${istTime(due)}. Send *PUNCH* and share your location.`));
    if (ok) sent++;
  }
  return sent;
}
