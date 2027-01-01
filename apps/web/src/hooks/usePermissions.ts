import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useAuthStore } from "@/store/auth";

export interface ModulePerms {
  canView: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canApprove: boolean;
  canAppraise: boolean;
}

export type PermMap = Record<string, ModulePerms>;

/**
 * One module per Administration tab, so the Super Admin can hand out a single tab.
 *
 * ADM_CUSTOM_ROLES / ADM_ROLES manage the permission system itself. They are
 * assignable to custom roles only and never by a bulk "select all" in the matrix;
 * Super Admin can never be restricted.
 */
export const ADMIN_MODULES = [
  "ADM_DEPARTMENTS", "ADM_DESIGNATIONS", "ADM_LEAVE_POLICIES",
  "ADM_WORK_LOCATIONS", "ADM_CLAIM_TYPES",
  "ADM_CUSTOM_ROLES", "ADM_ROLES",
] as const;

const ALL_MODULES = [
  "EMP_PROFILE", "EMP_DOCUMENTS", "EMP_SALARY", "EMP_BANK", "EMP_LEAVES", "EMP_PAYOUT",
  "EMP_ALL_LEAVES", "EMP_ALL_CLAIMS", "EMP_ATTENDANCE",
  "LEAVES", "CLAIMS", "POLICIES", "TRAINING", "RESOURCES", "EXAMS",
  "VENDORS", "VENDOR_PAYMENTS",
  "MIS_EMP_DIRECTORY", "MIS_SALARY_STRUCT", "MIS_SALARY_DISB", "MIS_LEAVE_RECORDS", "MIS_HOLIDAYS", "MIS_CLAIMS",
  "ACA_OVERVIEW", "ACA_BATCH", "ACA_SUBJECT", "ACA_SETTINGS",
  "STU_PROFILE", "STU_ADMISSION", "STU_ATTENDANCE", "STU_ASSIGNMENT", "STU_ASSESSMENT", "STU_TIMETABLE",
  "STU_FEES", "REVENUE", "STU_CONTACT",
  ...ADMIN_MODULES,
] as const;

/**
 * Financial data: staff pay and bank details, student fees, revenue, vendor payments.
 * Only a Super Admin can change who holds these (mirrors FINANCE_MODULES in the API).
 */
export const FINANCE_MODULES: readonly string[] = [
  "EMP_SALARY", "EMP_BANK", "EMP_PAYOUT",
  "MIS_SALARY_STRUCT", "MIS_SALARY_DISB",
  "STU_FEES", "REVENUE",
  "VENDORS", "VENDOR_PAYMENTS",
];

/**
 * Student and parent contact details (DPDP). Like the financial modules, only a
 * Super Admin can change who holds it (mirrors SUPER_ADMIN_GRANTED_MODULES in the API).
 */
export const STUDENT_CONTACT_MODULE = "STU_CONTACT";
export const SUPER_ADMIN_GRANTED_MODULES: readonly string[] = [...FINANCE_MODULES, STUDENT_CONTACT_MODULE];

const DENY_ALL: PermMap = Object.fromEntries(
  ALL_MODULES.map((m) => [m, { canView: false, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAppraise: false }])
);

const ALLOW_ALL: PermMap = Object.fromEntries(
  ALL_MODULES.map((m) => [m, { canView: true, canCreate: true, canEdit: true, canDelete: true, canApprove: true, canAppraise: true }])
);

/**
 * Permission map plus a `ready` flag. Use this (rather than `usePermissions`)
 * when a denied result triggers a redirect or an "Access denied" screen, so the
 * UI can wait instead of flashing a false negative while the fetch is in flight.
 */
export function usePermissionsState(): { permissions: PermMap; ready: boolean } {
  const role = useAuthStore((s) => s.user?.role) ?? "EMPLOYEE";

  const { data, isPending } = useQuery<PermMap>({
    queryKey: ["my-permissions", role],
    queryFn: () => api.get("/api/v1/roles/my-permissions").then((r) => r.data.data),
    staleTime: 2 * 60 * 1000,
    // SUPER_ADMIN permissions cannot be modified — skip the network round-trip
    enabled: role !== "SUPER_ADMIN",
  });

  // SUPER_ADMIN always has everything — their permissions row cannot be edited in the admin panel
  if (role === "SUPER_ADMIN") return { permissions: ALLOW_ALL, ready: true };

  // Deny all while loading to prevent a flash of forbidden content
  return { permissions: data ?? DENY_ALL, ready: !isPending };
}

export function usePermissions(): PermMap {
  return usePermissionsState().permissions;
}
