import { prisma } from "@cadb/db";
import type { JwtPayload } from "@cadb/types";
import type { FastifyRequest, FastifyReply } from "fastify";

export type PermAction =
  | "canView" | "canCreate" | "canEdit" | "canDelete" | "canApprove" | "canAppraise";

const BUILTIN_ROLES = new Set(["SUPER_ADMIN", "HR_ADMIN", "DEPT_HEAD", "EMPLOYEE"]);

/**
 * True for admin-created custom roles (not one of the four built-ins). Built-in roles
 * keep their existing hard-coded authorization; the permission-matrix path is applied
 * only to custom roles, so granting e.g. DEPT_HEAD a module flag can't silently widen
 * its deliberately-scoped access.
 */
export function isCustomRole(role: string): boolean {
  return !BUILTIN_ROLES.has(role);
}

/**
 * Whether the user's role grants `action` on `module` (per the RolePermission table).
 * SUPER_ADMIN is always allowed — its grants are implicit and not editable.
 * Works for built-in roles AND custom roles, so enforcement matches the assignable
 * permission matrix rather than hard-coded role names.
 */
export async function hasPermission(
  user: JwtPayload,
  module: string,
  action: PermAction,
): Promise<boolean> {
  if (user.role === "SUPER_ADMIN") return true;
  const perm = await prisma.rolePermission.findUnique({
    where: { role_module: { role: user.role, module } },
  });
  if (perm?.[action]) return true;
  return hasPersonGrant(user, [module], action);
}

/** Whether the user has `action` on ANY of the given modules. */
export async function hasAnyPermission(
  user: JwtPayload,
  modules: string[],
  action: PermAction,
): Promise<boolean> {
  if (user.role === "SUPER_ADMIN") return true;
  const perms = await prisma.rolePermission.findMany({
    where: { role: user.role, module: { in: modules } },
  });
  if (perms.some((p) => p[action])) return true;
  return hasPersonGrant(user, modules, action);
}

// ─── PER-PERSON GRANTS ──────────────────────────────────────────────────────

/**
 * Modules the Super Admin can also hand to one named employee, on top of the
 * role matrix (EmployeePermissionGrant). A person grant only ever adds access.
 * Only view / create / edit can be granted this way.
 */
export const PERSON_GRANT_MODULES = ["STU_CONTACT"] as const;
const PERSON_GRANT_ACTIONS = ["canView", "canCreate", "canEdit"] as const;

export function isPersonGrantModule(module: string): boolean {
  return (PERSON_GRANT_MODULES as readonly string[]).includes(module);
}

async function hasPersonGrant(user: JwtPayload, modules: string[], action: PermAction): Promise<boolean> {
  if (!user.sub || !(PERSON_GRANT_ACTIONS as readonly string[]).includes(action)) return false;
  const eligible = modules.filter(isPersonGrantModule);
  if (!eligible.length) return false;
  const grants = await prisma.employeePermissionGrant.findMany({
    where: { employeeId: user.sub, module: { in: eligible } },
  });
  return grants.some((g) => g[action as (typeof PERSON_GRANT_ACTIONS)[number]]);
}

/** The person grants a user holds, keyed by module, for /roles/my-permissions. */
export async function personGrantsFor(employeeId: string) {
  return prisma.employeePermissionGrant.findMany({
    where: { employeeId, module: { in: [...PERSON_GRANT_MODULES] } },
  });
}

/**
 * Fastify preHandler gating a route on one explicit module + action.
 * Use where the HTTP verb doesn't describe the intent — e.g. "apply a leave policy
 * to employees" is a POST but is really an edit of the configuration's reach.
 * SUPER_ADMIN always passes; its grants are implicit and not editable.
 */
export function requirePermission(module: string | string[], action: PermAction) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const user = request.user as JwtPayload | undefined;
    if (!user) {
      return reply.status(401).send({ success: false, error: "Unauthorized", statusCode: 401 });
    }
    if (user.role === "SUPER_ADMIN") return;
    const modules = Array.isArray(module) ? module : [module];
    if (await hasAnyPermission(user, modules, action)) return;

    return reply.status(403).send({
      success: false,
      error: "Insufficient permissions",
      statusCode: 403,
    });
  };
}

