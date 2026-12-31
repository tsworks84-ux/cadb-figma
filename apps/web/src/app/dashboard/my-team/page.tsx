"use client";

import { useState, useMemo, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useAuthStore } from "@/store/auth";
import {
  UsersRound, CalendarOff, CheckCircle2,
  Search, Plus, Trash2, UserPlus, X,
  AlertTriangle, CalendarDays,
  Activity, ClipboardList,
} from "lucide-react";
import { toast } from "sonner";
import Link from "next/link";
import { useLoopTasks, type StatusFilter } from "@/components/loop/api";
import { TaskList } from "@/components/loop/TaskList";
import { TaskDrawer } from "@/components/loop/TaskDrawer";
import { TaskComposer } from "@/components/loop/TaskComposer";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

// ── Types ─────────────────────────────────────────────────────────────────────

interface TeamMember {
  id: string;
  memberId: string;
  presence: "PRESENT" | "ON_LEAVE";
  activeLeave: { leaveType: string; fromDate: string; toDate: string } | null;
  tasks: { total: number; due: number; completed: number };
  member: {
    id: string;
    employeeCode: string;
    firstName: string;
    lastName: string;
    photoUrl: string | null;
    status: string;
    designation: { title: string } | null;
    department: { name: string } | null;
  };
}

interface MemberLeave {
  id: string;
  leaveType: string;
  fromDate: string;
  toDate: string;
  totalDays: number;
  reason: string;
  status: string;
  createdAt: string;
  approver: { firstName: string; lastName: string } | null;
  rejectionNote?: string | null;
}

const LEAVE_LABEL: Record<string, string> = {
  CASUAL: "Casual", SICK: "Sick", EARNED: "Earned",
  MATERNITY: "Maternity", PATERNITY: "Paternity",
  COMPENSATORY: "Comp-off", UNPAID: "Unpaid", SPECIAL: "Special",
};

const LEAVE_STATUS_STYLES: Record<string, string> = {
  PENDING:              "bg-yellow-100 text-yellow-700",
  APPROVED:             "bg-green-100 text-green-700",
  REJECTED:             "bg-red-100 text-red-600",
  CANCELLED:            "bg-gray-100 text-gray-400",
  CANCELLATION_PENDING: "bg-amber-100 text-amber-700",
};

