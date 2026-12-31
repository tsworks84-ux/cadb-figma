import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "@cadb/db";
import { authenticate, requireRole } from "../../middleware/authenticate.js";
import { IN_FORCE_LEAVE_STATUSES } from "../../utils/leave.js";
import { WORKING_STATUSES } from "../../utils/staffStatus.js";
import type { JwtPayload } from "@cadb/types";

/**
 * A manager's team is exactly the people whose Reporting Manager is that manager
 * and who are still on staff. It is derived from Employee.reportingToId, not kept
 * as a separate list, so:
 *   • someone who leaves (terminated/resigned/retired/exited), or is still a DRAFT,
 *     drops off the team automatically;
 *   • nobody can sit on a team they don't report into.
 * Adding a member therefore sets their Reporting Manager; removing clears it.
 * (The old TeamMembership table is no longer read.)
 */
const onTeamOf = (managerId: string) => ({
  reportingToId: managerId,
  deletedAt: null,
  status: { in: [...WORKING_STATUSES] },
});

async function getMemberStatus(memberId: string) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);

  const activeLeave = await prisma.leaveApplication.findFirst({
    where: {
      employeeId: memberId,
      status: { in: IN_FORCE_LEAVE_STATUSES },
      fromDate: { lte: tomorrow },
      toDate: { gte: today },
    },
    select: { leaveType: true, fromDate: true, toDate: true },
  });

  return {
    presence: activeLeave ? "ON_LEAVE" : "PRESENT",
    activeLeave: activeLeave ?? null,
  };
}

async function findMember(memberId: string) {
  return prisma.employee.findFirst({
    where: { id: memberId, deletedAt: null, status: { in: [...WORKING_STATUSES] } },
    select: {
      id: true,
      employeeCode: true,
      firstName: true,
      lastName: true,
      photoUrl: true,
      status: true,
      designation: { select: { title: true } },
      department: { select: { name: true } },
    },
  });
}

