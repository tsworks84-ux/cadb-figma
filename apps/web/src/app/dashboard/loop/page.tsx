"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, CalendarCheck, CalendarDays, CalendarPlus, Plus, Repeat2, Search, Users } from "lucide-react";
import { api } from "@/lib/api";
import { useDebounce } from "@/hooks/useDebounce";
import { ExamTasksInTodo } from "@/components/exams/ExamTaskList";
import {
  useLoopMe, useLoopMeetings, useLoopTasks, useLoopTeam, useInvalidateLoop, apiError,
  type MeetingWhen, type Scope, type StatusFilter, type TeamRow,
} from "@/components/loop/api";
import { TaskList } from "@/components/loop/TaskList";
import { TaskDrawer } from "@/components/loop/TaskDrawer";
import { TaskComposer } from "@/components/loop/TaskComposer";
import { MeetingDrawer } from "@/components/loop/MeetingDrawer";
import { MeetingComposer } from "@/components/loop/MeetingComposer";
import { MeetingList } from "@/components/loop/MeetingList";
import { Avatar, BRAND, personName } from "@/components/loop/shared";

/**
 * Loop — every task in one place. Tabs are views over the same tasks; what
 * anyone can see is decided by the API (owner, assignees, stakeholders, the
 * reporting chain above them, and the Super Admin; private to-dos are the
 * owner's alone).
 *
 * Meetings live on their own tab: who was in it, agenda, minutes, decisions,
 * and the action items raised there (ordinary tasks linked to the meeting).
 *
 * URL: ?tab=mine|created|watching|team|meetings  &person=<id>  &task=<id>  &new=1&assignee=<id>
 *      &meeting=<id>  &newMeeting=1
 */

type Tab = "mine" | "created" | "watching" | "team" | "meetings";

const TABS: { key: Tab; label: string; hint: string }[] = [
  { key: "mine", label: "My work", hint: "Assigned to you, and your private to-dos" },
  { key: "created", label: "Created by me", hint: "Tasks you set for others" },
  { key: "watching", label: "Watching", hint: "Tasks you're a stakeholder on" },
  { key: "team", label: "Team", hint: "Who's doing what across your reporting line" },
  { key: "meetings", label: "Meetings", hint: "Meetings you're in, their minutes and action items" },
];

const STATUS_FILTERS: { key: StatusFilter; label: string }[] = [
  { key: "open", label: "Open" },
  { key: "overdue", label: "Overdue" },
  { key: "done", label: "Done" },
  { key: "all", label: "All" },
];

export default function LoopPage() {
  return (
    <Suspense fallback={<div className="py-16 text-center text-sm text-gray-400">Loading…</div>}>
      <Loop />
    </Suspense>
  );
}