function fmtDate(d: string) {
  return new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

/** Underscored enum names don't sentence-case cleanly — spell the odd one out. */
function leaveStatusLabel(status: string) {
  if (status === "CANCELLATION_PENDING") return "Cancellation pending";
  return status.charAt(0) + status.slice(1).toLowerCase();
}

// ── Avatar ────────────────────────────────────────────────────────────────────

function Avatar({ member, size = "md" }: { member: TeamMember["member"]; size?: "sm" | "md" }) {
  const cls = size === "sm"
    ? "h-8 w-8 text-xs"
    : "h-11 w-11 text-sm";
  return (
    <div className={`${cls} shrink-0 rounded-full bg-blue-500 text-white font-bold flex items-center justify-center overflow-hidden`}>
      {member.photoUrl
        ? <img src={`${API_URL}${member.photoUrl}`} alt="" className="h-full w-full object-cover" />
        : `${member.firstName[0]}${member.lastName[0]}`}
    </div>
  );
}

// ── Add Member Panel ──────────────────────────────────────────────────────────

function AddMemberPanel({ ownerId, onClose }: { ownerId: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [q, setQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(q), 300);
    return () => clearTimeout(t);
  }, [q]);

  const { data: results = [] } = useQuery<any[]>({
    queryKey: ["team-search", ownerId, debouncedQ],
    queryFn: () =>
      api.get(`/api/v1/employees/${ownerId}/team/search`, { params: { q: debouncedQ } }).then((r) => r.data.data),
    enabled: debouncedQ.length > 0,
    staleTime: 60 * 1000,
  });

  const addMutation = useMutation({
    mutationFn: (memberId: string) => api.post(`/api/v1/employees/${ownerId}/team`, { memberId }),
    onSuccess: () => {
      toast.success("Team member added");
      queryClient.invalidateQueries({ queryKey: ["my-team", ownerId] });
      queryClient.invalidateQueries({ queryKey: ["team-search", ownerId] });
    },
    onError: (err: any) => toast.error(err.response?.data?.error ?? "Failed to add"),
  });

  return (
    <div className="rounded-xl border border-blue-200 bg-blue-50 overflow-hidden">
      <div className="flex items-center justify-between px-5 py-3.5 border-b border-blue-100">
        <div className="flex items-center gap-2">
          <UserPlus className="h-4 w-4 text-blue-600" />
          <p className="font-semibold text-blue-900 text-sm">Add Team Member</p>
        </div>
        <button onClick={onClose} className="text-blue-400 hover:text-blue-700">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="p-4">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
          <input
            autoFocus value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search by name or employee code…"
            className="w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 shadow-sm"
          />
        </div>
        {results.length > 0 ? (
          <ul className="mt-3 rounded-xl border border-gray-200 bg-white divide-y divide-gray-50 max-h-64 overflow-y-auto shadow-sm">
            {results.map((emp: any) => (
              <li key={emp.id} className="flex items-center gap-3 px-4 py-3 hover:bg-gray-50 transition-colors">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-blue-100 text-blue-700 text-xs font-bold overflow-hidden">
                  {emp.photoUrl
                    ? <img src={`${API_URL}${emp.photoUrl}`} alt="" className="h-full w-full object-cover" />
                    : `${emp.firstName[0]}${emp.lastName[0]}`}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-gray-900">{emp.firstName} {emp.lastName}</p>
                  <p className="text-xs text-gray-500 truncate">{emp.employeeCode} · {emp.designation?.title} · {emp.department?.name}</p>
                  {emp.reportingTo && (
                    <p className="text-xs text-amber-700 truncate">Reports to {emp.reportingTo.firstName} {emp.reportingTo.lastName}</p>
                  )}
                </div>
                <button
                  onClick={() => {
                    if (emp.reportingTo && !confirm(`${emp.firstName} ${emp.lastName} reports to ${emp.reportingTo.firstName} ${emp.reportingTo.lastName}. Adding them here changes their reporting manager. Continue?`)) return;
                    addMutation.mutate(emp.id);
                  }}
                  disabled={addMutation.isPending}
                  className="shrink-0 inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-medium text-white disabled:opacity-60"
                  style={{ backgroundColor: "#2C3E7C" }}
                >
                  <Plus className="h-3 w-3" /> Add
                </button>
              </li>
            ))}
          </ul>
        ) : q.length > 0 ? (
          <p className="mt-3 text-sm text-gray-400 text-center py-4 bg-white rounded-xl border border-gray-100">No matching employees found</p>
        ) : (
          <p className="mt-3 text-xs text-blue-600 text-center py-3">Start typing to search. Adding someone makes this person their reporting manager.</p>
        )}
      </div>
    </div>
  );
}

// ── Task Panel — this person's work in Loop ────────────────────────────────

