"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft, CheckCircle2, ChevronDown, ExternalLink, History, Lock, Play, RotateCcw, SkipForward,
  UserCog, Settings2, Info, Mail, Send, ClipboardList, Hourglass, Undo2, ShieldCheck, AlertTriangle, CalendarRange,
} from "lucide-react";
import { api } from "@/lib/api";
import {
  ExamsHeader, StatusChip, HealthChip, Select, Field, PersonPicker, fmtDay, fmtDateTime, relDays, personName,
  btnPrimary, btnSecondary, apiError, MODE_LABEL, OWNER_ROLE_LABEL, AccessDenied, Chip, inputCls,
  type Person, type StageStatus, type OwnerRole,
} from "@/components/exams/shared";
import { MarkDoneDialog, BypassDialog, ReassignDialog, Notice, useInvalidateExams } from "@/components/exams/StageDialogs";
import { BlueprintDialog, blueprintModeFor, type BlueprintStage } from "@/components/exams/Blueprint";
import { StepProgress, stepPercent, type Step } from "@/components/exams/StepProgress";
import { SignoffList, SignoffWaitingLine, SyllabusReviewDialog, type Signoff, type SyllabusInfo } from "@/components/exams/SyllabusSignoff";

type Stage = BlueprintStage & {
  id: string; sequenceNo: number; name: string; description: string | null;
  ownerRole: OwnerRole; scope: "EXAM" | "SUBJECT"; action: string | null; canBypass: boolean;
  paperNum: number; subjectSlot: number; subjectLabel: string | null;
  plannedDate: string; status: StageStatus; startedAt: string | null; completedAt: string | null;
  remarks: string | null; evidenceUrl: string | null; bypassReason: string | null; ownerOverridden: boolean;
  owner: Person | null; overdue: boolean; daysLate: number;
  blockedBy: { id: string; name: string; subjectLabel: string | null }[];
  events: { id: string; actorName: string; action: string; note: string | null; createdAt: string }[];
  approver: "SUBJECT_HEAD" | "CONTROLLER" | "BATCH_TEACHERS" | null; form: "BLUEPRINT" | null;
  syllabus: SyllabusInfo | null; signoffs: Signoff[] | null;
};

type ExamDetail = {
  id: string; name: string; academicYear: string; examDate: string; startTime: string; endTime: string;
  status: string; numPapers: number; numSubjects: number; mode: string | null;
  examTypeId: string | null; examType: { id: string; name: string } | null;
  controller: Person | null; executive: Person | null;
  resultsReleasedAt: string | null; studentsNotifiedAt: string | null;
  batches: { batch: { id: string; name: string } }[];
  subjects: { paperNum: number; subjectSlot: number; topics: string | null; subject: { id: string; name: string; head: Person | null } | null }[];
  subjectTeams: {
    paperNum: number; subjectSlot: number; setter: Person | null; reviewer: Person | null; approver: Person | null;
    evaluator: Person | null; evalStartDate: string | null; evalEndDate: string | null;
  }[];
  daysToExam: number;
  summary: { total: number; done: number; overdue: number; health: string } | null;
  steps: Step[];
  stages: Stage[];
  permissions: { canManage: boolean; isController: boolean; isSA: boolean; userId: string };
};

export default function ExamDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { data: exam, isLoading, error } = useQuery<ExamDetail>({
    queryKey: ["exam-detail", id],
    queryFn: () => api.get(`/api/v1/exams/${id}`).then((r) => r.data.data),
    staleTime: 15 * 1000,
    retry: false,
  });
  const [setupOpen, setSetupOpen] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);

  if (isLoading) return <div className="text-sm text-gray-400">Loading…</div>;
  if (error || !exam) {
    const status = (error as any)?.response?.status;
    return <AccessDenied message={status === 404 ? "This exam no longer exists." : "You can only open exams you're part of."} />;
  }

  const tracked = !!exam.examTypeId;
  const subjectLabel = (p: number, s: number) => {
    const row = exam.subjects.find((x) => x.paperNum === p && x.subjectSlot === s);
    const name = row?.subject?.name ?? `Subject ${s}`;
    return exam.numPapers > 1 ? `Paper ${p} · ${name}` : name;
  };

  return (
    <div className="space-y-6">
      <Link href="/dashboard/exams" className="inline-flex items-center gap-1 text-sm text-gray-500 hover:text-gray-800">
        <ArrowLeft className="h-4 w-4" /> Exam board
      </Link>

      <ExamsHeader
        title={exam.name}
        actions={exam.permissions.canManage && tracked ? (
          <button className={btnSecondary} onClick={() => setSetupOpen((o) => !o)}><Settings2 className="h-4 w-4" /> {setupOpen ? "Hide setup" : "Edit setup"}</button>
        ) : undefined}
      />

      {/* Facts */}
      <div className="rounded-2xl border border-gray-100 bg-white px-4 py-4 sm:px-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-sm">
        <Fact label="Exam date" value={`${fmtDay(exam.examDate)} (${relDays(exam.daysToExam)})`} sub={`${exam.startTime} – ${exam.endTime}`} />
        <Fact label="Batches" value={exam.batches.map((b) => b.batch.name).join(", ") || "—"} sub={exam.academicYear} />
        <Fact label="Type & mode" value={exam.examType?.name ?? "Not set up"} sub={exam.mode ? MODE_LABEL[exam.mode] : undefined} />
        <Fact label="Team" value={`CoE: ${personName(exam.controller)}`} sub={`Executive: ${personName(exam.executive)}`} />
        {tracked && exam.summary && (
          <div className="sm:col-span-2 lg:col-span-4 flex flex-wrap items-center gap-2 pt-2 border-t border-gray-50">
            <HealthChip health={exam.summary.health} />
            <span className="text-xs text-gray-500">{exam.summary.done}/{exam.summary.total} stages closed{exam.summary.overdue ? ` · ${exam.summary.overdue} overdue` : ""}</span>
            {exam.studentsNotifiedAt && <Chip className="bg-blue-50 text-blue-700"><Mail className="h-3 w-3 mr-1" />Notice sent {fmtDay(exam.studentsNotifiedAt)}</Chip>}
            {exam.resultsReleasedAt
              ? <Chip className="bg-emerald-50 text-emerald-700"><Send className="h-3 w-3 mr-1" />Results released {fmtDay(exam.resultsReleasedAt)}</Chip>
              : <Chip className="bg-gray-100 text-gray-600">Results hidden from students</Chip>}
          </div>
        )}
      </div>

      {flash && <Notice icon={Info} tone="green">{flash}</Notice>}

      {(!tracked || setupOpen) && (
        exam.permissions.canManage
          ? <SetupCard exam={exam} subjectLabel={subjectLabel} onSaved={(msg) => { setSetupOpen(false); setFlash(msg); }} />
          : <Notice icon={Info} tone="amber">Tracking hasn&apos;t been set up for this exam yet. The exam team will assign it a type and owners.</Notice>
      )}

      {tracked && <StageTimeline exam={exam} onFlash={setFlash} />}
    </div>
  );
}

