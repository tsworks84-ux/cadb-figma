import { prisma } from "@cadb/db";
import { OPEN_STATUSES } from "./loop.js";
import { notifyLoop } from "./notify/loop.js";

const HOUR = 60 * 60 * 1000;

/**
 * Hourly pass over open, shared Loop tasks:
 *   • due within the next 24 hours → one reminder to the assignees
 *   • past due                     → one alert to the assignees and the owner
 *
 * Each is sent once per deadline (dueSoonSentAt / overdueSentAt); moving the due
 * date clears both. Private tasks are skipped — they carry their own reminder
 * through Google Calendar, as personal to-dos always did.
 */
export async function runLoopSweep(): Promise<{ reminders: number; overdue: number }> {
  const now = new Date();
  const select = {
    id: true, title: true, dueDate: true, priority: true, status: true, isPrivate: true, ownerId: true,
    owner: { select: { firstName: true, lastName: true } },
    members: { where: { role: "ASSIGNEE" as const }, select: { employeeId: true, employee: { select: { firstName: true, lastName: true } } } },
  };
  const open = { status: { in: [...OPEN_STATUSES] }, isPrivate: false };

  const dueSoon = await prisma.loopTask.findMany({
    where: { ...open, dueSoonSentAt: null, dueDate: { gte: now, lte: new Date(now.getTime() + 24 * HOUR) } },
    select,
  });
  let reminders = 0;
  for (const t of dueSoon) {
    // Claim first: only the run that flips the flag sends the notice.
    const claim = await prisma.loopTask.updateMany({ where: { id: t.id, dueSoonSentAt: null }, data: { dueSoonSentAt: now } });
    if (claim.count === 0) continue;
    reminders++;
    await notifyLoop("LOOP_TASK_DUE_SOON", t, { employeeIds: t.members.map((m) => m.employeeId) });
  }

  const overdue = await prisma.loopTask.findMany({
    where: { ...open, overdueSentAt: null, dueDate: { lt: now } },
    select,
  });
  let late = 0;
  for (const t of overdue) {
    const claim = await prisma.loopTask.updateMany({ where: { id: t.id, overdueSentAt: null }, data: { overdueSentAt: now, dueSoonSentAt: now } });
    if (claim.count === 0) continue;
    late++;
    const who = t.members.map((m) => `${m.employee.firstName} ${m.employee.lastName}`.trim()).join(", ");
    await notifyLoop("LOOP_TASK_OVERDUE", t, {
      employeeIds: [...t.members.map((m) => m.employeeId), t.ownerId],
      fields: { ownerName: who },
    });
  }

  return { reminders, overdue: late };
}
