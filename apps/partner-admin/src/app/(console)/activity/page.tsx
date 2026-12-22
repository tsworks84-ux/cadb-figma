"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import clsx from "clsx";
import Link from "next/link";
import { api, errorMessage } from "@/lib/api";
import { useReportCatalog } from "@/lib/queries";
import type { AuditRow, Paged, PartnerActivityRow } from "@/lib/types";
import { Button, Card, EmptyState, ErrorNote, PageHeader, Spinner } from "@/components/ui";

const ACTION_LABEL: Record<string, string> = {
  "partner.create": "created a partner",
  "partner.update": "changed a partner",
  "project.create": "created a project",
  "project.update": "changed project details",
  "project.structure.update": "changed a project's grades, schools or boards",
  "project.archive": "archived a project",
  "project.unarchive": "restored a project",
  "project.delete": "deleted a project",
  "batches.assign": "assigned batches",
  "batches.unassign": "unassigned batches",
  "board.create": "added a board",
  "board.update": "changed a board",
  "admin.password.change": "changed their password",
  "partnerRole.create": "created a partner role",
  "partnerRole.update": "changed a partner role",
  "partnerRole.delete": "deleted a partner role",
  "partnerUser.create": "invited a partner user",
  "partnerUser.update": "changed a partner user",
  "partnerUser.deactivate": "deactivated a partner user",
  "partnerUser.reactivate": "reactivated a partner user",
  "partnerUser.password.reset": "reset a partner user's password",
  "partnerUser.grants.set": "changed a partner user's schools",
  "partnerUser.overrides.set": "changed a partner user's exceptions",
  "partnerUser.access.copy": "copied access to a partner user",
};

const PARTNER_ACTION: Record<PartnerActivityRow["action"], string> = { LOGIN: "signed in", VIEW: "viewed", DOWNLOAD: "downloaded" };

const when = (at: string) => new Date(at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function Pager({ page, pages, setPage }: { page: number; pages: number; setPage: (fn: (p: number) => number) => void }) {
  if (pages <= 1) return null;
  return (
    <div className="flex items-center justify-between border-t border-line px-4 py-2.5 sm:px-5">
      <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}><ChevronLeft className="h-4 w-4" /> Newer</Button>
      <span className="tabular text-sm text-ink-muted">Page {page} of {pages}</span>
      <Button size="sm" variant="ghost" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>Older <ChevronRight className="h-4 w-4" /></Button>
    </div>
  );
}

function PartnerActivity() {
  const [page, setPage] = useState(1);
  const { data: catalog } = useReportCatalog();
  const { data, isLoading, error } = useQuery({
    queryKey: ["partner-activity", page],
    queryFn: () => api<Paged<PartnerActivityRow>>(`/partner-activity?page=${page}&pageSize=50`),
    placeholderData: keepPreviousData,
  });
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const reportName = (k: string | null) => (k ? catalog?.reports.find((r) => r.key === k)?.name ?? k : "");

  if (error) return <ErrorNote>{errorMessage(error)}</ErrorNote>;
  if (isLoading) return <Spinner />;
  if (!data?.rows.length) {
    return <Card><EmptyState title="Nothing yet">Sign-ins, views and downloads by partner users appear here once the partner dashboard is live.</EmptyState></Card>;
  }
  return (
    <Card>
      <ul className="divide-y divide-line">
        {data.rows.map((r) => (
          <li key={r.id} className="flex flex-col gap-0.5 px-4 py-3 sm:flex-row sm:items-center sm:gap-4 sm:px-5">
            <span className="tabular shrink-0 text-xs text-ink-muted sm:w-40">{when(r.at)}</span>
            <span className="min-w-0 text-sm text-ink">
              <Link href={`/users/${r.user.id}`} className="font-medium hover:underline">{r.user.name}</Link>{" "}
              <span className="text-ink-muted">({r.user.partner.name})</span> {PARTNER_ACTION[r.action]} {reportName(r.reportKey)}
              {r.rowCount !== null && <span className="text-ink-muted"> · {r.rowCount} student row{r.rowCount === 1 ? "" : "s"}</span>}
            </span>
          </li>
        ))}
      </ul>
      <Pager page={page} pages={pages} setPage={setPage} />
    </Card>
  );
}

export default function ActivityPage() {
  const [tab, setTab] = useState<"console" | "partner">("console");
  return (
    <>
      <PageHeader title="Activity" description="Changes made in this console, and what partner users did on their dashboard. Newest first." />
      <div className="mb-4 flex gap-1 border-b border-line" role="tablist">
        {([["console", "Console changes"], ["partner", "Partner users"]] as const).map(([k, label]) => (
          <button
            key={k}
            role="tab"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={clsx("-mb-px border-b-2 px-3 py-2 text-sm font-medium", tab === k ? "border-brand text-brand-dark" : "border-transparent text-ink-muted hover:text-ink")}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "console" ? <ConsoleActivity /> : <PartnerActivity />}
    </>
  );
}

function ConsoleActivity() {
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const { data, isLoading, error } = useQuery({
    queryKey: ["audit", page],
    queryFn: () => api<Paged<AuditRow>>(`/audit?page=${page}&pageSize=50`),
    placeholderData: keepPreviousData,
  });
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <>
      {error && <ErrorNote>{errorMessage(error)}</ErrorNote>}
      {isLoading ? (
        <Spinner />
      ) : !data?.rows.length ? (
        <Card><EmptyState title="No activity yet" /></Card>
      ) : (
        <Card>
          <ul className="divide-y divide-line">
            {data.rows.map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => setOpen(open === r.id ? null : r.id)} aria-expanded={open === r.id} className="flex w-full flex-col gap-0.5 px-4 py-3 text-left hover:bg-canvas/60 sm:flex-row sm:items-center sm:gap-4 sm:px-5">
                  <span className="tabular shrink-0 text-xs text-ink-muted sm:w-40">
                    {when(r.at)}
                  </span>
                  <span className="min-w-0 text-sm text-ink">
                    <span className="font-medium">{r.adminUser.name}</span> {ACTION_LABEL[r.action] ?? r.action}
                  </span>
                </button>
                {open === r.id && (
                  <div className="grid grid-cols-1 gap-3 border-t border-line bg-canvas/40 px-4 py-3 sm:grid-cols-2 sm:px-5">
                    {(["before", "after"] as const).map((k) => (
                      <div key={k} className="min-w-0">
                        <p className="mb-1 text-xs font-medium uppercase tracking-wide text-ink-muted">{k}</p>
                        <pre className="max-h-72 overflow-auto rounded-md border border-line bg-white p-2 text-xs text-ink-soft">
                          {r[k] === null || r[k] === undefined ? "—" : JSON.stringify(r[k], null, 2)}
                        </pre>
                      </div>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ul>
          <Pager page={page} pages={pages} setPage={setPage} />
        </Card>
      )}
    </>
  );
}
