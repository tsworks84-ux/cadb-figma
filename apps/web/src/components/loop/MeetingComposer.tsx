"use client";

import { useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { NotebookPen, X } from "lucide-react";
import { api } from "@/lib/api";
import { apiError, useInvalidateLoop, useLoopMe, useLoopPeople, type LoopMeetingDetail } from "./api";
import { Avatar, BRAND, PeoplePicker, Portal, inputCls, joinInstant, personName, splitInstant } from "./shared";

/** The next whole hour (IST), as date + time for the inputs. */
function nextHour(): { date: string; start: string; end: string } {
  const HOUR = 60 * 60 * 1000;
  const IST_OFFSET = 5.5 * HOUR;
  const d = new Date(Math.ceil((Date.now() + IST_OFFSET) / HOUR) * HOUR - IST_OFFSET);
  const start = splitInstant(d.toISOString());
  const end = splitInstant(new Date(d.getTime() + 60 * 60 * 1000).toISOString());
  return { date: start.date, start: start.time, end: end.date === start.date ? end.time : "" };
}

/**
 * New meeting, or (with `meeting`) the organiser editing one. Attendees see the
 * meeting and the action items they are on; note-takers can also write the
 * agenda, minutes and decisions and add action items.
 */
export function MeetingComposer({
  meeting, onClose, onSaved,
}: {
  meeting?: LoopMeetingDetail;
  onClose: () => void;
  onSaved?: (id: string) => void;
}) {
  const { data: me } = useLoopMe();
  const { data: people = [] } = useLoopPeople();
  const invalidate = useInvalidateLoop();
  const editing = !!meeting;

  const initial = useMemo(() => {
    if (!meeting) return { ...nextHour() };
    const s = splitInstant(meeting.startsAt);
    return { date: s.date, start: s.time, end: meeting.endsAt ? splitInstant(meeting.endsAt).time : "" };
  }, [meeting]);

  const [title, setTitle] = useState(meeting?.title ?? "");
  const [date, setDate] = useState(initial.date);
  const [start, setStart] = useState(initial.start);
  const [end, setEnd] = useState(initial.end);
  const [location, setLocation] = useState(meeting?.location ?? "");
  const [agenda, setAgenda] = useState(meeting?.agenda ?? "");
  const [attendeeIds, setAttendees] = useState<string[]>(meeting?.attendees.map((a) => a.id) ?? []);
  const [noteTakerIds, setNoteTakers] = useState<string[]>(meeting?.attendees.filter((a) => a.isNoteTaker).map((a) => a.id) ?? []);
  const [error, setError] = useState<string | null>(null);

  const organizerId = meeting?.organizerId ?? me?.id;
  const byId = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);

  const save = useMutation({
    mutationFn: async () => {
      const startsAt = joinInstant(date, start);
      const endsAt = end ? joinInstant(date, end) : null;
      if (!editing) {
        const res = await api.post("/api/v1/loop/meetings", {
          title: title.trim(), startsAt, endsAt, location: location.trim() || null, agenda: agenda.trim() || null,
          attendeeIds, noteTakerIds,
        });
        return res.data.data.id as string;
      }
      await api.patch(`/api/v1/loop/meetings/${meeting!.id}`, {
        title: title.trim(), startsAt, endsAt, location: location.trim() || null, agenda: agenda.trim() || null,
      });
      const before = meeting!.attendees.map((a) => `${a.id}:${a.isNoteTaker}`).sort().join();
      const after = attendeeIds.map((id) => `${id}:${noteTakerIds.includes(id)}`).sort().join();
      if (before !== after) {
        await api.put(`/api/v1/loop/meetings/${meeting!.id}/attendees`, { attendeeIds, noteTakerIds });
      }
      return meeting!.id;
    },
    onSuccess: (id) => {
      toast.success(editing ? "Meeting updated" : "Meeting scheduled");
      invalidate();
      if (onSaved) onSaved(id);
      else onClose();
    },
    onError: (err) => setError(apiError(err, "Could not save the meeting")),
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) { setError("Give the meeting a title"); return; }
    if (!date || !start) { setError("Pick a date and start time"); return; }
    if (end && end <= start) { setError("The meeting must end after it starts"); return; }
    setError(null);
    save.mutate();
  };

  const toggleNoteTaker = (id: string) =>
    setNoteTakers((v) => (v.includes(id) ? v.filter((x) => x !== id) : [...v, id]));

  return (
    <Portal>
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/40 sm:items-center sm:p-4" onMouseDown={onClose}>
      <form
        onSubmit={submit}
        onMouseDown={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full flex-col rounded-t-xl bg-white shadow-xl sm:max-w-xl sm:rounded-xl"
      >
        <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3 sm:px-5">
          <h2 className="text-base font-semibold text-gray-900">{editing ? "Edit meeting" : "New meeting"}</h2>
          <button type="button" onClick={onClose} className="rounded-md p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600" aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-5">
          <div>
            <label className="mb-1 block text-sm font-medium text-gray-700">Title</label>
            <input autoFocus={!editing} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder="e.g. Weekly academic review" className={inputCls} />
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div className="col-span-2 sm:col-span-1">
              <label className="mb-1 block text-sm font-medium text-gray-700">Date</label>
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputCls} />
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium text-gray-700">Starts</label>
              <input type="time" value={start} onChange={(e) => setStart(e.target.value)} className={inputCls} />
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium text-gray-700">Ends <span className="font-normal text-gray-400">(optional)</span></label>
              <input type="time" value={end} onChange={(e) => setEnd(e.target.value)} className={inputCls} />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-sm font-medium text-gray-700">Where <span className="font-normal text-gray-400">(optional)</span></label>
            <input value={location} onChange={(e) => setLocation(e.target.value)} maxLength={300} placeholder="Room, centre, or a Meet / Zoom link" className={inputCls} />
          </div>

          <div>
            <label className="mb-1 block text-sm font-medium text-gray-700">Attendees</label>
            <PeoplePicker
              people={people}
              value={attendeeIds}
              onChange={(ids) => { setAttendees(ids); setNoteTakers((n) => n.filter((x) => ids.includes(x))); }}
              exclude={organizerId ? [organizerId] : []}
              placeholder="Who's in the meeting? Search by name…"
            />
            <p className="mt-1 text-xs text-gray-500">
              Attendees see the meeting, its minutes and the action items they&apos;re on — not anyone else&apos;s.
            </p>
          </div>

          {attendeeIds.length > 0 && (
            <div>
              <label className="mb-1 block text-sm font-medium text-gray-700">
                Note-takers <span className="font-normal text-gray-400">(write minutes, add action items, see all items)</span>
              </label>
              <div className="flex flex-wrap gap-1.5">
                {attendeeIds.map((id) => {
                  const p = byId.get(id);
                  if (!p) return null;
                  const on = noteTakerIds.includes(id);
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => toggleNoteTaker(id)}
                      className={`inline-flex items-center gap-1.5 rounded-full border py-0.5 pl-0.5 pr-2.5 text-xs font-medium transition-colors ${
                        on ? "border-[#2C3E7C] bg-[#2C3E7C]/10 text-[#2C3E7C]" : "border-gray-200 text-gray-600 hover:border-gray-300"
                      }`}
                    >
                      <Avatar person={p} size={20} />
                      {personName(p)}
                      {on && <NotebookPen size={12} />}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div>
            <label className="mb-1 block text-sm font-medium text-gray-700">Agenda <span className="font-normal text-gray-400">(optional)</span></label>
            <textarea value={agenda} onChange={(e) => setAgenda(e.target.value)} rows={4} placeholder={"1. Last week's action items\n2. …"} className={inputCls} />
          </div>

          {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        </div>

        <div className="flex justify-end gap-2 border-t border-gray-100 px-4 py-3 sm:px-5">
          <button type="button" onClick={onClose} className="rounded-md border border-gray-200 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 active:bg-gray-100">
            Cancel
          </button>
          <button type="submit" disabled={save.isPending} className="rounded-md px-4 py-2 text-sm font-medium text-white disabled:opacity-60" style={{ backgroundColor: BRAND }}>
            {save.isPending ? "Saving…" : editing ? "Save changes" : "Schedule meeting"}
          </button>
        </div>
      </form>
    </div>
    </Portal>
  );
}
