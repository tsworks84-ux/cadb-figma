"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { Lock, Users, X } from "lucide-react";
import { api } from "@/lib/api";
import { apiError, useInvalidateLoop, useLoopMe, useLoopPeople, type LoopPriority } from "./api";
import { BRAND, PeoplePicker, Portal, PRIORITY_META, inputCls, joinDue, selectCls, selectStyle } from "./shared";

const REMINDERS = [
  { value: "NONE", label: "No reminder" },
  { value: "ON_DUE_DATE", label: "At due time" },
  { value: "THIRTY_MIN_BEFORE", label: "30 minutes before" },
  { value: "ONE_HOUR_BEFORE", label: "1 hour before" },
  { value: "THREE_HOURS_BEFORE", label: "3 hours before" },
  { value: "ONE_DAY_BEFORE", label: "1 day before" },
  { value: "TWO_DAYS_BEFORE", label: "2 days before" },
  { value: "ONE_WEEK_BEFORE", label: "1 week before" },
];

/**
 * New task. "Shared" puts people on it (anyone on staff); "Just me" makes a
 * private to-do that only its creator ever sees.
 */
export function TaskComposer({
  onClose, onCreated, defaultAssigneeIds = [], defaultPrivate = false,
}: {
  onClose: () => void;
  onCreated?: (id: string) => void;
  defaultAssigneeIds?: string[];
  defaultPrivate?: boolean;
}) {
  const { data: me } = useLoopMe();
  const { data: people = [] } = useLoopPeople();
  const invalidate = useInvalidateLoop();

  const [isPrivate, setPrivate] = useState(defaultPrivate);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [dueTime, setDueTime] = useState("");
  const [priority, setPriority] = useState<LoopPriority>("MEDIUM");
  const [assigneeIds, setAssignees] = useState<string[]>(defaultAssigneeIds);
  const [stakeholderIds, setStakeholders] = useState<string[]>([]);
  const [reminderType, setReminder] = useState("NONE");
  const [error, setError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: () =>
      api.post("/api/v1/loop/tasks", {
        title: title.trim(),
        description: description.trim() || null,
        dueDate: joinDue(dueDate, dueTime),
        priority,
        isPrivate,
        assigneeIds: isPrivate ? [] : assigneeIds,
        stakeholderIds: isPrivate ? [] : stakeholderIds,
        reminderType: isPrivate && dueDate ? reminderType : "NONE",
      }),
    onSuccess: (res) => {
      toast.success(isPrivate ? "To-do added" : "Task created");
      invalidate();
      // onCreated takes over closing (the page swaps ?new for ?task in one URL
      // update — calling onClose as well would overwrite it with a stale URL).
      if (onCreated) onCreated(res.data.data.id);
      else onClose();
    },
    onError: (err) => setError(apiError(err, "Could not create the task")),
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) { setError("Give the task a title"); return; }
    setError(null);
    create.mutate();
  };

  const nobodyAssigned = !isPrivate && assigneeIds.length === 0;

  return (
    <Portal>
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/40 sm:items-center sm:p-4" onMouseDown={onClose}>
      <form
        onSubmit={submit}
        onMouseDown={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full flex-col rounded-t-xl bg-white shadow-xl sm:max-w-xl sm:rounded-xl"
      >
        <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3 sm:px-5">
          <h2 className="text-base font-semibold text-gray-900">New task</h2>
          <button type="button" onClick={onClose} className="rounded-md p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600" aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-5">
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-gray-100 p-1 text-sm font-medium">
            {[
              { v: false, label: "Shared task", Icon: Users },
              { v: true, label: "Just me", Icon: Lock },
            ].map(({ v, label, Icon }) => (
              <button
                key={label}
                type="button"
                onClick={() => setPrivate(v)}
                className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 transition-colors ${isPrivate === v ? "bg-white text-gray-900 shadow-sm" : "text-gray-500 hover:text-gray-700"}`}
              >
                <Icon size={14} /> {label}
              </button>
            ))}
          </div>
          {isPrivate && (
            <p className="-mt-2 text-xs text-gray-500">Only you will see this — not your manager, not anyone else.</p>
          )}

          <div>
            <label className="mb-1 block text-sm font-medium text-gray-700">Title</label>
            <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder="What needs to be done?" className={inputCls} />
          </div>

          <div>
            <label className="mb-1 block text-sm font-medium text-gray-700">Details <span className="font-normal text-gray-400">(optional)</span></label>
            <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} placeholder="Context, links, what done looks like…" className={inputCls} />
          </div>

          {!isPrivate && (
            <>
              <div>
                <label className="mb-1 block text-sm font-medium text-gray-700">Assignees</label>
                <PeoplePicker
                  people={people}
                  value={assigneeIds}
                  onChange={(ids) => { setAssignees(ids); setStakeholders((s) => s.filter((x) => !ids.includes(x))); }}
                  placeholder="Who will do it? Search by name…"
                />
                {nobodyAssigned && <p className="mt-1 text-xs text-gray-500">Leave empty to assign it to yourself.</p>}
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium text-gray-700">
                  Stakeholders <span className="font-normal text-gray-400">(can follow and comment)</span>
                </label>
                <PeoplePicker
                  people={people}
                  value={stakeholderIds}
                  onChange={setStakeholders}
                  exclude={[...assigneeIds, ...(me ? [me.id] : [])]}
                  placeholder="Anyone who should be kept in the loop"
                />
              </div>
            </>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-sm font-medium text-gray-700">Due date</label>
              <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className={inputCls} />
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium text-gray-700">Time <span className="font-normal text-gray-400">(optional)</span></label>
              <input type="time" value={dueTime} disabled={!dueDate} onChange={(e) => setDueTime(e.target.value)} className={`${inputCls} disabled:bg-gray-50 disabled:text-gray-400`} />
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium text-gray-700">Priority</label>
              <select value={priority} onChange={(e) => setPriority(e.target.value as LoopPriority)} className={selectCls} style={selectStyle}>
                {(Object.keys(PRIORITY_META) as LoopPriority[]).reverse().map((p) => (
                  <option key={p} value={p}>{PRIORITY_META[p].label}</option>
                ))}
              </select>
            </div>
          </div>

          {isPrivate && dueDate && (
            <div>
              <label className="mb-1 block text-sm font-medium text-gray-700">Reminder</label>
              <select value={reminderType} onChange={(e) => setReminder(e.target.value)} className={selectCls} style={selectStyle}>
                {REMINDERS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
              </select>
              <p className="mt-1 text-xs text-gray-500">
                {me?.calendarConnected
                  ? "Added to your Google Calendar with this reminder."
                  : "Connect Google Calendar from Loop to get this reminder on your phone."}
              </p>
            </div>
          )}

          {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        </div>

        <div className="flex justify-end gap-2 border-t border-gray-100 px-4 py-3 sm:px-5">
          <button type="button" onClick={onClose} className="rounded-md border border-gray-200 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 active:bg-gray-100">
            Cancel
          </button>
          <button
            type="submit"
            disabled={create.isPending}
            className="rounded-md px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
            style={{ backgroundColor: BRAND }}
          >
            {create.isPending ? "Saving…" : isPrivate ? "Add to-do" : "Create task"}
          </button>
        </div>
      </form>
    </div>
    </Portal>
  );
}
