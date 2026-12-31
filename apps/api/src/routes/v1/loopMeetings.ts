import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { prisma } from "@cadb/db";
import type { JwtPayload } from "@cadb/types";
import { authenticate } from "../../middleware/authenticate.js";
import {
  OPEN_STATUSES, PERSON, isSuperAdmin, meetingAccess, meetingItemsWhere, myMeetingsWhere, notWorking, parseDue,
  taskRowSelect, toTaskRow, type TaskWhere,
} from "../../utils/loop.js";
import { excerpt, notifyLoop, notifyLoopMeeting } from "../../utils/notify/loop.js";

/**
 * Loop meetings: agenda, minutes, decisions, and the action items raised in
 * them (ordinary Loop tasks with meetingId set, owned by the organiser).
 *
 * Who sees a meeting: its organiser, its attendees and the Super Admin — no one
 * else, managers included (404, as for tasks). Inside it, the organiser,
 * note-takers and the Super Admin see every action item; an attendee sees only
 * the items they are on.
 *
 * Meetings of a recurring series share a seriesId. "Schedule next" copies the
 * meeting forward, and each meeting shows the still-open items of the earlier
 * ones in its series as "carried over".
 */

const MAX_PEOPLE = 100;
const PRIORITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"] as const;
const MEETING_STATUSES = ["SCHEDULED", "HELD", "CANCELLED"] as const;

const fail = (reply: FastifyReply, statusCode: number, error: string, details?: unknown) =>
  reply.status(statusCode).send({ success: false, error, statusCode, ...(details ? { details } : {}) });
const notFound = (reply: FastifyReply) => fail(reply, 404, "Meeting not found");

const idList = z.array(z.string().min(1)).max(MAX_PEOPLE);
const instant = z.string().datetime({ offset: true });
const longText = z.string().max(50000).nullable().optional();

const createSchema = z.object({
  title: z.string().trim().min(1, "Give the meeting a title").max(200),
  startsAt: instant,
  endsAt: instant.nullable().optional(),
  location: z.string().trim().max(300).nullable().optional(),
  agenda: longText,
  attendeeIds: idList.default([]),
  noteTakerIds: idList.default([]),
});

const updateSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  startsAt: instant.optional(),
  endsAt: instant.nullable().optional(),
  location: z.string().trim().max(300).nullable().optional(),
  agenda: longText,
  minutes: longText,
  decisions: longText,
  status: z.enum(MEETING_STATUSES).optional(),
});

const attendeesSchema = z.object({ attendeeIds: idList, noteTakerIds: idList.default([]) });

const itemSchema = z.object({
  title: z.string().trim().min(1, "Give the action item a title").max(200),
  description: z.string().max(10000).nullable().optional(),
  assigneeIds: idList.min(1, "Pick who will do it"),
  stakeholderIds: idList.default([]),
  dueDate: z.string().refine((v) => parseDue(v) !== null, "Invalid due date").nullable().optional(),
  priority: z.enum(PRIORITIES).default("MEDIUM"),
});

const nextSchema = z.object({ startsAt: instant, endsAt: instant.nullable().optional() });

/** Fields only the organiser (or Super Admin) may change; note-takers get the rest. */
const NOTES_FIELDS = new Set(["agenda", "minutes", "decisions"]);

const ATTENDEE_SELECT = { select: { employeeId: true, isNoteTaker: true } } as const;

/** Midnight today in IST — "upcoming" keeps today's meetings until the day is over. */
function startOfTodayIst(): Date {
  const day = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  return new Date(`${day}T00:00:00+05:30`);
}

function checkTimes(startsAt: Date, endsAt: Date | null): string | null {
  if (endsAt && endsAt.getTime() <= startsAt.getTime()) return "The meeting must end after it starts";
  return null;
}

/** Attendees exclude the organiser; note-takers are always attendees. */
function seatList(organizerId: string, attendeeIds: string[], noteTakerIds: string[]) {
  const notes = new Set(noteTakerIds.filter((x) => x !== organizerId));
  const all = [...new Set([...attendeeIds, ...notes])].filter((x) => x !== organizerId);
  return all.map((employeeId) => ({ employeeId, isNoteTaker: notes.has(employeeId) }));
}

