import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "@cadb/db";
import { authenticate, requireRole } from "../../middleware/authenticate.js";
import {
  requirePermission, ROLE_ADMIN_MODULES, isSuperAdminGrantedModule, roleHoldsSuperAdminGrantedAccess,
  SUPER_ADMIN_GRANT_ERROR, STUDENT_CONTACT_MODULE, personGrantsFor,
} from "../../utils/permissions.js";
import type { JwtPayload } from "@cadb/types";

const ROLES = ["SUPER_ADMIN", "HR_ADMIN", "DEPT_HEAD", "EMPLOYEE"] as const;
const MODULES = [
  "EMP_PROFILE", "EMP_DOCUMENTS", "EMP_SALARY", "EMP_BANK", "EMP_LEAVES", "EMP_PAYOUT",
  "LEAVES", "CLAIMS", "POLICIES", "TRAINING",
  "MIS_EMP_DIRECTORY", "MIS_SALARY_STRUCT", "MIS_SALARY_DISB", "MIS_LEAVE_RECORDS", "MIS_HOLIDAYS", "MIS_CLAIMS",
  "ACA_OVERVIEW", "ACA_BATCH", "ACA_SUBJECT", "ACA_SETTINGS",
  "STU_PROFILE", "STU_ADMISSION", "STU_ATTENDANCE", "STU_ASSIGNMENT", "STU_ASSESSMENT", "STU_TIMETABLE",
  // Administration — one module per tab, so the Super Admin can hand out a single
  // tab (e.g. Claim Types) without opening the rest of the section.
  "ADM_DEPARTMENTS", "ADM_DESIGNATIONS", "ADM_LEAVE_POLICIES", "ADM_WORK_LOCATIONS", "ADM_CLAIM_TYPES",
  // Role management — the Custom Roles and Roles & Permissions tabs. Assignable to
  // custom roles only; see ROLE_ADMIN_MODULES in utils/permissions.ts.
  "ADM_CUSTOM_ROLES", "ADM_ROLES",
  // Org-wide record browsers reached from Employees → Leaves / Claims. Distinct from
  // EMP_LEAVES (one employee's records, on their profile) and from LEAVES / CLAIMS
  // (the self-service pages every employee gets).
  "EMP_ALL_LEAVES", "EMP_ALL_CLAIMS",
  // Resources library. Create = add your own; Edit / Delete / Approve (shown as
  // "Hide") act on OTHER people's shared resources — owners always manage their own.
  "RESOURCES",
  // Examinations. View = Exam Board and every exam, read-only; Edit = set up exams and
  // reassign stages. Running stages and editing exam settings are not granted here.
  "EXAMS",
  // Vendor management. VENDORS: Create = register, Edit = update details / documents,
  // Approve = approve onboarding and (de)activate, Delete = remove a vendor with no payments.
  // VENDOR_PAYMENTS: Create = raise a request, Approve = the designated approving
  // authority, Edit = Accounts recording payments, View = see every request,
  // Delete = void a wrongly recorded transaction.
  "VENDORS", "VENDOR_PAYMENTS",
  // Staff attendance (WhatsApp IN/OUT). View = everyone's attendance + failure log;
  // Edit = centre geofences/hours, per-employee mode/hours, manual punches; Delete = remove a punch.
  // Supervisors / department heads see their own reports without any grant.
  "EMP_ATTENDANCE",
  // Money. STU_FEES = a student's fee, discount, payments, refunds and instalments
  // (split out of STU_PROFILE); REVENUE = the Revenue report. Both are financial
  // modules: only a Super Admin changes who holds them (FINANCE_MODULES).
  "STU_FEES", "REVENUE",
  // Student and parent contact details (phones, emails, address, date of birth,
  // parent names). Split out of STU_PROFILE for the DPDP Act: nobody holds it until
  // the Super Admin grants it, to a role here or to a named person. View = reveal
  // (each reveal is audit-logged); Edit = change them on an existing student.
  "STU_CONTACT",
] as const;

