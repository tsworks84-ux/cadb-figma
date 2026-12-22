"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarOff, ChevronDown, Loader2, Search, X } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

type Row = {
  id: string;
  employeeCode: string;
  firstName: string;
  lastName: string;
  weeklyOffDay: number;
  department: { name: string } | null;
  designation: { title: string } | null;
};

/** Native select styled like the inputs beside it (appearance-none + drawn chevron). */
function DaySelect({ value, onChange, className = "", placeholder }: {
  value: string;
  onChange: (v: string) => void;
  className?: string;
  placeholder?: string;
}) {
  return (
    <div className={`relative ${className}`}>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full appearance-none rounded-lg border border-gray-200 bg-white pl-3 pr-8 py-2 text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
      >
        {placeholder && <option value="">{placeholder}</option>}
        {DAYS.map((d, i) => <option key={d} value={String(i)}>{d}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
    </div>
  );
}

/**
 * Bulk editor for every on-staff employee's weekly off (Super Admin / HR).
 * Leave and LoP maths charge a weekly off that falls inside a leave and trim one
 * at either end, per employee. Edits are drafted locally; Save sends only rows
 * whose day actually changed.
 */
export function WeeklyOffsModal({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [dept, setDept] = useState("");
  const [draft, setDraft] = useState<Record<string, number>>({});
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [bulkDay, setBulkDay] = useState("");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const { data: rows = [], isLoading } = useQuery<Row[]>({
    queryKey: ["weekly-offs"],
    queryFn: () => api.get("/api/v1/employees/weekly-offs").then((r) => r.data.data),
    staleTime: 0,
  });

  const departments = useMemo(
    () => [...new Set(rows.map((r) => r.department?.name).filter(Boolean) as string[])].sort(),
    [rows],
  );

  const dayOf = (r: Row) => draft[r.id] ?? r.weeklyOffDay;

  const visible = useMemo(() => {
    const terms = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return rows.filter((r) => {
      if (dept && r.department?.name !== dept) return false;
      const hay = `${r.firstName} ${r.lastName} ${r.employeeCode} ${r.designation?.title ?? ""} ${r.department?.name ?? ""}`.toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
  }, [rows, search, dept]);

  const changes = useMemo(
    () => rows.filter((r) => draft[r.id] !== undefined && draft[r.id] !== r.weeklyOffDay)
      .map((r) => ({ employeeId: r.id, weeklyOffDay: draft[r.id] })),
    [rows, draft],
  );

  const counts = useMemo(() => {
    const c = new Array(7).fill(0);
    rows.forEach((r) => { c[dayOf(r)]++; });
    return c;
  }, [rows, draft]);

  const allVisiblePicked = visible.length > 0 && visible.every((r) => picked.has(r.id));
  const togglePickAll = () => setPicked((prev) => {
    const next = new Set(prev);
    if (allVisiblePicked) visible.forEach((r) => next.delete(r.id));
    else visible.forEach((r) => next.add(r.id));
    return next;
  });
  const togglePick = (id: string) => setPicked((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const applyBulk = () => {
    if (bulkDay === "" || picked.size === 0) return;
    const day = Number(bulkDay);
    setDraft((d) => { const n = { ...d }; picked.forEach((id) => { n[id] = day; }); return n; });
    toast.message(`${picked.size} employee${picked.size === 1 ? "" : "s"} set to ${DAYS[day]} — Save to apply`);
    setPicked(new Set());
    setBulkDay("");
  };

  const save = useMutation({
    mutationFn: () => api.put("/api/v1/employees/weekly-offs", { changes }),
    onSuccess: async (res) => {
      await qc.invalidateQueries({ queryKey: ["weekly-offs"] });
      await qc.invalidateQueries({ queryKey: ["employee"] });
      await qc.invalidateQueries({ queryKey: ["my-leave-balances"] });
      toast.success(`Weekly off updated for ${res.data.data.updated} employee${res.data.data.updated === 1 ? "" : "s"}`);
      setDraft({});
      onClose();
    },
    onError: (e: any) => toast.error(e.response?.data?.error ?? "Could not save weekly offs"),
  });

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 backdrop-blur-sm sm:p-4" onClick={onClose}>
      <div
        className="w-full sm:max-w-3xl max-h-[92vh] sm:max-h-[85vh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-white shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start gap-3 px-5 sm:px-6 py-4 border-b border-gray-100 shrink-0">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-indigo-50">
            <CalendarOff className="h-5 w-5 text-indigo-600" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-bold text-gray-900">Weekly Offs</h2>
            <p className="text-sm text-gray-500 mt-0.5">
              Leave and LoP charge a weekly off that falls inside a leave, and not one at either end.
              Changes apply to leaves applied from now on.
            </p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-gray-100 shrink-0" aria-label="Close">
            <X className="h-4 w-4 text-gray-500" />
          </button>
        </div>

        {/* Day totals */}
        <div className="flex flex-wrap gap-1.5 px-5 sm:px-6 pt-3 shrink-0">
          {DAYS.map((d, i) => counts[i] > 0 && (
            <span key={d} className="inline-flex items-center gap-1 rounded-full bg-gray-100 px-2.5 py-0.5 text-xs text-gray-600">
              {d} <b className="text-gray-900">{counts[i]}</b>
            </span>
          ))}
        </div>

        {/* Filters + bulk set */}
        <div className="flex flex-col sm:flex-row gap-2 px-5 sm:px-6 py-3 border-b border-gray-100 shrink-0">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, code, designation…"
              className="w-full rounded-lg border border-gray-200 pl-9 pr-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            />
          </div>
          <div className="relative sm:w-48">
            <select
              value={dept}
              onChange={(e) => setDept(e.target.value)}
              className="w-full appearance-none rounded-lg border border-gray-200 bg-white pl-3 pr-8 py-2 text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            >
              <option value="">All departments</option>
              {departments.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
            <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
          </div>
        </div>
        {picked.size > 0 && (
          <div className="flex flex-col sm:flex-row sm:items-center gap-2 px-5 sm:px-6 py-2.5 bg-indigo-50 border-b border-indigo-100 shrink-0">
            <span className="text-sm font-medium text-indigo-900">{picked.size} selected — set weekly off to</span>
            <div className="flex gap-2">
              <DaySelect value={bulkDay} onChange={setBulkDay} placeholder="Choose day" className="flex-1 sm:w-40" />
              <button
                onClick={applyBulk}
                disabled={bulkDay === ""}
                className="px-3 py-2 rounded-lg text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50"
              >
                Apply
              </button>
            </div>
          </div>
        )}

        {/* List */}
        <div className="flex-1 overflow-y-auto">
          {isLoading ? (
            <div className="flex items-center justify-center py-12"><Loader2 className="h-5 w-5 animate-spin text-gray-400" /></div>
          ) : visible.length === 0 ? (
            <p className="px-6 py-12 text-center text-sm text-gray-500">No employees match.</p>
          ) : (
            <>
              <label className="flex items-center gap-3 px-5 sm:px-6 py-2 text-xs font-semibold uppercase tracking-wide text-gray-400 border-b border-gray-50 bg-gray-50/60 cursor-pointer">
                <input type="checkbox" checked={allVisiblePicked} onChange={togglePickAll} className="h-4 w-4 rounded border-gray-300" />
                Select all {visible.length} shown
              </label>
              <ul className="divide-y divide-gray-50">
                {visible.map((r) => {
                  const changed = draft[r.id] !== undefined && draft[r.id] !== r.weeklyOffDay;
                  return (
                    <li key={r.id} className={`flex items-center gap-3 px-5 sm:px-6 py-2.5 ${changed ? "bg-amber-50/60" : ""}`}>
                      <input
                        type="checkbox"
                        checked={picked.has(r.id)}
                        onChange={() => togglePick(r.id)}
                        className="h-4 w-4 rounded border-gray-300 shrink-0"
                        aria-label={`Select ${r.firstName} ${r.lastName}`}
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-gray-900 truncate">{r.firstName} {r.lastName}</p>
                        <p className="text-xs text-gray-400 truncate">
                          {r.employeeCode}{r.designation?.title ? ` · ${r.designation.title}` : ""}{r.department?.name ? ` · ${r.department.name}` : ""}
                        </p>
                      </div>
                      <DaySelect
                        value={String(dayOf(r))}
                        onChange={(v) => setDraft((d) => ({ ...d, [r.id]: Number(v) }))}
                        className="w-32 sm:w-40 shrink-0"
                      />
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 px-5 sm:px-6 py-3 border-t border-gray-100 shrink-0">
          <p className="text-xs text-gray-500">{changes.length ? `${changes.length} unsaved change${changes.length === 1 ? "" : "s"}` : "No changes"}</p>
          <div className="flex gap-2">
            <button onClick={onClose} className="px-4 py-2 text-sm border border-gray-200 rounded-lg hover:bg-gray-50">Cancel</button>
            <button
              onClick={() => save.mutate()}
              disabled={changes.length === 0 || save.isPending}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium text-white disabled:opacity-50"
              style={{ backgroundColor: "#2C3E7C" }}
            >
              {save.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Save
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
