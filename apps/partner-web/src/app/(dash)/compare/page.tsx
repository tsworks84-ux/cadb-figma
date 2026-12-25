"use client";

import clsx from "clsx";
import { useState } from "react";
import { FilterBar } from "@/components/filter-bar";
import { Table, td, tdFirst, th, thFirst } from "@/components/table";
import { Badge, Card, CardHeader, EmptyState, ErrorNote, PageHeader, Spinner } from "@/components/ui";
import { errorMessage } from "@/lib/api";
import { useFilters } from "@/lib/filters";
import { num, pct, range } from "@/lib/format";
import { useData } from "@/lib/queries";
import type { Comparison } from "@/lib/types";

type Row = Comparison["schools"][number];
const MEASURES = [
  { key: "attendance", label: "Attendance", get: (r: Row) => r.attendance.pct, avg: (c: Comparison) => c.groupAverage.attendance, detail: (r: Row) => `${num(r.attendance.hit)} of ${num(r.attendance.total)} marked class seats` },
  { key: "score", label: "Average exam score", get: (r: Row) => r.score.avgPct, avg: (c: Comparison) => c.groupAverage.score, detail: (r: Row) => `${num(r.score.results)} exam results` },
  { key: "submissions", label: "Assignments handed in", get: (r: Row) => r.submissions.pct, avg: (c: Comparison) => c.groupAverage.submissions, detail: (r: Row) => `${num(r.submissions.hit)} of ${num(r.submissions.total)} due` },
] as const;
type MeasureKey = (typeof MEASURES)[number]["key"] | "table";

/**
 * Ranked bars, highest first, on one 0–100% baseline. Emphasis form: the
 * user's own schools in the accent, anonymised schools in the context grey.
 * Every bar carries its name and value, so colour is never the only cue.
 */
function RankedBars({ data, measure }: { data: Comparison; measure: (typeof MEASURES)[number] }) {
  const rows = [...data.schools].sort((a, b) => (measure.get(b) ?? -1) - (measure.get(a) ?? -1));
  const avg = measure.avg(data);
  return (
    <div className="p-4 sm:p-5">
      <div className="mb-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-ink-soft">
        <span className="flex items-center gap-2"><span className="h-2.5 w-4 rounded-sm bg-brand" aria-hidden /> Your schools</span>
        <span className="flex items-center gap-2"><span className="h-2.5 w-4 rounded-sm bg-context" aria-hidden /> Other schools in the programme (not named)</span>
        {avg != null && <span className="flex items-center gap-2"><span className="h-3.5 border-l-2 border-dashed border-ink-soft" aria-hidden /> Programme average {pct(avg)}</span>}
      </div>
      <ul className="flex flex-col gap-3" aria-label={`${measure.label} by school, highest first`}>
        {rows.map((r) => {
          const v = measure.get(r);
          return (
            <li key={r.key} className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 sm:grid-cols-[13rem_1fr_4.5rem]" title={r.named ? `${r.name}: ${pct(v)} · ${measure.detail(r)}` : `${r.name}: ${pct(v)}`}>
              <span className={clsx("min-w-0 truncate text-sm", r.named ? "font-medium text-ink" : "text-ink-soft")}>{r.name}</span>
              <div className="relative col-span-2 row-start-2 h-3 sm:col-span-1 sm:row-start-auto">
                {v != null && v > 0 && (
                  <div className={clsx("absolute inset-y-0 left-0 rounded-r", r.named ? "bg-brand" : "bg-context")} style={{ width: `${Math.min(100, v)}%` }} />
                )}
                {avg != null && <div className="absolute -inset-y-1 border-l-2 border-dashed border-ink-soft" style={{ left: `${Math.min(100, avg)}%` }} aria-hidden />}
              </div>
              <span className="tabular col-start-2 row-start-1 text-right text-sm font-medium text-ink sm:col-start-auto sm:row-start-auto">{pct(v)}</span>
            </li>
          );
        })}
      </ul>
      <div className="mt-2 hidden grid-cols-[13rem_1fr_4.5rem] text-xs text-ink-muted sm:grid" aria-hidden>
        <span />
        <div className="flex justify-between"><span>0%</span><span>50%</span><span>100%</span></div>
        <span />
      </div>
    </div>
  );
}

export default function ComparePage() {
  const { me, project, apiQuery } = useFilters();
  const allowed = me?.reports.some((r) => r.key === "group_benchmark");
  const { data, isLoading, error } = useData<Comparison>(project && allowed ? `/comparison${apiQuery()}` : null);
  const [view, setView] = useState<MeasureKey>("attendance");
  const measure = MEASURES.find((m) => m.key === view);

  if (!allowed) return <EmptyState title="Comparison isn't on your account" />;

  return (
    <>
      <PageHeader
        title="Compare schools"
        description="The schools you can see, side by side. Schools you have full or summary access to are named; the others in the programme are shown without names."
      />
      <FilterBar />
      {isLoading && <Spinner />}
      {error && <ErrorNote>{errorMessage(error)}</ErrorNote>}
      {data && (
        <Card>
          <CardHeader
            title={measure ? `${measure.label} by school` : "All measures"}
            description={`${range(data.window)} · ${data.count} schools`}
            actions={
              <div role="tablist" className="flex flex-wrap gap-1 rounded-md bg-canvas p-1">
                {[...MEASURES.map((m) => ({ key: m.key as MeasureKey, label: m.label })), { key: "table" as MeasureKey, label: "Table" }].map((t) => (
                  <button
                    key={t.key}
                    role="tab"
                    aria-selected={view === t.key}
                    onClick={() => setView(t.key)}
                    className={clsx("rounded px-2.5 py-1 text-xs font-medium", view === t.key ? "bg-white text-ink shadow-sm" : "text-ink-muted hover:text-ink")}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            }
          />
          {data.schools.length < 2 ? (
            <EmptyState title="Nothing to compare yet">Comparisons need at least two schools on your account.</EmptyState>
          ) : measure ? (
            <RankedBars data={data} measure={measure} />
          ) : (
            <Table
              head={<tr><th className={thFirst}>School</th><th className={th}>Students</th><th className={th}>Attendance</th><th className={th}>Avg. score</th><th className={th}>Handed in</th></tr>}
            >
              {data.schools.map((r) => (
                <tr key={r.key}>
                  <td className={tdFirst}>
                    <span className={r.named ? "font-medium text-ink" : "text-ink-soft"}>{r.name}</span>
                    {!r.named && <span className="ml-2"><Badge>Not named</Badge></span>}
                  </td>
                  <td className={`${td} tabular`}>{num(r.students)}</td>
                  <td className={`${td} tabular`}>{pct(r.attendance.pct)}</td>
                  <td className={`${td} tabular`}>{pct(r.score.avgPct)}</td>
                  <td className={`${td} tabular`}>{pct(r.submissions.pct)}</td>
                </tr>
              ))}
              <tr className="bg-canvas/60">
                <td className={`${tdFirst} bg-canvas font-medium`}>Programme average</td>
                <td className={td} />
                <td className={`${td} tabular`}>{pct(data.groupAverage.attendance)}</td>
                <td className={`${td} tabular`}>{pct(data.groupAverage.score)}</td>
                <td className={`${td} tabular`}>{pct(data.groupAverage.submissions)}</td>
              </tr>
            </Table>
          )}
        </Card>
      )}
    </>
  );
}
