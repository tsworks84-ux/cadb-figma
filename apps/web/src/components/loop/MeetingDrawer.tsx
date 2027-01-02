"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  CalendarClock, CalendarPlus, CheckCircle2, ChevronLeft, ChevronRight, Clock, MapPin, MoreHorizontal,
  NotebookPen, Pencil, Plus, RotateCcw, Trash2, Undo2, X, XCircle,
} from "lucide-react";
import { api } from "@/lib/api";
import {
  apiError, useInvalidateLoop, useLoopMeeting, useLoopPeople, type LoopMeetingDetail, type LoopPriority,
} from "./api";
import { TaskList } from "./TaskList";
import { MeetingComposer } from "./MeetingComposer";
import {
  Avatar, BRAND, MEETING_STATUS_META, PeoplePicker, Portal, PRIORITY_META, addDays, inputCls, joinDue, joinInstant,
  meetingWhenLabel, personName, selectCls, selectStyle, splitInstant,
} from "./shared";

/**
 * One meeting, in a panel over the list. The organiser (and Super Admin)
 * manage everything; note-takers write the agenda, minutes and decisions and
 * add action items; attendees read, and see only the action items they're on.
 */
export function MeetingDrawer({
  meetingId, onClose, onOpenTask, onOpenMeeting,
}: {
  meetingId: string;
  onClose: () => void;
  onOpenTask: (id: string) => void;
  onOpenMeeting: (id: string) => void;
}) {
  const { data: meeting, isLoading, error } = useLoopMeeting(meetingId);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A task panel opened on top closes first.
      if (e.key === "Escape" && !document.querySelector("[aria-label='Task']")) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <Portal>
    <div className="fixed inset-0 z-[60] flex justify-end bg-black/30" onMouseDown={onClose}>
      <aside
        onMouseDown={(e) => e.stopPropagation()}
        className="flex h-full w-full flex-col bg-white shadow-2xl sm:max-w-2xl"
        aria-label="Meeting"
      >
        {isLoading && <div className="flex flex-1 items-center justify-center text-sm text-gray-400">Loading…</div>}
        {!isLoading && (error || !meeting) && (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
            <p className="text-sm font-medium text-gray-700">This meeting isn&apos;t available</p>
            <p className="text-sm text-gray-500">It may have been deleted, or you&apos;re not in it.</p>
            <button onClick={onClose} className="text-sm font-medium text-[#2C3E7C] hover:underline">Close</button>
          </div>
        )}
        {meeting && (
          <MeetingBody meeting={meeting} onClose={onClose} onOpenTask={onOpenTask} onOpenMeeting={onOpenMeeting} />
        )}
      </aside>
    </div>
    </Portal>
  );
}

