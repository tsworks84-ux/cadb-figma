import { createHash } from "crypto";
import type { DataGroup, SchoolAccessLevel } from "@cadb/partner-db";
import { partnerDb } from "../db.js";
import { schoolMap } from "./cadbLookups.js";
import type { PartnerContext } from "./partnerAuth.js";
import { levelAtLeast, reportByKey } from "./reportCatalog.js";

// Turns a partner user's effective access into the concrete rows a request may
// read: which project batches and which schools, at what level. Every partner
// data route goes through here first; nothing below this layer knows about
// users, so it can only ever see what this layer hands it.

export class HttpError extends Error {
  constructor(public statusCode: number, message: string) {
    super(message);
  }
}

// One message for every "not yours" case, so a caller can't probe which
// projects, schools or students exist.
export const NOT_AVAILABLE = "This isn't available to your account.";
export const denied = () => new HttpError(404, NOT_AVAILABLE);

export interface ScopedSchool {
  schoolId: string;
  level: SchoolAccessLevel;
  /** Real name at Full and Summary; "School N" at Benchmark. */
  label: string;
  named: boolean;
  city: string | null;
}

export interface ProjectScope {
  projectId: string;
  displayName: string;
  type: "SIP" | "ASP";
  /** Every CADB batch assigned to the project. Students are further limited by school. */
  batchIds: string[];
  /** Granted schools only, named ones first by name, then anonymised ones. */
  schools: ScopedSchool[];
}

/**
 * The anonymous label of a Benchmark school. Ordered by a hash of the project
 * and school ids, so the number is stable from day to day but says nothing
 * about the school's name, city or size.
 */
function benchmarkOrder(projectId: string, schoolIds: string[]) {
  return [...schoolIds].sort((a, b) => {
    const ha = createHash("sha256").update(`${projectId}:${a}`).digest("hex");
    const hb = createHash("sha256").update(`${projectId}:${b}`).digest("hex");
    return ha < hb ? -1 : ha > hb ? 1 : 0;
  });
}

export async function projectScope(partner: PartnerContext, projectId: string): Promise<ProjectScope> {
  const grant = partner.access.projects.find((p) => p.projectId === projectId);
  if (!grant) throw denied();

  const [batches, names] = await Promise.all([
    partnerDb.projectBatch.findMany({ where: { projectId }, select: { batchId: true } }),
    schoolMap(grant.schools.map((s) => s.schoolId)),
  ]);

  const named = grant.schools
    .filter((s) => s.level !== "BENCHMARK")
    .map((s) => {
      const school = names.get(s.schoolId);
      return { schoolId: s.schoolId, level: s.level, label: school?.name ?? "Unnamed school", named: true, city: school?.city ?? null };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
  const anon = benchmarkOrder(
    projectId,
    grant.schools.filter((s) => s.level === "BENCHMARK").map((s) => s.schoolId),
  ).map((schoolId, i) => ({ schoolId, level: "BENCHMARK" as const, label: `School ${i + 1}`, named: false, city: null }));

  return {
    projectId,
    displayName: grant.displayName,
    type: grant.type,
    batchIds: batches.map((b) => b.batchId),
    schools: [...named, ...anon],
  };
}

/** The user's permission for a report, or a 404 when they may not view it. */
export function requireReport(partner: PartnerContext, reportKey: string) {
  const perm = partner.access.reports.find((r) => r.reportKey === reportKey);
  if (!perm?.canView) throw denied();
  return perm;
}

export const canView = (partner: PartnerContext, reportKey: string) =>
  partner.access.reports.some((r) => r.reportKey === reportKey && r.canView);

/**
 * One school the user may open for a report. Benchmark schools never open on
 * their own; they only appear, anonymised, in the comparison.
 */
export function requireSchool(scope: ProjectScope, schoolId: string, reportKey: string): ScopedSchool {
  const school = scope.schools.find((s) => s.schoolId === schoolId);
  const def = reportByKey.get(reportKey);
  if (!school || !def || school.level === "BENCHMARK" || !levelAtLeast(school.level, def.minLevel)) throw denied();
  return school;
}

export const hasGroups = (groups: DataGroup[], ...need: DataGroup[]) => need.every((g) => groups.includes(g));
