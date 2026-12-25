"use client";

import clsx from "clsx";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { FilterBar } from "@/components/filter-bar";
import { Kpis } from "@/components/kpis";
import { EnrolmentSection, ExamsSection, RateSectionView, StudentsSection } from "@/components/sections";
import { Badge, ErrorNote, PageHeader, Spinner } from "@/components/ui";
import { errorMessage } from "@/lib/api";
import { useFilters } from "@/lib/filters";
import { levelName, range } from "@/lib/format";
import { useData } from "@/lib/queries";
import type { SchoolOverview } from "@/lib/types";

const TABS = [
  { key: "overview", label: "Overview" },
  { key: "enrolment", label: "Enrolment" },
  { key: "attendance", label: "Attendance" },
  { key: "exams", label: "Exams" },
  { key: "assignments", label: "Assignments" },
  { key: "students", label: "Students" },
] as const;
type Tab = (typeof TABS)[number]["key"];

export default function SchoolPage() {
  const { schoolId } = useParams<{ schoolId: string }>();
  const params = useSearchParams();
  const { apiQuery, carry, set } = useFilters();
  const { data, isLoading, error } = useData<SchoolOverview>(`/schools/${schoolId}${apiQuery()}`);

  const open = TABS.filter((t) => t.key === "overview" || data?.sections[t.key as keyof SchoolOverview["sections"]]);
  const asked = params.get("tab") as Tab | null;
  const tab: Tab = open.some((t) => t.key === asked) ? asked! : "overview";

  return (
    <>
      <nav className="mb-2 text-sm text-ink-muted" aria-label="Breadcrumb">
        <Link href={`/${carry()}`} className="hover:text-ink hover:underline">Overview</Link> <span aria-hidden>/</span> School
      </nav>
      <PageHeader
        title={data?.school.name ?? "School"}
        description={data ? [data.school.city, data.project.displayName].filter(Boolean).join(" · ") : undefined}
        actions={data && <Badge tone={data.school.level === "FULL" ? "brand" : "neutral"}>{levelName[data.school.level]} access</Badge>}
      />
      <FilterBar showPeriod={tab !== "enrolment" && tab !== "students"} showProject={false} />
      {isLoading && <Spinner />}
      {error && <ErrorNote>{errorMessage(error)}</ErrorNote>}
      {data && (
        <>
          <div className="-mx-4 mb-5 overflow-x-auto px-4 sm:mx-0 sm:px-0">
            <div role="tablist" className="flex min-w-max gap-1 border-b border-line">
              {open.map((t) => (
                <button
                  key={t.key}
                  role="tab"
                  aria-selected={tab === t.key}
                  onClick={() => set({ tab: t.key === "overview" ? null : t.key })}
                  className={clsx(
                    "-mb-px border-b-2 px-3 py-2 text-sm font-medium",
                    tab === t.key ? "border-brand text-brand-dark" : "border-transparent text-ink-muted hover:text-ink",
                  )}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>
          {tab === "overview" && (
            <>
              <Kpis s={data.summary} previousLabel={`vs ${range(data.previousWindow)}`} />
              <p className="mt-4 text-xs text-ink-muted">
                {range(data.window)}. Figures are refreshed every few minutes; last worked out at{" "}
                {new Date(data.computedAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}.
              </p>
            </>
          )}
          {tab === "enrolment" && <EnrolmentSection schoolId={schoolId} />}
          {tab === "attendance" && <RateSectionView schoolId={schoolId} kind="attendance" />}
          {tab === "exams" && <ExamsSection schoolId={schoolId} />}
          {tab === "assignments" && <RateSectionView schoolId={schoolId} kind="assignments" />}
          {tab === "students" && <StudentsSection schoolId={schoolId} />}
        </>
      )}
    </>
  );
}
