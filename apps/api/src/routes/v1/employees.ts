import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { prisma } from "@cadb/db";
import { authenticate, requireRole } from "../../middleware/authenticate.js";
import { hashPassword } from "../../utils/password.js";
import { sendCredentialsMail } from "../../utils/mailer.js";
import type { JwtPayload } from "@cadb/types";
import { randomUUID } from "crypto";
import { uploadFile } from "../../utils/s3.js";
import { computeAccrued, computeCarryForward, lopDaysInMonth, roundDays, IN_FORCE_LEAVE_STATUSES } from "../../utils/leave.js";
import { hasPermission, hasAnyPermission, ACADEMICS_MODULES, roleHoldsSuperAdminGrantedAccess, SUPER_ADMIN_GRANT_ERROR } from "../../utils/permissions.js";
import { canReachEmployee, assertEmployeeRecord } from "../../utils/employeeAccess.js";
import { WORKING_STATUSES, ARCHIVED_STATUSES } from "../../utils/staffStatus.js";
import { createWriteStream, mkdirSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { pipeline } from "stream/promises";

const __dirname_emp = dirname(fileURLToPath(import.meta.url));
const UPLOADS_DIR_EMP = join(__dirname_emp, "../../../uploads");
mkdirSync(UPLOADS_DIR_EMP, { recursive: true });
const ALLOWED_QUAL_MIME = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);
const MAX_QUAL_SIZE = 5 * 1024 * 1024;

const addressSchema = z.object({
  line1: z.string().min(1),
  line2: z.string().optional(),
  city: z.string().min(1),
  state: z.string().min(1),
  pincode: z.string().min(6).max(6),
  country: z.string().default("India"),
});

const createEmployeeSchema = z.object({
  // Required — name + contact + employment
  firstName: z.string().min(1),
  lastName: z.string().min(1),
  middleName: z.string().optional(),
  email: z.string().email(),
  gender: z.enum(["MALE", "FEMALE", "OTHER"]),
  personalPhone: z.string().min(10).max(15),
  personalEmail: z.string().email().optional(),
  departmentId: z.string().cuid(),
  designationId: z.string().cuid(),
  reportingToId: z.string().cuid().optional(),
  employmentType: z.enum(["FULL_TIME", "PART_TIME", "CONTRACT", "VISITING", "INTERN"]).default("FULL_TIME"),
  joiningDate: z.string(),
  role: z.string().default("EMPLOYEE"),
  workLocation: z.string().optional(),
  weeklyOffDay: z.number().int().min(0).max(6).optional(), // 0 = Sunday … 6 = Saturday
  isDraft: z.boolean().optional(),
  initialPassword: z.string().min(8).optional(),
  // Optional — employee fills these in after first login
  dateOfBirth: z.string().optional(),
  maritalStatus: z.enum(["SINGLE", "MARRIED", "DIVORCED", "WIDOWED"]).optional(),
  bloodGroup: z.enum(["A_POS", "A_NEG", "B_POS", "B_NEG", "AB_POS", "AB_NEG", "O_POS", "O_NEG"]).optional(),
  nationality: z.string().default("Indian"),
  currentAddress: addressSchema.optional(),
  permanentAddress: addressSchema.optional(),
  emergencyContactName: z.string().optional(),
  emergencyContactPhone: z.string().optional(),
  emergencyRelation: z.string().optional(),
});

const qualificationSchema = z.object({
  level: z.enum(["SCHOOL", "UG", "PG", "PHD", "DIPLOMA", "CERTIFICATION", "OTHER"]),
  degreeName: z.string().min(1),
  specialization: z.string().optional(),
  institution: z.string().min(1),
  boardUniversity: z.string().min(1),
  yearOfPassing: z.number().int().min(1950).max(new Date().getFullYear()),
  percentage: z.number().min(0).max(100).optional(),
  cgpa: z.number().min(0).max(10).optional(),
});

const certificationSchema = z.object({
  name: z.string().min(1),
  issuingBody: z.string().min(1),
  credentialId: z.string().optional(),
  issueDate: z.string(),
  expiryDate: z.string().optional(),
});

async function generateEmployeeCode(joiningDate: Date): Promise<string> {
  const yy = String(joiningDate.getFullYear()).slice(-2);
  const mm = String(joiningDate.getMonth() + 1).padStart(2, "0");
  const prefix = `${yy}${mm}`;

  // Serial is global across all employees (not per-month), ignoring special codes like SA0001
  const all = await prisma.employee.findMany({ select: { employeeCode: true } });
  let maxSerial = 0;
  for (const { employeeCode } of all) {
    if (/^\d{7}$/.test(employeeCode)) {
      const s = parseInt(employeeCode.slice(4), 10);
      if (s > maxSerial) maxSerial = s;
    }
  }

  return `${prefix}${String(maxSerial + 1).padStart(3, "0")}`;
}

const PROFILE_FIELDS = [
  { key: "dateOfBirth",          label: "Date of Birth" },
  { key: "bloodGroup",           label: "Blood Group" },
  { key: "maritalStatus",        label: "Marital Status" },
  { key: "currentAddress",       label: "Current Address" },
  { key: "emergencyContactName", label: "Emergency Contact Name" },
  { key: "emergencyContactPhone",label: "Emergency Contact Phone" },
  { key: "emergencyRelation",    label: "Emergency Relation" },
];

function profileCompleteness(emp: Record<string, unknown>) {
  const missing = PROFILE_FIELDS.filter((f) => !emp[f.key]).map((f) => f.label);
  return {
    profileScore:   PROFILE_FIELDS.length - missing.length,
    profileTotal:   PROFILE_FIELDS.length,
    profileComplete: missing.length === 0,
    profileMissing: missing,
  };
}

// Returns false (and sends 403) if the requester cannot reach the target employee.
// The rule itself (SA/HR: all; DEPT_HEAD: headed depts; custom role: its dept list;
// EMPLOYEE: self) lives in utils/employeeAccess.ts so the document and bank routes share it.
/** Identity details: set on New Employee, afterwards changed only by HR (EMP_PROFILE edit). */
const IDENTITY_FIELDS = ["firstName", "middleName", "lastName", "gender", "dateOfBirth", "nationality"] as const;
const IDENTITY_LABEL: Record<(typeof IDENTITY_FIELDS)[number], string> = {
  firstName: "First name", middleName: "Middle name", lastName: "Last name",
  gender: "Gender", dateOfBirth: "Date of birth", nationality: "Nationality",
};
const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);
const identitySchema = z.object({
  firstName: z.string().trim().min(1, "First name can't be empty").max(100).optional(),
  lastName: z.string().trim().min(1, "Last name can't be empty").max(100).optional(),
  middleName: z.preprocess(blankToNull, z.string().trim().max(100).nullable()).optional(),
  gender: z.preprocess(blankToNull, z.enum(["MALE", "FEMALE", "OTHER"]).nullable()).optional(),
  dateOfBirth: z.preprocess(
    blankToNull,
    z.string().regex(/^\d{4}-\d{2}-\d{2}/, "Date of birth must be a date (YYYY-MM-DD)")
      .transform((v) => new Date(`${v.slice(0, 10)}T00:00:00.000Z`))
      .refine((d) => !isNaN(d.getTime()) && d.getUTCFullYear() >= 1900 && d.getTime() <= Date.now(), "Date of birth must be a real date in the past")
      .nullable(),
  ).optional(),
  nationality: z.string().trim().min(1, "Nationality can't be empty").max(60).optional(),
});

async function assertCanAccess(
  user: JwtPayload,
  targetId: string,
  reply: FastifyReply,
): Promise<boolean> {
  if (await canReachEmployee(user, targetId)) return true;
  reply.status(403).send({ success: false, error: "Forbidden", statusCode: 403 });
  return false;
}

/**
 * Naming someone a department head promotes a plain EMPLOYEE to DEPT_HEAD. If the
 * Super Admin has given DEPT_HEAD financial access, that promotion hands it out, so
 * only a Super Admin may make it. Answers 403 itself when refused.
 */
