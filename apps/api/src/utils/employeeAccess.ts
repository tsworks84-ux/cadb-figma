import { prisma } from "@cadb/db";
import type { JwtPayload } from "@cadb/types";
import type { FastifyReply } from "fastify";
import { hasPermission, type PermAction } from "./permissions.js";

/** Is `targetId` in any of `deptIds` — as primary department or a secondary membership? */
async function isInDepts(targetId: string, deptIds: string[]): Promise<boolean> {
  if (deptIds.length === 0) return false;
  const emp = await prisma.employee.findFirst({
    where: {
      id: targetId,
      OR: [
        { departmentId: { in: deptIds } },
        { deptMemberships: { some: { departmentId: { in: deptIds } } } },
      ],
    },
    select: { id: true },
  });
  return emp !== null;
}

/**
 * Whose employee record can this user reach at all — independent of which part of it.
 *   - SUPER_ADMIN and HR_ADMIN: everyone.
 *   - Anyone: themselves.
 *   - DEPT_HEAD: people in the departments they head.
 *   - Custom role: people in the departments on the role's access list.
 *   - EMPLOYEE: nobody else.
 */
export async function canReachEmployee(user: JwtPayload, targetId: string): Promise<boolean> {
  if (user.role === "SUPER_ADMIN" || user.role === "HR_ADMIN") return true;
  if (user.sub === targetId) return true;
  if (user.role === "EMPLOYEE") return false;
  if (user.role === "DEPT_HEAD") {
    const headDepts = await prisma.employeeDepartment.findMany({
      where: { employeeId: user.sub, isHead: true },
      select: { departmentId: true },
    });
    return isInDepts(targetId, headDepts.map((m) => m.departmentId));
  }
  const access = await prisma.roleDepartmentAccess.findMany({
    where: { roleName: user.role },
    select: { departmentId: true },
  });
  return isInDepts(targetId, access.map((a) => a.departmentId));
}

/**
 * May this user do `action` on the `module` part (EMP_DOCUMENTS, EMP_BANK, …) of
 * `targetId`'s record? Both the permission matrix AND the reach above must allow it.
 *
 * Your own record is always yours: self-service upload of your own documents does not
 * depend on the matrix. For the EMPLOYEE role the EMP_* rows describe exactly that
 * self-service, so they never extend to anyone else.
 */
export async function canUseEmployeeRecord(
  user: JwtPayload,
  targetId: string,
  module: string,
  action: PermAction,
): Promise<boolean> {
  if (user.role === "SUPER_ADMIN") return true;
  if (user.sub === targetId) return true;
  if (user.role === "EMPLOYEE") return false;
  if (!(await hasPermission(user, module, action))) return false;
  return canReachEmployee(user, targetId);
}

/** canUseEmployeeRecord, answering 403 itself when the answer is no. */
export async function assertEmployeeRecord(
  user: JwtPayload,
  targetId: string,
  module: string,
  action: PermAction,
  reply: FastifyReply,
): Promise<boolean> {
  if (await canUseEmployeeRecord(user, targetId, module, action)) return true;
  reply.status(403).send({ success: false, error: "Forbidden", statusCode: 403 });
  return false;
}
