"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { Table, td, tdFirst, th, thFirst } from "@/components/table";
import { Badge, Card, CardHeader, EmptyState, ErrorNote, PageHeader, Spinner } from "@/components/ui";
import { errorMessage } from "@/lib/api";
import { useFilters } from "@/lib/filters";
import { date, num, pct } from "@/lib/format";
import { useData } from "@/lib/queries";
import type { ExamDetail } from "@/lib/types";

const mark = (n: number | null) => (n == null ? "—" : Number.isInteger(n) ? String(n) : n.toFixed(1));

export default function ExamPage() {
  const { schoolId, examId } = useParams<{ schoolId: string; examId: string }>();
  const { apiQuery, carry } = useFilters();
  const { data, isLoading, error } = useData<ExamDetail>(`/schools/${schoolId}/exams/${examId}${apiQuery()}`);
  const sat = data?.rows.filter((r) => r.attended).length ?? 0;

  return (
    <>
      <nav className="mb-2 text-sm text-ink-muted" aria-label="Breadcrumb">
        <Link href={`/schools/${schoolId}${carry({ tab: "exams" })}`} className="hover:text-ink hover:underline">School · Exams</Link> <span aria-hidden>/</span> Exam
      </nav>
      {isLoading && <Spinner />}
      {error && <ErrorNote>{errorMessage(error)}</ErrorNote>}
      {data && (
        <>
          <PageHeader
            title={data.exam.name}
            description={`${date(data.exam.examDate)}${data.exam.maxMarks ? ` · out of ${mark(data.exam.maxMarks)}` : ""} · ${num(sat)} of your students sat it. Rank is among all ${num(data.exam.sat)} students who sat the exam.`}
          />
          <Card>
            <CardHeader title="Results" description="Highest total first." />
            {data.rows.length === 0 ? <EmptyState title="No results for your students" /> : (
              <Table
                head={
                  <tr>
                    <th className={thFirst}>Student</th>
                    <th className={th}>Roll no.</th>
                    {data.exam.subjects.map((s, i) => (
                      <th key={i} className={`${th} text-right`}>{s.name}{s.maxMarks ? <span className="block font-normal normal-case">/ {mark(s.maxMarks)}</span> : null}</th>
                    ))}
                    <th className={`${th} text-right`}>Total</th>
                    <th className={`${th} text-right`}>%</th>
                    <th className={`${th} text-right`}>Rank</th>
                  </tr>
                }
              >
                {data.rows.map((r) => (
                  <tr key={r.studentId} className="hover:bg-canvas/60">
                    <td className={tdFirst}>
                      <Link href={`/students/${r.studentId}${carry()}`} className="font-medium text-ink hover:underline">{r.name}</Link>
                    </td>
                    <td className={`${td} tabular text-ink-muted`}>{r.rollNumber ?? "—"}</td>
                    {r.attended ? (
                      r.marks.map((m, i) => <td key={i} className={`${td} tabular text-right`}>{mark(m)}</td>)
                    ) : (
                      <td colSpan={data.exam.subjects.length} className={`${td} text-right`}><Badge tone="amber">Absent</Badge></td>
                    )}
                    <td className={`${td} tabular text-right font-medium`}>{mark(r.total)}</td>
                    <td className={`${td} tabular text-right`}>{pct(r.pct)}</td>
                    <td className={`${td} tabular text-right`}>{r.rank ?? "—"}</td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>
        </>
      )}
    </>
  );
}
