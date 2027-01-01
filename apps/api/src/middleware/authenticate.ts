import type { FastifyRequest, FastifyReply } from "fastify";
import type { JwtPayload, Role } from "@cadb/types";

/**
 * Staff routes take a staff ACCESS token only. Three kinds of token are signed with
 * the same key, so a valid signature alone is not enough:
 *   - staff access token   { sub, employeeCode, role, … }   → accepted
 *   - staff refresh token  { sub }                          → refused (7-day life; it
 *     exists only to mint new access tokens at /auth/refresh)
 *   - student token        { sub, userType: "STUDENT" }     → refused (students use
 *     /api/v1/student/*, which checks for this shape itself)
 * Before this check a signed-in student could call staff routes that had no
 * permission check of their own (Student Feedback was one).
 */
export async function authenticate(request: FastifyRequest, reply: FastifyReply) {
  try {
    await request.jwtVerify();
  } catch {
    return reply.status(401).send({ success: false, error: "Unauthorized", statusCode: 401 });
  }
  const token = request.user as Partial<JwtPayload> & { userType?: string };
  if (token.userType === "STUDENT" || !token.role || !token.sub) {
    return reply.status(401).send({ success: false, error: "Unauthorized", statusCode: 401 });
  }
}

export function requireRole(...roles: Role[]) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const user = request.user as JwtPayload;
    if (!roles.includes(user.role)) {
      return reply.status(403).send({ success: false, error: "Forbidden", statusCode: 403 });
    }
  };
}
