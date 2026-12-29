import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { prisma } from "@cadb/db";
import type { JwtPayload } from "@cadb/types";
import { authenticate } from "../../middleware/authenticate.js";
import { hasPermission, requirePermission } from "../../utils/permissions.js";
import { buildReportingScopeFilter, isDepartmentHeadOf, isImmediateSupervisor } from "../../utils/orgHierarchy.js";
import { recordAudit, describeEmployee } from "../../utils/auditLog.js";
import {
  computeAttendance, dayToDate, effectiveMode, istDay, isHHMM, loadCentres, teachingSet,
} from "../../utils/attendance/rules.js";

/**
 * Staff attendance (WhatsApp IN / OUT). Permission matrix module EMP_ATTENDANCE:
 *   View   = everyone's attendance and the failure log
 *   Edit   = centre geofences / default hours, per-employee mode & hours, manual punches
 *   Delete = remove a punch (audit-logged)
 * Supervisors and department heads see their own reports without any grant,
 * the same reporting-line rule as leave approval. Everyone sees their own.
 */

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const LEFT_STATUSES = ["TERMINATED", "RESIGNED", "RETIRED", "EXITED"] as const;
const MAX_RANGE_DAYS = 62;

function range(q: any): { from: string; to: string } | { error: string } {
  const today = istDay(new Date());
  const from = typeof q.from === "string" && YMD.test(q.from) ? q.from : today.slice(0, 8) + "01";
  const to = typeof q.to === "string" && YMD.test(q.to) ? q.to : today;
  if (to < from) return { error: "`to` is before `from`" };
  if ((dayToDate(to).getTime() - dayToDate(from).getTime()) / 86_400_000 > MAX_RANGE_DAYS) {
    return { error: `At most ${MAX_RANGE_DAYS} days at a time` };
  }
  return { from, to };
}

async function canViewEmployee(user: JwtPayload, targetId: string) {
  if (user.sub === targetId) return true;
  if (await hasPermission(user, "EMP_ATTENDANCE", "canView")) return true;
  return (await isImmediateSupervisor(user.sub, targetId)) || (await isDepartmentHeadOf(user.sub, targetId));
}

const deny = (reply: FastifyReply) => reply.status(403).send({ success: false, error: "Insufficient permissions" });

const punchSelect = {
  id: true, date: true, type: true, at: true, latitude: true, longitude: true,
  distanceM: true, offSite: true, flags: true, placeName: true, placeAddress: true, source: true, note: true,
  centre: { select: { id: true, name: true } },
  createdBy: { select: { firstName: true, lastName: true } },
} as const;

async function employeeAttendance(employeeId: string, from: string, to: string) {
  const [days, punches, employee, teaches] = await Promise.all([
    computeAttendance([employeeId], from, to),
    prisma.attendancePunch.findMany({
      where: { employeeId, date: { gte: dayToDate(from), lte: dayToDate(to) } },
      orderBy: { at: "asc" },
      select: punchSelect,
    }),
    prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, firstName: true, lastName: true, employeeCode: true, attendanceMode: true, attendanceInTime: true, attendanceOutTime: true, workLocation: true, designation: { select: { title: true } } },
    }),
    teachingSet([employeeId]),
  ]);
  if (!employee) return null;
  return {
    employee,
    settings: {
      mode: employee.attendanceMode,
      effectiveMode: effectiveMode({ ...employee, teaches: teaches.has(employeeId) }),
      inTime: employee.attendanceInTime,
      outTime: employee.attendanceOutTime,
    },
    days: days.get(employeeId) ?? [],
    punches: punches.map((p) => ({ ...p, date: p.date.toISOString().slice(0, 10) })),
  };
}

const settingsSchema = z.object({
  mode: z.enum(["FACULTY", "FIXED_HOURS", "REMOTE"]).nullable().optional(),
  inTime: z.string().refine(isHHMM, "Use HH:MM").nullable().optional(),
  outTime: z.string().refine(isHHMM, "Use HH:MM").nullable().optional(),
});

const manualPunchSchema = z.object({
  type: z.enum(["IN", "OUT", "PUNCH"]),
  at: z.string().datetime({ offset: true }),
  note: z.string().trim().min(3, "Say why this punch is being added").max(300),
  centreId: z.string().nullable().optional(),
});

const centreSchema = z.object({
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  geofenceRadiusM: z.number().int().min(25).max(5000).optional(),
  defaultInTime: z.string().refine(isHHMM, "Use HH:MM").nullable().optional(),
  defaultOutTime: z.string().refine(isHHMM, "Use HH:MM").nullable().optional(),
});

