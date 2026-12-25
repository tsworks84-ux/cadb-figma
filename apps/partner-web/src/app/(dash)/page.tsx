"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { FilterBar } from "@/components/filter-bar";
import { Meter, PctCell } from "@/components/meter";
import { Kpis } from "@/components/kpis";
import { Table, td, tdFirst, th, thFirst } from "@/components/table";
import { Badge, Card, CardHeader, EmptyState, ErrorNote, PageHeader, Spinner } from "@/components/ui";
import { errorMessage } from "@/lib/api";
import { useFilters } from "@/lib/filters";
import { levelName, num, pct, range } from "@/lib/format";
import { useData } from "@/lib/queries";
import type { Home } from "@/lib/types";

export default function HomePage() {
  const { me, project, apiQuery, carry } = useFilters();
  const allowed = me?.reports.some((r) => r.key === "school_overview");
  const { data, isLoading, error } = useData<Home>(project && allowed ? `/home${apiQuery()}` : null);

  if (!allowed) return <EmptyState title="No overview on your account">Your administrator hasn&apos;t given you the school overview.</EmptyState>;

  return (
    <>
      <PageHeader title={project?.displayName ?? "Overview"} description="Your schools at a glance. Figures cover the period you pick and are compared with the period just before it." />
      <FilterBar />
      {isLoading && <Spinner />}
      {error && <ErrorNote>{errorMessage(error)}</ErrorNote>}
      {data && (
        <div className="flex flex-col gap-5">
          {data.schools.length > 1 && <Kpis s={data.total} previousLabel={`vs ${range(data.previousWindow)}`} />}
          <Card>
            <CardHeader title="Schools" description={`${range(data.window)} · updated ${new Date(data.computedAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}`} />
            {data.schools.length === 0 ? (
              <EmptyState title="No schools to show">Schools you can open by name will appear here.</EmptyState>
            ) : data.schools.length === 1 ? (
              <div className="p-4 sm:p-5">
                <Link href={`/schools/${data.schools[0].schoolId}${carry()}`} className="mb-4 inline-flex items-center gap-1 text-sm font-medium text-brand-dark hover:underline">
                  Open {data.schools[0].name} <ChevronRight className="h-4 w-4" aria-hidden />
                </Link>
                <Kpis s={data.schools[0]} previousLabel={`vs ${range(data.previousWindow)}`} />
              </div>
            ) : (
              <>
              {/* Phones: one card per school, all four figures visible without scrolling. */}
              <ul className="divide-y divide-line sm:hidden">
                {data.schools.map((s) => (
                  <li key={s.schoolId}>
                    <Link href={`/schools/${s.schoolId}${carry()}`} className="flex flex-col gap-3 px-4 py-4 active:bg-canvas">
                      <span className="flex items-center justify-between gap-2">
                        <span className="min-w-0">
                          <span className="block truncate font-medium text-ink">{s.name}</span>
                          <span className="text-xs text-ink-muted">{num(s.students)} students{s.city ? ` · ${s.city}` : ""}</span>
                        </span>
                        <ChevronRight className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden />
                      </span>
                      {[["Attendance", s.attendance.pct], ["Avg. score", s.score.avgPct], ["Handed in", s.submissions.pct]].map(([label, v]) => (
                        <span key={label as string} className="grid grid-cols-[6rem_1fr_3.5rem] items-center gap-3 text-sm">
                          <span className="text-ink-muted">{label}</span>
                          <Meter value={v as number | null} label={`${s.name} ${label}`} />
                          <span className="tabular text-right font-medium text-ink">{pct(v as number | null)}</span>
                        </span>
                      ))}
                    </Link>
                  </li>
                ))}
              </ul>
              <Table
                className="hidden sm:block"
                head={
                  <tr>
                    <th className={thFirst}>School</th>
                    <th className={th}>Students</th>
                    <th className={th}>Attendance</th>
                    <th className={th}>Avg. score</th>
                    <th className={th}>Handed in</th>
                  </tr>
                }
              >
                {data.schools.map((s) => (
                  <tr key={s.schoolId} className="hover:bg-canvas/60">
                    <td className={tdFirst}>
                      <Link href={`/schools/${s.schoolId}${carry()}`} className="group flex items-center gap-2 font-medium text-ink">
                        <span className="group-hover:underline">{s.name}</span>
                        <Badge tone={s.level === "FULL" ? "brand" : "neutral"}>{levelName[s.level]}</Badge>
                      </Link>
                      {s.city && <p className="text-xs text-ink-muted">{s.city}</p>}
                    </td>
                    <td className={`${td} tabular`}>{num(s.students)}</td>
                    <td className={td}><PctCell pct={s.attendance.pct} label={`${s.name} attendance`} /></td>
                    <td className={td}><PctCell pct={s.score.avgPct} label={`${s.name} average score`} /></td>
                    <td className={td}><PctCell pct={s.submissions.pct} label={`${s.name} assignments handed in`} /></td>
                  </tr>
                ))}
              </Table>
              </>
            )}
          </Card>
          {data.hasComparison && (
            <Link href={`/compare${carry()}`} className="inline-flex items-center gap-1 self-start text-sm font-medium text-brand-dark hover:underline">
              Compare with the other schools in the programme <ChevronRight className="h-4 w-4" aria-hidden />
            </Link>
          )}
        </div>
      )}
    </>
  );
}
