import { prisma } from "@cadb/db";
import type { JwtPayload } from "@cadb/types";
import { WORKING_STATUSES } from "./staffStatus.js";

/**
 * Loop visibility — who may see and touch a task.
 *
 * Seeing a task is about involvement, never role name. A task is visible to:
 *   • its owner, assignees and stakeholders
 *   • the reporting managers up the whole chain (Employee.reportingToId) of the
 *     owner or any assignee — a manager sees the work their people set and do,
 *     not everything they happen to be looped in on as a stakeholder
 *   • the Super Admin
 * A private task (a personal to-do) is the owner's alone: no managers, no Super Admin.
 *
 * Meetings (see meetingAccess below) add two things for their action items: the
 * meeting's organiser manages every item raised in it, and its note-takers can
 * open them all. Ordinary attendees get nothing extra — they see an item only if
 * they are on it, exactly as anywhere else in Loop.
 *
 * The permission matrix is deliberately not consulted: no grant lets a role read
 * other people's tasks.
 */

export const OPEN_STATUSES = ["TODO", "IN_PROGRESS", "BLOCKED"] as const;

/** Everyone below `employeeId` in the reporting line, at any depth. UNION stops a cycle looping forever. */
export async function reportingChainBelow(employeeId: string): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    WITH RECURSIVE below AS (
      SELECT "id" FROM "Employee" WHERE "reportingToId" = ${employeeId} AND "deletedAt" IS NULL
      UNION
      SELECT e."id" FROM "Employee" e JOIN below b ON e."reportingToId" = b."id" WHERE e."deletedAt" IS NULL
    )
    SELECT "id" FROM below`;
  return rows.map((r) => r.id).filter((id) => id !== employeeId);
}

/** Everyone above `employeeId` in the reporting line. */
export async function reportingChainAbove(employeeId: string): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    WITH RECURSIVE above AS (
      SELECT m."id" FROM "Employee" e JOIN "Employee" m ON m."id" = e."reportingToId" WHERE e."id" = ${employeeId}
      UNION
      SELECT m."id" FROM above a JOIN "Employee" e ON e."id" = a."id" JOIN "Employee" m ON m."id" = e."reportingToId"
    )
    SELECT "id" FROM above`;
  return rows.map((r) => r.id).filter((id) => id !== employeeId);
}

/** Shape of a LoopTask where-clause (the Prisma namespace is not re-exported by @cadb/db). */
export type TaskWhere = Record<string, any>;

export const isSuperAdmin = (user: JwtPayload) => user.role === "SUPER_ADMIN";

/** Prisma filter for every task `user` may see. `below` can be passed in when the caller already has it. */
export async function visibleTaskWhere(user: JwtPayload, below?: string[]): Promise<TaskWhere> {
  const me = user.sub;
  const privacy: TaskWhere = { OR: [{ isPrivate: false }, { ownerId: me }] };
  if (isSuperAdmin(user)) return privacy;

  const team = below ?? (await reportingChainBelow(me));
  const involved: TaskWhere[] = [
    { ownerId: me },
    { members: { some: { employeeId: me } } },
    { meeting: { organizerId: me } },
    { meeting: { attendees: { some: { employeeId: me, isNoteTaker: true } } } },
  ];
  if (team.length) {
    involved.push(
      { ownerId: { in: team } },
      { members: { some: { employeeId: { in: team }, role: "ASSIGNEE" } } },
    );
  }
  return { AND: [privacy, { OR: involved }] };
}

/**
 * What `user` may do on one task:
 *   MANAGE — owner or Super Admin: edit everything, people, delete
 *   WORK   — assignee: move the status, attach files, comment
 *   VIEW   — stakeholder or a manager up the chain: read and comment
 * null when they may not see it at all (callers answer 404, not 403, so a
 * task's existence is not disclosed).
 */
export type LoopAccess = "MANAGE" | "WORK" | "VIEW";

/** What taskAccess needs to know about the meeting an action item came from. */
export type TaskMeetingRef = { id: string; organizerId: string; attendees: { employeeId: string; isNoteTaker: boolean }[] } | null;

export async function taskAccess(
  user: JwtPayload,
  task: {
    id: string; ownerId: string; isPrivate: boolean; members: { employeeId: string; role: string }[];
    meeting?: TaskMeetingRef;
  },
): Promise<LoopAccess | null> {
  const me = user.sub;
  if (task.ownerId === me) return "MANAGE";
  if (task.isPrivate) return null;
  if (isSuperAdmin(user)) return "MANAGE";
  // The organiser keeps charge of the meeting's action items even after handing one on.
  if (task.meeting?.organizerId === me) return "MANAGE";
  const mine = task.members.find((m) => m.employeeId === me);
  if (mine?.role === "ASSIGNEE") return "WORK";
  if (mine) return "VIEW";
  if (task.meeting?.attendees.some((a) => a.employeeId === me && a.isNoteTaker)) return "VIEW";

  const team = new Set(await reportingChainBelow(me));
  if (team.size === 0) return null;
  if (team.has(task.ownerId)) return "VIEW";
  if (task.members.some((m) => m.role === "ASSIGNEE" && team.has(m.employeeId))) return "VIEW";
  return null;
}

/** Select for the meeting an action item came from — enough for taskAccess. */
export const TASK_MEETING_SELECT = {
  select: { id: true, title: true, startsAt: true, organizerId: true, attendees: { select: { employeeId: true, isNoteTaker: true } } },
} as const;