function TaskPanel({ member }: { member: TeamMember; canAssign?: boolean; onClose?: () => void }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [composing, setComposing] = useState(false);
  const [status, setStatus] = useState<StatusFilter>("open");
  const { data: tasks = [], isLoading } = useLoopTasks("team", status, member.memberId);

  return (
    <div className="bg-white">
      <div className="flex flex-wrap items-center gap-2 border-b border-blue-100 bg-blue-600/5 px-4 py-2.5 sm:px-6">
        <div className="inline-flex rounded-md bg-white p-0.5 text-xs ring-1 ring-blue-100">
          {(["open", "overdue", "done", "all"] as StatusFilter[]).map((s) => (
            <button
              key={s}
              onClick={() => setStatus(s)}
              className={`rounded px-2.5 py-1 font-medium capitalize ${status === s ? "bg-blue-600 text-white" : "text-gray-600 hover:text-gray-900"}`}
            >
              {s}
            </button>
          ))}
        </div>
        <span className="text-xs text-blue-700">{isLoading ? "Loading…" : `${tasks.length} task${tasks.length === 1 ? "" : "s"}`}</span>
        <div className="ml-auto flex items-center gap-3">
          <Link href={`/dashboard/loop?tab=team&person=${member.memberId}`} className="text-xs font-medium text-blue-700 hover:underline">
            Open in Loop
          </Link>
          <button
            onClick={() => setComposing(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-blue-700"
          >
            <Plus className="h-3.5 w-3.5" /> New Task
          </button>
        </div>
      </div>
      <div className="max-h-[520px] overflow-auto bg-gray-50/40 p-3 sm:p-4">
        {isLoading
          ? <div className="py-12 text-center text-sm text-gray-400">Loading tasks…</div>
          : <TaskList tasks={tasks} onOpen={setOpenId} grouped={status !== "done"} showOwner emptyText={status === "open" ? "No open tasks." : "Nothing here."} />}
      </div>
      {openId && <TaskDrawer taskId={openId} onClose={() => setOpenId(null)} />}
      {composing && <TaskComposer defaultAssigneeIds={[member.memberId]} onClose={() => setComposing(false)} />}
    </div>
  );
}

// ── Leave Panel ───────────────────────────────────────────────────────────────

function LeavePanel({ memberId }: { memberId: string }) {
  const { data: leaves = [], isLoading } = useQuery<MemberLeave[]>({
    queryKey: ["member-leaves", memberId],
    queryFn: () => api.get(`/api/v1/leaves/employee/${memberId}`).then((r) => r.data.data),
    staleTime: 2 * 60 * 1000,
  });

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-16 text-gray-400">
        <div className="h-5 w-5 rounded-full border-2 border-blue-400 border-t-transparent animate-spin mr-2" />
        Loading leave records…
      </div>
    );
  }

  if (leaves.length === 0) {
    return (
      <div className="py-20 text-center">
        <CalendarDays className="h-10 w-10 text-gray-200 mx-auto mb-3" />
        <p className="text-sm text-gray-400 font-medium">No leave applications found</p>
      </div>
    );
  }

  return (
    <div className="overflow-auto max-h-[520px]">
      <table className="w-full text-sm">
        <thead className="sticky top-0 bg-white z-10 shadow-sm">
          <tr className="border-b border-gray-200">
            <th className="px-5 py-3 text-left text-[11px] font-bold text-gray-400 uppercase tracking-wide">Type</th>
            <th className="px-5 py-3 text-left text-[11px] font-bold text-gray-400 uppercase tracking-wide">Dates</th>
            <th className="px-5 py-3 text-left text-[11px] font-bold text-gray-400 uppercase tracking-wide">Days</th>
            <th className="px-5 py-3 text-left text-[11px] font-bold text-gray-400 uppercase tracking-wide">Reason</th>
            <th className="px-5 py-3 text-left text-[11px] font-bold text-gray-400 uppercase tracking-wide">Status</th>
            <th className="px-5 py-3 text-left text-[11px] font-bold text-gray-400 uppercase tracking-wide">Applied</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-50">
          {leaves.map((l) => {
            const from = new Date(l.fromDate);
            const to = new Date(l.toDate);
            const sameDay = l.fromDate.slice(0, 10) === l.toDate.slice(0, 10);
            const fmt = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
            const dateStr = sameDay ? fmt(from) : `${fmt(from)} – ${fmt(to)}`;
            return (
              <tr key={l.id} className="hover:bg-gray-50/50 transition-colors">
                <td className="px-5 py-3.5 font-medium text-gray-800">
                  {LEAVE_LABEL[l.leaveType] ?? l.leaveType}
                </td>
                <td className="px-5 py-3.5 text-gray-600 whitespace-nowrap">{dateStr}</td>
                <td className="px-5 py-3.5 text-gray-600 tabular-nums">{l.totalDays}</td>
                <td className="px-5 py-3.5 text-gray-500 max-w-[200px]">
                  <p className="truncate">{l.reason}</p>
                  {l.rejectionNote && (
                    <p className="text-xs text-red-400 mt-0.5">{l.rejectionNote}</p>
                  )}
                </td>
                <td className="px-5 py-3.5">
                  <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${LEAVE_STATUS_STYLES[l.status] ?? "bg-gray-100 text-gray-500"}`}>
                    {leaveStatusLabel(l.status)}
                  </span>
                </td>
                <td className="px-5 py-3.5 text-gray-400 text-xs whitespace-nowrap">
                  {new Date(l.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ── Member Expanded Panel (tabs: Tasks | Leave Records) ───────────────────────

function MemberExpandedPanel({ member, canAssign }: { member: TeamMember; canAssign: boolean }) {
  const [tab, setTab] = useState<"tasks" | "leaves">("tasks");

  return (
    <>
      <div className="flex items-center gap-1 border-b border-gray-200 bg-gray-50/50 px-4">
        {(["tasks", "leaves"] as const).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors ${
              tab === t
                ? "border-blue-600 text-blue-700"
                : "border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300"
            }`}
          >
            {t === "tasks" ? "Tasks" : "Leave Records"}
          </button>
        ))}
      </div>
      {tab === "tasks"
        ? <TaskPanel member={member} canAssign={canAssign} onClose={() => {}} />
        : <LeavePanel memberId={member.memberId} />
      }
    </>
  );
}

