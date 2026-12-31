"use client";

import { MapPin, RotateCcw } from "lucide-react";
import type { LoopMeetingRow, MeetingWhen } from "./api";
import { AvatarStack, MEETING_STATUS_META, addDays, istDayKey, istTime, personName } from "./shared";

const IST = "Asia/Kolkata";

/** Upcoming: Today / Tomorrow / This week / Later. Past: one group per month, newest first. */
function groupKey(m: LoopMeetingRow, when: MeetingWhen, today: string): string {
  const day = istDayKey(m.startsAt);
  if (when === "past") {
    return new Date(m.startsAt).toLocaleDateString("en-IN", { timeZone: IST, month: "long", year: "numeric" });
  }
  if (day === today) return "Today";
  if (day === addDays(today, 1)) return "Tomorrow";
  if (day <= addDays(today, 7)) return "Next 7 days";
  return "Later";
}

export function MeetingList({
  meetings, when, myId, onOpen, emptyText,
}: {
  meetings: LoopMeetingRow[];
  when: MeetingWhen;
  myId?: string;
  onOpen: (id: string) => void;
  emptyText: string;
}) {
  if (meetings.length === 0) {
    return <div className="rounded-lg border border-dashed border-gray-200 bg-white py-12 text-center text-sm text-gray-500">{emptyText}</div>;
  }
  const today = istDayKey(new Date());
  const groups: { label: string; rows: LoopMeetingRow[] }[] = [];
  for (const m of meetings) {
    const label = groupKey(m, when, today);
    const g = groups.find((x) => x.label === label);
    if (g) g.rows.push(m);
    else groups.push({ label, rows: [m] });
  }

  return (
    <div className="space-y-3">
      {groups.map((g) => (
        <section key={g.label} className="overflow-hidden rounded-lg border border-gray-200 bg-white">
          <div className="flex items-center gap-2 border-b border-gray-100 px-4 py-2.5">
            <span className="text-sm font-semibold text-gray-800">{g.label}</span>
            <span className="rounded-full bg-gray-100 px-1.5 text-xs font-medium text-gray-600">{g.rows.length}</span>
          </div>
          {g.rows.map((m) => <Row key={m.id} meeting={m} myId={myId} onOpen={onOpen} />)}
        </section>
      ))}
    </div>
  );
}

function Row({ meeting: m, myId, onOpen }: { meeting: LoopMeetingRow; myId?: string; onOpen: (id: string) => void }) {
  const d = new Date(m.startsAt);
  const weekday = d.toLocaleDateString("en-IN", { timeZone: IST, weekday: "short" });
  const dayNum = d.toLocaleDateString("en-IN", { timeZone: IST, day: "numeric" });
  const month = d.toLocaleDateString("en-IN", { timeZone: IST, month: "short" });
  const cancelled = m.status === "CANCELLED";
  const people = [m.organizer, ...m.attendees];

  return (
    <button onClick={() => onOpen(m.id)} className="flex w-full items-start gap-3 border-b border-gray-50 px-3 py-3 text-left last:border-b-0 hover:bg-gray-50/70 active:bg-gray-100 sm:px-4">
      <div className={`flex w-12 shrink-0 flex-col items-center rounded-md py-1 ${cancelled ? "bg-gray-50 text-gray-400" : "bg-[#2C3E7C]/5 text-[#2C3E7C]"}`}>
        <span className="text-[10px] font-semibold uppercase">{weekday}</span>
        <span className="text-lg font-bold leading-tight">{dayNum}</span>
        <span className="text-[10px] font-medium uppercase">{month}</span>
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className={`text-sm font-medium ${cancelled ? "text-gray-400 line-through" : "text-gray-900"}`}>{m.title}</span>
          {m.status !== "SCHEDULED" && (
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${MEETING_STATUS_META[m.status].pill}`}>{MEETING_STATUS_META[m.status].label}</span>
          )}
          {m.seriesId && <RotateCcw size={12} className="text-gray-400" aria-label="Recurring" />}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-500">
          <span>{istTime(m.startsAt)}{m.endsAt ? ` – ${istTime(m.endsAt)}` : ""}</span>
          {m.location && (
            <span className="inline-flex min-w-0 max-w-[14rem] items-center gap-1 truncate">
              <MapPin size={11} className="shrink-0" /> <span className="truncate">{m.location}</span>
            </span>
          )}
          <span className="truncate">{m.organizer.id === myId ? "You're organising" : `by ${personName(m.organizer)}`}</span>
          {m.itemCount > 0 && (
            <span className={m.openItemCount ? "font-medium text-gray-700" : "text-emerald-700"}>
              {m.openItemCount ? `${m.openItemCount} of ${m.itemCount} action items open` : `${m.itemCount} action item${m.itemCount === 1 ? "" : "s"} done`}
            </span>
          )}
        </div>
      </div>

      <div className="mt-0.5 hidden shrink-0 sm:block">
        <AvatarStack people={people} size={24} max={4} />
      </div>
    </button>
  );
}
