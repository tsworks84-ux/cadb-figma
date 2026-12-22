import type { DataGroup, SchoolAccessLevel } from "@cadb/partner-db";

// The reports partner users can view on screen and download. A role grants
// each one separately (view, download, data groups); a school grant decides
// how deep the user can go for that school. Keys are stored in
// PartnerRolePermission / PartnerUserOverride, so never rename one.

export interface ReportDef {
  key: string;
  name: string;
  description: string;
  formats: ("PDF" | "Excel")[];
  /** The lowest school level at which the report shows anything at all. */
  minLevel: SchoolAccessLevel;
  /** Whether the report can list individual students (only ever at FULL). */
  studentRows: boolean;
}

export const REPORTS: ReportDef[] = [
  {
    key: "school_overview",
    name: "School overview",
    description: "Enrolment, attendance %, average scores and submission rate.",
    formats: ["PDF"],
    minLevel: "SUMMARY",
    studentRows: false,
  },
  {
    key: "enrolment_vs_target",
    name: "Enrolment vs target",
    description: "Students by grade and batch against target strength.",
    formats: ["PDF", "Excel"],
    minLevel: "SUMMARY",
    studentRows: false,
  },
  {
    key: "exam_results",
    name: "Exam results",
    description: "Per exam: each student's marks by subject, total and rank.",
    formats: ["Excel", "PDF"],
    minLevel: "FULL",
    studentRows: true,
  },
  {
    key: "student_card",
    name: "Student performance card",
    description: "One student across all exams, attendance and submissions.",
    formats: ["PDF"],
    minLevel: "FULL",
    studentRows: true,
  },
  {
    key: "attendance",
    name: "Attendance",
    description: "Totals by batch; student-wise over a date range at Full access.",
    formats: ["Excel"],
    minLevel: "SUMMARY",
    studentRows: true,
  },
  {
    key: "assignment_submissions",
    name: "Assignment submissions",
    description: "Totals by batch; student-wise at Full access.",
    formats: ["Excel"],
    minLevel: "SUMMARY",
    studentRows: true,
  },
  {
    key: "group_benchmark",
    name: "Group benchmark",
    description: "All granted schools compared; Benchmark schools are anonymised.",
    formats: ["PDF"],
    minLevel: "BENCHMARK",
    studentRows: false,
  },
];

export const REPORT_KEYS = REPORTS.map((r) => r.key) as [string, ...string[]];
export const reportByKey = new Map(REPORTS.map((r) => [r.key, r]));

export const DATA_GROUPS: { key: DataGroup; name: string; fields: string; defaultOn: boolean }[] = [
  { key: "IDENTITY", name: "Identity", fields: "Name, roll no., grade, batch, board", defaultOn: true },
  { key: "ACADEMIC", name: "Academic", fields: "Marks, ranks, attendance, assignment submissions", defaultOn: true },
  { key: "PERSONAL", name: "Personal", fields: "Date of birth, gender, photo", defaultOn: false },
  { key: "PARENT_CONTACT", name: "Parent contact", fields: "Parent name, phone, email, address", defaultOn: false },
  { key: "FEES", name: "Fees", fields: "Total, paid, balance", defaultOn: false },
];
export const DATA_GROUP_KEYS = DATA_GROUPS.map((g) => g.key) as [DataGroup, ...DataGroup[]];

const LEVEL_RANK: Record<SchoolAccessLevel, number> = { BENCHMARK: 1, SUMMARY: 2, FULL: 3 };
export const levelAtLeast = (have: SchoolAccessLevel, need: SchoolAccessLevel) => LEVEL_RANK[have] >= LEVEL_RANK[need];

export interface ReportPermission {
  reportKey: string;
  canView: boolean;
  canDownload: boolean;
  dataGroups: DataGroup[];
}

/**
 * Put a permission row into its one valid shape: downloading implies viewing,
 * a report nobody can view carries nothing, and data groups only exist on
 * reports that list students. Every write goes through this, so the database
 * never holds a combination the resolver would have to second-guess.
 */
export function normalizePermission(p: ReportPermission): ReportPermission {
  const def = reportByKey.get(p.reportKey);
  const canView = p.canView || p.canDownload;
  const groups = canView && def?.studentRows ? DATA_GROUP_KEYS.filter((g) => p.dataGroups.includes(g)) : [];
  return { reportKey: p.reportKey, canView, canDownload: canView && p.canDownload, dataGroups: groups };
}

/** What a new role starts with: every report viewable, nothing downloadable, default data groups. */
export const defaultRolePermissions = (): ReportPermission[] =>
  REPORTS.map((r) =>
    normalizePermission({
      reportKey: r.key,
      canView: true,
      canDownload: false,
      dataGroups: DATA_GROUPS.filter((g) => g.defaultOn).map((g) => g.key),
    }),
  );
