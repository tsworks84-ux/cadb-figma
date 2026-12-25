import clsx from "clsx";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";

// A headline figure with its change against the previous period of the same
// length. Every measure here is "higher is better", so up reads as good. The
// change carries an arrow and words, never colour alone.

export function StatTile({
  label,
  value,
  sub,
  delta,
  deltaUnit = "pts",
  previousLabel,
}: {
  label: string;
  value: string;
  sub?: string;
  /** Current minus previous; null when either side has nothing to measure. */
  delta?: number | null;
  deltaUnit?: "pts" | "students";
  previousLabel?: string;
}) {
  const d = delta == null ? null : Math.round(delta * 10) / 10;
  const dir = d == null ? null : d > 0 ? "up" : d < 0 ? "down" : "flat";
  const Icon = dir === "up" ? ArrowUpRight : dir === "down" ? ArrowDownRight : Minus;
  const amount = d == null ? "" : `${d > 0 ? "+" : d < 0 ? "−" : "±"}${Math.abs(d).toFixed(deltaUnit === "pts" ? 1 : 0)}${deltaUnit === "pts" ? " pts" : ""}`;
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-lg border border-line bg-white px-4 py-3">
      <p className="text-sm text-ink-muted">{label}</p>
      <p className="tabular text-2xl font-semibold text-ink sm:text-3xl">{value}</p>
      {sub && <p className="text-xs text-ink-muted">{sub}</p>}
      {dir && (
        <p
          className={clsx(
            "flex items-center gap-1 text-xs font-medium",
            dir === "up" && "text-emerald-700",
            dir === "down" && "text-red-700",
            dir === "flat" && "text-ink-muted",
          )}
        >
          <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
          <span className="tabular">{amount}</span>
          <span className="font-normal text-ink-muted">{previousLabel ?? "vs previous period"}</span>
        </p>
      )}
      {delta === null && previousLabel && <p className="text-xs text-ink-muted">No figure for the previous period</p>}
    </div>
  );
}
