"use client";

import clsx from "clsx";
import { ChevronDown, ChevronRight, Search } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { errorMessage } from "@/lib/api";
import { useFilters } from "@/lib/filters";
import { date, num, pct } from "@/lib/format";
import { useData } from "@/lib/queries";
import type { Enrolment, ExamList, RateSection, StudentList } from "@/lib/types";
import { Meter, PctCell } from "./meter";
import { Table, td, tdFirst, th, thFirst } from "./table";
import { Badge, Card, CardHeader, EmptyState, ErrorNote, Input, Spinner } from "./ui";

const Loading = ({ error, loading }: { error: unknown; loading: boolean }) =>
  error ? <div className="p-4"><ErrorNote>{errorMessage(error)}</ErrorNote></div> : loading ? <div className="px-4"><Spinner /></div> : null;

/** Name · bar · figure rows, for a few ratios side by side (grades). */
function MeterList({ rows }: { rows: { key: string; name: string; pct: number | null; of: string }[] }) {
  return (
    <ul className="divide-y divide-line">
      {rows.map((r) => (
        <li key={r.key} className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1.5 px-4 py-3 sm:grid-cols-[10rem_1fr_5rem_9rem] sm:px-5">
          <span className="truncate text-sm font-medium text-ink">{r.name}</span>
          <Meter value={r.pct} label={`${r.name}: ${pct(r.pct)}`} className="col-span-2 row-start-2 sm:col-span-1 sm:row-start-auto" />
          <span className="tabular text-right text-sm font-medium text-ink">{pct(r.pct)}</span>
          <span className="tabular hidden text-right text-xs text-ink-muted sm:block">{r.of}</span>
        </li>
      ))}
    </ul>
  );
}

export function EnrolmentSection({ schoolId }: { schoolId: string }) {
  const { apiQuery } = useFilters();
  const { data, isLoading, error } = useData<Enrolment>(`/schools/${schoolId}/enrolment${apiQuery()}`);
  return (
    <div className="flex flex-col gap-5">
      <Card>
        <CardHeader title="By grade" description={data ? `${num(data.total)} students enrolled now` : undefined} />
        <Loading error={error} loading={isLoading} />
        {data && (data.grades.length === 0 ? <EmptyState title="No students yet" /> : (
          <Table head={<tr><th className={thFirst}>Grade</th><th className={th}>Students</th></tr>}>
            {data.grades.map((g) => (
              <tr key={g.gradeId ?? "none"}><td className={tdFirst}>{g.gradeName}</td><td className={`${td} tabular`}>{num(g.students)}</td></tr>
            ))}
          </Table>
        ))}
      </Card>
      {data?.batches && (
        <Card>
          <CardHeader title="By batch, against target" description="Targets are set per batch. A batch shared with another school shows only your students and no target." />
          <Table head={<tr><th className={thFirst}>Batch</th><th className={th}>Grade</th><th className={th}>Students</th><th className={th}>Target</th><th className={th}>Filled</th></tr>}>
            {data.batches.map((b) => {
              const filled = b.target ? Math.round((b.students / b.target) * 1000) / 10 : null;
              return (
                <tr key={b.batchId}>
                  <td className={tdFirst}>
                    <span className="font-medium text-ink">{b.batchName}</span>
                    <span className="ml-2 inline-flex gap-1">{b.shared && <Badge>Shared</Badge>}{b.isArchived && <Badge>Closed</Badge>}</span>
                  </td>
                  <td className={td}>{b.gradeName ?? "—"}</td>
                  <td className={`${td} tabular`}>{num(b.students)}</td>
                  <td className={`${td} tabular`}>{b.target == null ? "—" : num(b.target)}</td>
                  <td className={td}>{filled == null ? <span className="text-ink-muted">—</span> : <PctCell pct={filled} label={`${b.batchName} filled`} />}</td>
                </tr>
              );
            })}
          </Table>
        </Card>
      )}
    </div>
  );
}

