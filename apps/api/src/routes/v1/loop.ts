import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { prisma } from "@cadb/db";
import type { JwtPayload } from "@cadb/types";
import { createWriteStream, mkdirSync, unlinkSync } from "fs";
import { join, dirname, extname } from "path";
import { fileURLToPath } from "url";
import { randomUUID } from "crypto";
import { pipeline } from "stream/promises";
import { authenticate } from "../../middleware/authenticate.js";
import { WORKING_STATUSES } from "../../utils/staffStatus.js";
import {
  OPEN_STATUSES, isSuperAdmin, loadTaskAccess, parseDue,
  reportingChainBelow, taskAccess, visibleTaskWhere, type TaskWhere,
} from "../../utils/loop.js";
import { excerpt, notifyLoop } from "../../utils/notify/loop.js";
import {
  REMINDER_TYPES, computeReminderAt, deleteFromGoogleCalendar, syncToGoogleCalendar,
} from "../../utils/googleCalendarSync.js";

/**
 * Loop — task management. Who can see what lives in utils/loop.ts; every
 * endpoint here goes through it, and a task the caller may not see answers 404
 * exactly like one that does not exist.
 */

const __dirname = dirname(fileURLToPath(import.meta.url));
const UPLOADS_DIR = join(__dirname, "../../../uploads/loop");
mkdirSync(UPLOADS_DIR, { recursive: true });

const ALLOWED_MIME = new Set([
  "image/jpeg", "image/png", "image/webp", "image/gif",
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "text/plain", "text/csv",
]);

const PERSON = { id: true, firstName: true, lastName: true, employeeCode: true, photoUrl: true } as const;
const STATUSES = ["TODO", "IN_PROGRESS", "BLOCKED", "DONE", "CANCELLED"] as const;
const PRIORITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"] as const;
const MAX_PEOPLE = 50;

const fail = (reply: FastifyReply, statusCode: number, error: string, details?: unknown) =>
  reply.status(statusCode).send({ success: false, error, statusCode, ...(details ? { details } : {}) });
const notFound = (reply: FastifyReply) => fail(reply, 404, "Task not found");
const name = (p: { firstName: string; lastName: string } | null | undefined) =>
  p ? `${p.firstName} ${p.lastName}`.trim() : "Someone";

const idList = z.array(z.string().min(1)).max(MAX_PEOPLE);
const dueField = z.string().refine((v) => parseDue(v) !== null, "Invalid due date");

const createSchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(200),
  description: z.string().max(10000).optional().nullable(),
  dueDate: dueField.optional().nullable(),
  priority: z.enum(PRIORITIES).default("MEDIUM"),
  assigneeIds: idList.default([]),
  stakeholderIds: idList.default([]),
  isPrivate: z.boolean().default(false),
  category: z.string().trim().max(60).optional().nullable(),
  reminderType: z.enum(REMINDER_TYPES).default("NONE"),
  reminderAt: z.string().datetime().optional().nullable(),
});

const updateSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(10000).nullable().optional(),
  dueDate: dueField.nullable().optional(),
  priority: z.enum(PRIORITIES).optional(),
  status: z.enum(STATUSES).optional(),
  category: z.string().trim().max(60).nullable().optional(),
  reminderType: z.enum(REMINDER_TYPES).optional(),
  reminderAt: z.string().datetime().nullable().optional(),
  ownerId: z.string().min(1).optional(),
  /** Only ever false: a private to-do can be turned into a shared task, not the reverse. */
  isPrivate: z.literal(false).optional(),
});

const membersSchema = z.object({ assigneeIds: idList, stakeholderIds: idList });

const commentSchema = z.object({
  body: z.string().trim().min(1, "Comment is empty").max(5000),
  parentId: z.string().optional().nullable(),
  mentionIds: z.array(z.string()).max(MAX_PEOPLE).default([]),
});

/** Only people still on staff can be put on a task. Returns the ids that are not. */
async function notWorking(ids: string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const found = await prisma.employee.findMany({
    where: { id: { in: ids }, deletedAt: null, status: { in: [...WORKING_STATUSES] } },
    select: { id: true },
  });
  const ok = new Set(found.map((e) => e.id));
  return ids.filter((id) => !ok.has(id));
}

