import type { SchoolAccessLevel } from "@cadb/partner-db";
import { partnerDb } from "../db.js";
import { normalizePermission, REPORTS, type ReportPermission } from "./reportCatalog.js";

// The single place that answers "what may this partner user see?". The
// partner-admin console uses it to preview a user's access, and partner-web's
// routes (M4) call it on every request, so a revoked grant takes effect at
// once. Anything that is not positively granted here is denied.

export interface EffectiveReport extends ReportPermission {
  source: "role" | "override";
}

export interface EffectiveProject {
  projectId: string;
  displayName: string;
  type: "SIP" | "ASP";
  schools: { schoolId: string; level: SchoolAccessLevel }[];
}

export interface EffectiveAccess {
  userId: string;
  partnerId: string;
  /** False when the user or their partner is switched off, or nothing usable is granted. */
  active: boolean;
  /** Why the user sees nothing, when that is the case. */
  blockedReason: string | null;
  reports: EffectiveReport[];
  projects: EffectiveProject[];
}

export async function resolveAccess(userId: string): Promise<EffectiveAccess | null> {
  const user = await partnerDb.partnerUser.findUnique({
    where: { id: userId },
    include: {
      partner: { select: { id: true, isArchived: true } },
      role: { include: { permissions: true } },
      overrides: true,
      projectGrants: {
        include: {
          project: { select: { id: true, partnerId: true, displayName: true, type: true, status: true, schools: { select: { schoolId: true } } } },
          schoolGrants: true,
        },
      },
    },
  });
  if (!user) return null;

  const roleRows = new Map(user.role.permissions.map((p) => [p.reportKey, p]));
  const overrideRows = new Map(user.overrides.map((o) => [o.reportKey, o]));

  // Only reports in the current catalog count. A key removed from the catalog
  // grants nothing, even if a stale row still names it.
  const reports: EffectiveReport[] = REPORTS.map((r) => {
    const override = overrideRows.get(r.key);
    const row = override ?? roleRows.get(r.key);
    const perm = normalizePermission({
      reportKey: r.key,
      canView: row?.canView ?? false,
      canDownload: row?.canDownload ?? false,
      dataGroups: row?.dataGroups ?? [],
    });
    return { ...perm, source: override ? "override" : "role" };
  });

  const projects: EffectiveProject[] = user.projectGrants
    .filter((g) => g.project.status === "ACTIVE" && g.project.partnerId === user.partnerId)
    .map((g) => {
      // A grant only counts for a school that is still part of the project.
      const inProject = new Set(g.project.schools.map((s) => s.schoolId));
      return {
        projectId: g.project.id,
        displayName: g.project.displayName,
        type: g.project.type,
        schools: g.schoolGrants.filter((s) => inProject.has(s.schoolId)).map((s) => ({ schoolId: s.schoolId, level: s.level })),
      };
    })
    .filter((p) => p.schools.length > 0);

  const blockedReason = !user.isActive
    ? "This user is deactivated."
    : user.partner.isArchived
      ? "This user's partner is archived."
      : projects.length === 0
        ? "No school in an active project has been granted yet."
        : !reports.some((r) => r.canView)
          ? "Their role and overrides allow no reports."
          : null;

  return { userId: user.id, partnerId: user.partnerId, active: blockedReason === null, blockedReason, reports, projects };
}

/**
 * Access as enforced on a partner request: a blocked user gets an empty grant,
 * so a caller that forgets to check `active` still shows nothing. Use
 * resolveAccess directly only to display configured access to an admin.
 */
export async function accessForRequest(userId: string): Promise<EffectiveAccess | null> {
  const access = await resolveAccess(userId);
  if (!access || access.active) return access;
  return {
    ...access,
    reports: access.reports.map((r) => ({ ...r, canView: false, canDownload: false, dataGroups: [] })),
    projects: [],
  };
}