// ─── ADMINISTRATION MODULE GATING ───────────────────────────────────────────

/**
 * One module per Administration tab, so a role can be handed a single tab.
 */
export const ADMIN_MODULES = [
  "ADM_DEPARTMENTS", "ADM_DESIGNATIONS", "ADM_LEAVE_POLICIES",
  "ADM_WORK_LOCATIONS", "ADM_CLAIM_TYPES",
] as const;

/**
 * The two tabs that manage the permission system itself. Whoever holds ADM_ROLES can
 * grant their own role everything else, so these are handed out deliberately:
 *   - only to custom roles (never HR_ADMIN / DEPT_HEAD / EMPLOYEE — a grant there
 *     would reach every holder of a built-in role at once);
 *   - never by a bulk "select all" in the matrix — each box is ticked on its own.
 * SUPER_ADMIN is out of reach either way: its row cannot be edited, nobody but a
 * Super Admin can give or take the SUPER_ADMIN role, and Reset stays Super Admin only.
 */
export const ROLE_ADMIN_MODULES = ["ADM_CUSTOM_ROLES", "ADM_ROLES"] as const;

// ─── FINANCIAL DATA ─────────────────────────────────────────────────────────

/**
 * Modules that expose money: staff pay and bank details, student fees, revenue and
 * vendor payments. Only a Super Admin may change who holds them. That covers ticking the
 * boxes in Roles & Permissions, and the side doors that hand the same access to someone
 * indirectly: creating an employee straight into a role that holds it, or deleting /
 * re-scoping (department access) a custom role that holds it.
 *
 * Who already holds them is left alone; the Super Admin grants and revokes from here on.
 */
export const FINANCE_MODULES = [
  "EMP_SALARY", "EMP_BANK", "EMP_PAYOUT",
  "MIS_SALARY_STRUCT", "MIS_SALARY_DISB",
  "STU_FEES", "REVENUE",
  "VENDORS", "VENDOR_PAYMENTS",
] as const;

export function isFinanceModule(module: string): boolean {
  return (FINANCE_MODULES as readonly string[]).includes(module);
}

/**
 * EMPLOYEE's EMP_SALARY / EMP_BANK / EMP_PAYOUT rows only ever describe the holder's own
 * record (see canUseEmployeeRecord), so they are self-service, not financial access.
 */
const SELF_SERVICE_ONLY: Record<string, readonly string[]> = {
  EMPLOYEE: ["EMP_SALARY", "EMP_BANK", "EMP_PAYOUT"],
};

/** Does any box on a financial module stand ticked for `role`? */
export async function roleHoldsFinanceAccess(role: string): Promise<boolean> {
  if (role === "SUPER_ADMIN") return true;
  const skip = SELF_SERVICE_ONLY[role] ?? [];
  const rows = await prisma.rolePermission.findMany({
    where: { role, module: { in: FINANCE_MODULES.filter((m) => !skip.includes(m)) } },
  });
  // canAppraise is left out: no route reads it (bonus plans go by role), so it reaches no data.
  return rows.some((r) => r.canView || r.canCreate || r.canEdit || r.canDelete || r.canApprove);
}

/** 403 body for a non–Super Admin touching financial access. */
export const FINANCE_LOCK_ERROR = "Only the Super Admin can change access to financial data";

// ─── STUDENT CONTACT DETAILS (DPDP) ─────────────────────────────────────────

/**
 * Personal data of students and their parents: phone numbers, email addresses,
 * home address, date of birth, parent names and occupations. Nobody holds it
 * unless the Super Admin grants it, to a role in the matrix or to a named
 * person (PERSON_GRANT_MODULES). Like the financial modules, no one else can
 * change who holds it, directly or through the side doors (creating someone into
 * a role that holds it, re-scoping or deleting such a role).
 */
export const STUDENT_CONTACT_MODULE = "STU_CONTACT";

/** Modules whose holders only a Super Admin may change. */
export const SUPER_ADMIN_GRANTED_MODULES = [...FINANCE_MODULES, STUDENT_CONTACT_MODULE] as const;

