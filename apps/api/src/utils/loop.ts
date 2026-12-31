import { prisma } from "@cadb/db";
import type { JwtPayload } from "@cadb/types";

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

export async function taskAccess(
  user: JwtPayload,
  task: { id: string; ownerId: string; isPrivate: boolean; members: { employeeId: string; role: string }[] },
): Promise<LoopAccess | null> {
  const me = user.sub;
  if (task.ownerId === me) return "MANAGE";
  if (task.isPrivate) return null;
  if (isSuperAdmin(user)) return "MANAGE";
  const mine = task.members.find((m) => m.employeeId === me);
  if (mine?.role === "ASSIGNEE") return "WORK";
  if (mine) return "VIEW";

  const team = new Set(await reportingChainBelow(me));
  if (team.size === 0) return null;
  if (team.has(task.ownerId)) return "VIEW";
  if (task.members.some((m) => m.role === "ASSIGNEE" && team.has(m.employeeId))) return "VIEW";
  return null;
}

/** Load a task's access-relevant fields and resolve access in one go. */
export async function loadTaskAccess(user: JwtPayload, taskId: string) {
  const task = await prisma.loopTask.findUnique({
    where: { id: taskId },
    select: { id: true, ownerId: true, isPrivate: true, title: true, status: true, dueDate: true, members: { select: { employeeId: true, role: true } } },
  });
  if (!task) return null;
  const access = await taskAccess(user, task);
  return access ? { task, access } : null;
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
