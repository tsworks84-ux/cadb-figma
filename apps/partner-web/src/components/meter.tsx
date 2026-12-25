import clsx from "clsx";

// A percentage against 100: one hue, the track a lighter step of the same hue.
// Always shown beside its figure, so the bar is never read alone.
export function Meter({ value, className, tone = "brand", label }: { value: number | null; className?: string; tone?: "brand" | "context"; label?: string }) {
  const w = value == null ? 0 : Math.max(0, Math.min(100, value));
  return (
    <div
      className={clsx("h-2 w-full overflow-hidden rounded-full", tone === "brand" ? "bg-brand/15" : "bg-context/20", className)}
      role="meter"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value ?? undefined}
      aria-label={label}
    >
      {w > 0 && <div className={clsx("h-full rounded-full", tone === "brand" ? "bg-brand" : "bg-context")} style={{ width: `${w}%` }} />}
    </div>
  );
}

/** Figure + meter in one table cell; the bar drops under the figure on narrow screens. */
export function PctCell({ pct, of, label }: { pct: number | null; of?: string; label?: string }) {
  return (
    <div className="flex min-w-[9rem] items-center gap-3">
      <span className="tabular w-14 shrink-0 text-right text-sm font-medium text-ink">{pct == null ? "—" : `${pct.toFixed(1)}%`}</span>
      <Meter value={pct} label={label} className="flex-1" />
      {of && <span className="tabular hidden shrink-0 text-xs text-ink-muted sm:inline">{of}</span>}
    </div>
  );
}