const DEFAULT_PERMISSIONS: Record<string, Record<string, Partial<Record<"canView"|"canCreate"|"canEdit"|"canDelete"|"canApprove"|"canAppraise", boolean>>>> = {
  SUPER_ADMIN: {
    EMP_PROFILE:   { canView: true, canCreate: true, canEdit: true, canDelete: true, canApprove: true, canAppraise: true },
    EMP_DOCUMENTS: { canView: true, canCreate: true, canEdit: true, canDelete: true, canApprove: true, canAppraise: false },
    EMP_SALARY:    { canView: true, canCreate: true, canEdit: true, canDelete: true, canApprove: true, canAppraise: true },
    EMP_BANK:      { canView: true, canCreate: true, canEdit: true, canDelete: true, canApprove: true, canAppraise: false },
    EMP_LEAVES:    { canView: true, canCreate: true, canEdit: true, canDelete: true, canApprove: true, canAppraise: false },
    EMP_PAYOUT:    { canView: true, canCreate: true, canEdit: true, canDelete: true, canApprove: true, canAppraise: false },
    LEAVES:        { canView: true, canCreate: true, canEdit: true, canDelete: true, canApprove: true, canAppraise: false },
    CLAIMS:        { canView: true, canCreate: true, canEdit: true, canDelete: true, canApprove: true, canAppraise: false },
    POLICIES:      { canView: true, canCreate: true, canEdit: true, canDelete: true, canApprove: true, canAppraise: false },
    TRAINING:      { canView: true, canCreate: true, canEdit: true, canDelete: true, canApprove: true, canAppraise: false },
    MIS_EMP_DIRECTORY: { canView: true, canCreate: true, canEdit: true, canDelete: true, canApprove: true, canAppraise: false },
    MIS_SALARY_STRUCT: { canView: true, canCreate: true, canEdit: true, canDelete: true, canApprove: true, canAppraise: false },
    MIS_SALARY_DISB:   { canView: true, canCreate: true, canEdit: true, canDelete: true, canApprove: true, canAppraise: false },
    MIS_LEAVE_RECORDS: { canView: true, canCreate: true, canEdit: true, canDelete: true, canApprove: true, canAppraise: false },
    MIS_HOLIDAYS:      { canView: true, canCreate: true, canEdit: true, canDelete: true, canApprove: true, canAppraise: false },
    MIS_CLAIMS:        { canView: true, canCreate: true, canEdit: true, canDelete: true, canApprove: true, canAppraise: false },
  },
  HR_ADMIN: {
    EMP_PROFILE:   { canView: true, canCreate: true, canEdit: true, canDelete: false, canApprove: false, canAppraise: false },
    EMP_DOCUMENTS: { canView: true, canCreate: true, canEdit: true, canDelete: true,  canApprove: false, canAppraise: false },
    EMP_SALARY:    { canView: true, canCreate: true, canEdit: true, canDelete: false, canApprove: false, canAppraise: true },
    EMP_BANK:      { canView: true, canCreate: true, canEdit: true, canDelete: false, canApprove: false, canAppraise: false },
    EMP_LEAVES:    { canView: true, canCreate: true, canEdit: true, canDelete: false, canApprove: true,  canAppraise: false },
    EMP_PAYOUT:    { canView: true, canCreate: true, canEdit: true, canDelete: false, canApprove: false, canAppraise: false },
    LEAVES:        { canView: true, canCreate: true, canEdit: true, canDelete: false, canApprove: true,  canAppraise: false },
    CLAIMS:        { canView: true, canCreate: true, canEdit: true, canDelete: false, canApprove: true,  canAppraise: false },
    POLICIES:      { canView: true, canCreate: true, canEdit: true, canDelete: false, canApprove: false, canAppraise: false },
    TRAINING:      { canView: true, canCreate: true, canEdit: true, canDelete: false, canApprove: false, canAppraise: false },
    MIS_EMP_DIRECTORY: { canView: true,  canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: false },
    MIS_SALARY_STRUCT: { canView: true,  canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: false },
    MIS_SALARY_DISB:   { canView: true,  canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: false },
    MIS_LEAVE_RECORDS: { canView: true,  canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: false },
    MIS_HOLIDAYS:      { canView: true,  canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: false },
    MIS_CLAIMS:        { canView: true,  canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: false },
  },
  DEPT_HEAD: {
    EMP_PROFILE:   { canView: true,  canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: false },
    EMP_DOCUMENTS: { canView: true,  canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: false },
    EMP_SALARY:    { canView: false, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: true },
    EMP_BANK:      { canView: false, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: false },
    EMP_LEAVES:    { canView: true,  canCreate: false, canEdit: false, canDelete: false, canApprove: true,  canAppraise: false },
    EMP_PAYOUT:    { canView: false, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: false },
    LEAVES:        { canView: true,  canCreate: true,  canEdit: false, canDelete: false, canApprove: true,  canAppraise: false },
    CLAIMS:        { canView: true,  canCreate: true,  canEdit: false, canDelete: false, canApprove: true,  canAppraise: false },
    POLICIES:      { canView: true,  canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: false },
    TRAINING:      { canView: true,  canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: false },
    MIS_EMP_DIRECTORY: { canView: false, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: false },
    MIS_SALARY_STRUCT: { canView: false, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: false },
    MIS_SALARY_DISB:   { canView: false, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: false },
    MIS_LEAVE_RECORDS: { canView: true,  canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: false },
    MIS_HOLIDAYS:      { canView: false, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: false },
    MIS_CLAIMS:        { canView: false, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: false },
  },
  EMPLOYEE: {
    EMP_PROFILE:   { canView: true,  canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: false },
    EMP_DOCUMENTS: { canView: true,  canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: false },
    EMP_SALARY:    { canView: true,  canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: false },
    EMP_BANK:      { canView: true,  canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: false },
    EMP_LEAVES:    { canView: true,  canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: false },
    EMP_PAYOUT:    { canView: true,  canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: false },
    LEAVES:        { canView: true,  canCreate: true,  canEdit: false, canDelete: true,  canApprove: false, canAppraise: false },
    CLAIMS:        { canView: true,  canCreate: true,  canEdit: true,  canDelete: false, canApprove: false, canAppraise: false },
    POLICIES:      { canView: true,  canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: false },
    TRAINING:      { canView: true,  canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: false },
    MIS_EMP_DIRECTORY: { canView: false, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: false },
    MIS_SALARY_STRUCT: { canView: false, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: false },
    MIS_SALARY_DISB:   { canView: false, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: false },
    MIS_LEAVE_RECORDS: { canView: false, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: false },
    MIS_HOLIDAYS:      { canView: false, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: false },
    MIS_CLAIMS:        { canView: false, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: false },
  },
};