// ── Member Card (Figma-style rich card) ──────────────────────────────────────

function MemberCard({
  tm, canManage, canAssign, onAssignTask, onRemove,
}: {
  tm: TeamMember;
  canManage: boolean;
  canAssign: boolean;
  onAssignTask: () => void;
  onRemove: () => void;
}) {
  const [expandedTab, setExpandedTab] = useState<null | "tasks" | "leaves">(null);
  const initials = `${tm.member.firstName[0]}${tm.member.lastName[0]}`;
  const pct = tm.tasks.total > 0 ? Math.round((tm.tasks.completed / tm.tasks.total) * 100) : 0;
  const isOnLeave = tm.presence === "ON_LEAVE";

  return (
    <div className="bg-white rounded-lg border border-gray-200 hover:shadow-md transition-shadow overflow-hidden">
      <div className="p-6">
        {/* Header */}
        <div className="flex items-start gap-4 mb-4">
          <div
            className="w-16 h-16 rounded-full flex items-center justify-center text-white font-semibold text-lg flex-shrink-0 overflow-hidden"
            style={{ backgroundColor: "#2C3E7C" }}
          >
            {tm.member.photoUrl
              ? <img src={`${API_URL}${tm.member.photoUrl}`} alt="" className="h-full w-full object-cover" />
              : initials}
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-start justify-between mb-1">
              <div className="flex-1 min-w-0 pr-2">
                <h3 className="text-lg font-semibold text-gray-900 truncate">
                  {tm.member.firstName} {tm.member.lastName}
                </h3>
                <p className="text-sm text-gray-600 truncate">{tm.member.designation?.title ?? "—"}</p>
              </div>
              {/* Bin + Leave Records tab stacked */}
              <div className="flex flex-col items-end gap-1 flex-shrink-0">
                {canManage && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      if (confirm(`Remove ${tm.member.firstName} ${tm.member.lastName} from your team? Their reporting manager will be cleared.`))
                        onRemove();
                    }}
                    className="p-2 hover:bg-red-50 rounded-md text-gray-300 hover:text-red-500"
                  >
                    <Trash2 size={16} />
                  </button>
                )}
                <button
                  onClick={() => setExpandedTab(expandedTab === "leaves" ? null : "leaves")}
                  className={`flex items-center gap-1.5 px-4 py-2 rounded-md text-sm font-medium transition-colors ${
                    expandedTab === "leaves"
                      ? "bg-orange-50 text-orange-600 border border-orange-200"
                      : "text-gray-700 hover:bg-gray-50 border border-gray-200"
                  }`}
                >
                  <CalendarDays size={14} />
                  Leave
                </button>
              </div>
            </div>
            <div className="flex items-center gap-2 mt-2 flex-wrap">
              <span
                className="px-2 py-1 rounded-md text-xs font-medium"
                style={
                  isOnLeave
                    ? { backgroundColor: "#F2994A15", color: "#F2994A", border: "1px solid #F2994A30" }
                    : { backgroundColor: "#10b98115", color: "#059669", border: "1px solid #10b98130" }
                }
              >
                {isOnLeave ? "On Leave" : "Active"}
              </span>
              <span className="text-xs text-gray-500">{tm.member.employeeCode}</span>
              {tm.member.department?.name && (
                <>
                  <span className="text-xs text-gray-400">•</span>
                  <span className="text-xs text-gray-500">{tm.member.department.name}</span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Active leave banner */}
        {tm.activeLeave && (
          <div className="flex items-center gap-2 mb-4 p-2.5 bg-orange-50 border border-orange-100 rounded-md text-xs text-orange-700">
            <CalendarOff size={14} className="shrink-0" />
            <span>
              {LEAVE_LABEL[tm.activeLeave.leaveType] ?? tm.activeLeave.leaveType} ·{" "}
              {fmtDate(tm.activeLeave.fromDate)} – {fmtDate(tm.activeLeave.toDate)}
            </span>
          </div>
        )}

        {/* Metrics grid */}
        <div className="grid grid-cols-3 gap-3 py-4 border-t border-b border-gray-200 mb-4">
          <div>
            <div className="flex items-center gap-1 mb-1">
              <Activity size={14} className="text-gray-500" />
              <span className="text-xs text-gray-600">Progress</span>
            </div>
            <p className="text-lg font-semibold text-gray-900">{pct}%</p>
            <div className="w-full bg-gray-200 rounded-full h-1 mt-1">
              <div
                className="h-1 rounded-full"
                style={{
                  width: `${pct}%`,
                  backgroundColor: pct >= 80 ? "#10b981" : pct >= 40 ? "#F2994A" : "#E07A5F",
                }}
              />
            </div>
          </div>

          <div>
            <div className="flex items-center gap-1 mb-1">
              <CheckCircle2 size={14} className="text-gray-500" />
              <span className="text-xs text-gray-600">Tasks</span>
            </div>
            <p className="text-lg font-semibold text-gray-900">
              {tm.tasks.total - tm.tasks.completed}
            </p>
            <p className="text-xs text-gray-500">{tm.tasks.completed} done</p>
          </div>

          <div>
            <div className="flex items-center gap-1 mb-1">
              <AlertTriangle size={14} className="text-gray-500" />
              <span className="text-xs text-gray-600">Overdue</span>
            </div>
            <p className={`text-lg font-semibold ${tm.tasks.due > 0 ? "text-red-600" : "text-gray-900"}`}>
              {tm.tasks.due}
            </p>
            {tm.tasks.due > 0 && <p className="text-xs text-red-500">overdue</p>}
          </div>
        </div>

        {/* Actions */}
        <div className="flex flex-col sm:flex-row gap-2">
          <button
            onClick={() => setExpandedTab(expandedTab === "tasks" ? null : "tasks")}
            className="flex-1 px-4 py-2 border rounded-md text-sm font-medium hover:bg-blue-50 transition-colors"
            style={{ borderColor: "#2C3E7C", color: "#2C3E7C" }}
          >
            {expandedTab === "tasks" ? "Hide Tasks" : "View Tasks"}
          </button>
          {canAssign && (
            <button
              onClick={(e) => { e.stopPropagation(); onAssignTask(); }}
              className="px-4 py-2 border border-gray-200 rounded-md text-sm font-medium text-gray-700 hover:bg-gray-50"
            >
              Assign Task
            </button>
          )}
        </div>
      </div>

      {/* Expanded panels */}
      {expandedTab === "tasks" && (
        <div className="border-t border-blue-100 animate-slide-down-reveal">
          <TaskPanel member={tm} canAssign={canAssign} onClose={() => setExpandedTab(null)} />
        </div>
      )}
      {expandedTab === "leaves" && (
        <div className="border-t border-orange-100 animate-slide-down-reveal">
          <LeavePanel memberId={tm.memberId} />
        </div>
      )}
    </div>
  );
}