export async function teamRoutes(fastify: FastifyInstance) {
  fastify.addHook("preHandler", authenticate);

  // ── Get team for an employee ──────────────────────────────────────────────
  fastify.get("/:id/team", async (request, reply) => {
    const { id } = request.params as { id: string };

    const reports = await prisma.employee.findMany({
      where: onTeamOf(id),
      select: { id: true },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
    });

    if (reports.length === 0) {
      return reply.send({ success: true, data: [] });
    }

    const memberIds = reports.map((m) => m.id);

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);

    // 3 queries total regardless of team size (was 3N before)
    const [members, activeLeaves, allTasks] = await Promise.all([
      prisma.employee.findMany({
        where: { id: { in: memberIds }, deletedAt: null },
        select: {
          id: true, employeeCode: true, firstName: true, lastName: true,
          photoUrl: true, status: true,
          designation: { select: { title: true } },
          department: { select: { name: true } },
        },
      }),
      prisma.leaveApplication.findMany({
        where: {
          employeeId: { in: memberIds },
          status: { in: IN_FORCE_LEAVE_STATUSES },
          fromDate: { lte: tomorrow },
          toDate: { gte: today },
        },
        select: { employeeId: true, leaveType: true, fromDate: true, toDate: true },
      }),
      // Loop tasks they are assigned to. Private to-dos are theirs alone, so they are not counted.
      prisma.loopTaskMember.findMany({
        where: {
          employeeId: { in: memberIds }, role: "ASSIGNEE",
          task: { isPrivate: false, status: { not: "CANCELLED" } },
        },
        select: { employeeId: true, task: { select: { status: true, dueDate: true } } },
      }),
    ]);

    const memberMap = new Map(members.map((m) => [m.id, m]));
    const leaveMap = new Map(activeLeaves.map((l) => [l.employeeId, l]));
    const taskMap = allTasks.reduce<Record<string, { status: string; dueDate: Date | null }[]>>((acc, m) => {
      (acc[m.employeeId] ??= []).push(m.task);
      return acc;
    }, {});
    const now = new Date();

    const data = memberIds
      .map((memberId) => {
        const member = memberMap.get(memberId) ?? null;
        const activeLeave = leaveMap.get(memberId) ?? null;
        const tasks = taskMap[memberId] ?? [];
        const total = tasks.length;
        const completed = tasks.filter((t) => t.status === "DONE").length;
        const due = tasks.filter((t) => t.status !== "DONE" && t.dueDate !== null && t.dueDate < now).length;
        return {
          id: memberId,
          memberId,
          member,
          presence: activeLeave ? "ON_LEAVE" : "PRESENT",
          activeLeave,
          tasks: { total, due, completed },
        };
      })
      .filter((m) => m.member !== null);

    return reply.send({ success: true, data });
  });

  // ── Add a team member (admin / HR / DEPT_HEAD only) ───────────────────────
  fastify.post(
    "/:id/team",
    { preHandler: requireRole("SUPER_ADMIN", "HR_ADMIN", "DEPT_HEAD") },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const parsed = z.object({ memberId: z.string().min(1) }).safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ success: false, error: "memberId required", statusCode: 400 });
      }
      if (parsed.data.memberId === id) {
        return reply.status(400).send({ success: false, error: "An employee cannot be their own team member", statusCode: 400 });
      }

      const member = await findMember(parsed.data.memberId);
      if (!member) {
        return reply.status(404).send({ success: false, error: "Employee not found", statusCode: 404 });
      }

      const manager = await prisma.employee.findFirst({
        where: { id, deletedAt: null, status: { in: [...WORKING_STATUSES] } },
        select: { id: true },
      });
      if (!manager) {
        return reply.status(404).send({ success: false, error: "Manager not found or no longer on staff", statusCode: 404 });
      }

      // Joining a team means reporting to its manager, so this moves the person
      // off any other manager's team.
      const before = await prisma.employee.findUnique({
        where: { id: member.id }, select: { reportingToId: true },
      });
      if (before?.reportingToId !== id) {
        await prisma.employee.update({ where: { id: member.id }, data: { reportingToId: id } });
        await prisma.auditLog.create({
          data: {
            employeeId: (request.user as JwtPayload).sub,
            action: "UPDATE",
            entity: "Employee",
            entityId: member.id,
            oldValues: { reportingToId: before?.reportingToId ?? null },
            newValues: { reportingToId: id, via: "team" },
          },
        });
      }

      const { presence, activeLeave } = await getMemberStatus(member.id);
      return reply.status(201).send({
        success: true,
        data: { id: member.id, memberId: member.id, member, presence, activeLeave, tasks: { total: 0, due: 0, completed: 0 } },
      });
    }
  );

  // ── Remove a team member (admin / HR / DEPT_HEAD only) ────────────────────
  fastify.delete(
    "/:id/team/:memberId",
    { preHandler: requireRole("SUPER_ADMIN", "HR_ADMIN", "DEPT_HEAD") },
    async (request, reply) => {
      const { id, memberId } = request.params as { id: string; memberId: string };
      // Leaving the team means no longer reporting to this manager.
      const { count } = await prisma.employee.updateMany({
        where: { id: memberId, reportingToId: id },
        data: { reportingToId: null },
      });
      if (count) {
        await prisma.auditLog.create({
          data: {
            employeeId: (request.user as JwtPayload).sub,
            action: "UPDATE",
            entity: "Employee",
            entityId: memberId,
            oldValues: { reportingToId: id },
            newValues: { reportingToId: null, via: "team" },
          },
        });
      }
      return reply.send({ success: true, data: null });
    }
  );

  // ── Search employees to add ───────────────────────────────────────────────
  fastify.get(
    "/:id/team/search",
    { preHandler: requireRole("SUPER_ADMIN", "HR_ADMIN", "DEPT_HEAD") },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const q = (request.query as any).q as string | undefined;

      // Anyone on staff who doesn't already report here. Their current manager is
      // returned so the UI can warn that adding them moves them.
      const employees = await prisma.employee.findMany({
        where: {
          deletedAt: null,
          status: { in: [...WORKING_STATUSES] },
          id: { not: id },
          OR: [{ reportingToId: null }, { reportingToId: { not: id } }],
          ...(q && {
            AND: [{
              OR: [
                { firstName: { contains: q, mode: "insensitive" } },
                { lastName: { contains: q, mode: "insensitive" } },
                { employeeCode: { contains: q, mode: "insensitive" } },
              ],
            }],
          }),
        },
        select: {
          id: true,
          employeeCode: true,
          firstName: true,
          lastName: true,
          photoUrl: true,
          status: true,
          designation: { select: { title: true } },
          department: { select: { name: true } },
          reportingTo: { select: { firstName: true, lastName: true } },
        },
        orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
        take: 20,
      });

      return reply.send({ success: true, data: employees });
    }
  );
}