function BatchStudents({ path, unit }: { path: string; unit: string }) {
  const { data, isLoading, error } = useData<RateSection>(path);
  if (error || isLoading) return <Loading error={error} loading={isLoading} />;
  const rows = data?.students ?? [];
  if (rows.length === 0) return <p className="px-4 py-3 text-sm text-ink-muted">No students.</p>;
  return (
    <Table head={<tr><th className={thFirst}>Student</th><th className={th}>Roll no.</th><th className={th}>{unit}</th></tr>}>
      {rows.map((s) => (
        <tr key={s.studentId}>
          <td className={tdFirst}>{s.name}</td>
          <td className={`${td} tabular text-ink-muted`}>{s.rollNumber ?? "—"}</td>
          <td className={td}><PctCell pct={s.pct} of={s.total ? `${s.hit}/${s.total}` : "none"} label={`${s.name} ${unit.toLowerCase()}`} /></td>
        </tr>
      ))}
    </Table>
  );
}

/** Attendance or assignment submissions: by grade, then by batch with students on demand. */
export function RateSectionView({ schoolId, kind }: { schoolId: string; kind: "attendance" | "assignments" }) {
  const { apiQuery } = useFilters();
  const base = `/schools/${schoolId}/${kind}`;
  const { data, isLoading, error } = useData<RateSection>(`${base}${apiQuery()}`);
  const [open, setOpen] = useState<string | null>(null);
  const unit = kind === "attendance" ? "Attendance" : "Handed in";
  const of = (r: { hit: number; total: number }) =>
    r.total === 0 ? (kind === "attendance" ? "nothing marked" : "nothing due")
    : kind === "attendance" ? `${num(r.hit)} / ${num(r.total)} seats` : `${num(r.hit)} / ${num(r.total)} due`;

  return (
    <div className="flex flex-col gap-5">
      <Card>
        <CardHeader
          title="By grade"
          description={
            kind === "attendance"
              ? "Present ÷ marked, over classes that weren't cancelled. Unmarked classes don't count."
              : "Assignments handed in ÷ assignments due, for due dates up to yesterday."
          }
        />
        <Loading error={error} loading={isLoading} />
        {data && (data.grades.length === 0 ? <EmptyState title="Nothing in this period" /> : (
          <MeterList rows={[{ key: "_all", name: "Whole school", pct: data.total.pct, of: of(data.total) }, ...data.grades.map((g) => ({ key: g.gradeId ?? "none", name: g.gradeName, pct: g.pct, of: of(g) }))]} />
        ))}
      </Card>
      {data?.batches && (
        <Card>
          <CardHeader title="By batch" description={data.studentsAllowed ? "Open a batch to see each student." : undefined} />
          <ul className="divide-y divide-line">
            {data.batches.map((b) => {
              const isOpen = open === b.batchId;
              const row = (
                <div className="grid w-full grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-1.5 px-4 py-3 text-left sm:grid-cols-[auto_14rem_1fr_5rem_9rem] sm:px-5">
                  {data.studentsAllowed ? (isOpen ? <ChevronDown className="h-4 w-4 text-ink-muted" aria-hidden /> : <ChevronRight className="h-4 w-4 text-ink-muted" aria-hidden />) : <span className="w-4" />}
                  <span className="min-w-0 truncate text-sm font-medium text-ink">
                    {b.batchName} {b.gradeName && <span className="font-normal text-ink-muted">· {b.gradeName}</span>}
                  </span>
                  <Meter value={b.pct} label={`${b.batchName}: ${pct(b.pct)}`} className="col-span-3 col-start-2 row-start-2 sm:col-span-1 sm:col-start-auto sm:row-start-auto" />
                  <span className="tabular text-right text-sm font-medium text-ink">{pct(b.pct)}</span>
                  <span className="tabular hidden text-right text-xs text-ink-muted sm:block">{of(b)}</span>
                </div>
              );
              return (
                <li key={b.batchId}>
                  {data.studentsAllowed ? (
                    <button className={clsx("w-full hover:bg-canvas/60", isOpen && "bg-canvas/60")} onClick={() => setOpen(isOpen ? null : b.batchId)} aria-expanded={isOpen}>
                      {row}
                    </button>
                  ) : row}
                  {isOpen && (
                    <div className="border-t border-line bg-white pb-2">
                      <BatchStudents path={`${base}${apiQuery({ batchId: b.batchId })}`} unit={unit} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      )}
      {data && !data.batches && <p className="text-sm text-ink-muted">Your access to this school shows school and grade totals only.</p>}
    </div>
  );
}

export function ExamsSection({ schoolId }: { schoolId: string }) {
  const { apiQuery, carry } = useFilters();
  const { data, isLoading, error } = useData<ExamList>(`/schools/${schoolId}/exams${apiQuery()}`);
  return (
    <Card>
      <CardHeader title="Exams" description="Exams whose results have been released, with this school's students only." />
      <Loading error={error} loading={isLoading} />
      {data && (data.exams.length === 0 ? <EmptyState title="No released exams in this period" /> : (
        <Table
          head={<tr><th className={thFirst}>Exam</th><th className={th}>Date</th><th className={th}>Sat</th><th className={th}>Absent</th><th className={th}>Average</th><th className={th}>Highest</th><th className={th}>Lowest</th></tr>}
        >
          {data.exams.map((e) => (
            <tr key={e.examId} className="hover:bg-canvas/60">
              <td className={tdFirst}>
                {data.studentsAllowed ? (
                  <Link href={`/schools/${schoolId}/exams/${e.examId}${carry()}`} className="font-medium text-brand-dark hover:underline">{e.name}</Link>
                ) : <span className="font-medium text-ink">{e.name}</span>}
              </td>
              <td className={`${td} whitespace-nowrap`}>{date(e.examDate)}</td>
              <td className={`${td} tabular`}>{num(e.appeared)}</td>
              <td className={`${td} tabular`}>{num(e.absent)}</td>
              <td className={td}><PctCell pct={e.avgPct} label={`${e.name} average`} /></td>
              <td className={`${td} tabular`}>{pct(e.highestPct)}</td>
              <td className={`${td} tabular`}>{pct(e.lowestPct)}</td>
            </tr>
          ))}
        </Table>
      ))}
    </Card>
  );
}

export function StudentsSection({ schoolId }: { schoolId: string }) {
  const { apiQuery, carry } = useFilters();
  const [search, setSearch] = useState("");
  const { data, isLoading, error } = useData<StudentList>(`/schools/${schoolId}/students${apiQuery()}`);
  const needle = search.trim().toLowerCase();
  const rows = (data?.students ?? []).filter((s) => !needle || s.name.toLowerCase().includes(needle) || (s.rollNumber ?? "").toLowerCase().includes(needle));
  return (
    <Card>
      <CardHeader
        title="Students"
        description={data ? `${num(data.students.length)} students. Open one for their full record.` : undefined}
        actions={
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" aria-hidden />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name or roll no." className="pl-9" aria-label="Search students" />
          </div>
        }
      />
      <Loading error={error} loading={isLoading} />
      {data && (rows.length === 0 ? <EmptyState title="No students match" /> : (
        <Table head={<tr><th className={thFirst}>Student</th><th className={th}>Roll no.</th><th className={th}>Grade</th><th className={th}>Batch</th></tr>}>
          {rows.map((s) => (
            <tr key={s.studentId} className="hover:bg-canvas/60">
              <td className={tdFirst}>
                <Link href={`/students/${s.studentId}${carry()}`} className="font-medium text-brand-dark hover:underline">{s.name}</Link>
                {!s.enrolled && <span className="ml-2"><Badge>Not active</Badge></span>}
              </td>
              <td className={`${td} tabular text-ink-muted`}>{s.rollNumber ?? "—"}</td>
              <td className={td}>{s.gradeName ?? "—"}</td>
              <td className={`${td} text-ink-soft`}>{s.batches.join(", ")}</td>
            </tr>
          ))}
        </Table>
      ))}
    </Card>
  );
}
