"use client";

import { useState } from "react";
import { PRESETS, useFilters, type Preset } from "@/lib/filters";
import { range } from "@/lib/format";
import { Button, Input, Select } from "./ui";

// Project and period, in one row above everything they filter.
export function FilterBar({ showProject = true, showPeriod = true }: { showProject?: boolean; showPeriod?: boolean }) {
  const { projects, project, preset, window, set } = useFilters();
  const [from, setFrom] = useState(window.from);
  const [to, setTo] = useState(window.to);

  return (
    <div className="mb-5 flex flex-col gap-3 rounded-lg border border-line bg-white p-3 sm:flex-row sm:flex-wrap sm:items-end">
      {showProject && projects.length > 1 && (
        <label className="flex min-w-0 flex-col gap-1 sm:w-64">
          <span className="text-xs font-medium text-ink-muted">Programme</span>
          <Select value={project?.projectId ?? ""} onChange={(e) => set({ project: e.target.value })}>
            {projects.map((p) => (
              <option key={p.projectId} value={p.projectId}>
                {p.displayName}
              </option>
            ))}
          </Select>
        </label>
      )}
      {showPeriod && (
        <>
          <label className="flex min-w-0 flex-col gap-1 sm:w-48">
            <span className="text-xs font-medium text-ink-muted">Period</span>
            <Select
              value={preset}
              onChange={(e) => {
                const p = e.target.value as Preset;
                set(p === "custom" ? { period: p, from: window.from, to: window.to } : { period: p, from: null, to: null });
              }}
            >
              {PRESETS.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.label}
                </option>
              ))}
              <option value="custom">Custom dates</option>
            </Select>
          </label>
          {preset === "custom" ? (
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (from && to) set({ period: "custom", from, to });
              }}
            >
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-ink-muted">From</span>
                <Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className="w-40" />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-ink-muted">To</span>
                <Input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} className="w-40" />
              </label>
              <Button type="submit">Apply</Button>
            </form>
          ) : (
            <p className="pb-2.5 text-sm text-ink-muted">{range(window)}</p>
          )}
        </>
      )}
    </div>
  );
}