// Academics / student modules — wired into the RBAC matrix so they can be assigned to
// custom roles & DEPT_HEAD and take effect. (SUPER_ADMIN / HR_ADMIN also bypass academics
// checks in the UI, but we seed sensible defaults here for consistency and the /seed reset.)
const ACADEMICS_MODULES = [
  "ACA_OVERVIEW", "ACA_BATCH", "ACA_SUBJECT", "ACA_SETTINGS",
  "STU_PROFILE", "STU_ADMISSION", "STU_ATTENDANCE", "STU_ASSIGNMENT", "STU_ASSESSMENT", "STU_TIMETABLE",
] as const;
const ACADEMICS_DEFAULTS: Record<string, Record<"canView"|"canCreate"|"canEdit"|"canDelete"|"canApprove"|"canAppraise", boolean>> = {
  SUPER_ADMIN: { canView: true,  canCreate: true,  canEdit: true,  canDelete: true,  canApprove: true,  canAppraise: false },
  HR_ADMIN:    { canView: true,  canCreate: true,  canEdit: true,  canDelete: false, canApprove: false, canAppraise: false },
  DEPT_HEAD:   { canView: false, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: false },
  EMPLOYEE:    { canView: false, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: false },
};
for (const role of ROLES) {
  for (const m of ACADEMICS_MODULES) {
    DEFAULT_PERMISSIONS[role][m] = { ...ACADEMICS_DEFAULTS[role] };
  }
}