function Fact({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-gray-500">{label}</p>
      <p className="font-medium text-gray-900 break-words">{value}</p>
      {sub && <p className="text-xs text-gray-500">{sub}</p>}
    </div>
  );
}

// ─── Setup ────────────────────────────────────────────────────────────────────

type TypeOpt = { id: string; name: string; isActive: boolean; academicYear: string; stages: { scope: string; ownerRole: string; approver: string | null }[] };
type TeamMember = { id: string; role: "CONTROLLER" | "EXECUTIVE" | "VIEWER"; employee: Person };

function SetupCard({ exam, subjectLabel, onSaved }: { exam: ExamDetail; subjectLabel: (p: number, s: number) => string; onSaved: (msg: string) => void }) {
  const invalidate = useInvalidateExams();
  const { data: types = [] } = useQuery<TypeOpt[]>({
    queryKey: ["exam-types", exam.academicYear],
    queryFn: () => api.get("/api/v1/exams/settings/types", { params: { academicYear: exam.academicYear } }).then((r) => r.data.data),
  });
  const { data: team = [] } = useQuery<TeamMember[]>({
    queryKey: ["exam-team"],
    queryFn: () => api.get("/api/v1/exams/settings/team").then((r) => r.data.data),
  });

  const [typeId, setTypeId] = useState(exam.examTypeId ?? "");
  const [mode, setMode] = useState(exam.mode ?? "PEN_PAPER");
  const [controller, setController] = useState<Person | null>(exam.controller);
  const [executive, setExecutive] = useState<Person | null>(exam.executive);
  const slots = exam.subjects.map((s) => ({ paperNum: s.paperNum, subjectSlot: s.subjectSlot }));
  const [teams, setTeams] = useState<Record<string, { setter: Person | null; reviewer: Person | null; approver: Person | null }>>(() =>
    Object.fromEntries(slots.map((s) => {
      const t = exam.subjectTeams.find((x) => x.paperNum === s.paperNum && x.subjectSlot === s.subjectSlot);
      return [`${s.paperNum}_${s.subjectSlot}`, { setter: t?.setter ?? null, reviewer: t?.reviewer ?? null, approver: t?.approver ?? null }];
    })));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [slotOpen, setSlotOpen] = useState<Record<string, boolean>>({});

  // Prefill from the standing team when there's exactly one of each.
  useEffect(() => {
    const ctrls = team.filter((m) => m.role === "CONTROLLER");
    const execs = team.filter((m) => m.role === "EXECUTIVE");
    if (!controller && ctrls.length === 1) setController(ctrls[0].employee);
    if (!executive && execs.length === 1) setExecutive(execs[0].employee);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [team]);

  const activeTypes = types.filter((t) => t.isActive || t.id === exam.examTypeId);
  const chosen = types.find((t) => t.id === typeId);
  const needsPaperTeam = !!chosen?.stages.some((s) => s.ownerRole === "PAPER_SETTER" || s.ownerRole === "REVIEWER");
  const needsHead = !!chosen?.stages.some((s) => s.approver === "SUBJECT_HEAD");
  const missingPaperTeam = needsPaperTeam && slots.some((s) => { const t = teams[`${s.paperNum}_${s.subjectSlot}`]; return !t?.setter || !t?.reviewer; });
  // The setter of a paper can never review it.
  const clashes = needsPaperTeam ? slots.filter((s) => {
    const t = teams[`${s.paperNum}_${s.subjectSlot}`];
    return t?.setter && t?.reviewer && t.setter.id === t.reviewer.id;
  }) : [];
  const subjectIdOf = (p: number, sl: number) => exam.subjects.find((x) => x.paperNum === p && x.subjectSlot === sl)?.subject?.id ?? null;

  const save = async () => {
    setSaving(true); setError(null);
    try {
      const r = await api.put(`/api/v1/exams/${exam.id}/setup`, {
        examTypeId: typeId, mode,
        controllerId: controller?.id ?? "", executiveId: executive?.id ?? "",
        subjectTeams: slots.map((s) => {
          const t = teams[`${s.paperNum}_${s.subjectSlot}`];
          return { ...s, setterId: t?.setter?.id ?? null, reviewerId: t?.reviewer?.id ?? null, approverId: t?.approver?.id ?? null };
        }),
      });
      invalidate();
      const d = r.data.data as { rescheduled: number; assigned: number };
      onSaved(exam.examTypeId
        ? `Setup saved.${d.assigned ? ` ${d.assigned} person(s) notified of new tasks.` : ""}`
        : `Tracking set up. ${d.assigned} person(s) were notified of their tasks. Marks stay hidden from students until results are released.`);
    } catch (e) {
      setError(apiError(e, "Could not save setup"));
    } finally { setSaving(false); }
  };

  return (
    <div className="rounded-2xl border border-gray-100 bg-white px-4 py-4 sm:px-6 sm:py-5 space-y-5">
      <div>
        <h2 className="text-base font-semibold text-gray-900">{exam.examTypeId ? "Exam setup" : "Set up tracking"}</h2>
        <p className="text-xs text-gray-500 mt-0.5">
          Pick the exam type; its stages and deadlines are created from the type&apos;s timings, counted from the exam date.
          Each stage goes to the person in the matching role below.
        </p>
      </div>

      {types.length === 0 && (
        <Notice icon={Info} tone="amber">No exam types exist for {exam.academicYear} yet. A Super Admin adds them under Examinations → Settings.</Notice>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Field label="Exam type">
          <Select value={typeId} onChange={(e) => setTypeId(e.target.value)}>
            <option value="">Select…</option>
            {activeTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </Select>
        </Field>
        <Field label="Mode" hint={MODE_HINT[mode] ?? MODE_HINT.PEN_PAPER}>
          <Select value={mode} onChange={(e) => setMode(e.target.value)}>
            <option value="PEN_PAPER">{MODE_LABEL.PEN_PAPER}</option>
            <option value="ONLINE">{MODE_LABEL.ONLINE}</option>
            <option value="HYBRID">{MODE_LABEL.HYBRID}</option>
          </Select>
        </Field>
        <Field label={OWNER_ROLE_LABEL.CONTROLLER}><PersonPicker value={controller} onChange={setController} /></Field>
        <Field label={OWNER_ROLE_LABEL.EXECUTIVE}><PersonPicker value={executive} onChange={setExecutive} /></Field>
      </div>

      {needsPaperTeam && (
        <div className="space-y-2">
          <p className="text-xs font-semibold text-gray-600">Paper setters and reviewers{needsHead ? ", blueprint approvers" : ""}</p>
          <p className="text-[11px] text-gray-400 -mt-1">
            Teachers of each subject are listed first, then other staff. The reviewer must be a different person from the setter.
            {needsHead ? " Leave the approver blank to use the subject head from Exam Settings." : ""}
          </p>
          {clashes.length > 0 && (
            <Notice icon={AlertTriangle} tone="red">
              <b>Setter and reviewer can&apos;t be the same person.</b> Pick a different reviewer for{" "}
              {clashes.map((c) => subjectLabel(c.paperNum, c.subjectSlot)).join(", ")}.
            </Notice>
          )}
          <div className="space-y-2">
            {slots.map((s) => {
              const key = `${s.paperNum}_${s.subjectSlot}`;
              const t = teams[key] ?? { setter: null, reviewer: null, approver: null };
              const head = exam.subjects.find((x) => x.paperNum === s.paperNum && x.subjectSlot === s.subjectSlot)?.subject?.head ?? null;
              const same = t.setter && t.reviewer && t.setter.id === t.reviewer.id;
              return (
                <div key={key} className="rounded-xl border border-gray-100">
                  {(() => {
                    const missing = !t.setter || !t.reviewer;
                    const expanded = slotOpen[key] ?? (missing || !!same);
                    const approverText = t.approver ? personName(t.approver) : head ? `${personName(head)} (head)` : "Controller";
                    return (
                      <button type="button" aria-expanded={expanded} onClick={() => setSlotOpen((o) => ({ ...o, [key]: !expanded }))}
                        className="w-full flex items-center gap-2 px-3 py-2.5 text-left hover:bg-gray-50 active:bg-gray-100 rounded-xl">
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium text-gray-800">{subjectLabel(s.paperNum, s.subjectSlot)}</p>
                          {!expanded && (
                            <p className={`text-xs truncate ${missing ? "text-amber-700" : "text-gray-500"}`}>
                              Setter: {t.setter ? personName(t.setter) : "—"} · Reviewer: {t.reviewer ? personName(t.reviewer) : "—"}
                              {needsHead ? ` · Approver: ${approverText}` : ""}
                            </p>
                          )}
                        </div>
                        <ChevronDown className={`h-4 w-4 text-gray-400 shrink-0 transition-transform ${expanded ? "rotate-180" : ""}`} />
                      </button>
                    );
                  })()}
                  {(slotOpen[key] ?? (!t.setter || !t.reviewer || !!same)) && <div className="px-3 pb-3">
                  <div className={`grid grid-cols-1 sm:grid-cols-2 ${needsHead ? "lg:grid-cols-3" : ""} gap-3`}>
                    <Field label="Setter">
                      <PersonPicker value={t.setter} subjectId={subjectIdOf(s.paperNum, s.subjectSlot)}
                        blocked={{ id: t.reviewer?.id, reason: "Already the reviewer of this paper" }}
                        onChange={(p) => setTeams((x) => ({ ...x, [key]: { ...t, setter: p } }))} />
                    </Field>
                    <Field label="Reviewer">
                      <PersonPicker value={t.reviewer} subjectId={subjectIdOf(s.paperNum, s.subjectSlot)}
                        blocked={{ id: t.setter?.id, reason: "Already the setter of this paper" }}
                        onChange={(p) => setTeams((x) => ({ ...x, [key]: { ...t, reviewer: p } }))} />
                    </Field>
                    {needsHead && (
                      <Field label="Approver" hint={t.approver ? undefined : head ? `Subject head: ${personName(head)}` : "No subject head set: falls to the Controller"}>
                        <PersonPicker value={t.approver} onChange={(p) => setTeams((x) => ({ ...x, [key]: { ...t, approver: p } }))} />
                      </Field>
                    )}
                  </div>
                  {same && <p className="flex items-center gap-1 text-xs font-semibold text-red-600 mt-1"><AlertTriangle className="h-3.5 w-3.5" /> Setter and reviewer can&apos;t be the same person.</p>}
                  </div>}
                </div>
              );
            })}
          </div>
          {missingPaperTeam && <p className="text-xs text-amber-700">Some papers have no setter or reviewer yet. Their stages will show as unassigned until you add them.</p>}
        </div>
      )}

      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="flex justify-end">
        <button className={btnPrimary} onClick={save} disabled={saving || !typeId || !controller || !executive || clashes.length > 0}
          title={clashes.length ? "Setter and reviewer can't be the same person" : undefined}>
          {saving ? "Saving…" : exam.examTypeId ? "Save setup" : "Set up tracking"}
        </button>
      </div>
    </div>
  );
}

// ─── Stages ───────────────────────────────────────────────────────────────────

function StageTimeline({ exam, onFlash }: { exam: ExamDetail; onFlash: (m: string) => void }) {
  const groups = useMemo(() => {
    const m = new Map<number, Stage[]>();
    for (const s of exam.stages) m.set(s.sequenceNo, [...(m.get(s.sequenceNo) ?? []), s]);
    return [...m.entries()].sort((a, b) => a[0] - b[0]);
  }, [exam.stages]);
  // Only the step being worked on opens by default (plus any waiting for an approval);
  // finished and later steps fold to one line. A click overrides either way.
  const [toggled, setToggled] = useState<Record<number, boolean>>({});
  const isClosed = (list: Stage[]) => list.every((s) => s.status === "DONE" || s.status === "BYPASSED");
  const currentSeq = groups.find(([, list]) => !isClosed(list))?.[0];
  const isOpen = (seq: number, list: Stage[]) =>
    toggled[seq] ?? (seq === currentSeq || list.some((s) => s.status === "PENDING_APPROVAL"));
  const allOpen = groups.every(([seq, list]) => isOpen(seq, list));
  const closedCount = groups.filter(([, list]) => isClosed(list)).length;
  const current = groups.find(([, list]) => !isClosed(list));

  return (
    <div className="rounded-2xl border border-gray-100 bg-white">
      <div className="px-4 pt-4 pb-4 sm:px-6 border-b border-gray-100 space-y-4">
        <div className="flex items-start gap-3">
          <div className="flex-1 min-w-0">
            <h2 className="text-base font-semibold text-gray-900">Progress</h2>
            <p className="text-xs text-gray-500">
              {closedCount} of {groups.length} steps finished{current ? <> · now on <span className="font-medium text-gray-700">{current[1][0].name}</span></> : ""}
            </p>
          </div>
          <p className="text-3xl font-semibold text-gray-900 leading-none tabular-nums">{stepPercent(exam.steps)}<span className="text-base text-gray-400">%</span></p>
        </div>
        <StepProgress steps={exam.steps} size="tall" onSelect={(seq) => {
          setToggled((t) => ({ ...t, [seq]: true }));
          requestAnimationFrame(() => document.getElementById(`step-${seq}`)?.scrollIntoView({ behavior: "smooth", block: "start" }));
        }} />
        <div className="flex items-center justify-between gap-3 pt-1">
          <p className="text-xs text-gray-500">Tap a block to jump to that step. Each step unlocks once the steps before it are done.</p>
          <button className="text-xs font-semibold text-[#2C3E7C] hover:underline whitespace-nowrap"
            onClick={() => setToggled(Object.fromEntries(groups.map(([seq]) => [seq, !allOpen])))}>
            {allOpen ? "Collapse all" : "Expand all"}
          </button>
        </div>
      </div>
      <ol className="divide-y divide-gray-50">
        {groups.map(([seq, stages], idx) => {
          const first = stages[0];
          const allClosed = stages.every((s) => s.status === "DONE" || s.status === "BYPASSED");
          const anyLate = stages.some((s) => s.overdue);
          const expanded = isOpen(seq, stages);
          const counts = stages.length > 1 ? `${stages.filter((s) => s.status === "DONE" || s.status === "BYPASSED").length}/${stages.length} subjects done` : null;
          const lastClosed = allClosed ? stages.map((s) => s.completedAt).filter(Boolean).sort().pop() : null;
          const pendingCount = stages.filter((s) => s.status === "PENDING_APPROVAL").length;
          return (
            <li key={seq} id={`step-${seq}`} className="px-4 py-3 sm:px-6 scroll-mt-20">
              <button type="button" aria-expanded={expanded}
                onClick={() => setToggled((t) => ({ ...t, [seq]: !expanded }))}
                className="w-full flex items-center gap-3 text-left -mx-2 px-2 py-1 rounded-lg hover:bg-gray-50 active:bg-gray-100">
                <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                  allClosed ? "bg-emerald-100 text-emerald-700" : anyLate ? "bg-red-100 text-red-700" : "bg-gray-100 text-gray-600"}`}>
                  {allClosed ? <CheckCircle2 className="h-4 w-4" /> : idx + 1}
                </span>
                <div className="flex-1 min-w-0">
                  <p className={`text-sm font-semibold ${allClosed ? "text-gray-600" : "text-gray-900"}`}>{first.name}</p>
                  {!expanded && (
                    <p className="text-xs text-gray-500 truncate">
                      {allClosed
                        ? `Done${lastClosed ? ` ${fmtDay(lastClosed)}` : ""}`
                        : [counts, pendingCount ? `${pendingCount} awaiting approval` : null, anyLate ? "overdue" : `due ${fmtDay(first.plannedDate)}`].filter(Boolean).join(" · ").replace(/^./, (c) => c.toUpperCase())}
                    </p>
                  )}
                </div>
                <ChevronDown className={`h-4 w-4 text-gray-400 shrink-0 transition-transform ${expanded ? "rotate-180" : ""}`} />
              </button>
              {expanded && <div className="flex items-start gap-3 mt-2">
                <span className="w-7 shrink-0" aria-hidden />
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs text-gray-400">{OWNER_ROLE_LABEL[first.ownerRole]}</span>
                    {first.action === "NOTIFY_STUDENTS" && <Chip className="bg-blue-50 text-blue-700">Student email optional</Chip>}
                    {first.action === "RELEASE_RESULTS" && <Chip className="bg-emerald-50 text-emerald-700">Releases results</Chip>}
                    {first.canBypass && <Chip className="bg-gray-100 text-gray-500">Can bypass</Chip>}
                    {first.approver && <Chip className="bg-violet-50 text-violet-700"><ShieldCheck className="h-3 w-3 mr-1" />{APPROVER_CHIP[first.approver]}</Chip>}
                  </div>
                  {first.description && <p className="text-xs text-gray-500 mt-0.5">{first.description}</p>}
                  {first.ownerRole === "EVALUATOR" && <EvaluatorsPanel exam={exam} onFlash={onFlash} />}
                  <div className="mt-2 space-y-2">
                    {stages.map((s) => <StageRow key={s.id} stage={s} exam={exam} onFlash={onFlash} />)}
                  </div>
                </div>
              </div>}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function StageRow({ stage: s, exam, onFlash }: { stage: Stage; exam: ExamDetail; onFlash: (m: string) => void }) {
  const invalidate = useInvalidateExams();
  const [dialog, setDialog] = useState<"done" | "bypass" | "reassign" | "blueprint" | "syllabus" | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const { canManage, isController, isSA, userId } = exam.permissions;
  const isOwner = s.owner?.id === userId;
  const canAct = isOwner || canManage;
  const closed = s.status === "DONE" || s.status === "BYPASSED";
  const blocked = s.blockedBy.length > 0;
  const releaseNeedsController = s.action === "RELEASE_RESULTS" && !isController;
  const pending = s.status === "PENDING_APPROVAL";
  const isBlueprint = s.form === "BLUEPRINT";
  const isSignoff = s.approver === "BATCH_TEACHERS";
  const mySignoff = s.signoffs?.find((r) => r.employee.id === userId) ?? null;
  const bpMode = blueprintModeFor(s, userId, canManage, isSA);
  const iApprove = pending && (isSignoff ? mySignoff?.status === "PENDING" : bpMode === "review");

  const patch = async (status: string, okMsg?: string) => {
    setBusy(true); setErr(null);
    try {
      const r = await api.patch(`/api/v1/exams/stages/${s.id}`, { status });
      invalidate();
      if (r.data.message || okMsg) onFlash(r.data.message ?? okMsg);
    } catch (e) { setErr(apiError(e)); } finally { setBusy(false); }
  };

  const post = async (action: "submit" | "approve" | "send-back", body: object) => {
    setBusy(true); setErr(null);
    try {
      const r = await api.post(`/api/v1/exams/stages/${s.id}/${action}`, body);
      invalidate();
      if (r.data.message) onFlash(r.data.message);
    } catch (e) { setErr(apiError(e)); } finally { setBusy(false); }
  };

  return (
    <div className={`rounded-xl border px-3 py-2.5 ${s.overdue ? "border-red-200 bg-red-50/40" : "border-gray-100"}`}>
      <div className="flex flex-col md:flex-row md:items-center gap-2">
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {s.subjectLabel && <span className="text-sm font-medium text-gray-800">{s.subjectLabel}</span>}
            <StatusChip status={s.status} overdue={s.overdue} />
            {s.ownerOverridden && <span className="text-[11px] text-gray-400">reassigned</span>}
          </div>
          <p className="text-xs text-gray-600 mt-0.5">
            <span className={s.owner ? "" : "text-amber-700 font-semibold"}>{personName(s.owner)}</span>
            {" · "}
            {closed
              ? <>closed {s.completedAt ? fmtDay(s.completedAt) : ""}{s.daysLate > 0 ? <span className="text-red-600"> ({s.daysLate}d late)</span> : null}</>
              : <span className={s.overdue ? "text-red-600 font-semibold" : ""}>due {fmtDay(s.plannedDate)}{s.overdue ? ` · ${s.daysLate}d late` : ""}</span>}
          </p>
          {s.ownerRole === "EVALUATOR" && (() => {
            const t = exam.subjectTeams.find((x) => x.paperNum === s.paperNum && x.subjectSlot === s.subjectSlot);
            return t?.evalStartDate || t?.evalEndDate ? (
              <p className="flex items-center gap-1 text-xs text-gray-500 mt-0.5">
                <CalendarRange className="h-3 w-3 shrink-0" /> Evaluation {t.evalStartDate ? fmtDay(t.evalStartDate) : "…"} – {t.evalEndDate ? fmtDay(t.evalEndDate) : "…"}
              </p>
            ) : null;
          })()}
          {pending && !isSignoff && (
            <p className="flex items-center gap-1 text-xs text-amber-800 mt-0.5">
              <Hourglass className="h-3 w-3 shrink-0" /> Awaiting approval from <b>{personName(s.approverPerson)}</b>
            </p>
          )}
          {pending && isSignoff && <SignoffWaitingLine signoffs={s.signoffs} />}
          {isSignoff && !closed && s.syllabus?.changedSinceSent && (
            <p className="text-xs text-amber-700 mt-0.5">The chapters changed since they were sent: every teacher signs again.</p>
          )}
          {isSignoff && !closed && !pending && (s.syllabus?.chapters.length ?? 0) === 0 && (
            <p className="text-xs text-amber-700 mt-0.5">No chapters on the exam for this subject yet. Add them on the assessment first.</p>
          )}
          {s.lastFeedback && (
            <p className="text-xs text-amber-700 mt-0.5">
              {s.lastFeedback.action === "SENT_BACK" ? `Sent back by ${s.lastFeedback.actorName}` : "Reopened"}{s.lastFeedback.note ? `: ${s.lastFeedback.note}` : ""}
            </p>
          )}
          {s.bypassReason && <p className="text-xs text-amber-700 mt-0.5">Bypassed: {s.bypassReason}</p>}
          {s.remarks && <p className="text-xs text-gray-500 mt-0.5">“{s.remarks}”</p>}
          {s.evidenceUrl && (
            <a href={s.evidenceUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-[#2C3E7C] hover:underline mt-0.5">
              <ExternalLink className="h-3 w-3" /> Evidence
            </a>
          )}
          {blocked && !closed && (
            <p className="flex items-start gap-1 text-[11px] text-gray-500 mt-0.5">
              <Lock className="h-3 w-3 shrink-0 mt-px" /> Waiting on {s.blockedBy.length} earlier step{s.blockedBy.length === 1 ? "" : "s"}
            </p>
          )}
          {isSignoff && <SignoffList stage={s} canBypass={isController} defaultOpen={pending} />}
          {err && <p className="text-xs text-red-600 mt-1">{err}</p>}
        </div>

        <div className="flex flex-wrap gap-1.5 shrink-0">
          {!closed && canAct && s.status === "NOT_STARTED" && (
            <IconBtn icon={Play} label="Start" onClick={() => patch("IN_PROGRESS")} disabled={busy} />
          )}
          {isBlueprint && iApprove && <IconBtn icon={ShieldCheck} label="Review" primary onClick={() => setDialog("blueprint")} />}
          {isBlueprint && !closed && !pending && canAct && (
            <IconBtn icon={ClipboardList} label="Blueprint" primary onClick={() => setDialog("blueprint")}
              disabled={busy} title={blocked ? "You can fill it in now; it can be submitted once earlier steps are done" : undefined} />
          )}
          {isBlueprint && (closed || (pending && !iApprove)) && (s.formData || closed) && (
            <IconBtn icon={ClipboardList} label="View blueprint" onClick={() => setDialog("blueprint")} />
          )}
          {isSignoff && iApprove && <IconBtn icon={ShieldCheck} label="Review syllabus" primary onClick={() => setDialog("syllabus")} />}
          {!isBlueprint && s.approver && !closed && !pending && canAct && (
            <IconBtn icon={Send} label={isSignoff ? "Send to teachers" : "Submit for approval"} primary disabled={busy || blocked}
              title={blocked ? "Earlier steps must be finished first" : undefined}
              onClick={() => post("submit", {})} />
          )}
          {!isBlueprint && !isSignoff && iApprove && <>
            <IconBtn icon={CheckCircle2} label="Approve" primary disabled={busy} onClick={() => post("approve", {})} />
            <IconBtn icon={Undo2} label="Send back" disabled={busy} onClick={() => {
              const comment = prompt("What needs changing?");
              if (comment && comment.trim().length >= 5) post("send-back", { comment });
              else if (comment !== null) setErr("Say what needs changing (at least 5 characters).");
            }} />
          </>}
          {pending && (isOwner || canManage) && (
            <IconBtn icon={Undo2} label="Withdraw" disabled={busy}
              onClick={() => { if (confirm("Withdraw this submission to make changes? You'll need to submit it again.")) patch("IN_PROGRESS", "Withdrawn. Make your changes and submit again."); }} />
          )}
          {!closed && !pending && canAct && !s.approver && (
            <IconBtn
              icon={CheckCircle2} label="Done" primary
              onClick={() => setDialog("done")}
              disabled={busy || blocked || releaseNeedsController}
              title={blocked ? "Earlier steps must be finished first" : releaseNeedsController ? "Only the Controller can release results" : undefined}
            />
          )}
          {!closed && !pending && canManage && <IconBtn icon={UserCog} label="Reassign" onClick={() => setDialog("reassign")} />}
          {!closed && isController && s.canBypass && !s.action && <IconBtn icon={SkipForward} label="Bypass" onClick={() => setDialog("bypass")} />}
          {closed && isController && (
            <IconBtn
              icon={RotateCcw} label="Reopen" disabled={busy}
              onClick={() => {
                const warn = s.action === "RELEASE_RESULTS" ? " Results will be hidden from students again." : "";
                if (confirm(`Reopen "${s.name}"?${warn}`)) patch("IN_PROGRESS", "Stage reopened.");
              }}
            />
          )}
          {s.events.length > 0 && <IconBtn icon={History} label="History" onClick={() => setHistoryOpen((o) => !o)} trailing={<ChevronDown className={`h-3 w-3 transition-transform ${historyOpen ? "rotate-180" : ""}`} />} />}
        </div>
      </div>

      {historyOpen && (
        <ul className="mt-2 border-t border-gray-100 pt-2 space-y-1">
          {s.events.map((e) => (
            <li key={e.id} className="text-[11px] text-gray-500">
              <span className="text-gray-400">{fmtDateTime(e.createdAt)}</span> · <span className="font-medium text-gray-700">{e.actorName}</span> · {EVENT_LABEL[e.action] ?? e.action}
              {e.note ? <span className="text-gray-500"> — {e.note}</span> : null}
            </li>
          ))}
        </ul>
      )}

      {dialog === "done" && (
        <MarkDoneDialog stage={s} onClose={() => setDialog(null)} onDone={(msg) => { setDialog(null); onFlash(msg ?? `"${s.name}" marked done.`); }} />
      )}
      {dialog === "blueprint" && (
        <BlueprintDialog stage={s} mode={bpMode} onClose={() => setDialog(null)} onDone={(msg) => { setDialog(null); onFlash(msg); }} />
      )}
      {dialog === "syllabus" && (
        <SyllabusReviewDialog stage={s} batchNames={mySignoff?.batchNames} onClose={() => setDialog(null)} onDone={(msg) => { setDialog(null); onFlash(msg); }} />
      )}
      {dialog === "bypass" && <BypassDialog stage={s} onClose={() => setDialog(null)} />}
      {dialog === "reassign" && (() => {
        // Per-subject stages are offered to that subject's faculty; a paper's setter can't take its review, and vice versa.
        const slotSubject = s.scope === "SUBJECT" ? exam.subjects.find((x) => x.paperNum === s.paperNum && x.subjectSlot === s.subjectSlot)?.subject?.id ?? null : null;
        const counterpartRole = s.ownerRole === "REVIEWER" ? "PAPER_SETTER" : s.ownerRole === "PAPER_SETTER" ? "REVIEWER" : null;
        const team = exam.subjectTeams.find((x) => x.paperNum === s.paperNum && x.subjectSlot === s.subjectSlot);
        const counterpart = counterpartRole
          ? exam.stages.find((x) => x.ownerRole === counterpartRole && x.paperNum === s.paperNum && x.subjectSlot === s.subjectSlot && x.owner)?.owner
            ?? (counterpartRole === "PAPER_SETTER" ? team?.setter : team?.reviewer) ?? null
          : null;
        return (
          <ReassignDialog stage={s} current={s.owner} onClose={() => setDialog(null)} subjectId={slotSubject}
            blocked={counterpart ? { id: counterpart.id, reason: counterpartRole === "PAPER_SETTER" ? "Sets this paper, so can't review it" : "Reviews this paper, so can't set it" } : undefined} />
        );
      })()}
    </div>
  );
}

// ─── Evaluators ───────────────────────────────────────────────────────────────

/**
 * The evaluation step's per-subject evaluators and evaluation windows. The
 * evaluator owns that subject's evaluation stage; the window's end is its deadline.
 */
function EvaluatorsPanel({ exam, onFlash }: { exam: ExamDetail; onFlash: (m: string) => void }) {
  const invalidate = useInvalidateExams();
  const canEdit = exam.permissions.canManage;
  const examDay = exam.examDate.slice(0, 10);
  const initial = () => Object.fromEntries(exam.subjects.map((x) => {
    const t = exam.subjectTeams.find((y) => y.paperNum === x.paperNum && y.subjectSlot === x.subjectSlot);
    return [`${x.paperNum}_${x.subjectSlot}`, {
      evaluator: t?.evaluator ?? null,
      start: t?.evalStartDate?.slice(0, 10) ?? "",
      end: t?.evalEndDate?.slice(0, 10) ?? "",
    }];
  })) as Record<string, { evaluator: Person | null; start: string; end: string }>;
  const [rows, setRows] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Re-read when the exam reloads (another save, a sync).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setRows(initial()), [exam.subjectTeams]);

  const label = (p: number, sl: number, name?: string | null) => (exam.numPapers > 1 ? `Paper ${p} · ` : "") + (name ?? `Subject ${sl}`);
  const problemOf = (r: { start: string; end: string }) =>
    r.start && r.start < examDay ? "Starts before the exam" :
    r.end && r.end < examDay ? "Ends before the exam" :
    r.start && r.end && r.end < r.start ? "Ends before it starts" : null;
  const problems = exam.subjects.filter((x) => problemOf(rows[`${x.paperNum}_${x.subjectSlot}`]));
  const assigned = exam.subjects.filter((x) => rows[`${x.paperNum}_${x.subjectSlot}`]?.evaluator).length;

  const save = async () => {
    setSaving(true); setError(null);
    try {
      const r = await api.put(`/api/v1/exams/${exam.id}/evaluation`, {
        subjects: exam.subjects.map((x) => {
          const row = rows[`${x.paperNum}_${x.subjectSlot}`];
          return { paperNum: x.paperNum, subjectSlot: x.subjectSlot, evaluatorId: row.evaluator?.id ?? null, evalStartDate: row.start || null, evalEndDate: row.end || null };
        }),
      });
      invalidate();
      onFlash(r.data.message ?? "Evaluators saved.");
    } catch (e) { setError(apiError(e, "Could not save evaluators")); } finally { setSaving(false); }
  };

  return (
    <div className="mt-3 rounded-xl border border-gray-100 bg-gray-50/50 px-3 py-3 space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-xs font-semibold text-gray-700">Evaluators by subject</p>
        <p className="text-[11px] text-gray-500">{assigned}/{exam.subjects.length} assigned · the end date is the subject&apos;s deadline</p>
      </div>
      <div className="space-y-3">
        {exam.subjects.map((x) => {
          const key = `${x.paperNum}_${x.subjectSlot}`;
          const row = rows[key];
          const set = (p: Partial<typeof row>) => setRows((all) => ({ ...all, [key]: { ...all[key], ...p } }));
          const problem = problemOf(row);
          return (
            <div key={key} className="rounded-lg border border-gray-100 bg-white px-3 py-2.5">
              <p className="text-sm font-medium text-gray-800 mb-2">{label(x.paperNum, x.subjectSlot, x.subject?.name)}</p>
              {canEdit ? (
                <div className="grid grid-cols-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)] gap-3 [&>*:first-child]:col-span-2 sm:[&>*:first-child]:col-span-1">
                  <Field label="Evaluator">
                    <PersonPicker value={row.evaluator} subjectId={x.subject?.id ?? null} onChange={(p) => set({ evaluator: p })} />
                  </Field>
                  <Field label="Start date">
                    <input type="date" className={inputCls} min={examDay} value={row.start} onChange={(e) => set({ start: e.target.value })} />
                  </Field>
                  <Field label="End date">
                    <input type="date" className={inputCls} min={row.start || examDay} value={row.end} onChange={(e) => set({ end: e.target.value })} />
                  </Field>
                </div>
              ) : (
                <p className="text-xs text-gray-600">
                  {row.evaluator ? personName(row.evaluator) : <span className="text-amber-700">No evaluator yet</span>}
                  {" · "}{row.start ? fmtDay(row.start) : "…"} – {row.end ? fmtDay(row.end) : "…"}
                </p>
              )}
              {problem && <p className="flex items-center gap-1 text-xs text-red-600 mt-1.5"><AlertTriangle className="h-3.5 w-3.5" /> {problem}</p>}
            </div>
          );
        })}
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      {canEdit && (
        <div className="flex justify-end">
          <button className={btnPrimary} onClick={save} disabled={saving || problems.length > 0}>{saving ? "Saving…" : "Save evaluators"}</button>
        </div>
      )}
    </div>
  );
}

const EVENT_LABEL: Record<string, string> = {
  STARTED: "started", DONE: "marked done", BYPASSED: "bypassed", REOPENED: "reopened",
  OWNER_CHANGED: "changed owner", RESCHEDULED: "due date moved", UPDATED: "updated",
  SUBMITTED: "submitted for approval", APPROVED: "approved", SENT_BACK: "sent back", WITHDRAWN: "withdrew the submission",
  SIGNED_OFF: "signed off", SIGNOFF_BYPASSED: "bypassed a teacher's sign-off",
};

const APPROVER_CHIP: Record<string, string> = {
  SUBJECT_HEAD: "Subject head approves", CONTROLLER: "Controller approves", BATCH_TEACHERS: "Every batch teacher approves",
};

const MODE_HINT: Record<string, string> = {
  PEN_PAPER: "Paper is stored on the Drive, printed and dispatched.",
  ONLINE: "Paper is built and hosted on Learnyst.",
  HYBRID: "Both: printed for some, on Learnyst for others. Printing and Learnyst steps are both tracked.",
};

function IconBtn({ icon: Icon, label, onClick, disabled, primary, title, trailing }: {
  icon: React.ElementType; label: string; onClick: () => void; disabled?: boolean; primary?: boolean; title?: string; trailing?: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed ${
        primary ? "bg-[#2C3E7C] text-white hover:bg-[#23326a] active:bg-[#1c2856]" : "border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 active:bg-gray-100"}`}
    >
      <Icon className="h-3.5 w-3.5" />{label}{trailing}
    </button>
  );
}
