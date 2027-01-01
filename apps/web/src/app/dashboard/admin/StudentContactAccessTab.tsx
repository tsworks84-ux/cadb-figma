"use client";

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ShieldCheck, Trash2, Search, Eye, Pencil, History, UserPlus } from "lucide-react";
import { api } from "@/lib/api";

/**
 * Super Admin only. Who can see student and parent contact details (module
 * STU_CONTACT), and the log of who did. Roles are granted in Roles & Permissions;
 * named people are granted here, on top of whatever their role allows.
 */

type Grant = {
  employeeId: string; canView: boolean; canEdit: boolean; updatedAt: string;
  employee: { id: string; employeeCode: string; firstName: string; lastName: string; role: string; designation?: { title: string } | null };
};
type RoleRow = { role: string; canView: boolean; canEdit: boolean };
type LogRow = {
  id: string; action: string; summary: string | null; createdAt: string; ipAddress: string | null;
  actor: { id: string; employeeCode: string; firstName: string; lastName: string } | null;
};

const ACTION_LABEL: Record<string, string> = {
  STUDENT_CONTACT_VIEWED:      "Viewed",
  STUDENT_CONTACT_UPDATED:     "Changed",
  STUDENT_CONTACT_GRANT:       "Access (person)",
  STUDENT_CONTACT_ROLE_ACCESS: "Access (role)",
};
const ACTION_COLOR: Record<string, string> = {
  STUDENT_CONTACT_VIEWED:      "bg-sky-50 text-sky-700 border-sky-100",
  STUDENT_CONTACT_UPDATED:     "bg-amber-50 text-amber-700 border-amber-100",
  STUDENT_CONTACT_GRANT:       "bg-violet-50 text-violet-700 border-violet-100",
  STUDENT_CONTACT_ROLE_ACCESS: "bg-violet-50 text-violet-700 border-violet-100",
};