// Administration tabs. HR_ADMIN's defaults mirror the access it had under the old
// hard-coded `requireRole("SUPER_ADMIN", "HR_ADMIN")` checks — configure, but never
// delete. Everyone else starts denied and is opened up from the permission matrix.
const ADMIN_MODULES = [
  "ADM_DEPARTMENTS", "ADM_DESIGNATIONS", "ADM_LEAVE_POLICIES", "ADM_WORK_LOCATIONS", "ADM_CLAIM_TYPES",
] as const;
const ADMIN_DEFAULTS: Record<string, Record<"canView"|"canCreate"|"canEdit"|"canDelete"|"canApprove"|"canAppraise", boolean>> = {
  SUPER_ADMIN: { canView: true,  canCreate: true,  canEdit: true,  canDelete: true,  canApprove: true,  canAppraise: false },
  HR_ADMIN:    { canView: true,  canCreate: true,  canEdit: true,  canDelete: false, canApprove: false, canAppraise: false },
  DEPT_HEAD:   { canView: false, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: false },
  EMPLOYEE:    { canView: false, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: false },
};
for (const role of ROLES) {
  for (const m of ADMIN_MODULES) {
    DEFAULT_PERMISSIONS[role][m] = { ...ADMIN_DEFAULTS[role] };
  }
}

// Every employee's leave / claim records, browsed from the Employees page. SUPER_ADMIN
// and HR_ADMIN start with the reach they already had through the Leaves and Claims
// pages; everyone else starts denied and is opened up from the permission matrix.
// These are new modules, so nobody inherits the access from a box ticked for something else.
const RECORD_MODULES = ["EMP_ALL_LEAVES", "EMP_ALL_CLAIMS"] as const;
const RECORD_DEFAULTS: Record<string, Record<"canView"|"canCreate"|"canEdit"|"canDelete"|"canApprove"|"canAppraise", boolean>> = {
  SUPER_ADMIN: { canView: true,  canCreate: false, canEdit: false, canDelete: true,  canApprove: true,  canAppraise: false },
  HR_ADMIN:    { canView: true,  canCreate: false, canEdit: false, canDelete: false, canApprove: true,  canAppraise: false },
  DEPT_HEAD:   { canView: false, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: false },
  EMPLOYEE:    { canView: false, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: false },
};
for (const role of ROLES) {
  for (const m of RECORD_MODULES) {
    DEFAULT_PERMISSIONS[role][m] = { ...RECORD_DEFAULTS[role] };
  }
}

// Resources library. Every built-in role can browse and add its own material (teachers
// are EMPLOYEE); moderating anyone else's shared resources starts with Super Admin
// alone. Custom roles get deny-all from backfill, like every other module.
const RESOURCE_DEFAULTS: Record<string, Record<"canView"|"canCreate"|"canEdit"|"canDelete"|"canApprove"|"canAppraise", boolean>> = {
  SUPER_ADMIN: { canView: true, canCreate: true, canEdit: true,  canDelete: true,  canApprove: true,  canAppraise: false },
  HR_ADMIN:    { canView: true, canCreate: true, canEdit: false, canDelete: false, canApprove: false, canAppraise: false },
  DEPT_HEAD:   { canView: true, canCreate: true, canEdit: false, canDelete: false, canApprove: false, canAppraise: false },
  EMPLOYEE:    { canView: true, canCreate: true, canEdit: false, canDelete: false, canApprove: false, canAppraise: false },
};
for (const role of ROLES) {
  DEFAULT_PERMISSIONS[role].RESOURCES = { ...RESOURCE_DEFAULTS[role] };
}

