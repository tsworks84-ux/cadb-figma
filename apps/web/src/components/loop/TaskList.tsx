"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { CalendarDays, CheckCircle2, ChevronDown, Circle, Lock, MessageSquare, Paperclip, Pencil } from "lucide-react";
import { api } from "@/lib/api";
import { useAuthStore } from "@/store/auth";
import { apiError, useInvalidateLoop, type LoopTaskRow } from "./api";
import { AvatarStack, OPEN, PriorityBadge, StatusPill, dueLabel, isOverdue, personName } from "./shared";

type GroupKey = "overdue" | "today" | "week" | "later" | "none" | "closed";
const GROUP_LABEL: Record<GroupKey, string> = {
  overdue: "Overdue", today: "Due today", week: "Next 7 days", later: "Later", none: "No due date", closed: "Closed",
};

const IST = "Asia/Kolkata";
const dayKey = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: IST });

function groupOf(t: LoopTaskRow): GroupKey {
  if (!OPEN.includes(t.status)) return "closed";
  if (!t.dueDate) return "none";
  if (isOverdue(t)) return "overdue";
  const key = dayKey(new Date(t.dueDate));
  if (key === dayKey(new Date())) return "today";
  if (new Date(t.dueDate).getTime() < Date.now() + 7 * 86400000) return "week";
  return "later";
}

export function TaskList({
  tasks, onOpen, grouped = true, showOwner = false, emptyText = "Nothing here.", hideMeeting = false, showEdit = false,
}: {
  tasks: LoopTaskRow[];
  onOpen: (id: string) => void;
  grouped?: boolean;
  showOwner?: boolean;
  emptyText?: string;
  /** Inside a meeting, every row is from that meeting — don't repeat it. */
  hideMeeting?: boolean;
  /** Show an explicit edit button on each row (it opens the task, where the editing happens). */
  showEdit?: boolean;
}) {
  if (tasks.length === 0) {
    return <div className="rounded-lg border border-dashed border-gray-200 bg-white py-12 text-center text-sm text-gray-500">{emptyText}</div>;
  }
  if (!grouped) {
    return (
      <div className="overflow-hidden rounded-lg border border-gray-200 bg-white">
        {tasks.map((t) => <Row key={t.id} task={t} onOpen={onOpen} showOwner={showOwner} hideMeeting={hideMeeting} showEdit={showEdit} />)}
      </div>
    );
  }
  const order: GroupKey[] = ["overdue", "today", "week", "later", "none", "closed"];
  const groups = order
    .map((k) => ({ key: k, tasks: tasks.filter((t) => groupOf(t) === k) }))
    .filter((g) => g.tasks.length);

  return (
    <div className="space-y-3">
      {groups.map((g) => <Group key={g.key} label={GROUP_LABEL[g.key]} tone={g.key} tasks={g.tasks} onOpen={onOpen} showOwner={showOwner} />)}
    </div>
  );
}

function Group({ label, tone, tasks, onOpen, showOwner }: { label: string; tone: GroupKey; tasks: LoopTaskRow[]; onOpen: (id: string) => void; showOwner: boolean }) {
  const [open, setOpen] = useState(tone !== "closed");
  return (
    <section className={`overflow-hidden rounded-lg border bg-white ${tone === "overdue" ? "border-red-100" : "border-gray-200"}`}>
      <button onClick={() => setOpen((v) => !v)} className="flex w-full items-center gap-2 px-4 py-2.5 text-left" aria-expanded={open}>
        <span className={`text-sm font-semibold ${tone === "overdue" ? "text-red-700" : "text-gray-800"}`}>{label}</span>
        <span className={`rounded-full px-1.5 text-xs font-medium ${tone === "overdue" ? "bg-red-50 text-red-700" : "bg-gray-100 text-gray-600"}`}>{tasks.length}</span>
        <ChevronDown size={16} className={`ml-auto text-gray-400 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && <div className="border-t border-gray-100">{tasks.map((t) => <Row key={t.id} task={t} onOpen={onOpen} showOwner={showOwner} />)}</div>}
    </section>
  );
}

function Row({
  task, onOpen, showOwner, hideMeeting = false, showEdit = false,
}: { task: LoopTaskRow; onOpen: (id: string) => void; showOwner: boolean; hideMeeting?: boolean; showEdit?: boolean }) {
  const myId = useAuthStore((s) => s.user?.id);
  const invalidate = useInvalidateLoop();
  const canTick = !!myId && (task.owner.id === myId || task.assignees.some((a) => a.id === myId));
  const done = task.status === "DONE";
  const overdue = isOverdue(task);

  const tick = useMutation({
    mutationFn: () => api.patch(`/api/v1/loop/tasks/${task.id}`, { status: done ? "TODO" : "DONE" }),
    onSuccess: () => { invalidate(); if (!done) toast.success("Marked done"); },
    onError: (err) => toast.error(apiError(err, "Could not update")),
  });

  return (
    <div className="flex items-start gap-3 border-b border-gray-50 px-3 py-2.5 last:border-b-0 hover:bg-gray-50/70 sm:px-4">
      {canTick && task.status !== "CANCELLED" ? (
        <button
          onClick={() => tick.mutate()}
          disabled={tick.isPending}
          className={`mt-0.5 shrink-0 rounded-full ${done ? "text-emerald-500" : "text-gray-300 hover:text-emerald-500"}`}
          aria-label={done ? "Mark not done" : "Mark done"}
        >
          {done ? <CheckCircle2 size={19} /> : <Circle size={19} />}
        </button>
      ) : (
        <span className="mt-0.5 w-[19px] shrink-0" />
      )}

      <button onClick={() => onOpen(task.id)} className="min-w-0 flex-1 text-left">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className={`text-sm font-medium ${done || task.status === "CANCELLED" ? "text-gray-400 line-through" : "text-gray-900"}`}>{task.title}</span>
          {task.isPrivate && <Lock size={12} className="text-gray-400" aria-label="Private" />}
          {(task.priority === "URGENT" || task.priority === "HIGH") && <PriorityBadge priority={task.priority} />}
          {(task.status === "IN_PROGRESS" || task.status === "BLOCKED") && <StatusPill status={task.status} />}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-500">
          <span className={overdue ? "font-medium text-red-600" : ""}>{done && task.completedAt ? `Done ${dueLabel(task.completedAt)}` : dueLabel(task.dueDate)}</span>
          {showOwner && !task.isPrivate && !task.meeting && <span className="truncate">from {personName(task.owner)}</span>}
          {task.meeting && !hideMeeting && (
            <span className="inline-flex min-w-0 max-w-[16rem] items-center gap-1 truncate text-[#2C3E7C]">
              <CalendarDays size={12} className="shrink-0" /> <span className="truncate">{task.meeting.title}</span>
            </span>
          )}
          {task.commentCount > 0 && <span className="inline-flex items-center gap-0.5"><MessageSquare size={12} /> {task.commentCount}</span>}
          {task.attachmentCount > 0 && <span className="inline-flex items-center gap-0.5"><Paperclip size={12} /> {task.attachmentCount}</span>}
        </div>
      </button>

      {!task.isPrivate && (
        <div className="mt-0.5 shrink-0">
          <AvatarStack people={task.assignees} size={24} />
        </div>
      )}
      {showEdit && (
        <button
          onClick={() => onOpen(task.id)}
          className="-mr-1 shrink-0 rounded-md p-1.5 text-gray-400 hover:bg-[#2C3E7C]/10 hover:text-[#2C3E7C]"
          aria-label={`Edit ${task.title}`}
          title="Edit"
        >
          <Pencil size={15} />
        </button>
      )}
    </div>
  );
}