async function loadMeetingAccess(user: JwtPayload, id: string) {
  const meeting = await prisma.loopMeeting.findUnique({ where: { id }, include: { attendees: ATTENDEE_SELECT } });
  if (!meeting) return null;
  const access = meetingAccess(user, meeting);
  return access ? { meeting, access } : null;
}

const everyoneIn = (m: { organizerId: string; attendees: { employeeId: string }[] }) =>
  [m.organizerId, ...m.attendees.map((a) => a.employeeId)];

export async function loopMeetingRoutes(fastify: FastifyInstance) {
  fastify.addHook("preHandler", authenticate);

  // ── List ───────────────────────────────────────────────────────────────────
  // when: upcoming (today onwards, default) | past | all;  everyone=1 (Super Admin only)
  fastify.get("/meetings", async (request, reply) => {
    const user = request.user as JwtPayload;
    const q = request.query as Record<string, string | undefined>;
    const when = q.when ?? "upcoming";
    const and: TaskWhere[] = [];

    if (!(q.everyone === "1" && isSuperAdmin(user))) and.push(myMeetingsWhere(user));
    const today = startOfTodayIst();
    if (when === "upcoming") and.push({ startsAt: { gte: today } });
    else if (when === "past") and.push({ startsAt: { lt: today } });
    else if (when !== "all") return fail(reply, 400, "Unknown filter");

    const search = (q.q ?? "").trim();
    if (search) {
      and.push({ OR: [
        { title: { contains: search, mode: "insensitive" } },
        { agenda: { contains: search, mode: "insensitive" } },
        { minutes: { contains: search, mode: "insensitive" } },
      ] });
    }

    const meetings = await prisma.loopMeeting.findMany({
      where: { AND: and },
      select: {
        id: true, title: true, startsAt: true, endsAt: true, location: true, status: true, seriesId: true, organizerId: true,
        organizer: { select: PERSON },
        attendees: { select: { isNoteTaker: true, employeeId: true, employee: { select: PERSON } }, orderBy: { addedAt: "asc" } },
      },
      orderBy: { startsAt: when === "upcoming" ? "asc" : "desc" },
      take: 300,
    });

    // Action-item counts, each meeting counted the way its viewer sees it.
    const items = meetings.length
      ? await prisma.loopTask.findMany({
          where: { meetingId: { in: meetings.map((m) => m.id) } },
          select: { meetingId: true, status: true, ownerId: true, members: { select: { employeeId: true } } },
        })
      : [];
    const me = user.sub;

    return reply.send({
      success: true,
      data: meetings.map((m) => {
        const access = meetingAccess(user, m)!;
        const mine = items.filter((t) => t.meetingId === m.id && (
          access !== "VIEW" || t.ownerId === me || t.members.some((x) => x.employeeId === me)
        ));
        return {
          id: m.id, title: m.title, startsAt: m.startsAt, endsAt: m.endsAt, location: m.location,
          status: m.status, seriesId: m.seriesId, organizer: m.organizer,
          attendees: m.attendees.map((a) => ({ ...a.employee, isNoteTaker: a.isNoteTaker })),
          access,
          itemCount: mine.length,
          openItemCount: mine.filter((t) => (OPEN_STATUSES as readonly string[]).includes(t.status)).length,
        };
      }),
    });
  });

  // ── Detail ─────────────────────────────────────────────────────────────────
  fastify.get("/meetings/:id", async (request, reply) => {
    const user = request.user as JwtPayload;
    const { id } = request.params as { id: string };
    const meeting = await prisma.loopMeeting.findUnique({
      where: { id },
      include: {
        organizer: { select: PERSON },
        attendees: { include: { employee: { select: PERSON } }, orderBy: { addedAt: "asc" } },
      },
    });
    if (!meeting) return notFound(reply);
    const access = meetingAccess(user, meeting);
    if (!access) return notFound(reply);
    const me = user.sub;

    const items = await prisma.loopTask.findMany({
      where: { AND: [{ meetingId: id }, meetingItemsWhere(user, access)] },
      select: taskRowSelect(me),
      orderBy: { createdAt: "asc" },
    });

    // Still-open items from earlier meetings of the same series. Outside the
    // organiser's view, only items the viewer is on (or could see as that
    // meeting's organiser or note-taker) come along.
    let carryOver: unknown[] = [];
    let previous = null;
    let next = null;
    if (meeting.seriesId) {
      const scoped: TaskWhere = access === "MANAGE" ? {} : {
        OR: [
          { ownerId: me },
          { members: { some: { employeeId: me } } },
          { meeting: { organizerId: me } },
          { meeting: { attendees: { some: { employeeId: me, isNoteTaker: true } } } },
        ],
      };
      const carried = await prisma.loopTask.findMany({
        where: {
          AND: [
            { status: { in: [...OPEN_STATUSES] } },
            { meeting: { seriesId: meeting.seriesId, startsAt: { lt: meeting.startsAt }, id: { not: id } } },
            scoped,
          ],
        },
        select: taskRowSelect(me),
        orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
        take: 200,
      });
      carryOver = carried.map((t) => toTaskRow(user, t));

      const inSeries = { seriesId: meeting.seriesId, id: { not: id }, ...(isSuperAdmin(user) ? {} : myMeetingsWhere(user)) };
      const sib = { id: true, title: true, startsAt: true, status: true } as const;
      [previous, next] = await Promise.all([
        prisma.loopMeeting.findFirst({ where: { ...inSeries, startsAt: { lt: meeting.startsAt } }, select: sib, orderBy: { startsAt: "desc" } }),
        prisma.loopMeeting.findFirst({ where: { ...inSeries, startsAt: { gt: meeting.startsAt } }, select: sib, orderBy: { startsAt: "asc" } }),
      ]);
    }

    const { attendees, ...rest } = meeting;
    return reply.send({
      success: true,
      data: {
        ...rest,
        attendees: attendees.map((a) => ({ ...a.employee, isNoteTaker: a.isNoteTaker })),
        access,
        can: {
          edit: access === "MANAGE",
          writeNotes: access !== "VIEW",
          addItems: access !== "VIEW" && meeting.status !== "CANCELLED",
          delete: access === "MANAGE",
        },
        items: items.map((t) => toTaskRow(user, t)),
        carryOver,
        previous,
        next,
      },
    });
  });

  // ── Create ─────────────────────────────────────────────────────────────────
  fastify.post("/meetings", async (request, reply) => {
    const user = request.user as JwtPayload;
    const parsed = createSchema.safeParse(request.body);
    if (!parsed.success) return fail(reply, 400, parsed.error.issues[0].message, parsed.error.flatten().fieldErrors);
    const d = parsed.data;

    const startsAt = new Date(d.startsAt);
    const endsAt = d.endsAt ? new Date(d.endsAt) : null;
    const timeError = checkTimes(startsAt, endsAt);
    if (timeError) return fail(reply, 400, timeError);

    const seats = seatList(user.sub, d.attendeeIds, d.noteTakerIds);
    if ((await notWorking(seats.map((s) => s.employeeId))).length) {
      return fail(reply, 400, "Some of the people chosen are not on staff");
    }

    const meeting = await prisma.loopMeeting.create({
      data: {
        title: d.title, startsAt, endsAt, location: d.location || null, agenda: d.agenda || null,
        organizerId: user.sub,
        attendees: { create: seats },
      },
    });

    await notifyLoopMeeting("LOOP_MEETING_INVITED", meeting, {
      employeeIds: seats.map((s) => s.employeeId), actorId: user.sub,
      fields: d.agenda ? { commentExcerpt: excerpt(d.agenda, 400) } : undefined,
    });
    return reply.status(201).send({ success: true, data: { id: meeting.id } });
  });

  // ── Update ─────────────────────────────────────────────────────────────────
  fastify.patch("/meetings/:id", async (request, reply) => {
    const user = request.user as JwtPayload;
    const { id } = request.params as { id: string };
    const parsed = updateSchema.safeParse(request.body);
    if (!parsed.success) return fail(reply, 400, parsed.error.issues[0].message, parsed.error.flatten().fieldErrors);
    const d = parsed.data;

    const found = await loadMeetingAccess(user, id);
    if (!found) return notFound(reply);
    const { meeting, access } = found;
    if (access === "VIEW") return fail(reply, 403, "Only the organiser and note-takers can change this meeting");
    if (access === "NOTES" && Object.keys(d).some((k) => !NOTES_FIELDS.has(k))) {
      return fail(reply, 403, "Note-takers can write the agenda, minutes and decisions; the organiser changes the rest");
    }

    const data: Record<string, unknown> = {};
    if (d.title !== undefined) data.title = d.title;
    if (d.location !== undefined) data.location = d.location || null;
    for (const k of ["agenda", "minutes", "decisions"] as const) {
      if (d[k] !== undefined) data[k] = d[k] || null;
    }

    const startsAt = d.startsAt !== undefined ? new Date(d.startsAt) : meeting.startsAt;
    const endsAt = d.endsAt !== undefined ? (d.endsAt ? new Date(d.endsAt) : null) : meeting.endsAt;
    const timeError = checkTimes(startsAt, endsAt);
    if (timeError) return fail(reply, 400, timeError);
    if (d.startsAt !== undefined) data.startsAt = startsAt;
    if (d.endsAt !== undefined) data.endsAt = endsAt;

    const moved = startsAt.getTime() !== meeting.startsAt.getTime() ||
      (endsAt?.getTime() ?? null) !== (meeting.endsAt?.getTime() ?? null);
    const statusChange = d.status !== undefined && d.status !== meeting.status ? d.status : null;
    if (statusChange) data.status = statusChange;

    const updated = await prisma.loopMeeting.update({ where: { id }, data });
    const people = everyoneIn(meeting);

    if (statusChange === "CANCELLED") {
      // Tell them when it would have been, not when it was moved to in the same edit.
      await notifyLoopMeeting("LOOP_MEETING_CHANGED", { ...updated, startsAt: meeting.startsAt, endsAt: meeting.endsAt }, {
        employeeIds: people, actorId: user.sub, fields: { meetingChange: "Cancelled" },
      });
    } else if (moved && updated.status === "SCHEDULED") {
      await notifyLoopMeeting("LOOP_MEETING_CHANGED", updated, {
        employeeIds: people, actorId: user.sub, fields: { meetingChange: "Rescheduled" },
      });
    }
    if (statusChange === "HELD") {
      await notifyLoopMeeting("LOOP_MEETING_MINUTES", updated, { employeeIds: people, actorId: user.sub });
    }

    return reply.send({ success: true, data: { id } });
  });

  // ── Who is in it ───────────────────────────────────────────────────────────
  fastify.put("/meetings/:id/attendees", async (request, reply) => {
    const user = request.user as JwtPayload;
    const { id } = request.params as { id: string };
    const parsed = attendeesSchema.safeParse(request.body);
    if (!parsed.success) return fail(reply, 400, parsed.error.issues[0].message);

    const found = await loadMeetingAccess(user, id);
    if (!found) return notFound(reply);
    if (found.access !== "MANAGE") return fail(reply, 403, "Only the organiser can change who is in the meeting");
    const { meeting } = found;

    const seats = seatList(meeting.organizerId, parsed.data.attendeeIds, parsed.data.noteTakerIds);
    const before = new Set(meeting.attendees.map((a) => a.employeeId));
    const added = seats.map((s) => s.employeeId).filter((x) => !before.has(x));
    if ((await notWorking(added)).length) return fail(reply, 400, "Some of the people chosen are not on staff");

    await prisma.$transaction(async (tx) => {
      await tx.loopMeetingAttendee.deleteMany({ where: { meetingId: id, employeeId: { notIn: seats.map((s) => s.employeeId) } } });
      for (const s of seats) {
        await tx.loopMeetingAttendee.upsert({
          where: { meetingId_employeeId: { meetingId: id, employeeId: s.employeeId } },
          create: { meetingId: id, ...s },
          update: { isNoteTaker: s.isNoteTaker },
        });
      }
    });

    if (meeting.status === "SCHEDULED") {
      await notifyLoopMeeting("LOOP_MEETING_INVITED", meeting, {
        employeeIds: added, actorId: user.sub,
        fields: meeting.agenda ? { commentExcerpt: excerpt(meeting.agenda, 400) } : undefined,
      });
    }
    return reply.send({ success: true, data: { id } });
  });

  // ── Action items ───────────────────────────────────────────────────────────
  fastify.post("/meetings/:id/items", async (request, reply) => {
    const user = request.user as JwtPayload;
    const { id } = request.params as { id: string };
    const parsed = itemSchema.safeParse(request.body);
    if (!parsed.success) return fail(reply, 400, parsed.error.issues[0].message, parsed.error.flatten().fieldErrors);
    const d = parsed.data;

    const found = await loadMeetingAccess(user, id);
    if (!found) return notFound(reply);
    const { meeting, access } = found;
    if (access === "VIEW") return fail(reply, 403, "Only the organiser and note-takers can add action items");
    if (meeting.status === "CANCELLED") return fail(reply, 400, "This meeting was cancelled");

    // The organiser owns every action item, whoever wrote it down.
    const ownerId = meeting.organizerId;
    const assigneeIds = [...new Set(d.assigneeIds)];
    const assigneeSet = new Set(assigneeIds);
    const stakeholderIds = [...new Set(d.stakeholderIds)].filter((x) => !assigneeSet.has(x) && x !== ownerId);
    if ((await notWorking([...assigneeIds, ...stakeholderIds])).length) {
      return fail(reply, 400, "Some of the people chosen are not on staff");
    }

    const task = await prisma.loopTask.create({
      data: {
        title: d.title,
        description: d.description || null,
        dueDate: parseDue(d.dueDate),
        priority: d.priority,
        ownerId,
        meetingId: id,
        members: {
          create: [
            ...assigneeIds.map((employeeId) => ({ employeeId, role: "ASSIGNEE" as const })),
            ...stakeholderIds.map((employeeId) => ({ employeeId, role: "STAKEHOLDER" as const })),
          ],
        },
        activity: { create: { actorId: user.sub, type: "CREATED", data: { meetingId: id, meeting: meeting.title } } },
      },
    });

    const fields = { commentExcerpt: excerpt(`From the meeting "${meeting.title}". ${d.description ?? ""}`, 300) };
    await notifyLoop("LOOP_TASK_ASSIGNED", task, { employeeIds: assigneeIds, actorId: user.sub, fields });
    await notifyLoop("LOOP_TASK_SHARED", task, { employeeIds: stakeholderIds, actorId: user.sub });
    return reply.status(201).send({ success: true, data: { id: task.id } });
  });

  // ── Schedule the next meeting of the series ────────────────────────────────
  fastify.post("/meetings/:id/next", async (request, reply) => {
    const user = request.user as JwtPayload;
    const { id } = request.params as { id: string };
    const parsed = nextSchema.safeParse(request.body);
    if (!parsed.success) return fail(reply, 400, parsed.error.issues[0].message);

    const found = await loadMeetingAccess(user, id);
    if (!found) return notFound(reply);
    if (found.access !== "MANAGE") return fail(reply, 403, "Only the organiser can schedule the next meeting");
    const { meeting } = found;

    const startsAt = new Date(parsed.data.startsAt);
    const endsAt = parsed.data.endsAt ? new Date(parsed.data.endsAt) : null;
    const timeError = checkTimes(startsAt, endsAt);
    if (timeError) return fail(reply, 400, timeError);
    if (startsAt.getTime() <= meeting.startsAt.getTime()) return fail(reply, 400, "The next meeting must be after this one");

    // Attendees who have since left don't come along.
    const leavers = new Set(await notWorking(meeting.attendees.map((a) => a.employeeId)));
    const seats = meeting.attendees
      .filter((a) => !leavers.has(a.employeeId))
      .map((a) => ({ employeeId: a.employeeId, isNoteTaker: a.isNoteTaker }));

    const seriesId = meeting.seriesId ?? meeting.id;
    const created = await prisma.$transaction(async (tx) => {
      if (!meeting.seriesId) await tx.loopMeeting.update({ where: { id }, data: { seriesId } });
      return tx.loopMeeting.create({
        data: {
          title: meeting.title, startsAt, endsAt, location: meeting.location,
          organizerId: meeting.organizerId, seriesId,
          attendees: { create: seats },
        },
      });
    });

    await notifyLoopMeeting("LOOP_MEETING_INVITED", created, {
      employeeIds: [meeting.organizerId, ...seats.map((s) => s.employeeId)], actorId: user.sub,
    });
    return reply.status(201).send({ success: true, data: { id: created.id } });
  });

  // ── Delete ─────────────────────────────────────────────────────────────────
  // Action items survive as ordinary tasks (meetingId → null).
  fastify.delete("/meetings/:id", async (request, reply) => {
    const user = request.user as JwtPayload;
    const { id } = request.params as { id: string };
    const found = await loadMeetingAccess(user, id);
    if (!found) return notFound(reply);
    if (found.access !== "MANAGE") return fail(reply, 403, "Only the organiser can delete this meeting");
    await prisma.loopMeeting.delete({ where: { id } });
    return reply.send({ success: true, data: null });
  });
}