function MeetingBody({
  meeting, onClose, onOpenTask, onOpenMeeting,
}: {
  meeting: LoopMeetingDetail;
  onClose: () => void;
  onOpenTask: (id: string) => void;
  onOpenMeeting: (id: string) => void;
}) {
  const invalidate = useInvalidateLoop();
  const [menu, setMenu] = useState(false);
  const [editing, setEditing] = useState(false);
  const [schedulingNext, setSchedulingNext] = useState(false);

  const patch = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.patch(`/api/v1/loop/meetings/${meeting.id}`, body),
    onSuccess: () => invalidate(),
    onError: (err) => toast.error(apiError(err, "Could not save")),
  });
  const remove = useMutation({
    mutationFn: () => api.delete(`/api/v1/loop/meetings/${meeting.id}`),
    onSuccess: () => { toast.success("Meeting deleted"); invalidate(); onClose(); },
    onError: (err) => toast.error(apiError(err, "Could not delete")),
  });

  const status = MEETING_STATUS_META[meeting.status];
  const roleLabel = meeting.access === "NOTES" ? "Note-taker" : meeting.access === "VIEW" ? "Attendee" : null;
  const setStatus = (s: string, msg: string) => patch.mutate({ status: s }, { onSuccess: () => toast.success(msg) });

  return (
    <>
      {/* Header */}
      <div className="flex items-start gap-3 border-b border-gray-100 px-4 py-3 sm:px-6">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-gray-500">
            <span className={`rounded-full px-2 py-0.5 font-medium ${status.pill}`}>{status.label}</span>
            {meeting.seriesId && <span className="inline-flex items-center gap-1"><RotateCcw size={11} /> Recurring</span>}
            {roleLabel && <span className="rounded bg-gray-100 px-1.5 py-0.5 font-medium text-gray-600">{roleLabel}</span>}
          </div>
        </div>
        {meeting.can.edit && (
          <div className="relative">
            <button onClick={() => setMenu((v) => !v)} className="rounded-md p-1.5 text-gray-500 hover:bg-gray-100" aria-label="More">
              <MoreHorizontal size={18} />
            </button>
            {menu && (
              <div className="absolute right-0 z-20 mt-1 w-56 rounded-md border border-gray-200 bg-white py-1 shadow-lg" onMouseLeave={() => setMenu(false)}>
                <MenuItem icon={Pencil} label="Edit details & people" onClick={() => { setMenu(false); setEditing(true); }} />
                <MenuItem icon={CalendarPlus} label="Schedule next meeting" onClick={() => { setMenu(false); setSchedulingNext(true); }} />
                {meeting.status === "HELD" && <MenuItem icon={Undo2} label="Mark as not held yet" onClick={() => { setMenu(false); setStatus("SCHEDULED", "Back to scheduled"); }} />}
                {meeting.status === "SCHEDULED" && (
                  <MenuItem icon={XCircle} label="Cancel meeting" onClick={() => {
                    setMenu(false);
                    if (confirm("Cancel this meeting? Attendees will be told.")) setStatus("CANCELLED", "Meeting cancelled");
                  }} />
                )}
                {meeting.status === "CANCELLED" && <MenuItem icon={Undo2} label="Restore meeting" onClick={() => { setMenu(false); setStatus("SCHEDULED", "Meeting restored"); }} />}
                <MenuItem icon={Trash2} label="Delete meeting" danger onClick={() => {
                  setMenu(false);
                  if (confirm("Delete this meeting and its notes? Its action items stay in Loop as ordinary tasks.")) remove.mutate();
                }} />
              </div>
            )}
          </div>
        )}
        <button onClick={onClose} className="rounded-md p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600" aria-label="Close">
          <X size={18} />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto">
        <div className="space-y-5 px-4 py-4 sm:px-6">
          {/* Title + when/where */}
          <div>
            <h2 className={`text-lg font-semibold leading-snug sm:text-xl ${meeting.status === "CANCELLED" ? "text-gray-400 line-through" : "text-gray-900"}`}>
              {meeting.title}
            </h2>
            <div className="mt-2 space-y-1 text-sm text-gray-600">
              <p className="flex items-center gap-2"><Clock size={15} className="shrink-0 text-gray-400" /> {meetingWhenLabel(meeting.startsAt, meeting.endsAt)}</p>
              {meeting.location && (
                <p className="flex items-start gap-2">
                  <MapPin size={15} className="mt-0.5 shrink-0 text-gray-400" />
                  <LocationText text={meeting.location} />
                </p>
              )}
            </div>
            {meeting.can.edit && meeting.status === "SCHEDULED" && (
              <button
                onClick={() => setStatus("HELD", "Marked as held — attendees can see the minutes")}
                disabled={patch.isPending}
                className="mt-3 inline-flex items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-100 disabled:opacity-60"
              >
                <CheckCircle2 size={14} /> Mark as held
              </button>
            )}
          </div>

          {/* Series navigation */}
          {(meeting.previous || meeting.next) && (
            <div className="flex items-center justify-between gap-2 rounded-lg bg-gray-50 px-3 py-2 text-xs">
              {meeting.previous ? (
                <button onClick={() => onOpenMeeting(meeting.previous!.id)} className="inline-flex min-w-0 items-center gap-1 font-medium text-[#2C3E7C] hover:underline">
                  <ChevronLeft size={14} className="shrink-0" /> <span className="truncate">Previous · {meetingWhenLabel(meeting.previous.startsAt).replace(/,.*$/, "")}</span>
                </button>
              ) : <span />}
              {meeting.next && (
                <button onClick={() => onOpenMeeting(meeting.next!.id)} className="inline-flex min-w-0 items-center gap-1 font-medium text-[#2C3E7C] hover:underline">
                  <span className="truncate">Next · {meetingWhenLabel(meeting.next.startsAt).replace(/,.*$/, "")}</span> <ChevronRight size={14} className="shrink-0" />
                </button>
              )}
            </div>
          )}

          {/* People */}
          <section>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">People</h3>
            <div className="flex flex-wrap gap-1.5">
              <PersonChip person={meeting.organizer} tag="Organiser" />
              {meeting.attendees.map((a) => <PersonChip key={a.id} person={a} tag={a.isNoteTaker ? "Notes" : undefined} />)}
            </div>
          </section>

          <NotesBlock label="Agenda" value={meeting.agenda} canEdit={meeting.can.writeNotes} placeholder="What will be discussed" onSave={(v) => patch.mutateAsync({ agenda: v })} />
          <NotesBlock label="Minutes" value={meeting.minutes} canEdit={meeting.can.writeNotes} placeholder="What was discussed" onSave={(v) => patch.mutateAsync({ minutes: v })} />
          <NotesBlock label="Decisions" value={meeting.decisions} canEdit={meeting.can.writeNotes} placeholder="What was agreed" onSave={(v) => patch.mutateAsync({ decisions: v })} />

          {/* Action items */}
          <section>
            <div className="mb-2 flex items-center gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500">Action items</h3>
              <span className="rounded-full bg-gray-100 px-1.5 text-xs font-medium text-gray-600">{meeting.items.length}</span>
            </div>
            {meeting.access === "VIEW" && (
              <p className="mb-2 text-xs text-gray-500">You see the action items you&apos;re on.</p>
            )}
            {meeting.items.length > 0 && (
              <TaskList tasks={meeting.items} onOpen={onOpenTask} grouped={false} hideMeeting showEdit={meeting.access === "MANAGE"} />
            )}
            {meeting.items.length === 0 && !meeting.can.addItems && (
              <p className="rounded-lg border border-dashed border-gray-200 py-6 text-center text-sm text-gray-500">No action items for you.</p>
            )}
            {meeting.can.addItems && <ActionItemForm meeting={meeting} />}
          </section>

          {/* Carried over */}
          {meeting.carryOver.length > 0 && (
            <section>
              <div className="mb-1 flex items-center gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500">Carried over</h3>
                <span className="rounded-full bg-amber-50 px-1.5 text-xs font-medium text-amber-800">{meeting.carryOver.length}</span>
              </div>
              <p className="mb-2 text-xs text-gray-500">Still open from earlier meetings in this series.</p>
              <TaskList tasks={meeting.carryOver} onOpen={onOpenTask} grouped={false} />
            </section>
          )}
        </div>
      </div>

      {editing && <MeetingComposer meeting={meeting} onClose={() => setEditing(false)} onSaved={() => setEditing(false)} />}
      {schedulingNext && (
        <NextMeetingDialog
          meeting={meeting}
          onClose={() => setSchedulingNext(false)}
          onCreated={(id) => { setSchedulingNext(false); onOpenMeeting(id); }}
        />
      )}
    </>
  );
}

