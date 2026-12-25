import { num, pct } from "@/lib/format";
import type { Summary } from "@/lib/types";
import { StatTile } from "./stat-tile";

const delta = (now: number | null, before: number | null) => (now == null || before == null ? null : now - before);

export function Kpis({ s, previousLabel }: { s: Summary & { previous: Summary }; previousLabel: string }) {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <StatTile label="Students enrolled" value={num(s.students)} sub="Active, in the programme's batches" />
      <StatTile
        label="Attendance"
        value={pct(s.attendance.pct)}
        sub={s.attendance.total ? `${num(s.attendance.hit)} of ${num(s.attendance.total)} marked class seats` : "No classes marked"}
        delta={delta(s.attendance.pct, s.previous.attendance.pct)}
        previousLabel={previousLabel}
      />
      <StatTile
        label="Average exam score"
        value={pct(s.score.avgPct)}
        sub={s.score.results ? `Across ${num(s.score.results)} exam results` : "No released results"}
        delta={delta(s.score.avgPct, s.previous.score.avgPct)}
        previousLabel={previousLabel}
      />
      <StatTile
        label="Assignments handed in"
        value={pct(s.submissions.pct)}
        sub={s.submissions.total ? `${num(s.submissions.hit)} of ${num(s.submissions.total)} due` : "Nothing due"}
        delta={delta(s.submissions.pct, s.previous.submissions.pct)}
        previousLabel={previousLabel}
      />
    </div>
  );
}