export async function attendanceRoutes(fastify: FastifyInstance) {
  fastify.addHook("preHandler", authenticate);

  // ── What the caller can see / do ───────────────────────────────────────────
  fastify.get("/authority", async (request, reply) => {
    const user = request.user as JwtPayload;
    const [canViewAll, canManage, canDelete, scope] = await Promise.all([
      hasPermission(user, "EMP_ATTENDANCE", "canView"),
      hasPermission(user, "EMP_ATTENDANCE", "canEdit"),
      hasPermission(user, "EMP_ATTENDANCE", "canDelete"),
      buildReportingScopeFilter(user.sub),
    ]);
    const reports = await prisma.employee.count({ where: { ...scope, deletedAt: null } });
    return reply.send({
      success: true,
      data: { canViewTeam: canViewAll || reports > 0, canViewAll, canManage, canDelete, reportCount: reports },
    });
  });

  // ── My attendance ──────────────────────────────────────────────────────────
  fastify.get("/me", async (request, reply) => {
    const user = request.user as JwtPayload;
    const r = range(request.query);
    if ("error" in r) return reply.status(400).send({ success: false, error: r.error });
    return reply.send({ success: true, data: await employeeAttendance(user.sub, r.from, r.to) });
  });

  // ── One employee (profile tab) ─────────────────────────────────────────────
  fastify.get("/employee/:id", async (request, reply) => {
    const user = request.user as JwtPayload;
    const { id } = request.params as { id: string };
    if (!(await canViewEmployee(user, id))) return deny(reply);
    const r = range(request.query);
    if ("error" in r) return reply.status(400).send({ success: false, error: r.error });
    const data = await employeeAttendance(id, r.from, r.to);
    if (!data) return reply.status(404).send({ success: false, error: "Employee not found" });
    return reply.send({ success: true, data });
  });

  // ── Daily team analytics ───────────────────────────────────────────────────
  fastify.get("/team", async (request, reply) => {
    const user = request.user as JwtPayload;
    const q = request.query as { date?: string; departmentId?: string };
    const date = q.date && YMD.test(q.date) ? q.date : istDay(new Date());

    const canViewAll = await hasPermission(user, "EMP_ATTENDANCE", "canView");
    const where: any = { deletedAt: null, status: { notIn: [...LEFT_STATUSES] } };
    if (!canViewAll) Object.assign(where, await buildReportingScopeFilter(user.sub));
    if (q.departmentId) where.departmentId = q.departmentId;

    const employees = await prisma.employee.findMany({
      where,
      select: {
        id: true, firstName: true, lastName: true, employeeCode: true,
        department: { select: { id: true, name: true } },
        designation: { select: { title: true } },
      },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
    });
    const ids = employees.map((e) => e.id);
    const [days, centres, punches] = await Promise.all([
      computeAttendance(ids, date, date),
      loadCentres(),
      prisma.attendancePunch.findMany({
        where: { employeeId: { in: ids }, date: dayToDate(date) },
        select: { employeeId: true, at: true, placeName: true, placeAddress: true },
      }),
    ]);
    const centreName = new Map(centres.map((c) => [c.id, c.name]));
    // Where the day's IN and OUT were sent from, matched to the punch at that instant.
    const placeAt = (employeeId: string, at: string | Date | null | undefined) => {
      if (!at) return null;
      const t = new Date(at).getTime();
      const p = punches.find((x) => x.employeeId === employeeId && x.at.getTime() === t);
      return p && (p.placeName || p.placeAddress) ? { name: p.placeName, address: p.placeAddress } : null;
    };

    const rows = employees.map((e) => {
      const d = days.get(e.id)?.[0] ?? null;
      return {
        employee: e, day: d, centreName: d?.centreId ? centreName.get(d.centreId) ?? null : null,
        inPlace: placeAt(e.id, d?.inAt), outPlace: placeAt(e.id, d?.outAt),
      };
    });
    const summary: Record<string, number> = {};
    for (const r of rows) if (r.day) summary[r.day.status] = (summary[r.day.status] ?? 0) + 1;

    return reply.send({ success: true, data: { date, rows, summary } });
  });

  // ── Monthly register: every on-staff employee × every day of one month ─────
  // Backs Employees → Attendance. Whole-organisation view, so it needs the module
  // grant outright; supervisors keep using /team for their reports.
  fastify.get("/register", { preHandler: [requirePermission("EMP_ATTENDANCE", "canView")] }, async (request, reply) => {
    const q = request.query as { month?: string };
    const month = q.month && /^\d{4}-(0[1-9]|1[0-2])$/.test(q.month) ? q.month : istDay(new Date()).slice(0, 7);
    const [y, m] = month.split("-").map(Number);
    const from = `${month}-01`;
    const to = `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;

    const employees = await prisma.employee.findMany({
      where: { deletedAt: null, status: { notIn: [...LEFT_STATUSES] } },
      select: {
        id: true, firstName: true, lastName: true, employeeCode: true,
        department: { select: { id: true, name: true } },
        designation: { select: { title: true } },
      },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
    });
    const days = await computeAttendance(employees.map((e) => e.id), from, to);

    // Only what a register cell needs: ~200 people × 31 days adds up.
    const rows = employees.map((e) => ({
      employee: e,
      days: (days.get(e.id) ?? []).map((d) => ({
        status: d.status, inAt: d.inAt, outAt: d.outAt,
        lateMinutes: d.lateMinutes, earlyMinutes: d.earlyMinutes, flags: d.flags,
      })),
    }));
    return reply.send({ success: true, data: { month, from, to, rows } });
  });

  // ── Per-employee settings ──────────────────────────────────────────────────
  fastify.patch("/employee/:id/settings", { preHandler: [requirePermission("EMP_ATTENDANCE", "canEdit")] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = settingsSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ success: false, error: parsed.error.issues[0]?.message });
    const { mode, inTime, outTime } = parsed.data;
    if ((inTime && !outTime) || (!inTime && outTime)) {
      return reply.status(400).send({ success: false, error: "Set both in and out times, or neither" });
    }
    if (inTime && outTime && outTime <= inTime) {
      return reply.status(400).send({ success: false, error: "Out time must be after in time" });
    }
    const updated = await prisma.employee.update({
      where: { id },
      data: {
        ...(mode !== undefined ? { attendanceMode: mode } : {}),
        ...(inTime !== undefined ? { attendanceInTime: inTime } : {}),
        ...(outTime !== undefined ? { attendanceOutTime: outTime } : {}),
      },
      select: { attendanceMode: true, attendanceInTime: true, attendanceOutTime: true },
    });
    return reply.send({ success: true, data: updated });
  });

  // ── Manual punch (HR correction) ───────────────────────────────────────────
  fastify.post("/employee/:id/punches", { preHandler: [requirePermission("EMP_ATTENDANCE", "canEdit")] }, async (request, reply) => {
    const user = request.user as JwtPayload;
    const { id } = request.params as { id: string };
    const parsed = manualPunchSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ success: false, error: parsed.error.issues[0]?.message });
    const at = new Date(parsed.data.at);
    if (at.getTime() > Date.now() + 5 * 60_000) {
      return reply.status(400).send({ success: false, error: "A punch can't be in the future" });
    }
    const exists = await prisma.employee.findUnique({ where: { id }, select: { id: true } });
    if (!exists) return reply.status(404).send({ success: false, error: "Employee not found" });

    const punch = await prisma.attendancePunch.create({
      data: {
        employeeId: id, date: dayToDate(istDay(at)), type: parsed.data.type, at,
        centreId: parsed.data.centreId ?? null, source: "MANUAL", note: parsed.data.note, createdById: user.sub,
      },
      select: punchSelect,
    });
    return reply.status(201).send({ success: true, data: punch });
  });

  fastify.delete("/punches/:id", { preHandler: [requirePermission("EMP_ATTENDANCE", "canDelete")] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const { reason } = (request.body ?? {}) as { reason?: string };
    const punch = await prisma.attendancePunch.findUnique({
      where: { id },
      include: { employee: { select: { firstName: true, lastName: true, employeeCode: true } } },
    });
    if (!punch) return reply.status(404).send({ success: false, error: "Punch not found" });
    await prisma.attendancePunch.delete({ where: { id } });
    await recordAudit({
      request: request as FastifyRequest, action: "DELETE", entity: "AttendancePunch", entityId: id,
      summary: `Attendance ${punch.type} of ${describeEmployee(punch.employee)} on ${punch.date.toISOString().slice(0, 10)}`,
      oldValues: punch, newValues: reason ? { reason } : undefined,
    });
    return reply.send({ success: true });
  });

  // ── Centres: geofence + default hours ──────────────────────────────────────
  fastify.get("/centres", async (request, reply) => {
    const centres = await prisma.centre.findMany({
      where: { isActive: true },
      orderBy: { name: "asc" },
      select: {
        id: true, name: true, latitude: true, longitude: true, geofenceRadiusM: true,
        defaultInTime: true, defaultOutTime: true, city: { select: { id: true, name: true } },
      },
    });
    return reply.send({ success: true, data: centres });
  });

  fastify.patch("/centres/:id", { preHandler: [requirePermission("EMP_ATTENDANCE", "canEdit")] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = centreSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ success: false, error: parsed.error.issues[0]?.message });
    const d = parsed.data;
    if ((d.latitude == null) !== (d.longitude == null) && (d.latitude !== undefined || d.longitude !== undefined)) {
      return reply.status(400).send({ success: false, error: "Set both latitude and longitude, or neither" });
    }
    if (d.defaultInTime && d.defaultOutTime && d.defaultOutTime <= d.defaultInTime) {
      return reply.status(400).send({ success: false, error: "Out time must be after in time" });
    }
    const centre = await prisma.centre.update({ where: { id }, data: d });
    return reply.send({ success: true, data: centre });
  });

  // ── Failure log ────────────────────────────────────────────────────────────
  fastify.get("/failures", { preHandler: [requirePermission("EMP_ATTENDANCE", "canView")] }, async (request, reply) => {
    const r = range(request.query);
    if ("error" in r) return reply.status(400).send({ success: false, error: r.error });
    const rows = await prisma.attendanceFailure.findMany({
      where: { createdAt: { gte: new Date(`${r.from}T00:00:00+05:30`), lt: new Date(new Date(`${r.to}T00:00:00+05:30`).getTime() + 86_400_000) } },
      orderBy: { createdAt: "desc" },
      take: 500,
      include: { employee: { select: { id: true, firstName: true, lastName: true, employeeCode: true } } },
    });
    return reply.send({ success: true, data: rows });
  });
}