async function mayPromoteToHead(actor: JwtPayload, employeeId: string, reply: FastifyReply): Promise<boolean> {
  if (actor.role === "SUPER_ADMIN") return true;
  const emp = await prisma.employee.findUnique({ where: { id: employeeId }, select: { role: true } });
  if (emp?.role !== "EMPLOYEE" || !(await roleHoldsSuperAdminGrantedAccess("DEPT_HEAD"))) return true;
  reply.status(403).send({ success: false, error: `${SUPER_ADMIN_GRANT_ERROR}. Department Heads hold such access, so only the Super Admin can make this employee a head.`, statusCode: 403 });
  return false;
}

export async function employeeRoutes(fastify: FastifyInstance) {
  fastify.addHook("preHandler", authenticate);

  // ── Employee stats (total, on leave today, onboarded this month, quit this month) ──
  fastify.get("/stats", { preHandler: requireRole("SUPER_ADMIN", "HR_ADMIN") }, async (_request, reply) => {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const todayEnd   = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const monthEnd   = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);

    const [total, onLeaveToday, onboardedThisMonth, quitThisMonth] = await Promise.all([
      // Headcount: everyone on the main (non-archived) Employees list
      prisma.employee.count({
        where: { deletedAt: null, status: { notIn: [...ARCHIVED_STATUSES] } },
      }),

      // Distinct employees on approved leave today
      prisma.employee.count({
        where: {
          deletedAt: null,
          status: { notIn: [...ARCHIVED_STATUSES] },
          leaveApplications: {
            some: {
              status: { in: IN_FORCE_LEAVE_STATUSES },
              fromDate: { lte: todayEnd },
              toDate:   { gte: todayStart },
            },
          },
        },
      }),

      // Joined this calendar month
      prisma.employee.count({
        where: {
          deletedAt: null,
          joiningDate: { gte: monthStart, lte: monthEnd },
        },
      }),

      // Left (terminated) this calendar month
      prisma.employee.count({
        where: {
          deletedAt: null,
          status: "TERMINATED",
          terminationDate: { gte: monthStart, lte: monthEnd },
        },
      }),
    ]);

    const monthName = now.toLocaleString("en-IN", { month: "long" });

    return reply.send({
      success: true,
      data: { total, onLeaveToday, onboardedThisMonth, quitThisMonth, monthName },
    });
  });

  // ── The people behind each stat card ────────────────────────────────────────
  //
  // Deliberately shares the date windows and where-clauses with /stats above, so
  // the list a user drills into can never disagree with the number they clicked.
  fastify.get("/stats/:metric", { preHandler: requireRole("SUPER_ADMIN", "HR_ADMIN") }, async (request, reply) => {
    const { metric } = request.params as { metric: string };

    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const todayEnd   = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const monthEnd   = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);

    const select = {
      id: true, employeeCode: true, firstName: true, lastName: true, photoUrl: true,
      joiningDate: true, terminationDate: true, status: true,
      department:  { select: { name: true } },
      designation: { select: { title: true } },
    };

    if (metric === "on-leave-today") {
      const employees = await prisma.employee.findMany({
        where: {
          deletedAt: null,
          status: { notIn: [...ARCHIVED_STATUSES] },
          leaveApplications: {
            some: {
              status: { in: IN_FORCE_LEAVE_STATUSES },
              fromDate: { lte: todayEnd },
              toDate:   { gte: todayStart },
            },
          },
        },
        select: {
          ...select,
          // Only the leave that puts them out today — an employee with several
          // approved leaves would otherwise show an unrelated future one.
          leaveApplications: {
            where: {
              status: { in: IN_FORCE_LEAVE_STATUSES },
              fromDate: { lte: todayEnd },
              toDate:   { gte: todayStart },
            },
            select: { id: true, leaveType: true, fromDate: true, toDate: true, totalDays: true, status: true },
            orderBy: { fromDate: "asc" },
          },
        },
        orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
      });
      return reply.send({ success: true, data: employees });
    }

    if (metric === "onboarded-this-month") {
      const employees = await prisma.employee.findMany({
        where: { deletedAt: null, joiningDate: { gte: monthStart, lte: monthEnd } },
        select,
        orderBy: { joiningDate: "asc" },
      });
      return reply.send({ success: true, data: employees });
    }

    if (metric === "out-this-month") {
      const employees = await prisma.employee.findMany({
        where: {
          deletedAt: null,
          status: "TERMINATED",
          terminationDate: { gte: monthStart, lte: monthEnd },
        },
        select,
        orderBy: { terminationDate: "asc" },
      });
      return reply.send({ success: true, data: employees });
    }

    return reply.status(400).send({ success: false, error: "Unknown metric", statusCode: 400 });
  });

  // Name-only staff list for pickers (faculty mentor, subject teacher, PTM
  // attendees, reporting manager). Deliberately separate from the directory
  // below: it carries no contact, salary or personal fields, so it can be opened
  // to roles that hold an Academics grant but no department access — e.g. an
  // Academic Coordinator custom role created with no departments. It is also
  // unpaginated and unscoped by department, because a picker has to be able to
  // offer every colleague (a manager often sits outside the subject's own
  // department) — the paginated directory below cannot.
  // ── Weekly offs: bulk view / edit (Super Admin, HR) ─────────────────────────
  // Every on-staff employee with their weekly off, for the bulk editor on the
  // Employees page. Leave and LoP maths read the day per employee; see
  // countLeaveDays in utils/leave.ts.
  fastify.get("/weekly-offs", { preHandler: requireRole("SUPER_ADMIN", "HR_ADMIN") }, async (_request, reply) => {
    const data = await prisma.employee.findMany({
      where: { deletedAt: null, status: { in: [...WORKING_STATUSES] } },
      select: {
        id: true, employeeCode: true, firstName: true, lastName: true, weeklyOffDay: true,
        department: { select: { name: true } },
        designation: { select: { title: true } },
      },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
    });
    return reply.send({ success: true, data });
  });

  const weeklyOffBulkSchema = z.object({
    changes: z.array(z.object({
      employeeId: z.string().min(1),
      weeklyOffDay: z.number().int().min(0).max(6),
    })).min(1).max(1000),
  });

  fastify.put("/weekly-offs", { preHandler: requireRole("SUPER_ADMIN", "HR_ADMIN") }, async (request, reply) => {
    const user = request.user as JwtPayload;
    const parsed = weeklyOffBulkSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ success: false, error: "Each change needs an employee and a day 0–6", statusCode: 400 });
    }
    const ids = [...new Set(parsed.data.changes.map((c) => c.employeeId))];
    const existing = await prisma.employee.findMany({
      where: { id: { in: ids }, deletedAt: null },
      select: { id: true, weeklyOffDay: true },
    });
    const before = new Map(existing.map((e) => [e.id, e.weeklyOffDay]));
    const changes = parsed.data.changes.filter((c) => before.has(c.employeeId) && before.get(c.employeeId) !== c.weeklyOffDay);

    await prisma.$transaction([
      ...changes.map((c) => prisma.employee.update({ where: { id: c.employeeId }, data: { weeklyOffDay: c.weeklyOffDay } })),
      ...changes.map((c) => prisma.auditLog.create({
        data: {
          employeeId: user.sub,
          action: "UPDATE",
          entity: "Employee",
          entityId: c.employeeId,
          oldValues: { weeklyOffDay: before.get(c.employeeId) },
          newValues: { weeklyOffDay: c.weeklyOffDay },
        },
      })),
    ]);
    return reply.send({ success: true, data: { updated: changes.length } });
  });

  fastify.get("/lookup", async (request, reply) => {
    const user = request.user as JwtPayload;
    const q = request.query as Record<string, string>;

    const privileged = user.role === "SUPER_ADMIN" || user.role === "HR_ADMIN" || user.role === "DEPT_HEAD";
    // ADM_DEPARTMENTS is here for the HR-partner picker on the Administration
    // tab: a role granted only that tab still has to be able to name a person.
    const allowedModules = [...ACADEMICS_MODULES, "EMP_PROFILE", "ADM_DEPARTMENTS"];
    if (!privileged && !(await hasAnyPermission(user, allowedModules, "canView"))) {
      return reply.status(403).send({ success: false, error: "Forbidden", statusCode: 403 });
    }

    const search = (q.search ?? "").trim();
    // Pickers offer only people still on staff. `status=all` returns everyone, for
    // screens that must still show a saved person who has since left.
    const everyone = q.status === "all";
    const employees = await prisma.employee.findMany({
      where: {
        deletedAt: null,
        ...(everyone ? {} : { status: { in: [...WORKING_STATUSES] } }),
        ...(search
          ? {
              OR: [
                { firstName:    { contains: search, mode: "insensitive" as const } },
                { lastName:     { contains: search, mode: "insensitive" as const } },
                { employeeCode: { contains: search, mode: "insensitive" as const } },
              ],
            }
          : {}),
      },
      select: {
        id: true, employeeCode: true, firstName: true, lastName: true, status: true,
        designation: { select: { id: true, title: true } },
        department:  { select: { id: true, name: true } },
        // Subjects they teach in any batch, so a picker can narrow to one subject's faculty.
        facultySubjects: { select: { subjectId: true } },
      },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
    });

    const data = employees.map(({ facultySubjects, ...e }) => ({
      ...e,
      subjectIds: [...new Set(facultySubjects.map((f) => f.subjectId))],
    }));
    return reply.send({ success: true, data });
  });

  // List employees with pagination + search
  fastify.get("/", async (request, reply) => {
    const user = request.user as JwtPayload;

    // EMPLOYEE role cannot access the directory
    if (user.role === "EMPLOYEE") {
      return reply.status(403).send({ success: false, error: "Forbidden", statusCode: 403 });
    }

    const query = request.query as Record<string, string>;
    const page = Math.max(1, parseInt(query.page ?? "1"));
    const limit = Math.min(100, parseInt(query.limit ?? "20"));
    const skip = (page - 1) * limit;
    const search = query.search ?? "";
    const departmentId = query.departmentId;
    const designationId = query.designationId;
    const status = query.status;
    // The list shows people on staff; `view=archived` shows those who have left.
    const archivedView = query.view === "archived";
    const employmentType = query.employmentType;
    const gender = query.gender;
    // Per-column filters on the Employees table.
    const nameFilter = (query.name ?? "").trim();
    const codeFilter = (query.code ?? "").trim();
    const workLocation = query.workLocation; // a location name, or "__none__" for not set
    const joinedFrom = query.joinedFrom;     // YYYY-MM-DD, inclusive
    const joinedTo = query.joinedTo;         // YYYY-MM-DD, inclusive
    const profile = query.profile;           // "complete" | "incomplete"

    // Resolve the department scope for non-admin roles
    let scopedDeptIds: string[] | null = null;

    if (user.role === "DEPT_HEAD") {
      const headMemberships = await prisma.employeeDepartment.findMany({
        where: { employeeId: user.sub, isHead: true },
        select: { departmentId: true },
      });
      scopedDeptIds = headMemberships.map((m) => m.departmentId);
      // DEPT_HEAD with no departments — return empty list immediately
      if (scopedDeptIds.length === 0) {
        return reply.send({ success: true, data: [], meta: { total: 0, page: 1, limit, totalPages: 0 } });
      }
    } else if (user.role !== "SUPER_ADMIN" && user.role !== "HR_ADMIN") {
      // Custom role — fetch their department access list
      const access = await prisma.roleDepartmentAccess.findMany({
        where: { roleName: user.role },
        select: { departmentId: true },
      });
      if (access.length === 0) {
        return reply.status(403).send({ success: false, error: "Forbidden", statusCode: 403 });
      }
      scopedDeptIds = access.map((a) => a.departmentId);
    }

    // Build AND conditions to avoid OR key collision when search + dept scope both need OR
    const andConditions: any[] = [{ deletedAt: null }];

    if (search) {
      andConditions.push({
        OR: [
          { firstName: { contains: search, mode: "insensitive" as const } },
          { lastName: { contains: search, mode: "insensitive" as const } },
          { email: { contains: search, mode: "insensitive" as const } },
          { employeeCode: { contains: search, mode: "insensitive" as const } },
        ],
      });
    }

    // Scope non-admin roles to their allowed departments (primary or via membership)
    if (scopedDeptIds !== null) {
      andConditions.push({
        OR: [
          { departmentId: { in: scopedDeptIds } },
          { deptMemberships: { some: { departmentId: { in: scopedDeptIds } } } },
        ],
      });
    }

    // Explicit department filter — check both primary dept and memberships
    if (departmentId && (scopedDeptIds === null || scopedDeptIds.includes(departmentId))) {
      andConditions.push({
        OR: [
          { departmentId },
          { deptMemberships: { some: { departmentId } } },
        ],
      });
    }

    if (designationId) andConditions.push({ designationId });
    andConditions.push({ status: archivedView ? { in: [...ARCHIVED_STATUSES] } : { notIn: [...ARCHIVED_STATUSES] } });
    if (status)        andConditions.push({ status: status as any });
    if (employmentType) andConditions.push({ employmentType: employmentType as any });
    if (gender)        andConditions.push({ gender: gender as any });

    // Name: every word must match the first name, last name or email, so
    // "Madhulika Singh" finds her even though no single field holds both words.
    for (const word of nameFilter.split(/\s+/).filter(Boolean)) {
      andConditions.push({
        OR: [
          { firstName: { contains: word, mode: "insensitive" as const } },
          { lastName:  { contains: word, mode: "insensitive" as const } },
          { email:     { contains: word, mode: "insensitive" as const } },
        ],
      });
    }
    if (codeFilter) andConditions.push({ employeeCode: { contains: codeFilter, mode: "insensitive" as const } });
    if (workLocation === "__none__") {
      andConditions.push({ OR: [{ workLocation: null }, { workLocation: "" }] });
    } else if (workLocation) {
      andConditions.push({ workLocation });
    }
    const dayStart = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(`${d}T00:00:00.000Z`) : null);
    const from = joinedFrom ? dayStart(joinedFrom) : null;
    const toStart = joinedTo ? dayStart(joinedTo) : null;
    if (from) andConditions.push({ joiningDate: { gte: from } });
    if (toStart) andConditions.push({ joiningDate: { lt: new Date(toStart.getTime() + 86_400_000) } });

    const where: any = { AND: andConditions };

    const select = {
      id: true, employeeCode: true, firstName: true, lastName: true,
      email: true, personalPhone: true, personalEmail: true, gender: true, status: true,
      employmentType: true, joiningDate: true, photoUrl: true, workLocation: true,
      departmentId: true, designationId: true,
      department: { select: { id: true, name: true, code: true } },
      designation: { select: { id: true, title: true } },
      dateOfBirth: true, bloodGroup: true, maritalStatus: true,
      currentAddress: true, emergencyContactName: true,
      emergencyContactPhone: true, emergencyRelation: true,
    } as const;

    // Profile completeness is computed, not stored, so that filter can't go in
    // the SQL. Fetch every match, filter, then page in memory (the directory
    // is a few hundred people at most).
    if (profile === "complete" || profile === "incomplete") {
      const all = (await prisma.employee.findMany({ where, orderBy: { createdAt: "desc" }, select }))
        .map((e) => ({ ...e, ...profileCompleteness(e as any) }))
        .filter((e) => e.profileComplete === (profile === "complete"));
      return reply.send({
        success: true,
        data: all.slice(skip, skip + limit),
        meta: { total: all.length, page, limit, totalPages: Math.ceil(all.length / limit) },
      });
    }

    const [raw, total] = await Promise.all([
      prisma.employee.findMany({ where, skip, take: limit, orderBy: { createdAt: "desc" }, select }),
      prisma.employee.count({ where }),
    ]);

    const data = raw.map((e) => ({ ...e, ...profileCompleteness(e as any) }));

    return reply.send({
      success: true,
      data,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    });
  });

  // Get single employee (full profile)
  fastify.get("/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const user = request.user as JwtPayload;

    if (!await assertCanAccess(user, id, reply)) return;

    // Allow an employee to view their own profile even if soft-deleted (they're still logged in)
    const selfView = user.sub === id;
    const employee = await prisma.employee.findFirst({
      where: selfView ? { id } : { id, deletedAt: null },
      include: {
        department: true,
        designation: true,
        reportingTo: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
      },
    });

    if (!employee) {
      return reply.status(404).send({ success: false, error: "Employee not found", statusCode: 404 });
    }

    const { passwordHash, aadhaarEncrypted, panEncrypted, ...safe } = employee;
    // Return masked PAN so the employee can confirm it's on file without exposing the full number
    const maskedPan = panEncrypted
      ? panEncrypted.slice(0, 2) + "XXXXXXX" + panEncrypted.slice(-1)
      : null;
    // Return masked Aadhaar showing only last 4 digits
    const maskedAadhaar = aadhaarEncrypted
      ? "XXXX XXXX " + aadhaarEncrypted.slice(-4)
      : null;
    const completeness = profileCompleteness(safe as any);
    return reply.send({ success: true, data: { ...safe, pan: maskedPan, aadhaar: maskedAadhaar, ...completeness } });
  });

  // Create employee (HR_ADMIN / SUPER_ADMIN only)
  fastify.post("/", { preHandler: requireRole("SUPER_ADMIN", "HR_ADMIN") }, async (request, reply) => {
    const parsed = createEmployeeSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        success: false, error: "Validation failed",
        details: parsed.error.flatten().fieldErrors, statusCode: 400,
      });
    }

    const d = parsed.data;
    // Only a Super Admin can make another Super Admin — the same rule the profile
    // edit applies to `role`. Without it HR could mint one from the New Employee form.
    if (d.role === "SUPER_ADMIN" && (request.user as JwtPayload).role !== "SUPER_ADMIN") {
      return reply.status(403).send({ success: false, error: "Only a Super Admin can create a Super Admin", statusCode: 403 });
    }
    // Putting someone straight into a role that holds financial access (HR Admin,
    // an Accounts custom role, …) hands them that access, which only a Super Admin may do.
    if ((request.user as JwtPayload).role !== "SUPER_ADMIN" && await roleHoldsSuperAdminGrantedAccess(d.role)) {
      return reply.status(403).send({ success: false, error: `${SUPER_ADMIN_GRANT_ERROR}. The ${d.role} role holds such access, so only the Super Admin can create an employee with it.`, statusCode: 403 });
    }
    const joiningDateObj = new Date(d.joiningDate);
    const password = d.initialPassword ?? `Centum@${new Date().getFullYear()}`;
    const passwordHash = await hashPassword(password);
    const actorId = (request.user as JwtPayload).sub;

    let employee;
    let employeeCode = await generateEmployeeCode(joiningDateObj);

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        employee = await prisma.$transaction(async (tx) => {
          const emp = await tx.employee.create({
            data: {
              employeeCode,
              email: d.email,
              passwordHash,
              firstName: d.firstName,
              lastName: d.lastName,
              middleName: d.middleName,
              gender: d.gender,
              personalPhone: d.personalPhone,
              personalEmail: d.personalEmail,
              dateOfBirth: d.dateOfBirth ? new Date(d.dateOfBirth) : undefined,
              maritalStatus: d.maritalStatus,
              bloodGroup: d.bloodGroup,
              nationality: d.nationality,
              currentAddress: d.currentAddress ?? undefined,
              permanentAddress: d.permanentAddress ?? undefined,
              emergencyContactName: d.emergencyContactName,
              emergencyContactPhone: d.emergencyContactPhone,
              emergencyRelation: d.emergencyRelation,
              departmentId: d.departmentId,
              designationId: d.designationId,
              reportingToId: d.reportingToId,
              employmentType: d.employmentType,
              joiningDate: joiningDateObj,
              workLocation: d.workLocation,
              weeklyOffDay: d.weeklyOffDay ?? 0,
              role: d.role,
              status: d.isDraft ? "DRAFT" : "PROBATION",
            },
            select: {
              id: true, employeeCode: true, firstName: true, lastName: true, email: true,
              personalEmail: true,
              department: { select: { name: true } },
              designation: { select: { title: true } },
            },
          });

          await tx.auditLog.create({
            data: {
              employeeId: actorId,
              action: "CREATE",
              entity: "Employee",
              entityId: emp.id,
              newValues: { employeeCode: emp.employeeCode },
            },
          });

          return emp;
        });
        break; // success — exit retry loop
      } catch (err: any) {
        const targets: string[] = (err?.meta?.target as string[]) ?? [];
        if (err?.code === "P2002" && targets.includes("employeeCode") && attempt < 2) {
          // Auto-generated code collided (race condition) — regenerate and retry
          employeeCode = await generateEmployeeCode(joiningDateObj);
          continue;
        }
        if (err?.code === "P2002") {
          const field = targets.includes("email") ? "email address" : targets.join(", ") || "field";
          return reply.status(409).send({
            success: false,
            error: `An employee with this ${field} already exists.`,
            statusCode: 409,
          });
        }
        if (err?.code === "P2003") {
          return reply.status(400).send({
            success: false,
            error: "Invalid department or designation — the referenced record does not exist.",
            statusCode: 400,
          });
        }
        throw err;
      }
    }

    return reply.status(201).send({
      success: true,
      data: { ...employee, temporaryPassword: password },
      message: "Employee created successfully",
    });
  });

  // Update employee
  fastify.patch("/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const user = request.user as JwtPayload;

    if (!await assertCanAccess(user, id, reply)) return;

    const body = request.body as Record<string, unknown>;
    // Allow an employee to update their own record even if soft-deleted
    const selfUpdate = user.role === "EMPLOYEE" && user.sub === id;
    const existing = await prisma.employee.findFirst({ where: selfUpdate ? { id } : { id, deletedAt: null } });
    if (!existing) {
      return reply.status(404).send({ success: false, error: "Employee not found", statusCode: 404 });
    }

    // Employees can only update limited fields. Identity details (name, gender,
    // date of birth, nationality) are not among them: they have to match Aadhaar,
    // PAN and payroll, so only HR changes them (see IDENTITY_FIELDS below).
    const allowedForEmployee = [
      "personalPhone", "officialPhone", "personalEmail",
      "whatsappNumber", "whatsappOptIn",
      "maritalStatus", "bloodGroup", "religion",
      "currentAddress", "permanentAddress",
      "emergencyContactName", "emergencyContactPhone", "emergencyRelation",
      "panEncrypted", "aadhaarEncrypted", "uanNumber",
    ];
    const updateData: Record<string, unknown> = {};

    if (user.role === "EMPLOYEE") {
      for (const key of allowedForEmployee) {
        if (body[key] !== undefined) updateData[key] = body[key];
      }
    } else {
      Object.assign(updateData, body);
      delete updateData.passwordHash;
      delete updateData.employeeCode; // always auto-generated, never editable
      if (user.role !== "SUPER_ADMIN") {
        delete updateData.role;
      }
    }

    // Identity details: only someone who may edit employee profiles (Super Admin,
    // or a role granted EMP_PROFILE edit — HR by default) may change them, on any
    // record including their own.
    const identityChanges: string[] = [];
    if (IDENTITY_FIELDS.some((k) => updateData[k] !== undefined)) {
      if (!(await hasPermission(user, "EMP_PROFILE", "canEdit"))) {
        return reply.status(403).send({ success: false, error: "Name, gender, date of birth and nationality are managed by HR. Ask HR to correct them.", statusCode: 403 });
      }
      const parsed = identitySchema.safeParse(Object.fromEntries(IDENTITY_FIELDS.filter((k) => updateData[k] !== undefined).map((k) => [k, updateData[k]])));
      if (!parsed.success) {
        return reply.status(400).send({ success: false, error: parsed.error.issues[0]?.message ?? "Invalid identity details", statusCode: 400 });
      }
      for (const k of IDENTITY_FIELDS) {
        if (!(k in parsed.data)) continue;
        const next = (parsed.data as Record<string, unknown>)[k];
        updateData[k] = next;
        const before = (existing as Record<string, unknown>)[k];
        const show = (v: unknown) => v instanceof Date ? v.toISOString().slice(0, 10) : (v == null || v === "" ? "—" : String(v));
        if (show(before) !== show(next)) identityChanges.push(`${IDENTITY_LABEL[k]}: ${show(before)} → ${show(next)}`);
      }
    }

    if (updateData.weeklyOffDay !== undefined) {
      const day = Number(updateData.weeklyOffDay);
      if (!Number.isInteger(day) || day < 0 || day > 6) {
        return reply.status(400).send({ success: false, error: "Weekly off must be a day of the week (0 = Sunday … 6 = Saturday)", statusCode: 400 });
      }
      updateData.weeklyOffDay = day;
    }

    if (updateData.facultyCategories !== undefined) {
      const ok = ["JEE_MAIN", "JEE_ADVANCED", "NEET", "FOUNDATION"];
      const cats = updateData.facultyCategories;
      if (!Array.isArray(cats) || cats.some((c) => !ok.includes(String(c)))) {
        return reply.status(400).send({ success: false, error: "Faculty category must be any of JEE Main, JEE Advanced, NEET, Foundation", statusCode: 400 });
      }
      updateData.facultyCategories = [...new Set(cats.map(String))];
    }

    if (updateData.panEncrypted !== undefined) {
      const pan = String(updateData.panEncrypted).trim().toUpperCase();
      if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan)) {
        return reply.status(400).send({ success: false, error: "Invalid PAN format. Must be like ABCDE1234F", statusCode: 400 });
      }
      updateData.panEncrypted = pan;
    }

    if (updateData.aadhaarEncrypted !== undefined) {
      const aadhaar = String(updateData.aadhaarEncrypted).replace(/\D/g, "");
      if (!/^\d{12}$/.test(aadhaar)) {
        return reply.status(400).send({ success: false, error: "Invalid Aadhaar format. Must be 12 digits", statusCode: 400 });
      }
      updateData.aadhaarEncrypted = aadhaar;
    }

    if (updateData.uanNumber !== undefined) {
      const uan = String(updateData.uanNumber).replace(/\D/g, "");
      if (uan && !/^\d{12}$/.test(uan)) {
        return reply.status(400).send({ success: false, error: "Invalid UAN format. Must be 12 digits", statusCode: 400 });
      }
      updateData.uanNumber = uan || null;
    }

    const updated = await prisma.employee.update({
      where: { id },
      data: updateData as any,
      select: { id: true, employeeCode: true, firstName: true, lastName: true, updatedAt: true },
    });

    // My Team is derived from reportingToId (routes/v1/team.ts), so a manager
    // change needs no separate sync.

    await prisma.auditLog.create({
      data: {
        employeeId: user.sub,
        action: "UPDATE",
        entity: "Employee",
        entityId: id,
        summary: identityChanges.length ? `Identity details changed — ${identityChanges.join("; ")}` : undefined,
        oldValues: existing as any,
        newValues: updateData as any,
      },
    });

    return reply.send({ success: true, data: updated, message: "Updated successfully" });
  });

  // Bulk status change — activate / deactivate (SUPER_ADMIN only)
  fastify.patch("/bulk", { preHandler: requireRole("SUPER_ADMIN") }, async (request, reply) => {
    const body = request.body as { ids?: string[]; status?: string };
    if (!Array.isArray(body?.ids) || body.ids.length === 0)
      return reply.status(400).send({ success: false, error: "ids array required", statusCode: 400 });
    const allowed = ["ACTIVE", "PROBATION", "ON_LEAVE", "NOTICE_PERIOD", "TERMINATED", "RESIGNED", "RETIRED", "EXITED"];
    if (!body.status || !allowed.includes(body.status))
      return reply.status(400).send({ success: false, error: "Invalid status", statusCode: 400 });
    const updateData: any = { status: body.status };
    if (body.status === "ACTIVE") updateData.deletedAt = null;
    const { count } = await prisma.employee.updateMany({
      where: { id: { in: body.ids } },
      data: updateData,
    });
    await prisma.auditLog.create({
      data: {
        employeeId: (request.user as JwtPayload).sub,
        action: "BULK_STATUS_CHANGE",
        entity: "Employee",
        entityId: body.ids.join(","),
        newValues: { ids: body.ids, status: body.status, count },
      },
    });
    return reply.send({ success: true, data: { count }, message: `${count} employee(s) updated to ${body.status}` });
  });

  // Bulk soft delete — hides from list (SUPER_ADMIN only)
  fastify.delete("/bulk", { preHandler: requireRole("SUPER_ADMIN") }, async (request, reply) => {
    const body = request.body as { ids?: string[] };
    if (!Array.isArray(body?.ids) || body.ids.length === 0) {
      return reply.status(400).send({ success: false, error: "ids array required", statusCode: 400 });
    }
    const now = new Date();
    // Update each row individually so we can tombstone the email per-id
    const updates = await Promise.all(
      body.ids.map((id) =>
        prisma.employee.updateMany({
          where: { id, deletedAt: null },
          data: { deletedAt: now, status: "TERMINATED", email: `deleted_${id}@deleted` },
        })
      )
    );
    const count = updates.reduce((s, r) => s + r.count, 0);
    await prisma.auditLog.create({
      data: {
        employeeId: (request.user as JwtPayload).sub,
        action: "BULK_DELETE",
        entity: "Employee",
        entityId: body.ids.join(","),
        newValues: { ids: body.ids, count },
      },
    });
    return reply.send({ success: true, data: { count }, message: `${count} employee(s) deleted` });
  });

  // Soft delete (SUPER_ADMIN only)
  fastify.delete("/:id", { preHandler: requireRole("SUPER_ADMIN") }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const employee = await prisma.employee.findFirst({ where: { id, deletedAt: null } });
    if (!employee) {
      return reply.status(404).send({ success: false, error: "Employee not found", statusCode: 404 });
    }

    await prisma.employee.update({
      where: { id },
      data: { deletedAt: new Date(), status: "TERMINATED", email: `deleted_${id}@deleted` },
    });

    return reply.send({ success: true, data: null, message: "Employee deleted" });
  });

  // ── Qualifications ──────────────────────────────────────────────────────────
  // Qualifications and certifications sit on the profile's Documents tab and carry
  // certificate files, so they follow EMP_DOCUMENTS like the documents themselves.
  fastify.get("/:id/qualifications", async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!await assertEmployeeRecord(request.user as JwtPayload, id, "EMP_DOCUMENTS", "canView", reply)) return;
    const data = await prisma.qualification.findMany({ where: { employeeId: id } });
    return reply.send({ success: true, data });
  });

  fastify.post("/:id/qualifications", async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!await assertEmployeeRecord(request.user as JwtPayload, id, "EMP_DOCUMENTS", "canCreate", reply)) return;

    let bodyData: Record<string, any> = {};
    let documentUrl: string | undefined;

    if (request.isMultipart()) {
      const data = await request.file();
      if (!data) return reply.status(400).send({ success: false, error: "No file in multipart", statusCode: 400 });

      // Parse text fields
      for (const [key, field] of Object.entries(data.fields)) {
        bodyData[key] = (field as any).value;
      }
      // Coerce numeric fields
      if (bodyData.yearOfPassing) bodyData.yearOfPassing = Number(bodyData.yearOfPassing);
      if (bodyData.percentage) bodyData.percentage = bodyData.percentage === "" ? undefined : Number(bodyData.percentage);
      if (bodyData.cgpa) bodyData.cgpa = bodyData.cgpa === "" ? undefined : Number(bodyData.cgpa);

      // Handle file
      if (!ALLOWED_QUAL_MIME.has(data.mimetype)) {
        return reply.status(400).send({ success: false, error: "Only PDF, JPG, PNG allowed", statusCode: 400 });
      }
      const ext = data.filename.split(".").pop() ?? "bin";
      const fileName = `qual_${id}_${randomUUID()}.${ext}`;
      const filePath = join(UPLOADS_DIR_EMP, fileName);
      let fileSize = 0;
      const chunks: Buffer[] = [];
      for await (const chunk of data.file) {
        fileSize += chunk.length;
        if (fileSize > MAX_QUAL_SIZE) {
          return reply.status(413).send({ success: false, error: "File too large (max 5 MB)", statusCode: 413 });
        }
        chunks.push(chunk);
      }
      await pipeline(
        (async function* () { for (const c of chunks) yield c; })(),
        createWriteStream(filePath)
      );
      documentUrl = `/uploads/${fileName}`;
    } else {
      bodyData = request.body as Record<string, any>;
    }

    const parsed = qualificationSchema.safeParse(bodyData);
    if (!parsed.success) {
      return reply.status(400).send({ success: false, error: "Validation failed", statusCode: 400 });
    }
    const data = await prisma.qualification.create({
      data: { employeeId: id, ...parsed.data, ...(documentUrl ? { documentUrl } : {}) },
    });
    return reply.status(201).send({ success: true, data });
  });

  fastify.delete("/:id/qualifications/:qualId", async (request, reply) => {
    const { id, qualId } = request.params as { id: string; qualId: string };
    const user = request.user as JwtPayload;
    if (!await assertEmployeeRecord(user, id, "EMP_DOCUMENTS", "canDelete", reply)) return;
    const q = await prisma.qualification.findFirst({ where: { id: qualId, employeeId: id } });
    if (!q) return reply.status(404).send({ success: false, error: "Not found", statusCode: 404 });
    await prisma.qualification.delete({ where: { id: qualId } });
    return reply.send({ success: true, data: null });
  });

  // ── Certifications ──────────────────────────────────────────────────────────
  fastify.get("/:id/certifications", async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!await assertEmployeeRecord(request.user as JwtPayload, id, "EMP_DOCUMENTS", "canView", reply)) return;
    const data = await prisma.certification.findMany({ where: { employeeId: id } });
    return reply.send({ success: true, data });
  });

  fastify.post("/:id/certifications", async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!await assertEmployeeRecord(request.user as JwtPayload, id, "EMP_DOCUMENTS", "canCreate", reply)) return;
    const parsed = certificationSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ success: false, error: "Validation failed", statusCode: 400 });
    }
    const d = parsed.data;
    const data = await prisma.certification.create({
      data: {
        employeeId: id,
        ...d,
        issueDate: new Date(d.issueDate),
        expiryDate: d.expiryDate ? new Date(d.expiryDate) : undefined,
      },
    });
    return reply.status(201).send({ success: true, data });
  });

  fastify.delete("/:id/certifications/:certId", async (request, reply) => {
    const { id, certId } = request.params as { id: string; certId: string };
    const user = request.user as JwtPayload;
    if (!await assertEmployeeRecord(user, id, "EMP_DOCUMENTS", "canDelete", reply)) return;
    const c = await prisma.certification.findFirst({ where: { id: certId, employeeId: id } });
    if (!c) return reply.status(404).send({ success: false, error: "Not found", statusCode: 404 });
    await prisma.certification.delete({ where: { id: certId } });
    return reply.send({ success: true, data: null });
  });

  // ── Salary ──────────────────────────────────────────────────────────────────
  fastify.get("/:id/salary", { preHandler: requireRole("SUPER_ADMIN", "HR_ADMIN") }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const data = await prisma.salaryStructure.findUnique({
      where: { employeeId: id },
      include: { items: true },
    });
    return reply.send({ success: true, data });
  });

  fastify.get("/:id/salary-slips", async (request, reply) => {
    const { id } = request.params as { id: string };
    const user = request.user as JwtPayload;
    // Reach alone let a custom role read pay with "Monthly Payout" unticked.
    if (!await assertEmployeeRecord(user, id, "EMP_PAYOUT", "canView", reply)) return;
    const data = await prisma.salarySlip.findMany({
      where: { employeeId: id },
      orderBy: [{ year: "desc" }, { month: "desc" }],
    });
    return reply.send({ success: true, data });
  });

  // ── Photo Upload ────────────────────────────────────────────────────────────
  fastify.patch("/:id/photo", async (request, reply) => {
    const { id } = request.params as { id: string };
    const user = request.user as JwtPayload;

    // Only the employee themselves can update their own profile photo
    if (user.sub !== id) {
      return reply.status(403).send({ success: false, error: "You can only update your own profile photo", statusCode: 403 });
    }

    const data = await request.file();
    if (!data) {
      return reply.status(400).send({ success: false, error: "No file uploaded", statusCode: 400 });
    }

    const allowed = new Set(["image/jpeg", "image/png", "image/webp"]);
    if (!allowed.has(data.mimetype)) {
      return reply.status(400).send({ success: false, error: "Only JPG, PNG, WEBP allowed", statusCode: 400 });
    }

    const ext = data.filename.split(".").pop() ?? "jpg";
    const fileName = `photo_${id}_${randomUUID()}.${ext}`;

    let size = 0;
    const chunks: Buffer[] = [];
    for await (const chunk of data.file) {
      size += chunk.length;
      if (size > 3 * 1024 * 1024) {
        return reply.status(413).send({ success: false, error: "File too large (max 3 MB)", statusCode: 413 });
      }
      chunks.push(chunk);
    }

    const photoUrl = await uploadFile(
      Buffer.concat(chunks),
      `uploads/${fileName}`,
      data.mimetype,
      fileName
    );
    await prisma.employee.update({ where: { id }, data: { photoUrl } });

    return reply.send({ success: true, data: { photoUrl } });
  });

  // Remove the profile photo (independent of the passport-photo document). Employees may
  // remove their own; managers/admins may remove any employee's — mirrors document delete.
  fastify.delete("/:id/photo", async (request, reply) => {
    const { id } = request.params as { id: string };
    const user = request.user as JwtPayload;
    if (user.role === "EMPLOYEE" && user.sub !== id) {
      return reply.status(403).send({ success: false, error: "Forbidden", statusCode: 403 });
    }
    await prisma.employee.update({ where: { id }, data: { photoUrl: null } });
    return reply.send({ success: true, data: { photoUrl: null } });
  });

  // ── Send Credentials ────────────────────────────────────────────────────────
  fastify.post("/:id/send-credentials", { preHandler: requireRole("SUPER_ADMIN", "HR_ADMIN") }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const { email, password } = request.body as { email: string; password: string };

    if (!email || !password) {
      return reply.status(400).send({ success: false, error: "email and password required", statusCode: 400 });
    }

    const employee = await prisma.employee.findFirst({ where: { id, deletedAt: null }, select: { firstName: true, lastName: true, employeeCode: true } });
    if (!employee) return reply.status(404).send({ success: false, error: "Employee not found", statusCode: 404 });

    try {
      await sendCredentialsMail(
        email,
        `${employee.firstName} ${employee.lastName}`,
        employee.employeeCode,
        password,
      );
    } catch (err: any) {
      return reply.status(500).send({ success: false, error: err.message ?? "Failed to send email", statusCode: 500 });
    }

    return reply.send({ success: true, message: "Credentials email sent" });
  });

  // ── Salary Config ───────────────────────────────────────────────────────────
  fastify.get("/:id/salary-config", async (request, reply) => {
    const { id } = request.params as { id: string };
    // Had no check at all: any signed-in user could read anyone's CTC / pay structure.
    if (!await assertEmployeeRecord(request.user as JwtPayload, id, "EMP_SALARY", "canView", reply)) return;
    const data = await prisma.employeeSalaryConfig.findUnique({ where: { employeeId: id } });
    return reply.send({ success: true, data });
  });

  fastify.post("/:id/salary-config", { preHandler: requireRole("SUPER_ADMIN", "HR_ADMIN") }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = request.body as { employmentType: string; config: unknown; effectiveFrom?: string };
    const data = await prisma.employeeSalaryConfig.upsert({
      where: { employeeId: id },
      create: {
        employeeId: id,
        employmentType: body.employmentType as any,
        config: body.config as any,
        effectiveFrom: body.effectiveFrom ? new Date(body.effectiveFrom) : new Date(),
      },
      update: {
        employmentType: body.employmentType as any,
        config: body.config as any,
        effectiveFrom: body.effectiveFrom ? new Date(body.effectiveFrom) : new Date(),
        updatedAt: new Date(),
      },
    });
    return reply.send({ success: true, data });
  });

  // ── Monthly Receivables ─────────────────────────────────────────────────────
  fastify.get("/:id/monthly-receivables", async (request, reply) => {
    const { id } = request.params as { id: string };
    const user = request.user as JwtPayload;
    if (!await assertEmployeeRecord(user, id, "EMP_PAYOUT", "canView", reply)) return;

    const q = request.query as Record<string, string>;
    const now = new Date();
    const month = parseInt(q.month ?? String(now.getMonth() + 1)); // 1-12
    const year  = parseInt(q.year  ?? String(now.getFullYear()));

    // Period boundaries
    const periodStart = new Date(year, month - 1, 1);
    const periodEnd   = new Date(year, month, 0, 23, 59, 59, 999);

    // Approved claims in this period (approved this month, not yet paid)
    const claims = await prisma.reimbursementClaim.findMany({
      where: {
        employeeId: id,
        status: { in: ["APPROVED", "PAID"] },
        approvedAt: { gte: periodStart, lte: periodEnd },
      },
      select: {
        id: true, claimNumber: true, title: true, claimType: true,
        claimedAmount: true, approvedAmount: true, status: true, approvedAt: true,
      },
      orderBy: { approvedAt: "asc" },
    });

    // Leaves that cost this employee pay in this period. `lopDays` carries the
    // figure for every leave type — the whole leave for an unpaid one, the days
    // the approver declared for the rest — and `lopDaysInMonth` keeps only the
    // part falling inside this month, counting partial LoP back from the leave's
    // last day. Same split the salary disbursement report deducts, so the profile
    // and payroll can't disagree. Dates are bounded in UTC to match how they are
    // stored.
    const lopCandidates = await prisma.leaveApplication.findMany({
      where: {
        employeeId: id,
        status: { in: IN_FORCE_LEAVE_STATUSES },
        lopDays: { gt: 0 },
        fromDate: { lte: new Date(Date.UTC(year, month, 0)) },
        toDate:   { gte: new Date(Date.UTC(year, month - 1, 1)) },
      },
      select: { id: true, fromDate: true, toDate: true, totalDays: true, leaveType: true, lopDays: true, weeklyOffDay: true },
      orderBy: { fromDate: "asc" },
    });

    const lopLeaves = lopCandidates
      .map((l) => ({ ...l, periodLopDays: lopDaysInMonth(l.fromDate, l.toDate, l.lopDays, year, month, l.weeklyOffDay) }))
      .filter((l) => l.periodLopDays > 0);
    const lopDays = lopLeaves.reduce((sum, l) => sum + l.periodLopDays, 0);

    // Salary config
    const salaryConfig = await prisma.employeeSalaryConfig.findUnique({ where: { employeeId: id } });

    // Part-time timesheet summary for the period
    const partTimeEntries = salaryConfig?.employmentType === "PART_TIME"
      ? await prisma.partTimeEntry.findMany({
          where: { employeeId: id, date: { gte: periodStart, lte: periodEnd } },
          orderBy: { date: "asc" },
        })
      : [];

    const timesheetSummary = {
      lectureHours:  partTimeEntries.reduce((s, e) => s + e.lectureHours, 0),
      ptmHours:      partTimeEntries.reduce((s, e) => s + e.ptmHours, 0),
      otherHours:    partTimeEntries.reduce((s, e) => s + e.otherHours, 0),
      answerScripts: partTimeEntries.reduce((s, e) => s + e.answerScripts, 0),
      entries:       partTimeEntries,
    };

    // Bonus payouts scheduled/paid in this period
    const bonusPayouts = await prisma.bonusPayout.findMany({
      where: {
        employeeId: id,
        scheduledDate: { gte: periodStart, lte: periodEnd },
        status: { in: ["SCHEDULED", "PAID"] },
      },
      include: { plan: { select: { id: true, title: true, frequency: true } } },
      orderBy: { scheduledDate: "asc" },
    });

    return reply.send({
      success: true,
      data: {
        period: { month, year },
        salaryConfig,
        claims: { items: claims, total: claims.reduce((s, c) => s + (c.approvedAmount ?? c.claimedAmount), 0) },
        lop: { days: lopDays, leaves: lopLeaves },
        bonus: {
          items: bonusPayouts,
          total: bonusPayouts.reduce((s, p) => s + p.amount, 0),
        },
        timesheet: timesheetSummary,
        miscellaneous: 0,
      },
    });
  });

  // ── Leave Balances ──────────────────────────────────────────────────────────
  fastify.get("/:id/leave-balances", async (request, reply) => {
    const { id } = request.params as { id: string };
    const user = request.user as JwtPayload;
    if (!await assertCanAccess(user, id, reply)) return;
    const now = new Date();
    const defaultFY = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
    const year = parseInt((request.query as any).year ?? defaultFY);

    const emp = await prisma.employee.findUnique({
      where: { id },
      select: { joiningDate: true, designation: { select: { grade: true } } },
    });
    const joiningDate = emp?.joiningDate ?? null;

    let balances = await prisma.leaveBalance.findMany({
      where: { employeeId: id, year },
      orderBy: { leaveType: "asc" },
    });

    // Auto-provision from the applicable leave policy if no policy-derived
    // records exist yet. Mirrors /leaves/balances: an approved comp-off leaves a
    // COMPENSATORY row with a zero allocation behind, and that lone row must not
    // be read as "this year is already provisioned".
    const isProvisioned = balances.some((b) => b.allocated > 0);
    if (!isProvisioned && emp?.designation?.grade) {
      const policy = await prisma.leavePolicy.findFirst({
        where: {
          isActive: true,
          grades: { some: { grade: emp.designation.grade } },
        },
        include: { rules: true },
      });

      if (policy?.rules.length) {
        // Carry-forward unused balance from the prior FY when the policy allows it.
        const prevByType = new Map<string, { allocated: number; used: number }>();
        if (policy.carryForward) {
          const prev = await prisma.leaveBalance.findMany({
            where: { employeeId: id, year: year - 1 },
          });
          prev.forEach((p) => prevByType.set(p.leaveType, p));
        }

        await Promise.all(
          policy.rules.map((rule) => {
            const carried = policy.carryForward
              ? computeCarryForward(prevByType.get(rule.leaveType), year - 1, joiningDate, rule.maxCarryForward)
              : 0;
            return prisma.leaveBalance.upsert({
              where: { employeeId_leaveType_year: { employeeId: id, leaveType: rule.leaveType, year } },
              create: { employeeId: id, leaveType: rule.leaveType, year, allocated: rule.daysPerYear, carried },
              update: {},
            });
          })
        );

        balances = await prisma.leaveBalance.findMany({
          where: { employeeId: id, year },
          orderBy: { leaveType: "asc" },
        });
      }
    }

    const data = balances.map((b) => {
      const accrued = computeAccrued(b.allocated, year, joiningDate);
      const availed = b.used + b.pending;
      return {
        ...b,
        accrued,
        availed,
        // `earned` — approved comp-off days — is added whole: it is credited on
        // approval rather than accrued across the year like an allocation.
        balance: roundDays(Math.max(0, accrued + b.carried + b.earned - availed)),
      };
    });

    return reply.send({ success: true, data });
  });

  // ── Department Memberships ──────────────────────────────────────────────────

  // GET /employees/:id/departments — all departments this employee belongs to
  fastify.get("/:id/departments", async (request, reply) => {
    const { id } = request.params as { id: string };
    const user = request.user as JwtPayload;
    if (!await assertCanAccess(user, id, reply)) return;

    const employee = await prisma.employee.findUnique({
      where: { id, deletedAt: null },
      select: {
        departmentId: true,
        department: { select: { id: true, name: true, code: true } },
        // New junction-table memberships
        deptMemberships: {
          select: {
            id: true,
            departmentId: true,
            isHead: true,
            addedAt: true,
            department: { select: { id: true, name: true, code: true } },
            addedBy: { select: { firstName: true, lastName: true } },
          },
          orderBy: { addedAt: "asc" },
        },
        // Legacy: departments where this employee is set as head via Department.headId
        headOfDept: {
          select: { id: true, name: true, code: true },
        },
      },
    });

    if (!employee) {
      return reply.status(404).send({ success: false, error: "Employee not found", statusCode: 404 });
    }

    // Merge junction-table memberships with legacy headOfDept, deduplicating by departmentId
    const membershipMap = new Map<string, {
      membershipId: string | null; id: string; name: string; code: string;
      isHead: boolean; addedAt: Date | null; addedBy: string | null;
    }>();

    // Junction-table entries take precedence
    for (const m of employee.deptMemberships) {
      membershipMap.set(m.departmentId, {
        membershipId: m.id,
        ...m.department,
        isHead: m.isHead,
        addedAt: m.addedAt,
        addedBy: m.addedBy ? `${m.addedBy.firstName} ${m.addedBy.lastName}` : null,
      });
    }

    // Legacy headOfDept — add if not already present via junction table, and not the primary dept
    for (const dept of employee.headOfDept) {
      if (!membershipMap.has(dept.id) && dept.id !== employee.departmentId) {
        membershipMap.set(dept.id, {
          membershipId: null,
          ...dept,
          isHead: true,
          addedAt: null,
          addedBy: null,
        });
      } else if (membershipMap.has(dept.id)) {
        // Ensure isHead is true if headOfDept says so
        membershipMap.get(dept.id)!.isHead = true;
      }
    }

    return reply.send({
      success: true,
      data: {
        primary: { ...employee.department, isPrimary: true, isHead: employee.headOfDept.some((d) => d.id === employee.departmentId) },
        additional: Array.from(membershipMap.values()).map((m) => ({
          ...m,
          isPrimary: false,
        })),
      },
    });
  });

  // POST /employees/:id/departments — add to an additional department (HR/SA only)
  fastify.post("/:id/departments", { preHandler: requireRole("SUPER_ADMIN", "HR_ADMIN") }, async (request, reply) => {
    const actor = request.user as JwtPayload;
    const { id } = request.params as { id: string };
    const body = request.body as { departmentId: string; isHead?: boolean };

    if (!body.departmentId) {
      return reply.status(400).send({ success: false, error: "departmentId is required", statusCode: 400 });
    }

    const employee = await prisma.employee.findUnique({ where: { id, deletedAt: null }, select: { departmentId: true, joiningDate: true } });
    if (!employee) {
      return reply.status(404).send({ success: false, error: "Employee not found", statusCode: 404 });
    }
    if (employee.departmentId === body.departmentId) {
      return reply.status(400).send({ success: false, error: "Employee already belongs to this as their primary department", statusCode: 400 });
    }

    const dept = await prisma.department.findUnique({ where: { id: body.departmentId } });
    if (!dept) {
      return reply.status(404).send({ success: false, error: "Department not found", statusCode: 404 });
    }
    if (body.isHead && !(await mayPromoteToHead(actor, id, reply))) return;

    const membership = await prisma.employeeDepartment.upsert({
      where: { employeeId_departmentId: { employeeId: id, departmentId: body.departmentId } },
      create: { employeeId: id, departmentId: body.departmentId, isHead: body.isHead ?? false, addedById: actor.sub },
      update: { isHead: body.isHead ?? false },
      include: { department: { select: { id: true, name: true, code: true } } },
    });

    // Sync Department.headId — always overwrite so there's only one head at a time
    if (body.isHead) {
      await prisma.department.update({ where: { id: body.departmentId }, data: { headId: id } });
      // Promote employee role to DEPT_HEAD if they're currently a plain employee
      await prisma.employee.updateMany({ where: { id, role: "EMPLOYEE" }, data: { role: "DEPT_HEAD" } });
    }

    await prisma.auditLog.create({
      data: { employeeId: actor.sub, action: "ADD_DEPT_MEMBERSHIP", entity: "EmployeeDepartment", entityId: membership.id },
    });

    return reply.status(201).send({ success: true, data: membership, message: `Added to ${dept.name}` });
  });

  // PATCH /employees/:id/departments/:deptId — toggle isHead
  fastify.patch("/:id/departments/:deptId", { preHandler: requireRole("SUPER_ADMIN", "HR_ADMIN") }, async (request, reply) => {
    const actor = request.user as JwtPayload;
    const { id, deptId } = request.params as { id: string; deptId: string };
    const body = request.body as { isHead: boolean };

    const membership = await prisma.employeeDepartment.findUnique({
      where: { employeeId_departmentId: { employeeId: id, departmentId: deptId } },
    });
    if (!membership) {
      return reply.status(404).send({ success: false, error: "Membership not found", statusCode: 404 });
    }

    if (body.isHead && !(await mayPromoteToHead(request.user as JwtPayload, id, reply))) return;

    const updated = await prisma.employeeDepartment.update({
      where: { employeeId_departmentId: { employeeId: id, departmentId: deptId } },
      data: { isHead: body.isHead },
      include: { department: { select: { name: true } } },
    });

    // Sync Department.headId — always overwrite when setting, clear only if this person was head
    if (body.isHead) {
      await prisma.department.updateMany({ where: { id: deptId }, data: { headId: id } });
      // Promote employee role to DEPT_HEAD if they're currently a plain employee
      await prisma.employee.updateMany({ where: { id, role: "EMPLOYEE" }, data: { role: "DEPT_HEAD" } });
    } else {
      await prisma.department.updateMany({ where: { id: deptId, headId: id }, data: { headId: null } });
      // Demote role back to EMPLOYEE only if they have no remaining HoD memberships
      const remainingHead = await prisma.employeeDepartment.findFirst({ where: { employeeId: id, isHead: true } });
      if (!remainingHead) {
        await prisma.employee.updateMany({ where: { id, role: "DEPT_HEAD" }, data: { role: "EMPLOYEE" } });
      }
    }

    await prisma.auditLog.create({
      data: { employeeId: actor.sub, action: body.isHead ? "SET_DEPT_HEAD" : "UNSET_DEPT_HEAD", entity: "EmployeeDepartment", entityId: membership.id },
    });

    return reply.send({ success: true, data: updated, message: body.isHead ? `Set as head of ${updated.department.name}` : `Removed as head of ${updated.department.name}` });
  });

  // DELETE /employees/:id/departments/:deptId — remove from additional department
  fastify.delete("/:id/departments/:deptId", { preHandler: requireRole("SUPER_ADMIN", "HR_ADMIN") }, async (request, reply) => {
    const actor = request.user as JwtPayload;
    const { id, deptId } = request.params as { id: string; deptId: string };

    const employee = await prisma.employee.findUnique({ where: { id, deletedAt: null }, select: { departmentId: true } });
    if (!employee) {
      return reply.status(404).send({ success: false, error: "Employee not found", statusCode: 404 });
    }
    if (employee.departmentId === deptId) {
      return reply.status(400).send({ success: false, error: "Cannot remove primary department. Change primary department via employee update instead.", statusCode: 400 });
    }

    const membership = await prisma.employeeDepartment.findUnique({
      where: { employeeId_departmentId: { employeeId: id, departmentId: deptId } },
    });
    if (!membership) {
      return reply.status(404).send({ success: false, error: "Membership not found", statusCode: 404 });
    }

    await prisma.employeeDepartment.delete({ where: { employeeId_departmentId: { employeeId: id, departmentId: deptId } } });

    // Clear headId if this person was the head
    if (membership.isHead) {
      await prisma.department.updateMany({ where: { id: deptId, headId: id }, data: { headId: null } });
    }

    await prisma.auditLog.create({
      data: { employeeId: actor.sub, action: "REMOVE_DEPT_MEMBERSHIP", entity: "EmployeeDepartment", entityId: membership.id },
    });

    return reply.send({ success: true, data: null, message: "Removed from department" });
  });
}
