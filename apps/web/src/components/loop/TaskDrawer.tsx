"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  AtSign, CalendarClock, CalendarDays, ChevronDown, CornerDownRight, History, Lock, MoreHorizontal, Paperclip,
  Pencil, Share2, Trash2, Upload, X,
} from "lucide-react";
import { api } from "@/lib/api";
import { FileLink } from "@/lib/files";
import { useAuthStore } from "@/store/auth";
import {
  apiError, useInvalidateLoop, useLoopPeople, useLoopTask,
  type LoopActivity, type LoopComment, type LoopPriority, type LoopStatus, type LoopTaskDetail, type Person,
} from "./api";
import {
  Avatar, BRAND, OPEN, PeoplePicker, Portal, PRIORITY_META, STATUS_META, ago, dueLabel, inputCls,
  isOverdue, joinDue, personName, selectCls, selectStyle, splitDue,
} from "./shared";

/**
 * One task, in a panel over the list. What the viewer may change comes from
 * the API (`can`): the owner edits everything, assignees move the status and
 * attach files, stakeholders and managers read and comment.
 */
export function TaskDrawer({ taskId, onClose }: { taskId: string; onClose: () => void }) {
  const { data: task, isLoading, error } = useLoopTask(taskId);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <Portal>
    <div className="fixed inset-0 z-[60] flex justify-end bg-black/30" onMouseDown={onClose}>
      <aside
        onMouseDown={(e) => e.stopPropagation()}
        className="flex h-full w-full flex-col bg-white shadow-2xl sm:max-w-2xl"
        aria-label="Task"
      >
        {isLoading && <div className="flex flex-1 items-center justify-center text-sm text-gray-400">Loading…</div>}
        {!isLoading && (error || !task) && (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
            <p className="text-sm font-medium text-gray-700">This task isn&apos;t available</p>
            <p className="text-sm text-gray-500">It may have been deleted, or you&apos;re not on it.</p>
            <button onClick={onClose} className="text-sm font-medium text-[#2C3E7C] hover:underline">Close</button>
          </div>
        )}
        {task && <TaskBody task={task} onClose={onClose} />}
      </aside>
    </div>
    </Portal>
  );
}