/** Load a task's access-relevant fields and resolve access in one go. */
export async function loadTaskAccess(user: JwtPayload, taskId: string) {
  const task = await prisma.loopTask.findUnique({
    where: { id: taskId },
    select: {
      id: true, ownerId: true, isPrivate: true, title: true, status: true, dueDate: true,
      members: { select: { employeeId: true, role: true } },
      meeting: TASK_MEETING_SELECT,
    },
  });
  if (!task) return null;
  const access = await taskAccess(user, task);
  return access ? { task, access } : null;
}

// ─── meetings ────────────────────────────────────────────────────────────────

/**
 * What `user` may do in one meeting:
 *   MANAGE — organiser or Super Admin: details, people, status, action items, delete
 *   NOTES  — a note-taker: agenda, minutes, decisions and action items
 *   VIEW   — an attendee: read the meeting and the action items they are on
 * null for everyone else, managers included (callers answer 404).
 */
export type MeetingAccess = "MANAGE" | "NOTES" | "VIEW";

export function meetingAccess(
  user: JwtPayload,
  meeting: { organizerId: string; attendees: { employeeId: string; isNoteTaker: boolean }[] },
): MeetingAccess | null {
  if (meeting.organizerId === user.sub || isSuperAdmin(user)) return "MANAGE";
  const seat = meeting.attendees.find((a) => a.employeeId === user.sub);
  if (!seat) return null;
  return seat.isNoteTaker ? "NOTES" : "VIEW";
}

/** Prisma filter for the meetings `user` is in (organiser or attendee). */
export const myMeetingsWhere = (user: JwtPayload) => ({
  OR: [{ organizerId: user.sub }, { attendees: { some: { employeeId: user.sub } } }],
});

/**
 * The action items of a meeting `user` may see from inside it: all of them for
 * the organiser, note-takers and the Super Admin, otherwise only those they are on.
 */
export function meetingItemsWhere(user: JwtPayload, access: MeetingAccess): TaskWhere {
  if (access !== "VIEW") return {};
  return { OR: [{ ownerId: user.sub }, { members: { some: { employeeId: user.sub } } }] };
}

const whenDate = new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

/** "Fri, 02 Jan 2027, 10:00 am – 11:00 am" (IST). */
export function formatMeetingWhen(startsAt: Date, endsAt?: Date | null): string {
  const start = `${whenDate.format(startsAt)}, ${timeFmt.format(startsAt)}`;
  return endsAt ? `${start} – ${timeFmt.format(endsAt)}` : start;
}

// ─── shared shapes ───────────────────────────────────────────────────────────

export const PERSON = { id: true, firstName: true, lastName: true, employeeCode: true, photoUrl: true } as const;

/** Only people still on staff can be put on a task or a meeting. Returns the ids that are not. */
export async function notWorking(ids: string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const found = await prisma.employee.findMany({
    where: { id: { in: ids }, deletedAt: null, status: { in: [...WORKING_STATUSES] } },
    select: { id: true },
  });
  const ok = new Set(found.map((e) => e.id));
  return ids.filter((id) => !ok.has(id));
}

/** Select for a task row in any list. `me` scopes the meeting tag to meetings the viewer is in. */
export const taskRowSelect = (me: string) => ({
  id: true, title: true, status: true, priority: true, dueDate: true, isPrivate: true, category: true,
  completedAt: true, createdAt: true, updatedAt: true,
  owner: { select: PERSON },
  members: { select: { role: true, employee: { select: PERSON } }, orderBy: { addedAt: "asc" as const } },
  _count: { select: { comments: true, attachments: true } },
  meeting: {
    select: {
      id: true, title: true, startsAt: true, organizerId: true,
      attendees: { where: { employeeId: me }, select: { id: true } },
    },
  },
});

/** A task row as the web expects it. The meeting tag shows only to people who can open that meeting. */
export function toTaskRow(user: JwtPayload, t: any) {
  const { members, _count, meeting, ...rest } = t;
  const showMeeting = meeting && (isSuperAdmin(user) || meeting.organizerId === user.sub || meeting.attendees.length > 0);
  return {
    ...rest,
    assignees: members.filter((m: any) => m.role === "ASSIGNEE").map((m: any) => m.employee),
    stakeholders: members.filter((m: any) => m.role === "STAKEHOLDER").map((m: any) => m.employee),
    commentCount: _count.comments,
    attachmentCount: _count.attachments,
    meeting: showMeeting ? { id: meeting.id, title: meeting.title, startsAt: meeting.startsAt } : null,
  };
}

// ─── due dates ───────────────────────────────────────────────────────────────

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/**
 * A date-only deadline ("YYYY-MM-DD") means the end of that day in IST;
 * a full ISO timestamp is kept as given.
 */
export function parseDue(value: string | null | undefined): Date | null {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const midnightUtc = new Date(`${value}T00:00:00.000Z`).getTime();
    return new Date(midnightUtc + 24 * 60 * 60 * 1000 - IST_OFFSET_MS - 1000);
  }
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

const dueFmt = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
const timeFmt = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

/** "05 Jan 2027", or "05 Jan 2027, 3:00 pm" when the deadline has a time of day. */
export function formatDue(d: Date | null | undefined): string {
  if (!d) return "No due date";
  const ist = new Date(d.getTime() + IST_OFFSET_MS);
  const endOfDay = ist.getUTCHours() === 23 && ist.getUTCMinutes() === 59;
  return endOfDay ? dueFmt.format(d) : `${dueFmt.format(d)}, ${timeFmt.format(d)}`;
}

export const STATUS_LABEL: Record<string, string> = {
  TODO: "To do", IN_PROGRESS: "In progress", BLOCKED: "Blocked", DONE: "Done", CANCELLED: "Cancelled",
};