// Examinations: only Super Admin by default, so nobody's access changes on deploy.
// The exam team (Exam Settings) and per-exam faculty assignments still work as before;
// this row adds role-wide viewing / managing on top.
for (const role of ROLES) {
  const sa = role === "SUPER_ADMIN";
  DEFAULT_PERMISSIONS[role].EXAMS = { canView: sa, canCreate: false, canEdit: sa, canDelete: false, canApprove: false, canAppraise: false };
}

// Vendors and vendor payments: Super Admin only by default (implicit), so nobody's
// access changes on deploy. The approving authority and the Accounts team are then
// opened up from the permission matrix — typically via custom roles.
for (const role of ROLES) {
  for (const m of ["VENDORS", "VENDOR_PAYMENTS"]) {
    const sa = role === "SUPER_ADMIN";
    DEFAULT_PERMISSIONS[role][m] = { canView: sa, canCreate: sa, canEdit: sa, canDelete: sa, canApprove: sa, canAppraise: false };
  }
}

// Attendance: Super Admin and HR manage it; everyone else sees their own (and their
// reports', via the reporting line) without needing a row.
for (const role of ROLES) {
  const on = role === "SUPER_ADMIN" || role === "HR_ADMIN";
  DEFAULT_PERMISSIONS[role].EMP_ATTENDANCE = { canView: on, canCreate: false, canEdit: on, canDelete: role === "SUPER_ADMIN", canApprove: false, canAppraise: false };
}

// Student fees and the Revenue report: Super Admin only by default. On an existing
// install STU_FEES is instead copied from each role's STU_PROFILE row (see
// backfillMissingModules), so nobody loses fee access the day it is split out.
for (const role of ROLES) {
  const sa = role === "SUPER_ADMIN";
  DEFAULT_PERMISSIONS[role].STU_FEES = { canView: sa, canCreate: sa, canEdit: sa, canDelete: sa, canApprove: false, canAppraise: false };
  DEFAULT_PERMISSIONS[role].REVENUE  = { canView: sa, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: false };
}

// Student contact details: Super Admin only, and NOT inherited from STU_PROFILE, so
// everyone who could read them through the profile loses that the day this ships.
for (const role of ROLES) {
  const sa = role === "SUPER_ADMIN";
  DEFAULT_PERMISSIONS[role][STUDENT_CONTACT_MODULE] = { canView: sa, canCreate: sa, canEdit: sa, canDelete: false, canApprove: false, canAppraise: false };
}

/**
 * Modules carved out of an older one: when the row is first created it inherits the
 * old module's view/create/edit/delete, because until then the old grant covered it.
 */
const INHERITS_FROM: Record<string, string> = { STU_FEES: "STU_PROFILE" };

// Role management: Super Admin only by default (and always, implicitly). Built-in roles
// keep a deny-all row that the PUT below refuses to change; custom roles are opened up
// one box at a time from the matrix.
for (const role of ROLES) {
  for (const m of ROLE_ADMIN_MODULES) {
    const sa = role === "SUPER_ADMIN";
    DEFAULT_PERMISSIONS[role][m] = { canView: sa, canCreate: sa, canEdit: sa, canDelete: sa, canApprove: false, canAppraise: false };
  }
}

/**
 * Adds rows for any (role, module) pair that has no row yet, so modules introduced
 * after a deployment appear in the matrix instead of silently reading as denied.
 * The old all-or-nothing `if (rows.length === 0)` seed never fired on an existing
 * install, which left every new module invisible until permissions were reset.
 *
 * Custom roles get deny-all (the column defaults), matching how they are created.
 */
