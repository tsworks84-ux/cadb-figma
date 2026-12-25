const nf = new Intl.NumberFormat("en-IN");
const cf = new Intl.NumberFormat("en-IN", { notation: "compact", maximumFractionDigits: 1 });

export const num = (n: number | null | undefined) => (n == null ? "—" : n >= 100_000 ? cf.format(n) : nf.format(n));
export const pct = (n: number | null | undefined) => (n == null ? "—" : `${n.toFixed(1)}%`);
export const money = (n: number | null | undefined) =>
  n == null ? "—" : new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(n);

const df = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
export const date = (iso: string | null | undefined) => (iso ? df.format(new Date(`${iso.slice(0, 10)}T00:00:00Z`)) : "—");

/** "1 Nov – 30 Nov 2026" */
export function range(w: { from: string; to: string }) {
  const sameYear = w.from.slice(0, 4) === w.to.slice(0, 4);
  const short = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
  const from = new Date(`${w.from}T00:00:00Z`);
  return `${sameYear ? short.format(from) : df.format(from)} – ${df.format(new Date(`${w.to}T00:00:00Z`))}`;
}

export const levelName = { FULL: "Full", SUMMARY: "Summary", BENCHMARK: "Benchmark" } as const;
