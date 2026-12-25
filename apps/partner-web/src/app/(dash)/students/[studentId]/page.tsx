"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import type { ReactNode } from "react";
import { FilterBar } from "@/components/filter-bar";
import { StatTile } from "@/components/stat-tile";
import { Table, td, tdFirst, th, thFirst } from "@/components/table";
import { Badge, Card, CardHeader, EmptyState, ErrorNote, PageHeader, Spinner } from "@/components/ui";
import { errorMessage } from "@/lib/api";
import { useFilters } from "@/lib/filters";
import { date, money, num, pct, range } from "@/lib/format";
import { useData } from "@/lib/queries";
import type { StudentCard } from "@/lib/types";

const CONTACT_LABELS: Record<string, string> = {
  parentName: "Parent / guardian",
  parentRelation: "Relation",
  parentPhone: "Parent phone",
  parentEmail: "Parent email",
  motherName: "Mother",
  motherPhone: "Mother's phone",
  motherEmail: "Mother's email",
  address: "Address",
};

function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 p-4 sm:grid-cols-2 sm:p-5">
      {rows.map(([k, v]) => (
        <div key={k} className="min-w-0">
          <dt className="text-xs text-ink-muted">{k}</dt>
          <dd className="break-words text-sm text-ink">{v ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

export default function StudentPage() {
  const { studentId } = useParams<{ studentId: string }>();
  const { apiQuery, carry } = useFilters();
  const { data, isLoading, error } = useData<StudentCard>(`/students/${studentId}${apiQuery()}`);
  const s = data?.identity;

  return (
    <>
      <nav className="mb-2 text-sm text-ink-muted" aria-label="Breadcrumb">
        {s ? <Link href={`/schools/${s.schoolId}${carry({ tab: "students" })}`} className="hover:text-ink hover:underline">{s.school} · Students</Link> : "Students"}{" "}
        <span aria-hidden>/</span> Student
      </nav>
      {isLoading && <Spinner />}
      {error && <ErrorNote>{errorMessage(error)}</ErrorNote>}
      {data && s && (
        <>
          <PageHeader
            title={s.name}
            description={[s.gradeName && `Grade ${s.gradeName}`, s.rollNumber && `Roll no. ${s.rollNumber}`, s.school].filter(Boolean).join(" · ")}
            actions={s.status !== "ACTIVE" ? <Badge tone="amber">Not active</Badge> : undefined}
          />
          <FilterBar showProject={false} />
          <div className="flex flex-col gap-5">
            {data.academic ? (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <StatTile label="Attendance" value={pct(data.academic.attendance.pct)} sub={data.academic.attendance.total ? `${data.academic.attendance.hit} of ${data.academic.attendance.total} marked classes` : "No classes marked"} />
                  <StatTile label="Average exam score" value={pct(data.academic.score.avgPct)} sub={`${num(data.academic.score.results)} released exams`} />
                  <StatTile label="Assignments handed in" value={pct(data.academic.submissions.pct)} sub={data.academic.submissions.total ? `${data.academic.submissions.hit} of ${data.academic.submissions.total} due` : "Nothing due"} />
                </div>
                <Card>
                  <CardHeader title="Exams" description={`${range(data.window)}. Rank is among everyone who sat the exam.`} />
                  {data.academic.exams.length === 0 ? <EmptyState title="No released exams in this period" /> : (
                    <Table head={<tr><th className={thFirst}>Exam</th><th className={th}>Date</th><th className={`${th} text-right`}>Marks</th><th className={`${th} text-right`}>%</th><th className={`${th} text-right`}>Rank</th></tr>}>
                      {data.academic.exams.map((e) => (
                        <tr key={e.examId}>
                          <td className={tdFirst}>{e.name}</td>
                          <td className={`${td} whitespace-nowrap`}>{date(e.examDate)}</td>
                          <td className={`${td} tabular text-right`}>{e.attended ? `${e.total ?? "—"}${e.maxMarks ? ` / ${e.maxMarks}` : ""}` : <Badge tone="amber">Absent</Badge>}</td>
                          <td className={`${td} tabular text-right`}>{pct(e.pct)}</td>
                          <td className={`${td} tabular text-right`}>{e.rank ? `${e.rank} of ${e.sat}` : "—"}</td>
                        </tr>
                      ))}
                    </Table>
                  )}
                </Card>
              </>
            ) : (
              <p className="text-sm text-ink-muted">Marks and attendance aren&apos;t part of your access.</p>
            )}
            <Card>
              <CardHeader title="Details" />
              <Facts rows={[["Student code", s.studentCode], ["Grade", s.gradeName], ["Batch", s.batches.join(", ")], ["School", s.school]]} />
            </Card>
            {data.personal && (
              <Card>
                <CardHeader title="Personal" />
                <Facts rows={[["Gender", data.personal.gender ? data.personal.gender[0] + data.personal.gender.slice(1).toLowerCase() : null], ["Date of birth", data.personal.dateOfBirth ? date(data.personal.dateOfBirth) : null]]} />
              </Card>
            )}
            {data.parentContact && (
              <Card>
                <CardHeader title="Parent contact" />
                <Facts rows={Object.entries(CONTACT_LABELS).filter(([k]) => data.parentContact![k]).map(([k, label]) => [label, data.parentContact![k]])} />
              </Card>
            )}
            {data.fees && (
              <Card>
                <CardHeader title="Fees" />
                <Facts rows={[["Total fee", money(data.fees.total)], ["Discount", money(data.fees.discount)], ["Paid", money(data.fees.paid)], ["Refunded", money(data.fees.refunded)], ["Balance due", money(data.fees.balance)]]} />
              </Card>
            )}
          </div>
        </>
      )}
    </>
  );
}