async function backfillMissingModules(roles: string[]) {
  const existing = await prisma.rolePermission.findMany({ where: { role: { in: roles } } });
  const byKey = new Map(existing.map((r) => [`${r.role}::${r.module}`, r]));

  const seeds: ({ role: string; module: string } & Partial<Record<"canView"|"canCreate"|"canEdit"|"canDelete"|"canApprove"|"canAppraise", boolean>>)[] = [];
  for (const role of roles) {
    for (const module of MODULES) {
      if (byKey.has(`${role}::${module}`)) continue;
      const parent = INHERITS_FROM[module] ? byKey.get(`${role}::${INHERITS_FROM[module]}`) : undefined;
      if (parent) {
        const { canView, canCreate, canEdit, canDelete } = parent;
        seeds.push({ role, module, canView, canCreate, canEdit, canDelete });
      } else {
        seeds.push({ role, module, ...DEFAULT_PERMISSIONS[role]?.[module] });
      }
    }
  }
  if (seeds.length) await prisma.rolePermission.createMany({ data: seeds, skipDuplicates: true });

  // Drop the retired catch-all row so it can't linger in the matrix response.
  await prisma.rolePermission.deleteMany({ where: { role: { in: roles }, module: "ADMIN" } });

  return seeds.length > 0;
}

/** Backfill every built-in and custom role, e.g. at startup so new rows exist before first use. */
export async function backfillAllRoles(): Promise<boolean> {
  const custom = await prisma.customRole.findMany({ select: { name: true } });
  return backfillMissingModules([...ROLES, ...custom.map((c) => c.name)]);
}

