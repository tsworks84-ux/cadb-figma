"use client";

import clsx from "clsx";
import type { DataGroup, DataGroupDef, ReportCatalog, ReportDef, ReportPermission } from "@/lib/types";
import { Badge } from "./ui";

/** Same rules the server applies, so what the admin sees is what gets saved. */
export function normalize(p: ReportPermission, def: ReportDef | undefined): ReportPermission {
  const canView = p.canView || p.canDownload;
  return {
    reportKey: p.reportKey,
    canView,
    canDownload: canView && p.canDownload,
    dataGroups: canView && def?.studentRows ? p.dataGroups : [],
  };
}

export const samePermissions = (a: ReportPermission[], b: ReportPermission[]) => {
  const key = (rows: ReportPermission[]) =>
    JSON.stringify([...rows].sort((x, y) => x.reportKey.localeCompare(y.reportKey)).map((r) => [r.reportKey, r.canView, r.canDownload, [...r.dataGroups].sort()]));
  return key(a) === key(b);
};

function Check({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className={clsx("inline-flex items-center gap-2 text-sm", disabled ? "text-ink-muted" : "text-ink")}>
      <input type="checkbox" className="h-4 w-4 rounded border-line accent-brand" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

function GroupChips({ groups, value, disabled, onChange }: { groups: DataGroupDef[]; value: DataGroup[]; disabled?: boolean; onChange: (v: DataGroup[]) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Data groups">
      {groups.map((g) => {
        const on = value.includes(g.key);
        return (
          <button
            key={g.key}
            type="button"
            disabled={disabled}
            title={g.fields}
            aria-pressed={on}
            onClick={() => onChange(on ? value.filter((x) => x !== g.key) : [...value, g.key])}
            className={clsx(
              "rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset transition-colors disabled:cursor-not-allowed disabled:opacity-60",
              on ? "bg-brand-soft text-brand-dark ring-brand/30" : "bg-white text-ink-muted ring-line hover:text-ink",
            )}
          >
            {g.name}
          </button>
        );
      })}
    </div>
  );
}

/** One report's view / download / data-group controls. */
export function PermissionRow({
  def,
  groups,
  value,
  disabled,
  onChange,
  aside,
}: {
  def: ReportDef;
  groups: DataGroupDef[];
  value: ReportPermission;
  disabled?: boolean;
  onChange: (p: ReportPermission) => void;
  aside?: React.ReactNode;
}) {
  const set = (patch: Partial<ReportPermission>) => onChange(normalize({ ...value, ...patch }, def));
  return (
    <div className="flex flex-col gap-2 px-4 py-3 sm:px-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <div className="min-w-0">
          <p className="text-sm font-medium text-ink">
            {def.name} <span className="font-normal text-ink-muted">· {def.formats.join(", ")}</span>
          </p>
          <p className="text-xs text-ink-muted">{def.description}</p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-4">
          {aside}
          <Check label="View" checked={value.canView} disabled={disabled} onChange={(v) => set({ canView: v, ...(v ? {} : { canDownload: false }) })} />
          <Check label="Download" checked={value.canDownload} disabled={disabled} onChange={(v) => set({ canDownload: v })} />
        </div>
      </div>
      {def.studentRows && value.canView && (
        <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-3">
          <span className="text-xs text-ink-muted">Student data included:</span>
          <GroupChips groups={groups} value={value.dataGroups} disabled={disabled} onChange={(g) => set({ dataGroups: g })} />
        </div>
      )}
    </div>
  );
}

/** The full report × view/download × data-group matrix for a role. */
export function PermissionMatrix({
  catalog,
  value,
  disabled,
  onChange,
}: {
  catalog: ReportCatalog;
  value: ReportPermission[];
  disabled?: boolean;
  onChange: (v: ReportPermission[]) => void;
}) {
  const byKey = new Map(value.map((p) => [p.reportKey, p]));
  return (
    <div className="divide-y divide-line">
      {catalog.reports.map((def) => (
        <PermissionRow
          key={def.key}
          def={def}
          groups={catalog.dataGroups}
          disabled={disabled}
          value={byKey.get(def.key) ?? { reportKey: def.key, canView: false, canDownload: false, dataGroups: [] }}
          onChange={(p) => onChange(catalog.reports.map((r) => (r.key === p.reportKey ? p : byKey.get(r.key) ?? { reportKey: r.key, canView: false, canDownload: false, dataGroups: [] })))}
        />
      ))}
    </div>
  );
}

/** One-line summary of a permission set, for collapsed lists. */
export function permissionSummary(rows: ReportPermission[]) {
  const view = rows.filter((r) => r.canView).length;
  const download = rows.filter((r) => r.canDownload).length;
  const sensitive = new Set(rows.flatMap((r) => r.dataGroups).filter((g) => g === "PERSONAL" || g === "PARENT_CONTACT" || g === "FEES"));
  return { view, download, sensitive: [...sensitive] };
}

export const GROUP_SHORT: Record<DataGroup, string> = {
  IDENTITY: "Identity",
  ACADEMIC: "Academic",
  PERSONAL: "Personal",
  PARENT_CONTACT: "Parent contact",
  FEES: "Fees",
};

export function SensitiveBadges({ groups }: { groups: DataGroup[] }) {
  if (!groups.length) return null;
  return (
    <span className="inline-flex flex-wrap gap-1">
      {groups.map((g) => <Badge key={g} tone="amber">{GROUP_SHORT[g]}</Badge>)}
    </span>
  );
}
