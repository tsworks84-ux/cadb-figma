export type ProjectType = "SIP" | "ASP";
export type ProjectStatus = "ACTIVE" | "ARCHIVED";

export const PROJECT_TYPE_LABEL: Record<ProjectType, string> = {
  SIP: "School Integrated Program",
  ASP: "After School Program",
};

export interface Me {
  id: string;
  email: string;
  name: string;
  role: "OWNER" | "MANAGER";
  mustChangePassword: boolean;
}

export interface Grade { id: string; name: string; sortOrder: number; isActive: boolean }
export interface School { id: string; name: string; city: string | null; board: string | null; isActive: boolean }
export interface AcademicYear { id: string; name: string; isActive: boolean; isArchived: boolean }

export interface Board {
  id: string;
  code: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  usedBy: number;
}

export interface Partner {
  id: string;
  name: string;
  displayName: string;
  isInternal: boolean;
  logoUrl: string | null;
  brandColor: string | null;
  domain: string | null;
  emailFrom: string | null;
  isArchived: boolean;
  projectCount: number;
  userCount: number;
}

export interface ProjectListItem {
  id: string;
  partner: { id: string; name: string };
  type: ProjectType;
  internalName: string;
  displayName: string;
  startDate: string;
  startAcademicYear: string | null;
  status: ProjectStatus;
  gradeCount: number;
  schoolCount: number;
  batchCount: number;
  userCount: number;
}

export interface Structure {
  gradeIds: string[];
  schools: { schoolId: string; grades: { gradeId: string; boardId: string }[] }[];
}

export interface ProjectDetail {
  id: string;
  partner: { id: string; name: string; displayName: string; isInternal: boolean; isArchived: boolean };
  type: ProjectType;
  internalName: string;
  displayName: string;
  startDate: string;
  startAcademicYear: { id: string; name: string | null };
  status: ProjectStatus;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  batchCount: number;
  userCount: number;
  grades: { id: string; name: string | null; sortOrder: number }[];
  schools: {
    schoolId: string;
    name: string | null;
    city: string | null;
    isActive: boolean;
    grades: { gradeId: string; gradeName: string | null; board: { id: string; code: string; name: string } }[];
  }[];
}

export interface BatchRow {
  id: string;
  name: string;
  academicYear: string;
  grade: string | null;
  schools: { id: string; name: string | null }[];
  studentCount: number;
  isActive: boolean;
  isArchived: boolean;
  project: { id: string; internalName: string; displayName: string; status: ProjectStatus } | null;
  schoolsOutsideProject: number;
}

export interface BatchPage {
  total: number;
  page: number;
  pageSize: number;
  academicYears: string[];
  rows: BatchRow[];
}

export interface QualityCheck {
  key: string;
  title: string;
  help: string;
  severity: "error" | "warning" | "info";
  count: number;
  sample: Record<string, unknown>[];
}

export interface AuditRow {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  before: unknown;
  after: unknown;
  at: string;
  adminUser: { name: string; email: string };
}

export interface Paged<T> { total: number; page: number; pageSize: number; rows: T[] }

// ─── Partner access (M3) ────────────────────────────────────────────────────

export type SchoolLevel = "FULL" | "SUMMARY" | "BENCHMARK";
export type DataGroup = "IDENTITY" | "ACADEMIC" | "PERSONAL" | "PARENT_CONTACT" | "FEES";

export const LEVEL_LABEL: Record<SchoolLevel, string> = { FULL: "Full", SUMMARY: "Summary", BENCHMARK: "Benchmark" };
export const LEVEL_HELP: Record<SchoolLevel, string> = {
  FULL: "Every granted report, down to batch and individual student.",
  SUMMARY: "School totals only. No batch or student rows.",
  BENCHMARK: "Only in group comparisons, anonymised, never named.",
};

export interface ReportDef {
  key: string;
  name: string;
  description: string;
  formats: ("PDF" | "Excel")[];
  minLevel: SchoolLevel;
  studentRows: boolean;
}
export interface DataGroupDef { key: DataGroup; name: string; fields: string; defaultOn: boolean }
export interface ReportCatalog { reports: ReportDef[]; dataGroups: DataGroupDef[] }

export interface ReportPermission { reportKey: string; canView: boolean; canDownload: boolean; dataGroups: DataGroup[] }

export interface PartnerRole {
  id: string;
  partnerId: string;
  name: string;
  description: string | null;
  partner: { id: string; name: string };
  userCount: number;
  permissions: ReportPermission[];
}

export interface PartnerUserListItem {
  id: string;
  name: string;
  email: string;
  isActive: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  partner: { id: string; name: string };
  role: { id: string; name: string };
  projectCount: number;
  schoolCount: number;
}

export interface UserGrant {
  projectId: string;
  internalName: string;
  displayName: string;
  type: ProjectType;
  status: ProjectStatus;
  schools: { schoolId: string; name: string | null; level: SchoolLevel | null }[];
}

export interface EffectiveAccess {
  active: boolean;
  blockedReason: string | null;
  reports: (ReportPermission & { source: "role" | "override" })[];
  projects: { projectId: string; displayName: string; type: ProjectType; schools: { schoolId: string; level: SchoolLevel }[] }[];
}

export interface PartnerUserDetail {
  id: string;
  name: string;
  email: string;
  isActive: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  partner: { id: string; name: string; displayName: string; isArchived: boolean };
  role: { id: string; name: string };
  overrides: ReportPermission[];
  grants: UserGrant[];
  access: EffectiveAccess;
}

export interface PartnerActivityRow {
  id: string;
  action: "LOGIN" | "VIEW" | "DOWNLOAD";
  reportKey: string | null;
  rowCount: number | null;
  ip: string | null;
  at: string;
  user: { id: string; name: string; email: string; partner: { name: string } };
}