export async function roleRoutes(fastify: FastifyInstance) {
  fastify.addHook("preHandler", authenticate);

  // GET current user's permissions as a module -> flags map
  fastify.get("/my-permissions", async (request, reply) => {
    const user = request.user as { role: string };
    // Backfills any module missing for this role (including ones added after deploy)
    await backfillMissingModules([user.role]);
    const rows = await prisma.rolePermission.findMany({ where: { role: user.role } });

    const map: Record<string, Record<string, boolean>> = {};
    for (const row of rows) {
      map[row.module] = {
        canView: row.canView,
        canCreate: row.canCreate,
        canEdit: row.canEdit,
        canDelete: row.canDelete,
        canApprove: row.canApprove,
        canAppraise: row.canAppraise,
      };
    }
    // Grants made to this person (not their role) add to the role's flags.
    const sub = (request.user as JwtPayload).sub;
    if (sub) {
      for (const g of await personGrantsFor(sub)) {
        const cur = map[g.module] ?? { canView: false, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: false };
        map[g.module] = { ...cur, canView: cur.canView || g.canView, canCreate: cur.canCreate || g.canCreate, canEdit: cur.canEdit || g.canEdit };
      }
    }

    return reply.send({ success: true, data: map });
  });

  // GET all role permissions — seed defaults if none exist
  fastify.get("/", { preHandler: requirePermission("ADM_ROLES", "canView") }, async (_request, reply) => {
    const custom = await prisma.customRole.findMany({ select: { name: true } });
    await backfillMissingModules([...ROLES, ...custom.map((c) => c.name)]);

    const rows = await prisma.rolePermission.findMany({ orderBy: [{ role: "asc" }, { module: "asc" }] });
    return reply.send({ success: true, data: rows });
  });

  // PUT /:role/:module — update a single role+module permission set
  // (Super Admin, or a custom role granted Roles & Permissions → Edit)
  fastify.put("/:role/:module", { preHandler: requirePermission("ADM_ROLES", "canEdit") }, async (request, reply) => {
    const { role, module } = request.params as { role: string; module: string };

    // Allow system roles + any custom role that exists in the DB
    const isSystemRole = ROLES.includes(role as any);
    if (!isSystemRole) {
      const exists = await prisma.customRole.findUnique({ where: { name: role } });
      if (!exists) return reply.status(400).send({ success: false, error: "Invalid role" });
    }
    if (!MODULES.includes(module as any)) return reply.status(400).send({ success: false, error: "Invalid module" });

    // SUPER_ADMIN always has all permissions — cannot be downgraded, by anyone
    if (role === "SUPER_ADMIN") {
      return reply.status(403).send({ success: false, error: "Super Admin permissions cannot be modified", statusCode: 403 });
    }

    // Role management goes to custom roles only. A built-in role is held by whole
    // groups (every employee, every department head), so one tick would hand the
    // keys to all of them.
    if (isSystemRole && (ROLE_ADMIN_MODULES as readonly string[]).includes(module)) {
      return reply.status(400).send({ success: false, error: "Role management can only be granted to custom roles", statusCode: 400 });
    }

    // Financial access (pay, bank, fees, revenue, vendor payments) and student contact
    // details are the Super Admin's alone to hand out, whatever else the caller may
    // edit in the matrix.
    if (isSuperAdminGrantedModule(module) && (request.user as JwtPayload).role !== "SUPER_ADMIN") {
      return reply.status(403).send({ success: false, error: SUPER_ADMIN_GRANT_ERROR, statusCode: 403 });
    }

    const schema = z.object({
      canView:     z.boolean(),
      canCreate:   z.boolean(),
      canEdit:     z.boolean(),
      canDelete:   z.boolean(),
      canApprove:  z.boolean(),
      canAppraise: z.boolean(),
    });
    const parsed = schema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ success: false, error: "Validation failed", statusCode: 400 });

    const data = await prisma.rolePermission.upsert({
      where: { role_module: { role, module } },
      create: { role, module, ...parsed.data },
      update: parsed.data,
    });

    // Who can see student contact details is part of the DPDP trail.
    if (module === STUDENT_CONTACT_MODULE) {
      await prisma.auditLog.create({
        data: {
          employeeId: (request.user as JwtPayload).sub,
          action:     "STUDENT_CONTACT_ROLE_ACCESS",
          entity:     "RolePermission",
          entityId:   data.id,
          summary:    `Student contact details for role ${role}: view ${parsed.data.canView ? "on" : "off"}, add ${parsed.data.canCreate ? "on" : "off"}, edit ${parsed.data.canEdit ? "on" : "off"}`,
          newValues:  { role, canView: parsed.data.canView, canCreate: parsed.data.canCreate, canEdit: parsed.data.canEdit },
          ipAddress:  request.ip,
          userAgent:  request.headers["user-agent"] ?? null,
        },
      });
    }

    return reply.send({ success: true, data });
  });

  // POST /seed — reset permissions to defaults (SA only)
  fastify.post("/seed", { preHandler: requireRole("SUPER_ADMIN") }, async (_request, reply) => {
    await prisma.rolePermission.deleteMany();
    const seeds = [];
    for (const role of ROLES) {
      for (const module of MODULES) {
        const p = DEFAULT_PERMISSIONS[role][module];
        seeds.push({ role, module, ...p });
      }
    }
    await prisma.rolePermission.createMany({ data: seeds });
    return reply.send({ success: true, message: "Permissions reset to defaults" });
  });

  // ── Custom Roles ─────────────────────────────────────────────────────────────

  // GET /custom — list all custom roles with dept access. Roles & Permissions needs
  // the list too (one matrix panel per custom role), so either grant opens it.
  fastify.get("/custom", { preHandler: requirePermission([...ROLE_ADMIN_MODULES], "canView") }, async (_request, reply) => {
    const roles = await prisma.customRole.findMany({
      orderBy: { createdAt: "asc" },
      include: {
        deptAccess: { select: { departmentId: true } },
      },
    });
    return reply.send({ success: true, data: roles });
  });

  // POST /custom — create a custom role + seed deny-all permissions + set dept access
  fastify.post("/custom", { preHandler: requirePermission("ADM_CUSTOM_ROLES", "canCreate") }, async (request, reply) => {
    const schema = z.object({
      name:          z.string().min(2).max(50).regex(/^[A-Z0-9_]+$/, "Use uppercase letters, digits, underscores"),
      label:         z.string().min(2).max(80),
      // Optional: a role that only works inside Academics needs no department
      // access at all. Empty simply means "no employee directory access".
      departmentIds: z.array(z.string()).default([]),
    });
    const parsed = schema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ success: false, error: parsed.error.errors[0].message });

    const { name, label, departmentIds } = parsed.data;

    // Prevent clashing with system roles
    if (ROLES.includes(name as any)) {
      return reply.status(400).send({ success: false, error: "Name conflicts with a system role" });
    }

    const role = await prisma.customRole.create({
      data: {
        name,
        label,
        deptAccess: { create: departmentIds.map((departmentId) => ({ departmentId })) },
      },
      include: { deptAccess: { select: { departmentId: true } } },
    });

    // Seed deny-all permissions so the role appears in the permissions table immediately
    await prisma.rolePermission.createMany({
      data: MODULES.map((module) => ({ role: name, module })),
      skipDuplicates: true,
    });

    return reply.status(201).send({ success: true, data: role });
  });

  // PATCH /custom/:name — update label and/or department access
  fastify.patch("/custom/:name", { preHandler: requirePermission("ADM_CUSTOM_ROLES", "canEdit") }, async (request, reply) => {
    const { name } = request.params as { name: string };
    const schema = z.object({
      label:         z.string().min(2).max(80).optional(),
      departmentIds: z.array(z.string()).optional(),
    });
    const parsed = schema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ success: false, error: parsed.error.errors[0].message });

    const existing = await prisma.customRole.findUnique({ where: { name } });
    if (!existing) return reply.status(404).send({ success: false, error: "Role not found" });

    const { label, departmentIds } = parsed.data;

    // Department access decides WHOSE salary and bank details a role reaches, so for a
    // role holding financial access, changing it is a change to that access.
    if (departmentIds && (request.user as JwtPayload).role !== "SUPER_ADMIN" && await roleHoldsSuperAdminGrantedAccess(name)) {
      return reply.status(403).send({ success: false, error: `${SUPER_ADMIN_GRANT_ERROR}. This role holds such access, so only the Super Admin can change its departments.`, statusCode: 403 });
    }

    await prisma.$transaction(async (tx) => {
      if (label) await tx.customRole.update({ where: { name }, data: { label } });
      // An empty array is a deliberate "clear all department access", not a no-op.
      if (departmentIds) {
        await tx.roleDepartmentAccess.deleteMany({ where: { roleName: name } });
        if (departmentIds.length) {
          await tx.roleDepartmentAccess.createMany({
            data: departmentIds.map((departmentId) => ({ roleName: name, departmentId })),
          });
        }
      }
    });

    const updated = await prisma.customRole.findUnique({
      where: { name },
      include: { deptAccess: { select: { departmentId: true } } },
    });
    return reply.send({ success: true, data: updated });
  });

  // DELETE /custom/:name — delete custom role, its permissions, and dept access
  fastify.delete("/custom/:name", { preHandler: requirePermission("ADM_CUSTOM_ROLES", "canDelete") }, async (request, reply) => {
    const { name } = request.params as { name: string };
    // Deleting the role you are signed in with would strip your own access mid-session.
    if ((request.user as JwtPayload).role === name) {
      return reply.status(400).send({ success: false, error: "You can't delete the role you hold", statusCode: 400 });
    }
    const existing = await prisma.customRole.findUnique({ where: { name } });
    if (!existing) return reply.status(404).send({ success: false, error: "Role not found" });
    if ((request.user as JwtPayload).role !== "SUPER_ADMIN" && await roleHoldsSuperAdminGrantedAccess(name)) {
      return reply.status(403).send({ success: false, error: `${SUPER_ADMIN_GRANT_ERROR}. This role holds such access, so only the Super Admin can delete it.`, statusCode: 403 });
    }

    await prisma.$transaction([
      prisma.rolePermission.deleteMany({ where: { role: name } }),
      prisma.customRole.delete({ where: { name } }),
    ]);

    return reply.send({ success: true, data: null });
  });
}