export function isSuperAdminGrantedModule(module: string): boolean {
  return (SUPER_ADMIN_GRANTED_MODULES as readonly string[]).includes(module);
}

/** Does any box on a Super-Admin-granted module stand ticked for `role`? */
export async function roleHoldsSuperAdminGrantedAccess(role: string): Promise<boolean> {
  if (await roleHoldsFinanceAccess(role)) return true;
  const row = await prisma.rolePermission.findUnique({
    where: { role_module: { role, module: STUDENT_CONTACT_MODULE } },
  });
  return !!row && (row.canView || row.canCreate || row.canEdit);
}

/** 403 body for a non–Super Admin touching financial or student-contact access. */
export const SUPER_ADMIN_GRANT_ERROR =
  "Only the Super Admin can change access to financial data or student contact details";

// ─── ACADEMICS MODULE GATING ────────────────────────────────────────────────

/**
 * Every module that maps to a tab / section of the Academics area.
 *
 * ACA_OVERVIEW guards the Academics landing dashboard. It aggregates org-wide
 * figures (enrolment, revenue, today's lectures), so it is a grant of its own
 * rather than something any academics permission implies.
 */
export const ACADEMICS_MODULES = [
  "ACA_OVERVIEW", "ACA_BATCH", "ACA_SUBJECT", "ACA_SETTINGS",
  "STU_PROFILE", "STU_ADMISSION", "STU_ATTENDANCE",
  "STU_ASSIGNMENT", "STU_ASSESSMENT", "STU_TIMETABLE",
] as const;

/**
 * Only SUPER_ADMIN bypasses the matrix — its grants are implicit and not editable
 * in the admin panel. EVERY other role, HR_ADMIN included, goes through
 * RolePermission, so "nobody touches academic records unless the super admin
 * grants it" holds literally.
 *
 * Do not re-add a blanket HR_ADMIN bypass here: it silently overrode the matrix
 * and made the admin panel's checkboxes decorative for that role.
 */
export function isAcademicsAdmin(role: string | undefined): boolean {
  return role === "SUPER_ADMIN";
}

const METHOD_ACTION: Record<string, PermAction> = {
  GET: "canView", HEAD: "canView",
  POST: "canCreate",
  PUT: "canEdit", PATCH: "canEdit",
  DELETE: "canDelete",
};

/**
 * Resolves the module(s) a request touches. Return `null` to skip the check —
 * used for self-scoped reads (a teacher's own timetable/batches) that belong to
 * "my work", not to the Academics module.
 */
export type ModuleResolver = (
  request: FastifyRequest,
) => string | string[] | null;

/**
 * Overrides the verb→action mapping for routes where the HTTP method lies about
 * the intent. Return `null` to keep the mapping from METHOD_ACTION.
 */
export type ActionResolver = (request: FastifyRequest) => PermAction | null;

/**
 * Fastify preHandler that gates a route plugin on the permission matrix.
 * Must be registered AFTER `authenticate` so `request.user` is populated.
 *
 * `opts.actionFor` exists because the verb is not always the intent: writing
 * marks onto an existing exam is a POST but is an *edit* of that exam's data,
 * and demanding canCreate for it locks out roles granted edit-only.
 */
export function requireModulePermission(
  spec: string | string[] | ModuleResolver,
  opts: { actionFor?: ActionResolver } = {},
) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const user = request.user as JwtPayload | undefined;
    if (!user) {
      return reply.status(401).send({ success: false, error: "Unauthorized", statusCode: 401 });
    }
    // SUPER_ADMIN bypasses the matrix everywhere — its grants are implicit
    if (user.role === "SUPER_ADMIN") return;

    const resolved = typeof spec === "function" ? spec(request) : spec;
    if (resolved === null) return;

    const modules = Array.isArray(resolved) ? resolved : [resolved];
    const action =
      opts.actionFor?.(request) ?? METHOD_ACTION[request.method] ?? "canView";
    if (await hasAnyPermission(user, modules, action)) return;

    return reply.status(403).send({
      success: false,
      error: "Insufficient permissions",
      statusCode: 403,
    });
  };
}
