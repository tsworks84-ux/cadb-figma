import type { FastifyRequest } from "fastify";
import type { AccessAction, Prisma } from "@cadb/partner-db";
import { partnerDb } from "../db.js";

// Every partner sign-in, screen of data and download is logged with how many
// student rows it showed, so an admin can answer "who saw this child's marks?".
export function logAccess(
  request: FastifyRequest,
  entry: { action: AccessAction; reportKey?: string; projectId?: string; schoolIds?: string[]; filters?: Record<string, unknown>; rowCount?: number },
  userId = request.partner!.userId,
) {
  return partnerDb.partnerAccessLog.create({
    data: {
      userId,
      action: entry.action,
      reportKey: entry.reportKey,
      projectId: entry.projectId,
      schoolIds: entry.schoolIds ?? [],
      filters: entry.filters as Prisma.InputJsonValue | undefined,
      rowCount: entry.rowCount,
      ip: request.ip,
    },
  });
}