function fmt(d: string) {
  return new Date(d).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function StudentContactAccessTab() {
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  const { data, isLoading } = useQuery<{ roles: RoleRow[]; grants: Grant[] }>({
    queryKey: ["student-contact-access"],
    queryFn: () => api.get("/api/v1/student-contact-access").then((r) => r.data.data),
  });

  const { data: people = [] } = useQuery<any[]>({
    queryKey: ["employee-lookup", search],
    queryFn: () => api.get(`/api/v1/employees/lookup?search=${encodeURIComponent(search)}`).then((r) => r.data.data),
    enabled: search.trim().length >= 2,
  });

  const { data: log } = useQuery<{ data: LogRow[]; meta: { total: number; page: number; limit: number } }>({
    queryKey: ["student-contact-log", page],
    queryFn: () => api.get(`/api/v1/student-contact-access/log?page=${page}&limit=25`).then((r) => r.data),
  });

  const setGrant = useMutation({
    mutationFn: (v: { employeeId: string; canView: boolean; canEdit: boolean }) =>
      api.put(`/api/v1/student-contact-access/grants/${v.employeeId}`, { canView: v.canView, canEdit: v.canEdit }),
    onSuccess: (_r, v) => {
      toast.success(v.canView ? "Access saved" : "Access removed");
      qc.invalidateQueries({ queryKey: ["student-contact-access"] });
      qc.invalidateQueries({ queryKey: ["student-contact-log"] });
      setSearch("");
    },
    onError: (e: any) => toast.error(e.response?.data?.error ?? "Failed to save"),
  });

  const granted = new Set((data?.grants ?? []).map((g) => g.employeeId));
  const candidates = people.filter((p) => !granted.has(p.id)).slice(0, 8);
  const totalPages = log ? Math.max(1, Math.ceil(log.meta.total / log.meta.limit)) : 1;

  return (
    <div className="space-y-6">
      {/* What this is */}
      <div className="flex gap-3 rounded-xl border border-indigo-100 bg-indigo-50/60 p-4">
        <ShieldCheck className="h-5 w-5 shrink-0 text-indigo-600 mt-0.5" />
        <div className="text-sm text-gray-700 space-y-1">
          <p className="font-medium text-gray-900">Student contact details are hidden from everyone but you.</p>
          <p className="text-gray-600">
            Phones, emails, address, date of birth and parent names of students never appear in lists, exports or the
            profile. People you allow here see masked values and must click <span className="font-medium">Show</span> to
            reveal them. Every reveal and every change is logged below.
          </p>
        </div>
      </div>

      {/* Roles */}
      <section className="rounded-xl border border-gray-100 bg-white">
        <header className="border-b border-gray-50 px-4 py-3 sm:px-5">
          <h3 className="text-sm font-semibold text-gray-900">Roles with access</h3>
          <p className="text-xs text-gray-400 mt-0.5">Change these under Roles &amp; Permissions → Student Contact Details.</p>
        </header>
        <div className="px-4 py-3 sm:px-5">
          {isLoading ? (
            <div className="h-5 w-40 rounded bg-gray-100 animate-pulse" />
          ) : data?.roles.length ? (
            <div className="flex flex-wrap gap-2">
              {data.roles.map((r) => (
                <span key={r.role} className="inline-flex items-center gap-1.5 rounded-full border border-gray-200 px-2.5 py-1 text-xs text-gray-700">
                  <span className="font-medium">{r.role}</span>
                  <span className="text-gray-400">{r.canEdit ? "view + edit" : "view"}</span>
                </span>
              ))}
            </div>
          ) : (
            <p className="text-sm text-gray-400">No role. Only you can see them.</p>
          )}
        </div>
      </section>

      {/* People */}
      <section className="rounded-xl border border-gray-100 bg-white">
        <header className="border-b border-gray-50 px-4 py-3 sm:px-5">
          <h3 className="text-sm font-semibold text-gray-900">People with access</h3>
          <p className="text-xs text-gray-400 mt-0.5">Granted to one person, on top of whatever their role allows.</p>
        </header>

        <div className="px-4 py-3 sm:px-5 border-b border-gray-50">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Add a person: search by name or employee code"
              className="w-full rounded-lg border border-gray-200 py-2 pl-9 pr-3 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </div>
          {search.trim().length >= 2 && (
            <ul className="mt-2 divide-y divide-gray-50 rounded-lg border border-gray-100">
              {candidates.length === 0 && <li className="px-3 py-2 text-xs text-gray-400">No one found</li>}
              {candidates.map((p) => (
                <li key={p.id} className="flex flex-col gap-2 px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="truncate text-sm text-gray-800">{p.firstName} {p.lastName}</p>
                    <p className="truncate text-xs text-gray-400">{p.employeeCode}{p.designation?.title ? ` · ${p.designation.title}` : ""}</p>
                  </div>
                  <div className="flex gap-2 shrink-0">
                    <button
                      onClick={() => setGrant.mutate({ employeeId: p.id, canView: true, canEdit: false })}
                      disabled={setGrant.isPending}
                      className="inline-flex items-center gap-1 rounded-md border border-gray-200 px-2.5 py-1 text-xs text-gray-600 hover:border-indigo-200 hover:text-indigo-600 disabled:opacity-50">
                      <Eye className="h-3 w-3" /> View
                    </button>
                    <button
                      onClick={() => setGrant.mutate({ employeeId: p.id, canView: true, canEdit: true })}
                      disabled={setGrant.isPending}
                      className="inline-flex items-center gap-1 rounded-md border border-gray-200 px-2.5 py-1 text-xs text-gray-600 hover:border-indigo-200 hover:text-indigo-600 disabled:opacity-50">
                      <Pencil className="h-3 w-3" /> View + edit
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {isLoading ? (
          <div className="p-5"><div className="h-5 w-56 rounded bg-gray-100 animate-pulse" /></div>
        ) : !data?.grants.length ? (
          <div className="flex items-center gap-2 px-5 py-6 text-sm text-gray-400">
            <UserPlus className="h-4 w-4" /> No one has been granted access in their own name.
          </div>
        ) : (
          <ul className="divide-y divide-gray-50">
            {data.grants.map((g) => (
              <li key={g.employeeId} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-gray-800">{g.employee.firstName} {g.employee.lastName}</p>
                  <p className="truncate text-xs text-gray-400">
                    {g.employee.employeeCode}{g.employee.designation?.title ? ` · ${g.employee.designation.title}` : ""} · since {fmt(g.updatedAt)}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <select
                    value={g.canEdit ? "edit" : "view"}
                    onChange={(e) => setGrant.mutate({ employeeId: g.employeeId, canView: true, canEdit: e.target.value === "edit" })}
                    disabled={setGrant.isPending}
                    className="appearance-none rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs text-gray-700 focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="view">View</option>
                    <option value="edit">View + edit</option>
                  </select>
                  <button
                    onClick={() => {
                      if (confirm(`Remove ${g.employee.firstName} ${g.employee.lastName}'s access to student contact details?`)) {
                        setGrant.mutate({ employeeId: g.employeeId, canView: false, canEdit: false });
                      }
                    }}
                    disabled={setGrant.isPending}
                    className="rounded-md p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
                    aria-label="Remove access">
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Log */}
      <section className="rounded-xl border border-gray-100 bg-white">
        <header className="flex items-center gap-2 border-b border-gray-50 px-4 py-3 sm:px-5">
          <History className="h-4 w-4 text-gray-400" />
          <div>
            <h3 className="text-sm font-semibold text-gray-900">Access log</h3>
            <p className="text-xs text-gray-400 mt-0.5">Who revealed or changed contact details, and every change of access.</p>
          </div>
        </header>
        {!log ? (
          <div className="p-5"><div className="h-5 w-56 rounded bg-gray-100 animate-pulse" /></div>
        ) : log.data.length === 0 ? (
          <p className="px-5 py-6 text-sm text-gray-400">Nothing yet.</p>
        ) : (
          <>
            <ul className="divide-y divide-gray-50">
              {log.data.map((r) => (
                <li key={r.id} className="flex flex-col gap-1 px-4 py-2.5 sm:flex-row sm:items-center sm:gap-3 sm:px-5">
                  <span className={`inline-flex w-fit shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium ${ACTION_COLOR[r.action] ?? "bg-gray-50 text-gray-600 border-gray-100"}`}>
                    {ACTION_LABEL[r.action] ?? r.action}
                  </span>
                  <p className="min-w-0 flex-1 text-sm text-gray-700">
                    <span className="font-medium">{r.actor ? `${r.actor.firstName} ${r.actor.lastName}` : "Unknown"}</span>
                    {r.summary ? <span className="text-gray-500">: {r.summary}</span> : null}
                  </p>
                  <span className="shrink-0 text-xs text-gray-400">{fmt(r.createdAt)}</span>
                </li>
              ))}
            </ul>
            {totalPages > 1 && (
              <div className="flex items-center justify-between border-t border-gray-50 px-4 py-2.5 text-xs text-gray-500 sm:px-5">
                <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1} className="rounded px-2 py-1 hover:bg-gray-50 disabled:opacity-40">Previous</button>
                <span>Page {page} of {totalPages}</span>
                <button onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={page >= totalPages} className="rounded px-2 py-1 hover:bg-gray-50 disabled:opacity-40">Next</button>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