/** Mirror a private task into its owner's calendar; best-effort. */
async function syncCalendar(task: {
  id: string; ownerId: string; isPrivate: boolean; title: string; description: string | null;
  dueDate: Date | null; reminderAt: Date | null; googleEventId: string | null; status: string;
}) {
  const live = task.isPrivate && task.dueDate && task.status !== "CANCELLED";
  if (!live) {
    if (task.googleEventId) {
      await deleteFromGoogleCalendar(task.ownerId, task.googleEventId);
      await prisma.loopTask.update({ where: { id: task.id }, data: { googleEventId: null } });
    }
    return;
  }
  const eventId = await syncToGoogleCalendar(task.ownerId, { ...task, dueDate: task.dueDate! });
  if (eventId && eventId !== task.googleEventId) {
    await prisma.loopTask.update({ where: { id: task.id }, data: { googleEventId: eventId } });
  }
}

export async function loopRoutes(fastify: FastifyInstance) {
  fastify.addHook("preHandler", authenticate);

  // ── Who am I in Loop: drives tabs and the sidebar badge ─────────────────────
  fastify.get("/me", async (request, reply) => {
    const user = request.user as JwtPayload;
    const [below, overdue, calendar] = await Promise.all([
      reportingChainBelow(user.sub),
      prisma.loopTask.count({
        where: {
          status: { in: [...OPEN_STATUSES] },
          dueDate: { lt: new Date() },
          members: { some: { employeeId: user.sub, role: "ASSIGNEE" } },
        },
      }),
      prisma.googleCalendarConnection.findUnique({ where: { employeeId: user.sub }, select: { id: true } }),
    ]);
    return reply.send({
      success: true,
      data: {
        id: user.sub,
        isSuperAdmin: isSuperAdmin(user),
        hasTeam: below.length > 0 || isSuperAdmin(user),
        overdue,
        calendarConnected: !!calendar,
      },
    });
  });

  // ── People picker: anyone can assign to anyone on staff ────────────────────
  fastify.get("/people", async (request, reply) => {
    const q = request.query as { search?: string };
    const search = (q.search ?? "").trim();
    const people = await prisma.employee.findMany({
      where: {
        deletedAt: null,
        status: { in: [...WORKING_STATUSES] },
        ...(search ? {
          OR: [
            { firstName: { contains: search, mode: "insensitive" as const } },
            { lastName: { contains: search, mode: "insensitive" as const } },
            { employeeCode: { contains: search, mode: "insensitive" as const } },
          ],
        } : {}),
      },
      select: {
        ...PERSON,
        designation: { select: { title: true } },
        department: { select: { name: true } },
      },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
    });
    return reply.send({
      success: true,
      data: people.map((p) => ({
        id: p.id, firstName: p.firstName, lastName: p.lastName, employeeCode: p.employeeCode, photoUrl: p.photoUrl,
        designation: p.designation?.title ?? null, department: p.department?.name ?? null,
      })),
    });
  });

  // ── List ───────────────────────────────────────────────────────────────────
  // scope: mine (assigned to me) | created (I own, shared) | watching | team | all
  // status: open (default) | done | all | one LoopTaskStatus
  fastify.get("/tasks", async (request, reply) => {
    const user = request.user as JwtPayload;
    const q = request.query as Record<string, string | undefined>;
    const scope = q.scope ?? "mine";
    const me = user.sub;

    const below = await reportingChainBelow(me);
    const and: TaskWhere[] = [await visibleTaskWhere(user, below)];

    if (scope === "mine") and.push({ members: { some: { employeeId: me, role: "ASSIGNEE" } } });
    else if (scope === "created") and.push({ ownerId: me, isPrivate: false });
    else if (scope === "watching") and.push({ members: { some: { employeeId: me, role: "STAKEHOLDER" } } });
    else if (scope === "team") {
      if (!isSuperAdmin(user)) {
        if (below.length === 0) return reply.send({ success: true, data: [] });
        and.push({ OR: [{ ownerId: { in: below } }, { members: { some: { employeeId: { in: below }, role: "ASSIGNEE" } } }] });
      }
      and.push({ isPrivate: false });
    } else if (scope !== "all") {
      return fail(reply, 400, "Unknown scope");
    }

    if (q.personId) and.push({ members: { some: { employeeId: q.personId, role: "ASSIGNEE" } } });

    const status = q.status ?? "open";
    if (status === "open") and.push({ status: { in: [...OPEN_STATUSES] } });
    else if (status === "done") and.push({ status: "DONE" });
    else if (status === "overdue") and.push({ status: { in: [...OPEN_STATUSES] }, dueDate: { lt: new Date() } });
    else if ((STATUSES as readonly string[]).includes(status)) and.push({ status });
    else if (status !== "all") return fail(reply, 400, "Unknown status");

    const search = (q.q ?? "").trim();
    if (search) {
      and.push({ OR: [
        { title: { contains: search, mode: "insensitive" } },
        { description: { contains: search, mode: "insensitive" } },
      ] });
    }

    const closedFirst = status === "done";
    const tasks = await prisma.loopTask.findMany({
      where: { AND: and },
      select: {
        id: true, title: true, status: true, priority: true, dueDate: true, isPrivate: true, category: true,
        completedAt: true, createdAt: true, updatedAt: true,
        owner: { select: PERSON },
        members: { select: { role: true, employee: { select: PERSON } }, orderBy: { addedAt: "asc" } },
        _count: { select: { comments: true, attachments: true } },
      },
      orderBy: closedFirst
        ? [{ completedAt: { sort: "desc", nulls: "last" } }, { updatedAt: "desc" }]
        : [{ dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }],
      take: 500,
    });

    return reply.send({
      success: true,
      data: tasks.map(({ members, _count, ...t }) => ({
        ...t,
        assignees: members.filter((m) => m.role === "ASSIGNEE").map((m) => m.employee),
        stakeholders: members.filter((m) => m.role === "STAKEHOLDER").map((m) => m.employee),
        commentCount: _count.comments,
        attachmentCount: _count.attachments,
      })),
    });
  });

  // ── Team: who's doing what ─────────────────────────────────────────────────
  fastify.get("/team", async (request, reply) => {
    const user = request.user as JwtPayload;
    const ids = isSuperAdmin(user)
      ? (await prisma.employee.findMany({
          where: { deletedAt: null, status: { in: [...WORKING_STATUSES] }, id: { not: user.sub } },
          select: { id: true },
        })).map((e) => e.id)
      : await reportingChainBelow(user.sub);
    if (ids.length === 0) return reply.send({ success: true, data: [] });

    const [people, counts] = await Promise.all([
      prisma.employee.findMany({
        where: { id: { in: ids }, deletedAt: null, status: { in: [...WORKING_STATUSES] } },
        select: { ...PERSON, reportingToId: true, designation: { select: { title: true } }, department: { select: { name: true } } },
      }),
      prisma.$queryRaw<{ employeeId: string; open: bigint; overdue: bigint; blocked: bigint; done7: bigint }[]>`
        SELECT m."employeeId",
          count(*) FILTER (WHERE t."status" IN ('TODO','IN_PROGRESS','BLOCKED'))                              AS "open",
          count(*) FILTER (WHERE t."status" IN ('TODO','IN_PROGRESS','BLOCKED') AND t."dueDate" < now())   AS "overdue",
          count(*) FILTER (WHERE t."status" = 'BLOCKED')                                                     AS "blocked",
          count(*) FILTER (WHERE t."status" = 'DONE' AND t."completedAt" >= now() - interval '7 days')       AS "done7"
        FROM "LoopTaskMember" m JOIN "LoopTask" t ON t."id" = m."taskId"
        WHERE m."role" = 'ASSIGNEE' AND t."isPrivate" = false AND m."employeeId" = ANY(${ids})
        GROUP BY m."employeeId"`,
    ]);
    const byId = new Map(counts.map((c) => [c.employeeId, c]));
    const rows = people.map((p) => {
      const c = byId.get(p.id);
      return {
        id: p.id, firstName: p.firstName, lastName: p.lastName, employeeCode: p.employeeCode, photoUrl: p.photoUrl,
        designation: p.designation?.title ?? null, department: p.department?.name ?? null,
        direct: p.reportingToId === user.sub,
        open: Number(c?.open ?? 0), overdue: Number(c?.overdue ?? 0),
        blocked: Number(c?.blocked ?? 0), doneThisWeek: Number(c?.done7 ?? 0),
      };
    });
    rows.sort((a, b) => b.overdue - a.overdue || b.open - a.open || a.firstName.localeCompare(b.firstName));
    return reply.send({ success: true, data: rows });
  });

  // ── Detail ─────────────────────────────────────────────────────────────────
  fastify.get("/tasks/:id", async (request, reply) => {
    const user = request.user as JwtPayload;
    const { id } = request.params as { id: string };
    const task = await prisma.loopTask.findUnique({
      where: { id },
      include: {
        owner: { select: PERSON },
        members: { include: { employee: { select: PERSON } }, orderBy: { addedAt: "asc" } },
        comments: { include: { author: { select: PERSON } }, orderBy: { createdAt: "asc" } },
        activity: { include: { actor: { select: PERSON } }, orderBy: { createdAt: "asc" } },
        attachments: { include: { uploadedBy: { select: PERSON } }, orderBy: { createdAt: "asc" } },
      },
    });
    if (!task) return notFound(reply);
    const access = await taskAccess(user, task);
    if (!access) return notFound(reply);

    const { members, dueSoonSentAt, overdueSentAt, googleEventId, ...rest } = task;
    return reply.send({
      success: true,
      data: {
        ...rest,
        assignees: members.filter((m) => m.role === "ASSIGNEE").map((m) => m.employee),
        stakeholders: members.filter((m) => m.role === "STAKEHOLDER").map((m) => m.employee),
        access,
        can: {
          edit: access === "MANAGE",
          changeStatus: access !== "VIEW",
          attach: access !== "VIEW",
          comment: true,
          delete: access === "MANAGE",
        },
      },
    });
  });

  // ── Create ─────────────────────────────────────────────────────────────────
  fastify.post("/tasks", async (request, reply) => {
    const user = request.user as JwtPayload;
    const parsed = createSchema.safeParse(request.body);
    if (!parsed.success) return fail(reply, 400, parsed.error.issues[0].message, parsed.error.flatten().fieldErrors);
    const d = parsed.data;
    const me = user.sub;

    // A private task is a personal to-do: its owner is its only assignee.
    let assigneeIds = d.isPrivate ? [me] : [...new Set(d.assigneeIds)];
    if (assigneeIds.length === 0) assigneeIds = [me];
    const assigneeSet = new Set(assigneeIds);
    const stakeholderIds = d.isPrivate ? [] : [...new Set(d.stakeholderIds)].filter((x) => !assigneeSet.has(x) && x !== me);

    const bad = await notWorking([...assigneeIds, ...stakeholderIds]);
    if (bad.length) return fail(reply, 400, "Some of the people chosen are not on staff");

    const dueDate = parseDue(d.dueDate);
    const reminderAt = d.isPrivate && dueDate
      ? computeReminderAt(dueDate, d.reminderType, d.reminderAt ? new Date(d.reminderAt) : undefined)
      : null;

    const task = await prisma.loopTask.create({
      data: {
        title: d.title,
        description: d.description || null,
        dueDate,
        priority: d.priority,
        isPrivate: d.isPrivate,
        category: d.category || null,
        ownerId: me,
        reminderType: d.isPrivate ? d.reminderType : "NONE",
        reminderAt,
        members: {
          create: [
            ...assigneeIds.map((employeeId) => ({ employeeId, role: "ASSIGNEE" as const })),
            ...stakeholderIds.map((employeeId) => ({ employeeId, role: "STAKEHOLDER" as const })),
          ],
        },
        activity: { create: { actorId: me, type: "CREATED" } },
      },
    });

    await syncCalendar(task);
    await notifyLoop("LOOP_TASK_ASSIGNED", task, {
      employeeIds: assigneeIds, actorId: me,
      fields: d.description ? { commentExcerpt: excerpt(d.description, 300) } : undefined,
    });
    await notifyLoop("LOOP_TASK_SHARED", task, { employeeIds: stakeholderIds, actorId: me });

    return reply.status(201).send({ success: true, data: { id: task.id } });
  });

  // ── Update ─────────────────────────────────────────────────────────────────
  fastify.patch("/tasks/:id", async (request, reply) => {
    const user = request.user as JwtPayload;
    const { id } = request.params as { id: string };
    const parsed = updateSchema.safeParse(request.body);
    if (!parsed.success) return fail(reply, 400, parsed.error.issues[0].message, parsed.error.flatten().fieldErrors);
    const d = parsed.data;

    const found = await loadTaskAccess(user, id);
    if (!found) return notFound(reply);
    const { access } = found;

    const touchesMore = Object.keys(d).some((k) => k !== "status");
    if (access === "VIEW") return fail(reply, 403, "You can follow this task and comment, but not change it");
    if (access === "WORK" && touchesMore) return fail(reply, 403, "Only the task's owner can edit its details");
    if (d.status === "CANCELLED" && access !== "MANAGE") return fail(reply, 403, "Only the task's owner can cancel it");

    const existing = await prisma.loopTask.findUniqueOrThrow({ where: { id } });
    const data: Record<string, unknown> = {};
    const log: { type: string; data: object }[] = [];

    if (d.title !== undefined && d.title !== existing.title) {
      data.title = d.title;
      log.push({ type: "TITLE", data: { from: existing.title, to: d.title } });
    }
    if (d.description !== undefined) data.description = d.description || null;
    if (d.category !== undefined) data.category = d.category || null;
    if (d.priority !== undefined && d.priority !== existing.priority) {
      data.priority = d.priority;
      log.push({ type: "PRIORITY", data: { from: existing.priority, to: d.priority } });
    }

    let dueDate = existing.dueDate;
    if (d.dueDate !== undefined) {
      dueDate = parseDue(d.dueDate);
      if ((dueDate?.getTime() ?? null) !== (existing.dueDate?.getTime() ?? null)) {
        data.dueDate = dueDate;
        // A new deadline earns its own reminder and overdue notice.
        data.dueSoonSentAt = null;
        data.overdueSentAt = null;
        log.push({ type: "DUE_DATE", data: { from: existing.dueDate, to: dueDate } });
      }
    }

    if (d.status !== undefined && d.status !== existing.status) {
      data.status = d.status;
      data.completedAt = d.status === "DONE" ? new Date() : null;
      log.push({ type: "STATUS", data: { from: existing.status, to: d.status } });
    }

    if (d.isPrivate === false && existing.isPrivate) {
      data.isPrivate = false;
      data.reminderType = "NONE";
      data.reminderAt = null;
      log.push({ type: "SHARED", data: {} });
    }

    if (existing.isPrivate && data.isPrivate !== false && (d.reminderType !== undefined || d.reminderAt !== undefined || d.dueDate !== undefined)) {
      const rType = d.reminderType ?? existing.reminderType;
      data.reminderType = rType;
      data.reminderAt = dueDate
        ? computeReminderAt(dueDate, rType, d.reminderAt ? new Date(d.reminderAt) : existing.reminderAt ?? undefined)
        : null;
    }

    let newOwner: { id: string; firstName: string; lastName: string } | null = null;
    if (d.ownerId !== undefined && d.ownerId !== existing.ownerId) {
      if (existing.isPrivate && data.isPrivate !== false) return fail(reply, 400, "Share this to-do before handing it to someone else");
      if ((await notWorking([d.ownerId])).length) return fail(reply, 400, "The new owner is not on staff");
      newOwner = await prisma.employee.findUnique({ where: { id: d.ownerId }, select: { id: true, firstName: true, lastName: true } });
      data.ownerId = d.ownerId;
      log.push({ type: "OWNER", data: { from: existing.ownerId, to: d.ownerId, name: name(newOwner) } });
    }

    const updated = await prisma.$transaction(async (tx) => {
      const t = await tx.loopTask.update({ where: { id }, data });
      if (newOwner) {
        // The previous owner keeps following the task, and the new owner is not also listed as a member.
        await tx.loopTaskMember.deleteMany({ where: { taskId: id, employeeId: newOwner.id, role: "STAKEHOLDER" } });
        await tx.loopTaskMember.upsert({
          where: { taskId_employeeId: { taskId: id, employeeId: existing.ownerId } },
          create: { taskId: id, employeeId: existing.ownerId, role: "STAKEHOLDER" },
          update: {},
        });
      }
      if (log.length) {
        await tx.loopActivity.createMany({ data: log.map((l) => ({ taskId: id, actorId: user.sub, type: l.type, data: l.data })) });
      }
      return t;
    });

    await syncCalendar(updated);

    if (d.status !== undefined && d.status !== existing.status) {
      const members = await prisma.loopTaskMember.findMany({ where: { taskId: id }, select: { employeeId: true } });
      await notifyLoop("LOOP_TASK_STATUS_CHANGED", updated, {
        employeeIds: [updated.ownerId, ...members.map((m) => m.employeeId)], actorId: user.sub,
      });
    }
    if (newOwner) {
      await notifyLoop("LOOP_TASK_SHARED", updated, { employeeIds: [newOwner.id], actorId: user.sub });
    }

    return reply.send({ success: true, data: { id } });
  });

  // ── People on a task ───────────────────────────────────────────────────────
  fastify.put("/tasks/:id/members", async (request, reply) => {
    const user = request.user as JwtPayload;
    const { id } = request.params as { id: string };
    const parsed = membersSchema.safeParse(request.body);
    if (!parsed.success) return fail(reply, 400, parsed.error.issues[0].message);

    const found = await loadTaskAccess(user, id);
    if (!found) return notFound(reply);
    if (found.access !== "MANAGE") return fail(reply, 403, "Only the task's owner can change who is on it");
    if (found.task.isPrivate) return fail(reply, 400, "Share this to-do before adding people to it");

    const assigneeIds = [...new Set(parsed.data.assigneeIds)];
    if (assigneeIds.length === 0) return fail(reply, 400, "A task needs at least one assignee");
    const assigneeSet = new Set(assigneeIds);
    const stakeholderIds = [...new Set(parsed.data.stakeholderIds)]
      .filter((x) => !assigneeSet.has(x) && x !== found.task.ownerId);

    const current = found.task.members;
    const was = new Map(current.map((m) => [m.employeeId, m.role]));
    const want = new Map<string, "ASSIGNEE" | "STAKEHOLDER">([
      ...stakeholderIds.map((x) => [x, "STAKEHOLDER"] as const),
      ...assigneeIds.map((x) => [x, "ASSIGNEE"] as const),
    ]);

    const added = [...want].filter(([x, role]) => was.get(x) !== role);
    const bad = await notWorking(added.map(([x]) => x));
    if (bad.length) return fail(reply, 400, "Some of the people chosen are not on staff");

    const names = new Map(
      (await prisma.employee.findMany({
        where: { id: { in: [...new Set([...was.keys(), ...want.keys()])] } },
        select: { id: true, firstName: true, lastName: true },
      })).map((e) => [e.id, name(e)]),
    );

    const log: { type: string; data: object }[] = [];
    for (const [x, role] of was) {
      if (want.get(x) !== role) log.push({ type: `${role}_REMOVED`, data: { employeeId: x, name: names.get(x) } });
    }
    for (const [x, role] of added) log.push({ type: `${role}_ADDED`, data: { employeeId: x, name: names.get(x) } });

    await prisma.$transaction(async (tx) => {
      await tx.loopTaskMember.deleteMany({ where: { taskId: id, employeeId: { notIn: [...want.keys()] } } });
      for (const [employeeId, role] of want) {
        await tx.loopTaskMember.upsert({
          where: { taskId_employeeId: { taskId: id, employeeId } },
          create: { taskId: id, employeeId, role },
          update: { role },
        });
      }
      if (log.length) {
        await tx.loopActivity.createMany({ data: log.map((l) => ({ taskId: id, actorId: user.sub, type: l.type, data: l.data })) });
      }
    });

    const task = await prisma.loopTask.findUniqueOrThrow({ where: { id } });
    await notifyLoop("LOOP_TASK_ASSIGNED", task, {
      employeeIds: added.filter(([, r]) => r === "ASSIGNEE").map(([x]) => x), actorId: user.sub,
    });
    await notifyLoop("LOOP_TASK_SHARED", task, {
      employeeIds: added.filter(([, r]) => r === "STAKEHOLDER").map(([x]) => x), actorId: user.sub,
    });

    return reply.send({ success: true, data: { id } });
  });

  // ── Delete ─────────────────────────────────────────────────────────────────
  fastify.delete("/tasks/:id", async (request, reply) => {
    const user = request.user as JwtPayload;
    const { id } = request.params as { id: string };
    const found = await loadTaskAccess(user, id);
    if (!found) return notFound(reply);
    if (found.access !== "MANAGE") return fail(reply, 403, "Only the task's owner can delete it");

    const task = await prisma.loopTask.findUniqueOrThrow({ where: { id }, select: { ownerId: true, googleEventId: true } });
    if (task.googleEventId) await deleteFromGoogleCalendar(task.ownerId, task.googleEventId);
    // Comment replies reference their parent with NO ACTION, so clear them before the cascade.
    await prisma.$transaction([
      prisma.loopComment.updateMany({ where: { taskId: id }, data: { parentId: null } }),
      prisma.loopTask.delete({ where: { id } }),
    ]);
    return reply.send({ success: true, data: null });
  });

  // ── Comments ───────────────────────────────────────────────────────────────
  fastify.post("/tasks/:id/comments", async (request, reply) => {
    const user = request.user as JwtPayload;
    const { id } = request.params as { id: string };
    const parsed = commentSchema.safeParse(request.body);
    if (!parsed.success) return fail(reply, 400, parsed.error.issues[0].message);
    const d = parsed.data;

    const found = await loadTaskAccess(user, id);
    if (!found) return notFound(reply);

    if (d.parentId) {
      const parent = await prisma.loopComment.findFirst({ where: { id: d.parentId, taskId: id }, select: { id: true } });
      if (!parent) return fail(reply, 400, "The comment you replied to no longer exists");
    }

    // Mentions reach only people already on the task, so a mention can never
    // hand someone a task they were not meant to see.
    const onTask = new Set([found.task.ownerId, ...found.task.members.map((m) => m.employeeId)]);
    const mentionIds = [...new Set(d.mentionIds)].filter((x) => onTask.has(x) && x !== user.sub);

    const comment = await prisma.loopComment.create({
      data: { taskId: id, authorId: user.sub, body: d.body, parentId: d.parentId || null, mentionIds },
      include: { author: { select: PERSON } },
    });
    await prisma.loopTask.update({ where: { id }, data: { updatedAt: new Date() } });

    const task = await prisma.loopTask.findUniqueOrThrow({ where: { id } });
    const fields = { commentExcerpt: excerpt(d.body) };
    await notifyLoop("LOOP_TASK_MENTIONED", task, { employeeIds: mentionIds, actorId: user.sub, fields });
    const mentioned = new Set(mentionIds);
    await notifyLoop("LOOP_TASK_COMMENTED", task, {
      employeeIds: [...onTask].filter((x) => !mentioned.has(x)), actorId: user.sub, fields,
    });

    return reply.status(201).send({ success: true, data: comment });
  });

  fastify.patch("/tasks/:id/comments/:commentId", async (request, reply) => {
    const user = request.user as JwtPayload;
    const { id, commentId } = request.params as { id: string; commentId: string };
    const parsed = z.object({ body: z.string().trim().min(1).max(5000) }).safeParse(request.body);
    if (!parsed.success) return fail(reply, 400, "Comment is empty");

    const found = await loadTaskAccess(user, id);
    if (!found) return notFound(reply);
    const comment = await prisma.loopComment.findFirst({ where: { id: commentId, taskId: id } });
    if (!comment) return fail(reply, 404, "Comment not found");
    if (comment.authorId !== user.sub) return fail(reply, 403, "You can only edit your own comments");

    await prisma.loopComment.update({ where: { id: commentId }, data: { body: parsed.data.body, editedAt: new Date() } });
    return reply.send({ success: true, data: { id: commentId } });
  });

  fastify.delete("/tasks/:id/comments/:commentId", async (request, reply) => {
    const user = request.user as JwtPayload;
    const { id, commentId } = request.params as { id: string; commentId: string };
    const found = await loadTaskAccess(user, id);
    if (!found) return notFound(reply);
    const comment = await prisma.loopComment.findFirst({ where: { id: commentId, taskId: id } });
    if (!comment) return fail(reply, 404, "Comment not found");
    if (comment.authorId !== user.sub && found.access !== "MANAGE") {
      return fail(reply, 403, "You can only delete your own comments");
    }

    // Take the whole thread under it, deepest first.
    const doomed: string[] = [commentId];
    for (let frontier = [commentId]; frontier.length; ) {
      const kids = await prisma.loopComment.findMany({ where: { parentId: { in: frontier } }, select: { id: true } });
      frontier = kids.map((k) => k.id);
      doomed.push(...frontier);
    }
    await prisma.$transaction(doomed.reverse().map((cid) => prisma.loopComment.delete({ where: { id: cid } })));
    return reply.send({ success: true, data: null });
  });

  // ── Attachments ────────────────────────────────────────────────────────────
  fastify.post("/tasks/:id/attachments", async (request, reply) => {
    const user = request.user as JwtPayload;
    const { id } = request.params as { id: string };
    const found = await loadTaskAccess(user, id);
    if (!found) return notFound(reply);
    if (found.access === "VIEW") return fail(reply, 403, "Only the owner and assignees can attach files");

    const file = await request.file();
    if (!file) return fail(reply, 400, "No file uploaded");
    if (!ALLOWED_MIME.has(file.mimetype)) return fail(reply, 400, "That file type is not allowed");

    const ext = (extname(file.filename) || ".bin").toLowerCase().replace(/[^.a-z0-9]/g, "");
    const stored = `${randomUUID()}${ext}`;
    const path = join(UPLOADS_DIR, stored);
    await pipeline(file.file, createWriteStream(path));
    if (file.file.truncated) {
      try { unlinkSync(path); } catch { /* already gone */ }
      return fail(reply, 413, "File is too large (5 MB max)");
    }

    const attachment = await prisma.loopAttachment.create({
      data: {
        taskId: id, uploadedById: user.sub, url: `/uploads/loop/${stored}`, name: file.filename,
        size: file.file.bytesRead, mimeType: file.mimetype,
      },
    });
    await prisma.loopActivity.create({ data: { taskId: id, actorId: user.sub, type: "ATTACHMENT", data: { name: file.filename } } });
    return reply.status(201).send({ success: true, data: attachment });
  });

  fastify.delete("/tasks/:id/attachments/:attachmentId", async (request, reply) => {
    const user = request.user as JwtPayload;
    const { id, attachmentId } = request.params as { id: string; attachmentId: string };
    const found = await loadTaskAccess(user, id);
    if (!found) return notFound(reply);
    const att = await prisma.loopAttachment.findFirst({ where: { id: attachmentId, taskId: id } });
    if (!att) return fail(reply, 404, "Attachment not found");
    if (att.uploadedById !== user.sub && found.access !== "MANAGE") {
      return fail(reply, 403, "You can only remove files you attached");
    }
    await prisma.loopAttachment.delete({ where: { id: attachmentId } });
    return reply.send({ success: true, data: null });
  });
}

