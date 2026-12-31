"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

/** Client side of /api/v1/loop. Visibility is decided by the API; nothing here filters for safety. */

export type LoopStatus = "TODO" | "IN_PROGRESS" | "BLOCKED" | "DONE" | "CANCELLED";
export type LoopPriority = "LOW" | "MEDIUM" | "HIGH" | "URGENT";
export type LoopAccess = "MANAGE" | "WORK" | "VIEW";

export type Person = {
  id: string;
  firstName: string;
  lastName: string;
  employeeCode: string;
  photoUrl: string | null;
  designation?: string | null;
  department?: string | null;
};

export type LoopTaskRow = {
  id: string;
  title: string;
  status: LoopStatus;
  priority: LoopPriority;
  dueDate: string | null;
  isPrivate: boolean;
  category: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  owner: Person;
  assignees: Person[];
  stakeholders: Person[];
  commentCount: number;
  attachmentCount: number;
  /** The meeting this was raised in — only when the viewer is in that meeting. */
  meeting: MeetingRef | null;
};

export type MeetingRef = { id: string; title: string; startsAt: string };

export type LoopComment = {
  id: string;
  body: string;
  parentId: string | null;
  mentionIds: string[];
  createdAt: string;
  editedAt: string | null;
  author: Person;
};

export type LoopActivity = {
  id: string;
  type: string;
  data: Record<string, any> | null;
  createdAt: string;
  actor: Person | null;
};

export type LoopAttachment = {
  id: string;
  url: string;
  name: string;
  size: number | null;
  createdAt: string;
  uploadedBy: Person | null;
};

export type LoopTaskDetail = Omit<LoopTaskRow, "commentCount" | "attachmentCount"> & {
  description: string | null;
  reminderType: string;
  reminderAt: string | null;
  ownerId: string;
  comments: LoopComment[];
  activity: LoopActivity[];
  attachments: LoopAttachment[];
  meeting: MeetingRef | null;
  access: LoopAccess;
  can: { edit: boolean; changeStatus: boolean; attach: boolean; comment: boolean; delete: boolean };
};

// ─── meetings ────────────────────────────────────────────────────────────────

export type MeetingStatus = "SCHEDULED" | "HELD" | "CANCELLED";
export type MeetingAccess = "MANAGE" | "NOTES" | "VIEW";
export type Attendee = Person & { isNoteTaker: boolean };

export type LoopMeetingRow = {
  id: string;
  title: string;
  startsAt: string;
  endsAt: string | null;
  location: string | null;
  status: MeetingStatus;
  seriesId: string | null;
  organizer: Person;
  attendees: Attendee[];
  access: MeetingAccess;
  itemCount: number;
  openItemCount: number;
};

type SeriesSibling = { id: string; title: string; startsAt: string; status: MeetingStatus } | null;

export type LoopMeetingDetail = Omit<LoopMeetingRow, "itemCount" | "openItemCount"> & {
  organizerId: string;
  agenda: string | null;
  minutes: string | null;
  decisions: string | null;
  createdAt: string;
  updatedAt: string;
  can: { edit: boolean; writeNotes: boolean; addItems: boolean; delete: boolean };
  items: LoopTaskRow[];
  carryOver: LoopTaskRow[];
  previous: SeriesSibling;
  next: SeriesSibling;
};

export type MeetingWhen = "upcoming" | "past";

export type LoopMe = { id: string; isSuperAdmin: boolean; hasTeam: boolean; overdue: number; calendarConnected: boolean };

export type TeamRow = Person & {
  direct: boolean;
  open: number;
  overdue: number;
  blocked: number;
  doneThisWeek: number;
};

export type Scope = "mine" | "created" | "watching" | "team" | "all";
export type StatusFilter = "open" | "overdue" | "done" | "all";

export const loopKeys = {
  all: ["loop"] as const,
  me: ["loop", "me"] as const,
  list: (scope: Scope, status: StatusFilter, personId?: string | null, q?: string) =>
    ["loop", "tasks", scope, status, personId ?? "", q ?? ""] as const,
  task: (id: string) => ["loop", "task", id] as const,
  team: ["loop", "team"] as const,
  people: ["loop", "people"] as const,
  meetings: (when: MeetingWhen, everyone: boolean, q?: string) => ["loop", "meetings", when, everyone, q ?? ""] as const,
  meeting: (id: string) => ["loop", "meeting", id] as const,
};

export function useLoopMe() {
  return useQuery({
    queryKey: loopKeys.me,
    queryFn: () => api.get("/api/v1/loop/me").then((r) => r.data.data as LoopMe),
    staleTime: 60_000,
  });
}

export function useLoopTasks(scope: Scope, status: StatusFilter, personId?: string | null, q?: string, enabled = true) {
  return useQuery({
    queryKey: loopKeys.list(scope, status, personId, q),
    queryFn: () =>
      api.get("/api/v1/loop/tasks", { params: { scope, status, personId: personId || undefined, q: q || undefined } })
        .then((r) => r.data.data as LoopTaskRow[]),
    enabled,
    staleTime: 30_000,
  });
}

export function useLoopTask(id: string | null) {
  return useQuery({
    queryKey: loopKeys.task(id ?? ""),
    queryFn: () => api.get(`/api/v1/loop/tasks/${id}`).then((r) => r.data.data as LoopTaskDetail),
    enabled: !!id,
    retry: false,
  });
}

export function useLoopTeam(enabled: boolean) {
  return useQuery({
    queryKey: loopKeys.team,
    queryFn: () => api.get("/api/v1/loop/team").then((r) => r.data.data as TeamRow[]),
    enabled,
    staleTime: 30_000,
  });
}

export function useLoopMeetings(when: MeetingWhen, everyone: boolean, q?: string, enabled = true) {
  return useQuery({
    queryKey: loopKeys.meetings(when, everyone, q),
    queryFn: () =>
      api.get("/api/v1/loop/meetings", { params: { when, everyone: everyone ? "1" : undefined, q: q || undefined } })
        .then((r) => r.data.data as LoopMeetingRow[]),
    enabled,
    staleTime: 30_000,
  });
}

export function useLoopMeeting(id: string | null) {
  return useQuery({
    queryKey: loopKeys.meeting(id ?? ""),
    queryFn: () => api.get(`/api/v1/loop/meetings/${id}`).then((r) => r.data.data as LoopMeetingDetail),
    enabled: !!id,
    retry: false,
  });
}

/** Everyone on staff — the picker filters locally, the list is small. */
export function useLoopPeople(enabled = true) {
  return useQuery({
    queryKey: loopKeys.people,
    queryFn: () => api.get("/api/v1/loop/people").then((r) => r.data.data as Person[]),
    enabled,
    staleTime: 5 * 60_000,
  });
}

/**
 * Any change to a task can move it between lists, counts and badges, so every
 * Loop query is refreshed — plus My Team, whose cards count Loop tasks.
 */
export function useInvalidateLoop() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: loopKeys.all });
    qc.invalidateQueries({ queryKey: ["my-team"] });
  };
}

export function apiError(err: unknown, fallback = "Something went wrong"): string {
  const e = err as { response?: { data?: { error?: string } } };
  return e?.response?.data?.error ?? fallback;
}
