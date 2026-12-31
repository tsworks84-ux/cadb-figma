import { prisma } from "@cadb/db";
import { EVENT_META, type NotifyChannel, type NotifyEvent } from "./events.js";
import { channelsEnabledFor } from "./settings.js";
import { emailConfigured } from "./channels/email.js";
import type { NotifyPayload } from "./templates.js";
import { WORKING_STATUSES } from "../staffStatus.js";
import { STATUS_LABEL, formatDue, formatMeetingWhen } from "../loop.js";

/**
 * Enqueue side for Loop notices. Same outbox and Super-Admin switches as every
 * other notice. Recipients are always people already on the task — Loop never
 * tells anyone about a task they could not open. Private tasks notify no one.
 * Never throws: a notification problem must not fail the action.
 */

const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3001";
const BLANK_APPLICANT = { applicantName: "", applicantCode: "", department: "" };
const PRIORITY_LABEL: Record<string, string> = { LOW: "Low", MEDIUM: "Medium", HIGH: "High", URGENT: "Urgent" };

async function enabledChannels(event: NotifyEvent): Promise<NotifyChannel[]> {
  const allowed = await channelsEnabledFor(event);
  const supported = new Set<NotifyChannel>(EVENT_META[event].channels);
  return [
    ...(supported.has("EMAIL") && allowed.emailEnabled && emailConfigured() ? ["EMAIL" as const] : []),
    ...(supported.has("IN_APP") && allowed.inAppEnabled ? ["IN_APP" as const] : []),
  ];
}

export type LoopNoticeTask = {
  id: string;
  title: string;
  dueDate: Date | null;
  priority: string;
  status: string;
  isPrivate: boolean;
};

export async function notifyLoop(
  event: NotifyEvent,
  task: LoopNoticeTask,
  opts: {
    employeeIds: string[];
    /** The person who caused the event — never told about their own action. */
    actorId?: string;
    fields?: Partial<NotifyPayload>;
  },
): Promise<void> {
  try {
    if (task.isPrivate) return;
    const ids = [...new Set(opts.employeeIds.filter((id) => id && id !== opts.actorId))];
    if (ids.length === 0) return;
    const channels = await enabledChannels(event);
    if (channels.length === 0) return;

    const [people, actor] = await Promise.all([
      prisma.employee.findMany({
        where: { id: { in: ids }, deletedAt: null, status: { in: [...WORKING_STATUSES] } },
        select: { id: true, firstName: true, email: true },
      }),
      opts.actorId
        ? prisma.employee.findUnique({ where: { id: opts.actorId }, select: { firstName: true, lastName: true } })
        : null,
    ]);

    const path = `/dashboard/loop?task=${task.id}`;
    const rows: any[] = [];
    for (const person of people) {
      const payload: NotifyPayload = {
        ...BLANK_APPLICANT,
        recipientName: person.firstName,
        link: `${APP_URL}${path}`,
        path,
        taskTitle: task.title,
        taskDue: formatDue(task.dueDate),
        taskPriority: PRIORITY_LABEL[task.priority] ?? task.priority,
        taskStatus: STATUS_LABEL[task.status] ?? task.status,
        actorName: actor ? `${actor.firstName} ${actor.lastName}`.trim() : "Loop",
        ...opts.fields,
      };
      const common = {
        event, recipientId: person.id, payload: payload as unknown as object,
        entityType: "LoopTask", entityId: task.id,
      };
      if (channels.includes("EMAIL") && person.email) {
        rows.push({ ...common, channel: "EMAIL", destination: person.email });
      }
      if (channels.includes("IN_APP")) {
        rows.push({ ...common, channel: "IN_APP", destination: person.id, status: "SENT", sentAt: new Date() });
      }
    }
    if (rows.length) await prisma.notification.createMany({ data: rows });
  } catch (err) {
    console.error(`[notify] failed to queue ${event} for LoopTask ${task.id}`, err);
  }
}

export type LoopNoticeMeeting = {
  id: string;
  title: string;
  startsAt: Date;
  endsAt: Date | null;
  location: string | null;
};

/**
 * Meeting notices. Recipients must be people in the meeting (organiser or
 * attendees) — the callers pass only those. Never throws.
 */
export async function notifyLoopMeeting(
  event: NotifyEvent,
  meeting: LoopNoticeMeeting,
  opts: { employeeIds: string[]; actorId?: string; fields?: Partial<NotifyPayload> },
): Promise<void> {
  try {
    const ids = [...new Set(opts.employeeIds.filter((id) => id && id !== opts.actorId))];
    if (ids.length === 0) return;
    const channels = await enabledChannels(event);
    if (channels.length === 0) return;

    const [people, actor] = await Promise.all([
      prisma.employee.findMany({
        where: { id: { in: ids }, deletedAt: null, status: { in: [...WORKING_STATUSES] } },
        select: { id: true, firstName: true, email: true },
      }),
      opts.actorId
        ? prisma.employee.findUnique({ where: { id: opts.actorId }, select: { firstName: true, lastName: true } })
        : null,
    ]);

    const path = `/dashboard/loop?tab=meetings&meeting=${meeting.id}`;
    const rows: any[] = [];
    for (const person of people) {
      const payload: NotifyPayload = {
        ...BLANK_APPLICANT,
        recipientName: person.firstName,
        link: `${APP_URL}${path}`,
        path,
        meetingTitle: meeting.title,
        meetingWhen: formatMeetingWhen(meeting.startsAt, meeting.endsAt),
        meetingLocation: meeting.location ?? undefined,
        actorName: actor ? `${actor.firstName} ${actor.lastName}`.trim() : "Loop",
        ...opts.fields,
      };
      const common = {
        event, recipientId: person.id, payload: payload as unknown as object,
        entityType: "LoopMeeting", entityId: meeting.id,
      };
      if (channels.includes("EMAIL") && person.email) {
        rows.push({ ...common, channel: "EMAIL", destination: person.email });
      }
      if (channels.includes("IN_APP")) {
        rows.push({ ...common, channel: "IN_APP", destination: person.id, status: "SENT", sentAt: new Date() });
      }
    }
    if (rows.length) await prisma.notification.createMany({ data: rows });
  } catch (err) {
    console.error(`[notify] failed to queue ${event} for LoopMeeting ${meeting.id}`, err);
  }
}

/** A comment body cut down for a notice: one line, at most 160 characters. */
export function excerpt(body: string, max = 160): string {
  const flat = body.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}