function MenuItem({ icon: Icon, label, onClick, danger }: { icon: typeof Pencil; label: string; onClick: () => void; danger?: boolean }) {
  return (
    <button onClick={onClick} className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm ${danger ? "text-red-600 hover:bg-red-50" : "text-gray-700 hover:bg-gray-50"}`}>
      <Icon size={15} /> {label}
    </button>
  );
}

function PersonChip({ person, tag }: { person: LoopMeetingDetail["organizer"]; tag?: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-gray-50 py-0.5 pl-0.5 pr-2.5 text-xs text-gray-700 ring-1 ring-gray-200">
      <Avatar person={person} size={22} />
      {personName(person)}
      {tag && (
        <span className="inline-flex items-center gap-0.5 rounded bg-[#2C3E7C]/10 px-1 text-[10px] font-semibold text-[#2C3E7C]">
          {tag === "Notes" && <NotebookPen size={10} />} {tag}
        </span>
      )}
    </span>
  );
}

/** A video-call link becomes clickable; anything else is shown as text. */
function LocationText({ text }: { text: string }) {
  const url = text.match(/https?:\/\/\S+/)?.[0];
  if (!url) return <span className="break-words">{text}</span>;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className="break-all font-medium text-[#2C3E7C] hover:underline">
      {text}
    </a>
  );
}

// ─── agenda / minutes / decisions ────────────────────────────────────────────

function NotesBlock({
  label, value, canEdit, placeholder, onSave,
}: {
  label: string;
  value: string | null;
  canEdit: boolean;
  placeholder: string;
  onSave: (value: string | null) => Promise<unknown>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value ?? "");
  const [saving, setSaving] = useState(false);

  useEffect(() => { if (!editing) setDraft(value ?? ""); }, [value, editing]);

  if (!value && !canEdit) return null;

  const save = async () => {
    setSaving(true);
    try {
      await onSave(draft.trim() || null);
      setEditing(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section>
      <div className="mb-1.5 flex items-center gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500">{label}</h3>
        {canEdit && !editing && (
          <button onClick={() => setEditing(true)} className="ml-auto inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium text-[#2C3E7C] hover:bg-[#2C3E7C]/10">
            <Pencil size={12} /> {value ? "Edit" : "Add"}
          </button>
        )}
      </div>
      {editing ? (
        <div className="space-y-2">
          <textarea autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} rows={label === "Minutes" ? 8 : 4} placeholder={placeholder} className={inputCls} />
          <div className="flex justify-end gap-2">
            <button onClick={() => { setEditing(false); setDraft(value ?? ""); }} className="rounded-md border border-gray-200 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50">Cancel</button>
            <button onClick={save} disabled={saving} className="rounded-md px-3 py-1.5 text-xs font-medium text-white disabled:opacity-60" style={{ backgroundColor: BRAND }}>
              {saving ? "Saving…" : "Save"}
            </button>
          </div>
        </div>
      ) : value ? (
        <p className="whitespace-pre-wrap break-words rounded-lg bg-gray-50 px-3 py-2.5 text-sm text-gray-800">{value}</p>
      ) : (
        <button onClick={() => setEditing(true)} className="w-full rounded-lg border border-dashed border-gray-200 px-3 py-2.5 text-left text-sm text-gray-400 hover:border-gray-300">
          {placeholder}…
        </button>
      )}
    </section>
  );
}

// ─── new action item ─────────────────────────────────────────────────────────

function ActionItemForm({ meeting }: { meeting: LoopMeetingDetail }) {
  const { data: people = [] } = useLoopPeople();
  const invalidate = useInvalidateLoop();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [assigneeIds, setAssignees] = useState<string[]>([]);
  const [dueDate, setDueDate] = useState("");
  const [priority, setPriority] = useState<LoopPriority>("MEDIUM");
  const titleRef = useRef<HTMLInputElement>(null);
  // Which button sent the form: "Save" closes it, "Save & add another" keeps it open for the next item.
  const another = useRef(false);

  const reset = () => { setTitle(""); setAssignees([]); setDueDate(""); setPriority("MEDIUM"); };
  const cancel = () => { reset(); setOpen(false); };

  // People in the meeting first — action items usually go to them.
  const ordered = useMemo(() => {
    const inMeeting = new Set([meeting.organizer.id, ...meeting.attendees.map((a) => a.id)]);
    return [...people.filter((p) => inMeeting.has(p.id)), ...people.filter((p) => !inMeeting.has(p.id))];
  }, [people, meeting]);

  const add = useMutation({
    mutationFn: () =>
      api.post(`/api/v1/loop/meetings/${meeting.id}/items`, {
        title: title.trim(), assigneeIds, dueDate: joinDue(dueDate, ""), priority,
      }),
    onSuccess: () => {
      toast.success("Action item saved");
      invalidate();
      reset();
      if (another.current) titleRef.current?.focus();
      else setOpen(false);
    },
    onError: (err) => toast.error(apiError(err, "Could not add the action item")),
  });

  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    another.current = submitter?.value === "another";
    if (!title.trim()) { toast.error("What needs to be done?"); return; }
    if (assigneeIds.length === 0) { toast.error("Pick who will do it"); return; }
    add.mutate();
  };

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="mt-2 inline-flex items-center gap-1.5 rounded-md border border-dashed border-gray-300 px-3 py-2 text-sm font-medium text-gray-600 hover:border-[#2C3E7C] hover:text-[#2C3E7C]"
      >
        <Plus size={15} /> {meeting.items.length ? "Add another action item" : "Add action item"}
      </button>
    );
  }

  return (
    <form onSubmit={submit} className="mt-2 space-y-2.5 rounded-lg border border-gray-200 bg-gray-50/60 p-3">
      <input ref={titleRef} autoFocus value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder="What needs to be done?" className={inputCls} />
      <PeoplePicker people={ordered} value={assigneeIds} onChange={setAssignees} placeholder="Who will do it?" />
      <div className="grid grid-cols-2 gap-2">
        <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className={inputCls} aria-label="Due date" />
        <select value={priority} onChange={(e) => setPriority(e.target.value as LoopPriority)} className={selectCls} style={selectStyle} aria-label="Priority">
          {(Object.keys(PRIORITY_META) as LoopPriority[]).reverse().map((p) => <option key={p} value={p}>{PRIORITY_META[p].label}</option>)}
        </select>
      </div>
      <p className="text-xs text-gray-500">
        Owned by {personName(meeting.organizer)} as the organiser. Assignees get it in My work with the usual reminders.
      </p>
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" onClick={cancel} className="rounded-md border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50">Cancel</button>
        <button
          type="submit"
          value="another"
          disabled={add.isPending}
          className="inline-flex items-center gap-1 rounded-md border border-[#2C3E7C] bg-white px-3 py-1.5 text-xs font-medium text-[#2C3E7C] hover:bg-[#2C3E7C]/5 disabled:opacity-60"
        >
          <Plus size={13} /> Save &amp; add another
        </button>
        <button type="submit" value="save" disabled={add.isPending} className="rounded-md px-3 py-1.5 text-xs font-medium text-white disabled:opacity-60" style={{ backgroundColor: BRAND }}>
          {add.isPending ? "Saving…" : "Save"}
        </button>
      </div>
    </form>
  );
}

// ─── schedule next ───────────────────────────────────────────────────────────

function NextMeetingDialog({
  meeting, onClose, onCreated,
}: {
  meeting: LoopMeetingDetail;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const invalidate = useInvalidateLoop();
  const s = splitInstant(meeting.startsAt);
  const e = meeting.endsAt ? splitInstant(meeting.endsAt) : null;
  const [date, setDate] = useState(addDays(s.date, 7));
  const [start, setStart] = useState(s.time);
  const [end, setEnd] = useState(e?.time ?? "");
  const [error, setError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: () =>
      api.post(`/api/v1/loop/meetings/${meeting.id}/next`, {
        startsAt: joinInstant(date, start),
        endsAt: end ? joinInstant(date, end) : null,
      }),
    onSuccess: (res) => { toast.success("Next meeting scheduled"); invalidate(); onCreated(res.data.data.id); },
    onError: (err) => setError(apiError(err, "Could not schedule it")),
  });

  return (
    <Portal>
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/40 sm:items-center sm:p-4" onMouseDown={onClose}>
      <form
        onMouseDown={(ev) => ev.stopPropagation()}
        onSubmit={(ev) => {
          ev.preventDefault();
          if (end && end <= start) { setError("The meeting must end after it starts"); return; }
          setError(null);
          create.mutate();
        }}
        className="w-full rounded-t-xl bg-white shadow-xl sm:max-w-md sm:rounded-xl"
      >
        <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3">
          <h2 className="flex items-center gap-2 text-base font-semibold text-gray-900"><CalendarClock size={17} /> Schedule next meeting</h2>
          <button type="button" onClick={onClose} className="rounded-md p-1.5 text-gray-400 hover:bg-gray-100" aria-label="Close"><X size={18} /></button>
        </div>
        <div className="space-y-3 px-4 py-4">
          <p className="text-sm text-gray-600">
            Same title, place and people. Anything still open from this meeting carries over into the next one.
          </p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div className="col-span-2 sm:col-span-1">
              <label className="mb-1 block text-sm font-medium text-gray-700">Date</label>
              <input type="date" value={date} onChange={(ev) => setDate(ev.target.value)} className={inputCls} />
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium text-gray-700">Starts</label>
              <input type="time" value={start} onChange={(ev) => setStart(ev.target.value)} className={inputCls} />
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium text-gray-700">Ends</label>
              <input type="time" value={end} onChange={(ev) => setEnd(ev.target.value)} className={inputCls} />
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5 text-xs">
            {[{ d: 7, l: "In a week" }, { d: 14, l: "In 2 weeks" }, { d: 28, l: "In 4 weeks" }].map((o) => (
              <button key={o.d} type="button" onClick={() => setDate(addDays(s.date, o.d))}
                className={`rounded-full border px-2.5 py-1 font-medium ${date === addDays(s.date, o.d) ? "border-[#2C3E7C] bg-[#2C3E7C]/10 text-[#2C3E7C]" : "border-gray-200 text-gray-600 hover:border-gray-300"}`}>
                {o.l}
              </button>
            ))}
          </div>
          {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        </div>
        <div className="flex justify-end gap-2 border-t border-gray-100 px-4 py-3">
          <button type="button" onClick={onClose} className="rounded-md border border-gray-200 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50">Cancel</button>
          <button type="submit" disabled={create.isPending} className="rounded-md px-4 py-2 text-sm font-medium text-white disabled:opacity-60" style={{ backgroundColor: BRAND }}>
            {create.isPending ? "Scheduling…" : "Schedule"}
          </button>
        </div>
      </form>
    </div>
    </Portal>
  );
}