function Loop() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const { data: me } = useLoopMe();
  const invalidate = useInvalidateLoop();

  const tab = (TABS.some((t) => t.key === params.get("tab")) ? params.get("tab") : "mine") as Tab;
  const personId = params.get("person");
  const taskId = params.get("task");
  const composing = params.get("new") === "1";
  const presetAssignee = params.get("assignee");
  const meetingId = params.get("meeting");
  const composingMeeting = params.get("newMeeting") === "1";
  const onMeetings = tab === "meetings";

  const [status, setStatus] = useState<StatusFilter>("open");
  const [search, setSearch] = useState("");
  const q = useDebounce(search.trim(), 300);

  const setParams = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    Object.entries(patch).forEach(([k, v]) => (v === null ? next.delete(k) : next.set(k, v)));
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  // On a phone the tab bar scrolls sideways; keep the open tab in view.
  useEffect(() => {
    document.querySelector("[data-loop-tab-active='true']")?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [tab, me?.hasTeam]);

  // Google Calendar connect returns here.
  useEffect(() => {
    const cal = params.get("calendar");
    if (!cal) return;
    if (cal === "connected") { toast.success("Google Calendar connected"); invalidate(); }
    if (cal === "error") toast.error("Couldn't connect Google Calendar");
    setParams({ calendar: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  const visibleTabs = TABS.filter((t) => t.key !== "team" || me?.hasTeam);
  const scope: Scope = onMeetings ? "mine" : tab;
  const showList = !onMeetings && (tab !== "team" || !!personId || status !== "open" || !!q);
  const { data: tasks = [], isLoading } = useLoopTasks(scope, status, tab === "team" ? personId : null, q, showList);

  const connectCalendar = async () => {
    try {
      const { data } = await api.get("/api/v1/auth/google/calendar/connect");
      window.location.href = data.data.url;
    } catch (err) {
      toast.error(apiError(err, "Couldn't start Google Calendar sign-in"));
    }
  };
  const disconnectCalendar = async () => {
    if (!confirm("Stop adding your private to-dos to Google Calendar?")) return;
    await api.delete("/api/v1/auth/google/calendar/disconnect");
    invalidate();
    toast.success("Google Calendar disconnected");
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md" style={{ backgroundColor: BRAND }}>
            <Repeat2 className="text-white" size={19} />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-gray-900">Loop</h1>
            <p className="text-sm text-gray-500">Every task, who&apos;s on it, and when it&apos;s due</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {me && (me.calendarConnected ? (
            <button onClick={disconnectCalendar} className="inline-flex items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-700 hover:bg-emerald-100" title="Private to-dos with a due date go to your Google Calendar">
              <CalendarCheck size={14} /> <span className="hidden sm:inline">Google Calendar</span>
            </button>
          ) : (
            <button onClick={connectCalendar} className="inline-flex items-center gap-1.5 rounded-md border border-gray-200 bg-white px-3 py-2 text-xs font-medium text-gray-600 hover:bg-gray-50" title="Send your private to-dos' reminders to Google Calendar">
              <CalendarPlus size={14} /> <span className="hidden sm:inline">Connect calendar</span>
            </button>
          ))}
          <button
            onClick={() => setParams(onMeetings ? { newMeeting: "1" } : { new: "1", assignee: null })}
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md px-4 py-2 text-sm font-medium text-white active:opacity-90 sm:flex-none"
            style={{ backgroundColor: BRAND }}
          >
            <Plus size={17} /> {onMeetings ? "New meeting" : "New task"}
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="-mx-4 overflow-x-auto border-b border-gray-200 px-4 scrollbar-none sm:mx-0 sm:px-0">
        <div className="flex min-w-max">
          {visibleTabs.map((t) => (
            <button
              key={t.key}
              onClick={() => setParams({ tab: t.key === "mine" ? null : t.key, person: null })}
              title={t.hint}
              data-loop-tab-active={tab === t.key}
              className={`-mb-px flex items-center gap-1.5 border-b-2 px-4 py-2.5 text-sm font-medium transition-colors ${
                tab === t.key ? "border-[#2C3E7C] text-gray-900" : "border-transparent text-gray-500 hover:text-gray-800"
              }`}
            >
              {t.key === "team" && <Users size={15} />}
              {t.key === "meetings" && <CalendarDays size={15} />}
              {t.label}
              {t.key === "mine" && !!me?.overdue && (
                <span className="rounded-full bg-red-500 px-1.5 text-[11px] font-semibold text-white">{me.overdue}</span>
              )}
            </button>
          ))}
        </div>
      </div>

      {onMeetings && (
        <MeetingsPanel
          myId={me?.id}
          isSuperAdmin={!!me?.isSuperAdmin}
          onOpen={(id) => setParams({ meeting: id })}
        />
      )}

      {/* Filters */}
      {!onMeetings && (
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="inline-flex rounded-lg bg-gray-100 p-1 text-sm">
          {STATUS_FILTERS.map((f) => (
            <button
              key={f.key}
              onClick={() => setStatus(f.key)}
              className={`flex-1 rounded-md px-3 py-1 font-medium transition-colors sm:flex-none ${status === f.key ? "bg-white text-gray-900 shadow-sm" : "text-gray-500 hover:text-gray-700"}`}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="relative sm:ml-auto sm:w-72">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search tasks…"
            className="w-full rounded-md border border-gray-300 bg-white py-2 pl-9 pr-3 text-sm placeholder:text-gray-400 focus:border-[#2C3E7C] focus:outline-none focus:ring-1 focus:ring-[#2C3E7C]"
          />
        </div>
      </div>
      )}

      {tab === "mine" && status === "open" && !q && <ExamTasksInTodo />}

      {tab === "team" && (
        <TeamPanel
          personId={personId}
          onPick={(id) => setParams({ person: id })}
          isSuperAdmin={!!me?.isSuperAdmin}
        />
      )}

      {showList && (
        isLoading
          ? <div className="py-12 text-center text-sm text-gray-400">Loading…</div>
          : <TaskList
              tasks={tasks}
              onOpen={(id) => setParams({ task: id })}
              grouped={status !== "done"}
              showOwner={tab !== "created"}
              emptyText={emptyText(tab, status, !!q)}
            />
      )}

      {meetingId && (
        <MeetingDrawer
          meetingId={meetingId}
          onClose={() => setParams({ meeting: null })}
          onOpenTask={(id) => setParams({ task: id })}
          onOpenMeeting={(id) => setParams({ meeting: id, task: null })}
        />
      )}
      {taskId && <TaskDrawer taskId={taskId} onClose={() => setParams({ task: null })} />}
      {composingMeeting && (
        <MeetingComposer
          onClose={() => setParams({ newMeeting: null })}
          onSaved={(id) => setParams({ newMeeting: null, tab: "meetings", meeting: id })}
        />
      )}
      {composing && (
        <TaskComposer
          defaultAssigneeIds={presetAssignee ? [presetAssignee] : []}
          onClose={() => setParams({ new: null, assignee: null })}
          onCreated={(id) => setParams({ new: null, assignee: null, task: id })}
        />
      )}
    </div>
  );
}

function emptyText(tab: Tab, status: StatusFilter, searching: boolean): string {
  if (searching) return "No tasks match your search.";
  if (status === "overdue") return "Nothing overdue. 🎉";
  if (status === "done") return "Nothing finished yet.";
  if (tab === "mine") return "You're all caught up. Create a task or a private to-do to get started.";
  if (tab === "created") return "You haven't set anyone a task yet.";
  if (tab === "watching") return "You're not following any tasks. Owners add you as a stakeholder.";
  return "No open tasks.";
}

// ─── meetings ────────────────────────────────────────────────────────────────

function MeetingsPanel({ myId, isSuperAdmin, onOpen }: { myId?: string; isSuperAdmin: boolean; onOpen: (id: string) => void }) {
  const [when, setWhen] = useState<MeetingWhen>("upcoming");
  const [everyone, setEveryone] = useState(false);
  const [search, setSearch] = useState("");
  const q = useDebounce(search.trim(), 300);
  const { data: meetings = [], isLoading } = useLoopMeetings(when, everyone, q);

  const empty = q
    ? "No meetings match your search."
    : when === "upcoming"
      ? "No upcoming meetings. Schedule one to record who's in it, the minutes and the action items."
      : "No past meetings yet.";

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="inline-flex rounded-lg bg-gray-100 p-1 text-sm">
          {(["upcoming", "past"] as const).map((w) => (
            <button
              key={w}
              onClick={() => setWhen(w)}
              className={`flex-1 rounded-md px-3 py-1 font-medium capitalize transition-colors sm:flex-none ${when === w ? "bg-white text-gray-900 shadow-sm" : "text-gray-500 hover:text-gray-700"}`}
            >
              {w}
            </button>
          ))}
        </div>
        {isSuperAdmin && (
          <label className="inline-flex items-center gap-2 text-sm text-gray-600">
            <input type="checkbox" checked={everyone} onChange={(e) => setEveryone(e.target.checked)} className="h-4 w-4 rounded border-gray-300 text-[#2C3E7C] focus:ring-[#2C3E7C]" />
            Everyone&apos;s meetings
          </label>
        )}
        <div className="relative sm:ml-auto sm:w-72">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search meetings and minutes…"
            className="w-full rounded-md border border-gray-300 bg-white py-2 pl-9 pr-3 text-sm placeholder:text-gray-400 focus:border-[#2C3E7C] focus:outline-none focus:ring-1 focus:ring-[#2C3E7C]"
          />
        </div>
      </div>
      {isLoading
        ? <div className="py-12 text-center text-sm text-gray-400">Loading…</div>
        : <MeetingList meetings={meetings} when={when} myId={myId} onOpen={onOpen} emptyText={empty} />}
    </div>
  );
}

// ─── team ────────────────────────────────────────────────────────────────────

function TeamPanel({ personId, onPick, isSuperAdmin }: { personId: string | null; onPick: (id: string | null) => void; isSuperAdmin: boolean }) {
  const { data: rows = [], isLoading } = useLoopTeam(true);
  const [filter, setFilter] = useState("");
  const shown = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    return needle ? rows.filter((r) => `${r.firstName} ${r.lastName} ${r.department ?? ""}`.toLowerCase().includes(needle)) : rows;
  }, [rows, filter]);
  const picked = rows.find((r) => r.id === personId);

  const totals = rows.reduce((a, r) => ({ open: a.open + r.open, overdue: a.overdue + r.overdue, done: a.done + r.doneThisWeek }), { open: 0, overdue: 0, done: 0 });

  if (isLoading) return <div className="py-8 text-center text-sm text-gray-400">Loading team…</div>;
  if (rows.length === 0) return <div className="rounded-lg border border-dashed border-gray-200 bg-white py-10 text-center text-sm text-gray-500">No one reports to you yet.</div>;

  if (picked) {
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-gray-200 bg-white px-4 py-3">
        <button onClick={() => onPick(null)} className="text-sm font-medium text-[#2C3E7C] hover:underline">← Whole team</button>
        <span className="h-4 w-px bg-gray-200" />
        <Avatar person={picked} size={28} />
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-gray-900">{personName(picked)}</p>
          <p className="truncate text-xs text-gray-500">{[picked.designation, picked.department].filter(Boolean).join(" · ")}</p>
        </div>
        <div className="ml-auto flex gap-3 text-xs text-gray-600">
          <span><b className="text-gray-900">{picked.open}</b> open</span>
          <span className={picked.overdue ? "text-red-600" : ""}><b>{picked.overdue}</b> overdue</span>
          <span><b className="text-gray-900">{picked.doneThisWeek}</b> done this week</span>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        <Stat label="Open" value={totals.open} />
        <Stat label="Overdue" value={totals.overdue} tone={totals.overdue ? "red" : undefined} />
        <Stat label="Done this week" value={totals.done} tone="green" />
      </div>
      <div className="overflow-hidden rounded-lg border border-gray-200 bg-white">
        <div className="flex items-center gap-2 border-b border-gray-100 px-4 py-2.5">
          <p className="text-sm font-semibold text-gray-800">{isSuperAdmin ? "Everyone" : "Your reporting line"}</p>
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Find a person…"
            className="ml-auto w-36 rounded-md border border-gray-200 px-2 py-1 text-xs focus:border-[#2C3E7C] focus:outline-none sm:w-48"
          />
        </div>
        <div className="max-h-[28rem] divide-y divide-gray-50 overflow-y-auto">
          {shown.map((r) => <PersonRow key={r.id} row={r} onPick={() => onPick(r.id)} />)}
        </div>
      </div>
      <p className="text-xs text-gray-500">Pick a person to see their tasks. Private to-dos are never counted or shown.</p>
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone?: "red" | "green" }) {
  const cls = tone === "red" ? "text-red-600" : tone === "green" ? "text-emerald-600" : "text-gray-900";
  return (
    <div className="rounded-lg border border-gray-200 bg-white px-3 py-2.5 sm:px-4">
      <p className="text-xs text-gray-500">{label}</p>
      <p className={`text-xl font-bold ${cls}`}>{value}</p>
    </div>
  );
}

function PersonRow({ row, onPick }: { row: TeamRow; onPick: () => void }) {
  return (
    <button onClick={onPick} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-gray-50 active:bg-gray-100">
      <Avatar person={row} size={30} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-gray-900">
          {personName(row)} {!row.direct && <span className="text-xs font-normal text-gray-400">· indirect</span>}
        </p>
        <p className="truncate text-xs text-gray-500">{[row.designation, row.department].filter(Boolean).join(" · ") || row.employeeCode}</p>
      </div>
      <div className="flex shrink-0 items-center gap-2 text-xs sm:gap-4">
        {row.overdue > 0 && (
          <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 font-medium text-red-700">
            <AlertTriangle size={11} /> {row.overdue}<span className="hidden sm:inline"> overdue</span>
          </span>
        )}
        {row.blocked > 0 && <span className="hidden rounded-full bg-amber-50 px-2 py-0.5 font-medium text-amber-800 sm:inline">{row.blocked} blocked</span>}
        <span className="w-14 text-right text-gray-600"><b className="text-gray-900">{row.open}</b> open</span>
        <span className="hidden w-24 text-right text-gray-500 sm:inline">{row.doneThisWeek} done / wk</span>
      </div>
    </button>
  );
}
