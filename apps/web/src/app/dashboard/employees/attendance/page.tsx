"use client";

import Link from "next/link";
import { ArrowLeft, Clock } from "lucide-react";
import { usePermissionsState } from "@/hooks/usePermissions";
import { TeamAttendance, useAttendanceAuthority } from "@/components/attendance/Attendance";

/**
 * Employees → Attendance: everyone's attendance in one place. Gated on EMP_ATTENDANCE view
 * (the same grant behind Team Attendance's org-wide views and the failure log); the API
 * enforces it on /attendance/register and /attendance/failures, and /attendance/team
 * returns everyone only for holders of the grant.
 */
export default function AllAttendancePage() {
  const { permissions, ready } = usePermissionsState();
  const canView = permissions.EMP_ATTENDANCE?.canView ?? false;
  const { data: authority, isLoading } = useAttendanceAuthority();

  if (!ready || (canView && isLoading)) {
    return <div className="py-16 text-center text-sm text-gray-400">Loading…</div>;
  }

  if (!canView || !authority?.canViewAll) {
    return (
      <div className="py-16 text-center">
        <p className="text-sm font-medium text-gray-700">You don&apos;t have access to everyone&apos;s attendance</p>
        <p className="mt-1 text-sm text-gray-500">Ask a Super Admin to grant your role view on Attendance.</p>
        <Link href="/dashboard/employees" className="mt-4 inline-block text-sm font-medium text-[#2C3E7C] hover:underline">
          Back to Employees
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <Link href="/dashboard/employees" className="inline-flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-800">
          <ArrowLeft size={15} /> Employees
        </Link>
        <div className="mt-2 flex items-center gap-2">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md" style={{ backgroundColor: "#2C3E7C" }}>
            <Clock className="text-white" size={18} />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-gray-900">Attendance</h1>
            <p className="text-sm text-gray-500">Every employee&apos;s WhatsApp IN / OUT, by day or by month</p>
          </div>
        </div>
      </div>

      <TeamAttendance authority={authority} />
    </div>
  );
}