// ── Assign-Task Picker ────────────────────────────────────────────────────────

function AssignTaskPicker({
  team, onSelect, onClose,
}: {
  team: TeamMember[];
  onSelect: (tm: TeamMember) => void;
  onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm">
      <div className="w-full max-w-sm bg-white rounded-2xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100">
          <h2 className="text-base font-bold text-gray-900">Select Team Member</h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-700 p-1.5 rounded-lg hover:bg-gray-100">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="p-3 max-h-80 overflow-y-auto">
          {team.length === 0 ? (
            <p className="text-sm text-gray-400 text-center py-8">No team members to assign to.</p>
          ) : (
            team.map((tm) => (
              <button
                key={tm.id}
                onClick={() => { onSelect(tm); onClose(); }}
                className="w-full flex items-center gap-3 px-4 py-3 rounded-xl hover:bg-gray-50 text-left transition-colors"
              >
                <Avatar member={tm.member} size="sm" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-gray-900">
                    {tm.member.firstName} {tm.member.lastName}
                  </p>
                  <p className="text-xs text-gray-500 truncate">
                    {tm.member.designation?.title ?? tm.member.employeeCode}
                  </p>
                </div>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

// ── My Team Page ──────────────────────────────────────────────────────────────

export default function MyTeamPage() {
  const { user } = useAuthStore();
  const queryClient = useQueryClient();
  const [showAdd, setShowAdd] = useState(false);
  const [assignTaskTarget, setAssignTaskTarget] = useState<TeamMember | null>(null);
  const [showAssignPicker, setShowAssignPicker] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [filterStatus, setFilterStatus] = useState<"all" | "active" | "on-leave">("all");

  const canManage =
    user?.role === "SUPER_ADMIN" ||
    user?.role === "HR_ADMIN" ||
    user?.role === "DEPT_HEAD";
  const canAssignTasks = true;

  const { data: team = [], isLoading } = useQuery<TeamMember[]>({
    queryKey: ["my-team", user?.id],
    queryFn: () =>
      user?.id
        ? api.get(`/api/v1/employees/${user.id}/team`).then((r) => r.data.data)
        : Promise.resolve([]),
    enabled: !!user?.id,
  });

  const removeMutation = useMutation({
    mutationFn: (memberId: string) =>
      api.delete(`/api/v1/employees/${user!.id}/team/${memberId}`),
    onSuccess: () => {
      toast.success("Member removed");
      queryClient.invalidateQueries({ queryKey: ["my-team", user?.id] });
    },
    onError: (err: any) => toast.error(err.response?.data?.error ?? "Failed"),
  });

  const present = team.filter((m) => m.presence === "PRESENT").length;
  const onLeave = team.filter((m) => m.presence === "ON_LEAVE").length;
  const totalActiveTasks = team.reduce((acc, m) => acc + (m.tasks.total - m.tasks.completed), 0);
  const totalOverdue = team.reduce((acc, m) => acc + m.tasks.due, 0);
  const avgCompletionPct = team.length > 0
    ? Math.round(
        team.reduce((acc, m) => {
          const pct = m.tasks.total > 0 ? (m.tasks.completed / m.tasks.total) * 100 : 0;
          return acc + pct;
        }, 0) / team.length
      )
    : 0;
  const presenceRate = team.length > 0 ? Math.round((present / team.length) * 100) : 0;

  const filtered = useMemo(() => {
    return team.filter((tm) => {
      const q = searchQuery.toLowerCase();
      const name = `${tm.member.firstName} ${tm.member.lastName}`.toLowerCase();
      const role = tm.member.designation?.title?.toLowerCase() ?? "";
      const dept = tm.member.department?.name?.toLowerCase() ?? "";
      const matchesSearch = !q || name.includes(q) || role.includes(q) || dept.includes(q);
      const matchesFilter =
        filterStatus === "all" ||
        (filterStatus === "active" && tm.presence === "PRESENT") ||
        (filterStatus === "on-leave" && tm.presence === "ON_LEAVE");
      return matchesSearch && matchesFilter;
    });
  }, [team, searchQuery, filterStatus]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-2">
            <div
              className="w-8 h-8 rounded-md flex items-center justify-center"
              style={{ backgroundColor: "#2C3E7C" }}
            >
              <UsersRound className="text-white" size={18} />
            </div>
            <div>
              <p className="text-sm text-gray-500 uppercase tracking-wide">Team Management</p>
              <h1 className="text-2xl font-semibold text-gray-900">My Team</h1>
            </div>
          </div>
          <p className="text-sm text-gray-600 mt-1">
            Manage your team members, assign tasks, and track performance
          </p>
        </div>
        <div className="flex gap-2 md:gap-3 flex-wrap md:flex-nowrap w-full md:w-auto">
          {canAssignTasks && team.length > 0 && (
            <button
              onClick={() => setShowAssignPicker(true)}
              className="flex-1 md:flex-initial px-3 md:px-4 py-2 border border-gray-200 rounded-md text-sm font-medium text-gray-700 hover:bg-gray-50 flex items-center justify-center gap-2"
            >
              <ClipboardList size={18} />
              <span className="hidden sm:inline">Assign Task</span>
              <span className="sm:hidden">Task</span>
            </button>
          )}
          {canManage && (
            <button
              onClick={() => setShowAdd((v) => !v)}
              className="flex-1 md:flex-initial px-3 md:px-4 py-2 rounded-md text-sm font-medium text-white flex items-center justify-center gap-2"
              style={{ backgroundColor: "#2C3E7C" }}
            >
              {showAdd ? <X size={18} /> : <UserPlus size={18} />}
              <span className="hidden sm:inline">{showAdd ? "Cancel" : "Add Team Member"}</span>
              <span className="sm:hidden">{showAdd ? "Cancel" : "Add Member"}</span>
            </button>
          )}
        </div>
      </div>

      {/* Add Member Panel */}
      {showAdd && user?.id && (
        <AddMemberPanel ownerId={user.id} onClose={() => setShowAdd(false)} />
      )}

      {/* Two-column layout */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Main content — left 2/3 */}
        <div className="lg:col-span-2 space-y-4">
          {/* Search and filter */}
          <div className="bg-white rounded-lg border border-gray-200 p-4">
            <div className="flex items-center gap-3 flex-wrap sm:flex-nowrap">
              <div className="flex-1 relative min-w-0">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
                <input
                  type="text"
                  placeholder="Search by name, role, or department…"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-9 pr-4 py-2 border border-gray-200 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-offset-0"
                />
              </div>
              <select
                value={filterStatus}
                onChange={(e) => setFilterStatus(e.target.value as typeof filterStatus)}
                className="px-3 py-2 border border-gray-200 rounded-md text-sm text-gray-700 focus:outline-none bg-white"
              >
                <option value="all">All Status</option>
                <option value="active">Active</option>
                <option value="on-leave">On Leave</option>
              </select>
            </div>
          </div>

          {/* Team member cards */}
          {isLoading ? (
            <div className="space-y-4">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="bg-white rounded-lg border border-gray-200 p-6 animate-pulse">
                  <div className="flex items-start gap-4">
                    <div className="w-16 h-16 rounded-full bg-gray-200 shrink-0" />
                    <div className="flex-1 space-y-2 pt-2">
                      <div className="h-4 bg-gray-200 rounded w-40" />
                      <div className="h-3 bg-gray-100 rounded w-56" />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <div className="rounded-xl border-2 border-dashed border-gray-200 py-20 text-center bg-white">
              <UsersRound className="mx-auto h-12 w-12 text-gray-300 mb-3" />
              <p className="text-gray-500 font-medium">
                {team.length === 0 ? "No team members yet" : "No members match your search"}
              </p>
              {team.length === 0 && canManage && (
                <p className="text-sm text-gray-400 mt-1">
                  Click <strong>Add Team Member</strong> above to build your team.
                </p>
              )}
              {team.length === 0 && !canManage && (
                <p className="text-sm text-gray-400 mt-1">
                  Ask your HR or admin to add team members to your profile.
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {filtered.map((tm) => (
                <MemberCard
                  key={tm.id}
                  tm={tm}
                  canManage={canManage}
                  canAssign={canAssignTasks}
                  onAssignTask={() => setAssignTaskTarget(tm)}
                  onRemove={() => removeMutation.mutate(tm.memberId)}
                />
              ))}
            </div>
          )}
        </div>

        {/* Right sidebar — 1/3 */}
        <div className="space-y-4">
          {/* Team Overview */}
          <div className="bg-white rounded-lg border border-gray-200 p-5">
            <h3 className="text-sm font-semibold text-gray-900 mb-4 uppercase tracking-wide">
              Team Overview
            </h3>
            <div className="space-y-4">
              <div>
                <p className="text-sm text-gray-600 mb-1">Total Members</p>
                <p className="text-3xl font-semibold text-gray-900">{team.length}</p>
              </div>
              <div className="pt-4 border-t border-gray-200">
                <p className="text-sm text-gray-600 mb-1">Active Members</p>
                <p className="text-3xl font-semibold" style={{ color: "#2C3E7C" }}>{present}</p>
              </div>
              <div className="pt-4 border-t border-gray-200">
                <p className="text-sm text-gray-600 mb-1">On Leave</p>
                <p className="text-3xl font-semibold text-orange-500">{onLeave}</p>
              </div>
              <div className="pt-4 border-t border-gray-200">
                <p className="text-sm text-gray-600 mb-1">Active Tasks</p>
                <p className="text-3xl font-semibold text-gray-900">{totalActiveTasks}</p>
              </div>
            </div>
          </div>

          {/* Team Analytics */}
          <div className="bg-white rounded-lg border border-gray-200 p-5">
            <h3 className="text-sm font-semibold text-gray-900 mb-4 uppercase tracking-wide">
              Team Analytics
            </h3>
            <div className="space-y-5">
              <div>
                <div className="flex items-center gap-2 mb-2">
                  <div
                    className="w-8 h-8 rounded-lg flex items-center justify-center"
                    style={{ backgroundColor: "#2C3E7C20" }}
                  >
                    <Activity style={{ color: "#2C3E7C" }} size={16} />
                  </div>
                  <p className="text-xs text-gray-600 font-medium">Avg. Task Completion</p>
                </div>
                <div className="flex items-baseline gap-2 mb-2">
                  <p className="text-2xl font-semibold text-gray-900">{avgCompletionPct}%</p>
                </div>
                <div className="w-full bg-gray-200 rounded-full h-1.5">
                  <div
                    className="h-1.5 rounded-full"
                    style={{
                      width: `${avgCompletionPct}%`,
                      backgroundColor:
                        avgCompletionPct >= 80 ? "#10b981" : avgCompletionPct >= 50 ? "#F2994A" : "#E07A5F",
                    }}
                  />
                </div>
                <p className="text-xs text-gray-500 mt-1">
                  {avgCompletionPct >= 80
                    ? "Excellent progress"
                    : avgCompletionPct >= 50
                    ? "On track"
                    : "Needs attention"}
                </p>
              </div>

              <div className="pt-4 border-t border-gray-200">
                <div className="flex items-center gap-2 mb-2">
                  <div className="w-8 h-8 rounded-lg bg-blue-50 flex items-center justify-center">
                    <UsersRound className="text-blue-600" size={16} />
                  </div>
                  <p className="text-xs text-gray-600 font-medium">Presence Rate</p>
                </div>
                <div className="flex items-baseline gap-2 mb-2">
                  <p className="text-2xl font-semibold text-gray-900">{presenceRate}%</p>
                </div>
                <div className="w-full bg-gray-200 rounded-full h-1.5">
                  <div
                    className="bg-blue-600 h-1.5 rounded-full"
                    style={{ width: `${presenceRate}%` }}
                  />
                </div>
              </div>

              {team.length > 0 && (
                <div className="pt-4 border-t border-gray-200">
                  <div className="flex items-center gap-2 mb-2">
                    <div className="w-8 h-8 rounded-lg bg-red-50 flex items-center justify-center">
                      <AlertTriangle className="text-red-500" size={16} />
                    </div>
                    <p className="text-xs text-gray-600 font-medium">Overdue Tasks</p>
                  </div>
                  <p className="text-2xl font-semibold text-gray-900">{totalOverdue}</p>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Assign Task Picker Modal */}
      {showAssignPicker && (
        <AssignTaskPicker
          team={team}
          onSelect={(tm) => setAssignTaskTarget(tm)}
          onClose={() => setShowAssignPicker(false)}
        />
      )}

      {/* New task in Loop (from per-card or header picker) */}
      {assignTaskTarget && (
        <TaskComposer
          defaultAssigneeIds={[assignTaskTarget.memberId]}
          onClose={() => setAssignTaskTarget(null)}
        />
      )}
    </div>
  );
}