function TaskBody({ task, onClose }: { task: LoopTaskDetail; onClose: () => void }) {
  const invalidate = useInvalidateLoop();
  const [menu, setMenu] = useState(false);

  const patch = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.patch(`/api/v1/loop/tasks/${task.id}`, body),
    onSuccess: () => invalidate(),
    onError: (err) => toast.error(apiError(err, "Could not save")),
  });
  const remove = useMutation({
    mutationFn: () => api.delete(`/api/v1/loop/tasks/${task.id}`),
    onSuccess: () => { toast.success("Task deleted"); invalidate(); onClose(); },
    onError: (err) => toast.error(apiError(err, "Could not delete")),
  });

  const statuses: LoopStatus[] = task.can.edit ? [...OPEN, "DONE", "CANCELLED"] : [...OPEN, "DONE"];
  const overdue = isOverdue(task);

  return (
    <>
      {/* Header */}
      <div className="flex items-start gap-3 border-b border-gray-100 px-4 py-3 sm:px-6">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-gray-500">
            {task.isPrivate
              ? <span className="inline-flex items-center gap-1 rounded bg-gray-100 px-1.5 py-0.5 font-medium text-gray-600"><Lock size={11} /> Private to-do</span>
              : <span>Created by {personName(task.owner)} · {ago(task.createdAt)}</span>}
            {task.access === "VIEW" && <span className="rounded bg-gray-100 px-1.5 py-0.5 font-medium text-gray-600">View &amp; comment</span>}
            {task.meeting && (
              <Link
                href={`/dashboard/loop?tab=meetings&meeting=${task.meeting.id}`}
                className="inline-flex min-w-0 items-center gap-1 rounded bg-[#2C3E7C]/10 px-1.5 py-0.5 font-medium text-[#2C3E7C] hover:bg-[#2C3E7C]/20"
              >
                <CalendarDays size={11} className="shrink-0" /> <span className="truncate">From: {task.meeting.title}</span>
              </Link>
            )}
          </div>
        </div>
        {task.can.edit && (
          <div className="relative">
            <button onClick={() => setMenu((v) => !v)} className="rounded-md p-1.5 text-gray-500 hover:bg-gray-100" aria-label="More">
              <MoreHorizontal size={18} />
            </button>
            {menu && (
              <div className="absolute right-0 z-20 mt-1 w-52 rounded-md border border-gray-200 bg-white py-1 shadow-lg" onMouseLeave={() => setMenu(false)}>
                {task.isPrivate && (
                  <button
                    onClick={() => { setMenu(false); patch.mutate({ isPrivate: false }, { onSuccess: () => toast.success("Now a shared task — add people below") }); }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-50"
                  >
                    <Share2 size={15} /> Make it a shared task
                  </button>
                )}
                <button
                  onClick={() => { setMenu(false); if (confirm("Delete this task, its comments and files for everyone?")) remove.mutate(); }}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-red-600 hover:bg-red-50"
                >
                  <Trash2 size={15} /> Delete task
                </button>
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
          <TitleAndDetails task={task} onSave={(body) => patch.mutate(body)} />

          {/* Status */}
          <div className="flex flex-wrap gap-1.5">
            {statuses.map((s) => {
              const on = task.status === s;
              return (
                <button
                  key={s}
                  disabled={!task.can.changeStatus || patch.isPending}
                  onClick={() => !on && patch.mutate({ status: s })}
                  className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors disabled:cursor-default ${
                    on ? `${STATUS_META[s].pill} border-transparent ring-1 ring-current/20` : "border-gray-200 text-gray-500 hover:border-gray-300 hover:text-gray-700 disabled:hover:border-gray-200 disabled:hover:text-gray-500"
                  } ${!task.can.changeStatus && !on ? "opacity-50" : ""}`}
                >
                  {STATUS_META[s].label}
                </button>
              );
            })}
          </div>

          {/* Facts */}
          <dl className="grid grid-cols-1 gap-x-6 gap-y-4 rounded-lg border border-gray-100 bg-gray-50/60 p-4 sm:grid-cols-2">
            <Fact label="Due">
              {task.can.edit
                ? <DueEditor value={task.dueDate} onSave={(dueDate) => patch.mutate({ dueDate })} overdue={overdue} />
                : <span className={`text-sm ${overdue ? "font-medium text-red-600" : "text-gray-800"}`}>{dueLabel(task.dueDate)}{overdue && " · overdue"}</span>}
            </Fact>
            <Fact label="Priority">
              {task.can.edit ? (
                <select
                  value={task.priority}
                  onChange={(e) => patch.mutate({ priority: e.target.value as LoopPriority })}
                  className={`${selectCls} py-1.5`}
                  style={selectStyle}
                >
                  {(Object.keys(PRIORITY_META) as LoopPriority[]).reverse().map((p) => <option key={p} value={p}>{PRIORITY_META[p].label}</option>)}
                </select>
              ) : <span className="text-sm text-gray-800">{PRIORITY_META[task.priority].label}</span>}
            </Fact>
            {!task.isPrivate && (
              <>
                <Fact label="Owner"><PersonLine person={task.owner} /></Fact>
                <div className="sm:col-span-2">
                  <People task={task} />
                </div>
              </>
            )}
          </dl>

          <Attachments task={task} />
          <Comments task={task} />
          <ActivityLog items={task.activity} />
        </div>
      </div>
    </>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="mb-1 text-xs font-medium uppercase tracking-wide text-gray-400">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function PersonLine({ person }: { person: Person }) {
  return (
    <span className="flex items-center gap-2 text-sm text-gray-800">
      <Avatar person={person} size={24} /> <span className="truncate">{personName(person)}</span>
    </span>
  );
}

function TitleAndDetails({ task, onSave }: { task: LoopTaskDetail; onSave: (body: Record<string, unknown>) => void }) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(task.title);
  const [desc, setDesc] = useState(task.description ?? "");
  useEffect(() => { setTitle(task.title); setDesc(task.description ?? ""); }, [task.title, task.description]);

  if (editing) {
    return (
      <div className="space-y-2">
        <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} className={`${inputCls} text-base font-semibold`} autoFocus />
        <textarea value={desc} onChange={(e) => setDesc(e.target.value)} rows={5} placeholder="Details" className={inputCls} />
        <div className="flex justify-end gap-2">
          <button onClick={() => { setEditing(false); setTitle(task.title); setDesc(task.description ?? ""); }} className="rounded-md border border-gray-200 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50">Cancel</button>
          <button
            onClick={() => {
              if (!title.trim()) { toast.error("Title can't be empty"); return; }
              onSave({ title: title.trim(), description: desc.trim() || null });
              setEditing(false);
            }}
            className="rounded-md px-3 py-1.5 text-sm font-medium text-white"
            style={{ backgroundColor: BRAND }}
          >
            Save
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="group">
      <div className="flex items-start gap-2">
        <h2 className={`flex-1 text-lg font-semibold leading-snug text-gray-900 ${task.status === "CANCELLED" ? "line-through text-gray-400" : ""}`}>{task.title}</h2>
        {task.can.edit && (
          <button onClick={() => setEditing(true)} className="rounded-md p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600" aria-label="Edit title and details">
            <Pencil size={15} />
          </button>
        )}
      </div>
      {task.description
        ? <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-gray-700">{task.description}</p>
        : task.can.edit && <button onClick={() => setEditing(true)} className="mt-1 text-sm text-gray-400 hover:text-gray-600">Add details…</button>}
    </div>
  );
}

function DueEditor({ value, onSave, overdue }: { value: string | null; onSave: (v: string | null) => void; overdue: boolean }) {
  const initial = splitDue(value);
  const [date, setDate] = useState(initial.date);
  const [time, setTime] = useState(initial.time);
  useEffect(() => { const s = splitDue(value); setDate(s.date); setTime(s.time); }, [value]);
  const dirty = date !== initial.date || time !== initial.time;

  return (
    <div className="space-y-1.5">
      <div className="flex gap-1.5">
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={`${inputCls} py-1.5 ${overdue && !dirty ? "border-red-300 text-red-700" : ""}`} />
        <input type="time" value={time} disabled={!date} onChange={(e) => setTime(e.target.value)} className={`${inputCls} w-28 py-1.5 disabled:bg-gray-50`} />
      </div>
      {dirty ? (
        <div className="flex gap-2 text-xs">
          <button onClick={() => onSave(joinDue(date, time))} className="font-medium text-[#2C3E7C] hover:underline">Save due date</button>
          <button onClick={() => { setDate(initial.date); setTime(initial.time); }} className="text-gray-500 hover:underline">Undo</button>
        </div>
      ) : overdue ? <p className="text-xs font-medium text-red-600">Overdue</p> : null}
    </div>
  );
}

function People({ task }: { task: LoopTaskDetail }) {
  const invalidate = useInvalidateLoop();
  const [editing, setEditing] = useState(false);
  const { data: people = [] } = useLoopPeople(editing);
  const [assignees, setAssignees] = useState<string[]>([]);
  const [stakeholders, setStakeholders] = useState<string[]>([]);

  const start = () => {
    setAssignees(task.assignees.map((p) => p.id));
    setStakeholders(task.stakeholders.map((p) => p.id));
    setEditing(true);
  };
  const save = useMutation({
    mutationFn: () => api.put(`/api/v1/loop/tasks/${task.id}/members`, { assigneeIds: assignees, stakeholderIds: stakeholders }),
    onSuccess: () => { invalidate(); setEditing(false); toast.success("People updated"); },
    onError: (err) => toast.error(apiError(err, "Could not update people")),
  });

  if (editing) {
    return (
      <div className="space-y-3">
        <div>
          <p className="mb-1 text-xs font-medium uppercase tracking-wide text-gray-400">Assignees</p>
          <PeoplePicker people={people} value={assignees} onChange={(ids) => { setAssignees(ids); setStakeholders((s) => s.filter((x) => !ids.includes(x))); }} />
        </div>
        <div>
          <p className="mb-1 text-xs font-medium uppercase tracking-wide text-gray-400">Stakeholders</p>
          <PeoplePicker people={people} value={stakeholders} onChange={setStakeholders} exclude={[...assignees, task.ownerId]} />
        </div>
        <div className="flex justify-end gap-2">
          <button onClick={() => setEditing(false)} className="rounded-md border border-gray-200 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50">Cancel</button>
          <button
            onClick={() => assignees.length ? save.mutate() : toast.error("A task needs at least one assignee")}
            disabled={save.isPending}
            className="rounded-md px-3 py-1.5 text-sm font-medium text-white disabled:opacity-60"
            style={{ backgroundColor: BRAND }}
          >
            {save.isPending ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <div>
        <div className="mb-1 flex items-center gap-2">
          <p className="text-xs font-medium uppercase tracking-wide text-gray-400">Assignees</p>
          {task.can.edit && <button onClick={start} className="text-xs font-medium text-[#2C3E7C] hover:underline">Edit people</button>}
        </div>
        <div className="space-y-1.5">
          {task.assignees.map((p) => <PersonLine key={p.id} person={p} />)}
        </div>
      </div>
      <div>
        <p className="mb-1 text-xs font-medium uppercase tracking-wide text-gray-400">Stakeholders</p>
        {task.stakeholders.length
          ? <div className="space-y-1.5">{task.stakeholders.map((p) => <PersonLine key={p.id} person={p} />)}</div>
          : <p className="text-sm text-gray-400">None</p>}
      </div>
    </div>
  );
}

function Attachments({ task }: { task: LoopTaskDetail }) {
  const invalidate = useInvalidateLoop();
  const myId = useAuthStore((s) => s.user?.id);
  const input = useRef<HTMLInputElement>(null);
  const upload = useMutation({
    mutationFn: (file: File) => {
      const fd = new FormData();
      fd.append("file", file);
      return api.post(`/api/v1/loop/tasks/${task.id}/attachments`, fd, { headers: { "Content-Type": "multipart/form-data" } });
    },
    onSuccess: () => { invalidate(); toast.success("File attached"); },
    onError: (err) => toast.error(apiError(err, "Upload failed")),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/api/v1/loop/tasks/${task.id}/attachments/${id}`),
    onSuccess: () => invalidate(),
    onError: (err) => toast.error(apiError(err, "Could not remove the file")),
  });

  if (!task.attachments.length && !task.can.attach) return null;

  return (
    <section>
      <div className="mb-2 flex items-center justify-between">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold text-gray-800"><Paperclip size={15} /> Files</h3>
        {task.can.attach && (
          <>
            <button onClick={() => input.current?.click()} disabled={upload.isPending} className="inline-flex items-center gap-1 text-xs font-medium text-[#2C3E7C] hover:underline disabled:opacity-60">
              <Upload size={13} /> {upload.isPending ? "Uploading…" : "Attach file"}
            </button>
            <input
              ref={input}
              type="file"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (!f) return;
                if (f.size > 5 * 1024 * 1024) { toast.error("Files can be up to 5 MB"); return; }
                upload.mutate(f);
              }}
            />
          </>
        )}
      </div>
      {task.attachments.length === 0 ? (
        <p className="text-sm text-gray-400">No files yet.</p>
      ) : (
        <ul className="divide-y divide-gray-100 rounded-lg border border-gray-100">
          {task.attachments.map((a) => (
            <li key={a.id} className="flex items-center gap-3 px-3 py-2">
              <Paperclip size={14} className="shrink-0 text-gray-400" />
              <FileLink href={a.url} className="min-w-0 flex-1 truncate text-sm text-[#2C3E7C] hover:underline">{a.name}</FileLink>
              <span className="hidden shrink-0 text-xs text-gray-400 sm:inline">{a.uploadedBy ? personName(a.uploadedBy) : ""} · {ago(a.createdAt)}</span>
              {(task.can.edit || a.uploadedBy?.id === myId) && (
                <button onClick={() => confirm(`Remove ${a.name}?`) && remove.mutate(a.id)} className="shrink-0 rounded p-1 text-gray-400 hover:bg-red-50 hover:text-red-600" aria-label="Remove file">
                  <Trash2 size={14} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ─── comments ────────────────────────────────────────────────────────────────

function Comments({ task }: { task: LoopTaskDetail }) {
  const roots = task.comments.filter((c) => !c.parentId || !task.comments.some((p) => p.id === c.parentId));
  const repliesOf = (id: string) => task.comments.filter((c) => c.parentId === id);
  const onTask = useMemo(() => {
    const m = new Map<string, Person>([[task.owner.id, task.owner]]);
    [...task.assignees, ...task.stakeholders].forEach((p) => m.set(p.id, p));
    return [...m.values()];
  }, [task.owner, task.assignees, task.stakeholders]);

  return (
    <section>
      <h3 className="mb-3 text-sm font-semibold text-gray-800">
        {task.isPrivate ? "Notes" : "Discussion"} {task.comments.length > 0 && <span className="font-normal text-gray-400">({task.comments.length})</span>}
      </h3>
      <div className="space-y-4">
        {roots.map((c) => (
          <div key={c.id}>
            <CommentItem task={task} comment={c} mentionables={onTask} />
            {repliesOf(c.id).length > 0 && (
              <div className="ml-9 mt-3 space-y-3 border-l-2 border-gray-100 pl-3">
                {repliesOf(c.id).map((r) => <CommentItem key={r.id} task={task} comment={r} mentionables={onTask} isReply />)}
              </div>
            )}
          </div>
        ))}
        <CommentBox task={task} mentionables={onTask} />
      </div>
    </section>
  );
}

function CommentItem({ task, comment, mentionables, isReply }: { task: LoopTaskDetail; comment: LoopComment; mentionables: Person[]; isReply?: boolean }) {
  const invalidate = useInvalidateLoop();
  const [replying, setReplying] = useState(false);
  const [editing, setEditing] = useState(false);
  const [body, setBody] = useState(comment.body);
  const myId = useAuthStore((s) => s.user?.id);
  const mine = myId === comment.author.id;

  const edit = useMutation({
    mutationFn: () => api.patch(`/api/v1/loop/tasks/${task.id}/comments/${comment.id}`, { body: body.trim() }),
    onSuccess: () => { invalidate(); setEditing(false); },
    onError: (err) => toast.error(apiError(err, "Could not save")),
  });
  const remove = useMutation({
    mutationFn: () => api.delete(`/api/v1/loop/tasks/${task.id}/comments/${comment.id}`),
    onSuccess: () => invalidate(),
    onError: (err) => toast.error(apiError(err, "Could not delete")),
  });

  return (
    <div className="flex gap-2.5">
      <Avatar person={comment.author} size={isReply ? 24 : 28} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-sm font-medium text-gray-900">{personName(comment.author)}</span>
          <span className="text-xs text-gray-400">{ago(comment.createdAt)}{comment.editedAt && " · edited"}</span>
        </div>
        {editing ? (
          <div className="mt-1 space-y-1.5">
            <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={3} className={inputCls} />
            <div className="flex gap-2 text-xs">
              <button onClick={() => body.trim() && edit.mutate()} className="font-medium text-[#2C3E7C] hover:underline">Save</button>
              <button onClick={() => { setEditing(false); setBody(comment.body); }} className="text-gray-500 hover:underline">Cancel</button>
            </div>
          </div>
        ) : (
          <p className="mt-0.5 whitespace-pre-wrap break-words text-sm text-gray-700"><Highlighted body={comment.body} /></p>
        )}
        {!editing && (
          <div className="mt-1 flex gap-3 text-xs text-gray-500">
            {!isReply && <button onClick={() => setReplying((v) => !v)} className="hover:text-gray-800">Reply</button>}
            {mine && <button onClick={() => setEditing(true)} className="hover:text-gray-800">Edit</button>}
            {(mine || task.can.edit) && (
              <button onClick={() => confirm("Delete this comment and its replies?") && remove.mutate()} className="hover:text-red-600">Delete</button>
            )}
          </div>
        )}
        {replying && (
          <div className="mt-2">
            <CommentBox task={task} mentionables={mentionables} parentId={comment.id} onDone={() => setReplying(false)} compact />
          </div>
        )}
      </div>
    </div>
  );
}

/** Bold the @Name runs so mentions stand out. */
function Highlighted({ body }: { body: string }) {
  const parts = body.split(/(@[A-Z][\w.]*(?: [A-Z][\w.]*)?)/g);
  return <>{parts.map((p, i) => (p.startsWith("@") ? <span key={i} className="font-medium text-[#2C3E7C]">{p}</span> : p))}</>;
}

function CommentBox({
  task, mentionables, parentId, onDone, compact,
}: { task: LoopTaskDetail; mentionables: Person[]; parentId?: string; onDone?: () => void; compact?: boolean }) {
  const invalidate = useInvalidateLoop();
  const [body, setBody] = useState("");
  const [mentions, setMentions] = useState<Person[]>([]);
  const [picking, setPicking] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);

  const send = useMutation({
    mutationFn: () => {
      // Only mentions whose @Name is still in the text count.
      const mentionIds = mentions.filter((p) => body.includes(`@${personName(p)}`)).map((p) => p.id);
      return api.post(`/api/v1/loop/tasks/${task.id}/comments`, { body: body.trim(), parentId: parentId ?? null, mentionIds });
    },
    onSuccess: () => { setBody(""); setMentions([]); invalidate(); onDone?.(); },
    onError: (err) => toast.error(apiError(err, "Could not post the comment")),
  });

  const mention = (p: Person) => {
    const tag = `@${personName(p)} `;
    setBody((b) => (b && !b.endsWith(" ") ? `${b} ${tag}` : `${b}${tag}`));
    setMentions((m) => (m.some((x) => x.id === p.id) ? m : [...m, p]));
    setPicking(false);
    setTimeout(() => area.current?.focus(), 0);
  };

  return (
    <div className="rounded-lg border border-gray-200 focus-within:border-[#2C3E7C] focus-within:ring-1 focus-within:ring-[#2C3E7C]">
      <textarea
        ref={area}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && body.trim()) send.mutate(); }}
        rows={compact ? 2 : 3}
        placeholder={parentId ? "Write a reply…" : task.isPrivate ? "Add a note…" : "Add an update or ask a question…"}
        className="block w-full resize-none rounded-t-lg border-0 px-3 py-2 text-sm outline-none placeholder:text-gray-400"
      />
      <div className="relative flex items-center justify-between border-t border-gray-100 px-2 py-1.5">
        {!task.isPrivate ? (
          <button type="button" onClick={() => setPicking((v) => !v)} className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-xs text-gray-500 hover:bg-gray-100">
            <AtSign size={13} /> Mention
          </button>
        ) : <span />}
        {picking && (
          <div className="absolute bottom-full left-2 z-20 mb-1 w-64 rounded-md border border-gray-200 bg-white py-1 shadow-lg">
            <p className="px-3 py-1 text-[11px] text-gray-400">People on this task</p>
            {mentionables.map((p) => (
              <button key={p.id} type="button" onClick={() => mention(p)} className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-gray-50">
                <Avatar person={p} size={22} /> {personName(p)}
              </button>
            ))}
          </div>
        )}
        <button
          onClick={() => body.trim() && send.mutate()}
          disabled={!body.trim() || send.isPending}
          className="rounded-md px-3 py-1 text-xs font-medium text-white disabled:opacity-40"
          style={{ backgroundColor: BRAND }}
        >
          {send.isPending ? "Posting…" : parentId ? "Reply" : "Comment"}
        </button>
      </div>
    </div>
  );
}

// ─── history ─────────────────────────────────────────────────────────────────

function describe(a: LoopActivity): string {
  const d = a.data ?? {};
  switch (a.type) {
    case "CREATED": return "created the task";
    case "IMPORTED": return d.from === "PersonalTodo" ? "added this to-do (moved from My To-Do)" : "assigned this task (moved from Tasks)";
    case "STATUS": return `moved it from ${STATUS_META[d.from as LoopStatus]?.label ?? d.from} to ${STATUS_META[d.to as LoopStatus]?.label ?? d.to}`;
    case "PRIORITY": return `changed priority to ${PRIORITY_META[d.to as LoopPriority]?.label ?? d.to}`;
    case "DUE_DATE": return d.to ? `set the due date to ${dueLabel(d.to)}` : "removed the due date";
    case "TITLE": return `renamed it from “${d.from}”`;
    case "ASSIGNEE_ADDED": return `assigned ${d.name}`;
    case "ASSIGNEE_REMOVED": return `unassigned ${d.name}`;
    case "STAKEHOLDER_ADDED": return `added ${d.name} as a stakeholder`;
    case "STAKEHOLDER_REMOVED": return `removed ${d.name} as a stakeholder`;
    case "OWNER": return `handed ownership to ${d.name}`;
    case "ATTACHMENT": return `attached ${d.name}`;
    case "SHARED": return "turned this private to-do into a shared task";
    default: return a.type.toLowerCase().replace(/_/g, " ");
  }
}

function ActivityLog({ items }: { items: LoopActivity[] }) {
  const [open, setOpen] = useState(false);
  if (!items.length) return null;
  return (
    <section className="border-t border-gray-100 pt-3">
      <button onClick={() => setOpen((v) => !v)} className="flex w-full items-center gap-1.5 text-left text-sm font-medium text-gray-600 hover:text-gray-900">
        <History size={15} /> History <span className="font-normal text-gray-400">({items.length})</span>
        <ChevronDown size={15} className={`ml-auto transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <ol className="mt-3 space-y-2">
          {[...items].reverse().map((a) => (
            <li key={a.id} className="flex items-start gap-2 text-xs text-gray-600">
              {a.type === "DUE_DATE" ? <CalendarClock size={13} className="mt-0.5 shrink-0 text-gray-400" /> : <CornerDownRight size={13} className="mt-0.5 shrink-0 text-gray-300" />}
              <span>
                <span className="font-medium text-gray-800">{a.actor ? personName(a.actor) : "Someone"}</span> {describe(a)}
                <span className="text-gray-400"> · {ago(a.createdAt)}</span>
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

