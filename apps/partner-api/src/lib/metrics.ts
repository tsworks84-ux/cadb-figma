import { cadb } from "../db.js";
import { cacheKey, cached } from "./cache.js";

// Raw figures for one project, read from CADB through the read-only login.
//
// Who counts as "in the project" for a school: a student who is a member of
// one of the project's batches AND whose own Student.schoolId is that school.
// Batches can list several schools, so the batch alone is never enough; and a
// student with no school set belongs to no school here at all.
//
// Every query returns rows for the whole project (all its schools). Callers
// cut them down to the schools the user was granted, after the cache.
//
// Definitions match CADB's own dashboard (academics /overview/performance):
//  - attendance  = present ÷ marked, over classes that weren't cancelled
//  - score       = a student's exam total as a % of the exam's total marks
//                  (Exam.totalMarks, else the sum of per-subject max marks),
//                  only for exams whose results are released, and only for
//                  students who appeared and were not excluded
//  - submissions = (assignment, student) pairs handed in ÷ pairs due, where
//                  the pairs come from batch membership and only due dates
//                  before today count

export interface Window {
  from: string; // YYYY-MM-DD, inclusive
  to: string; // YYYY-MM-DD, inclusive
}

/** Today in India, as YYYY-MM-DD. CADB's dates are Indian calendar dates. */
export const todayIST = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

export function addDays(date: string, days: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export const daysBetween = (a: string, b: string) =>
  Math.round((new Date(`${b}T00:00:00Z`).getTime() - new Date(`${a}T00:00:00Z`).getTime()) / 86_400_000);

/** The window of the same length that ends the day before this one starts. */
export function previousWindow(w: Window): Window {
  const len = daysBetween(w.from, w.to) + 1;
  return { from: addDays(w.from, -len), to: addDays(w.from, -1) };
}

// ─── Membership ─────────────────────────────────────────────────────────────

export interface MemberRow {
  studentId: string;
  batchId: string;
  schoolId: string;
  gradeId: string | null;
  /** Student.status is ACTIVE (dropped or graduated students still count in history). */
  active: boolean;
  batchArchived: boolean;
}

export interface BatchRow {
  id: string;
  name: string;
  gradeId: string | null;
  targetStrength: number | null;
  isArchived: boolean;
  /** Every school the batch record lists. */
  schoolIds: string[];
}

export async function projectMembers(projectId: string, batchIds: string[]) {
  return cached(cacheKey("members", projectId, batchIds), async () => {
    if (batchIds.length === 0) return { members: [] as MemberRow[], batches: [] as BatchRow[] };
    const [members, batches] = await Promise.all([
      cadb.$queryRaw<MemberRow[]>`
        SELECT sb."studentId", sb."batchId", s."schoolId",
               COALESCE(s."gradeId", b."gradeId") AS "gradeId",
               (s.status = 'ACTIVE') AS active, b."isArchived" AS "batchArchived"
        FROM "StudentBatch" sb
        JOIN "Student" s ON s.id = sb."studentId"
        JOIN "Batch"   b ON b.id = sb."batchId"
        WHERE sb."batchId" = ANY(${batchIds}::text[])
          AND s."schoolId" IS NOT NULL
          AND NOT s."isArchived"`,
      cadb.$queryRaw<BatchRow[]>`
        SELECT id, name, "gradeId", "targetStrength", "isArchived",
               ARRAY(SELECT DISTINCT x FROM unnest(array_append("schoolIds", "schoolId")) x WHERE x IS NOT NULL) AS "schoolIds"
        FROM "Batch" WHERE id = ANY(${batchIds}::text[])`,
    ]);
    return { members, batches };
  });
}

// ─── Attendance ─────────────────────────────────────────────────────────────

export interface CountRow {
  studentId: string;
  /** null on the per-student total row, where a class linked to two of the student's batches counts once. */
  batchId: string | null;
  hit: number;
  total: number;
}

export async function projectAttendance(projectId: string, batchIds: string[], w: Window) {
  return cached(cacheKey("attendance", projectId, batchIds, w.from, w.to), async () => {
    if (batchIds.length === 0) return [] as CountRow[];
    return cadb.$queryRaw<CountRow[]>`
      WITH marked AS (
        SELECT sb."studentId", sb."batchId", sa."scheduleId", sa."isPresent"
        FROM "StudentBatch" sb
        JOIN "Student" s             ON s.id = sb."studentId" AND NOT s."isArchived" AND s."schoolId" IS NOT NULL
        JOIN "ScheduleBatch" scb     ON scb."batchId" = sb."batchId"
        JOIN "Schedule" sc           ON sc.id = scb."scheduleId"
        JOIN "ScheduleAttendance" sa ON sa."scheduleId" = sc.id AND sa."studentId" = sb."studentId"
        WHERE sb."batchId" = ANY(${batchIds}::text[])
          AND sc.status <> 'CANCELLED'
          AND sc.date >= ${w.from}::date AND sc.date <= ${w.to}::date
      )
      SELECT "studentId", "batchId",
             COUNT(*) FILTER (WHERE "isPresent")::int AS hit, COUNT(*)::int AS total
      FROM marked GROUP BY "studentId", "batchId"
      UNION ALL
      SELECT "studentId", NULL,
             COUNT(*) FILTER (WHERE "isPresent")::int, COUNT(*)::int
      FROM (SELECT DISTINCT "studentId", "scheduleId", "isPresent" FROM marked) d
      GROUP BY "studentId"`;
  });
}

// ─── Assignments ────────────────────────────────────────────────────────────

export async function projectSubmissions(projectId: string, batchIds: string[], w: Window) {
  // Assignments due today are still open, so the window stops at yesterday.
  const to = w.to < todayIST() ? w.to : addDays(todayIST(), -1);
  return cached(cacheKey("submissions", projectId, batchIds, w.from, to), async () => {
    if (batchIds.length === 0 || to < w.from) return [] as CountRow[];
    return cadb.$queryRaw<CountRow[]>`
      WITH due AS (
        SELECT sb."studentId", sb."batchId", a.id AS "assignmentId",
               (sub.status IS NOT NULL AND sub.status <> 'NOT_SUBMITTED') AS done
        FROM "StudentBatch" sb
        JOIN "Student" s          ON s.id = sb."studentId" AND NOT s."isArchived" AND s."schoolId" IS NOT NULL
        JOIN "AssignmentBatch" ab ON ab."batchId" = sb."batchId"
        JOIN "Assignment" a       ON a.id = ab."assignmentId"
        LEFT JOIN "AssignmentSubmission" sub ON sub."assignmentId" = a.id AND sub."studentId" = sb."studentId"
        WHERE sb."batchId" = ANY(${batchIds}::text[])
          AND a.status <> 'ARCHIVED'
          AND a."submissionDate" >= ${w.from}::date AND a."submissionDate" <= ${to}::date
      )
      SELECT "studentId", "batchId", COUNT(*) FILTER (WHERE done)::int AS hit, COUNT(*)::int AS total
      FROM due GROUP BY "studentId", "batchId"
      UNION ALL
      SELECT "studentId", NULL, COUNT(*) FILTER (WHERE done)::int, COUNT(*)::int
      FROM (SELECT DISTINCT "studentId", "assignmentId", done FROM due) d
      GROUP BY "studentId"`;
  });
}

// ─── Exams ──────────────────────────────────────────────────────────────────

export interface ExamRow {
  id: string;
  name: string;
  examDate: string;
  maxMarks: number | null;
  /** The project batches the exam was set for. */
  batchIds: string[];
}

export interface ResultRow {
  examId: string;
  studentId: string;
  attended: boolean;
  total: number | null;
  /** total ÷ the exam's max marks × 100; null when absent or the exam has no max. */
  pct: number | null;
}

/** Released exams set for at least one project batch, with every in-scope student's result. */
export async function projectExams(projectId: string, batchIds: string[], w: Window) {
  return cached(cacheKey("exams", projectId, batchIds, w.from, w.to), async () => {
    if (batchIds.length === 0) return { exams: [] as ExamRow[], results: [] as ResultRow[] };
    const exams = await cadb.$queryRaw<ExamRow[]>`
      SELECT e.id, e.name, to_char(e."examDate", 'YYYY-MM-DD') AS "examDate",
             COALESCE(e."totalMarks"::float8,
                      (SELECT CASE WHEN COUNT(*) > 0 AND COUNT(es."maxMarks") = COUNT(*) THEN SUM(es."maxMarks") END
                       FROM "ExamSubject" es WHERE es."examId" = e.id)) AS "maxMarks",
             ARRAY(SELECT eb."batchId" FROM "ExamBatch" eb
                   WHERE eb."examId" = e.id AND eb."batchId" = ANY(${batchIds}::text[])) AS "batchIds"
      FROM "Exam" e
      WHERE e."resultsReleasedAt" IS NOT NULL
        AND e.status NOT IN ('CANCELLED', 'ARCHIVED')
        AND e."examDate" >= ${w.from}::date AND e."examDate" <= ${w.to}::date
        AND EXISTS (SELECT 1 FROM "ExamBatch" eb WHERE eb."examId" = e.id AND eb."batchId" = ANY(${batchIds}::text[]))
      ORDER BY e."examDate" DESC, e.name`;
    if (exams.length === 0) return { exams, results: [] as ResultRow[] };

    // Results of students who belong to one of the exam's project batches.
    const results = await cadb.$queryRaw<{ examId: string; studentId: string; attended: boolean; total: number | null }[]>`
      SELECT r."examId", r."studentId", r.attended,
             CASE WHEN r.attended THEN (SELECT SUM(m.marks)::float8 FROM "ExamMark" m WHERE m."examResultId" = r.id AND m.marks IS NOT NULL) END AS total
      FROM "ExamResult" r
      JOIN "Student" s ON s.id = r."studentId" AND NOT s."isArchived" AND s."schoolId" IS NOT NULL
      WHERE r."examId" = ANY(${exams.map((e) => e.id)}::text[])
        AND NOT r."isExcluded"
        AND EXISTS (
          SELECT 1 FROM "ExamBatch" eb JOIN "StudentBatch" sb ON sb."batchId" = eb."batchId"
          WHERE eb."examId" = r."examId" AND sb."studentId" = r."studentId" AND eb."batchId" = ANY(${batchIds}::text[])
        )`;
    const max = new Map(exams.map((e) => [e.id, e.maxMarks]));
    return {
      exams,
      results: results.map((r) => {
        const m = max.get(r.examId);
        // Marks are stored as floats; keep totals to two places so 170.9 never reads 170.90000000000003.
        const total = r.total == null ? null : Math.round(r.total * 100) / 100;
        return { ...r, total, pct: r.attended && total != null && m && m > 0 ? (total / m) * 100 : null };
      }),
    };
  });
}

// ─── Aggregation ────────────────────────────────────────────────────────────

export interface Rate {
  hit: number;
  total: number;
  /** Percentage to one decimal, or null when there is nothing to measure. */
  pct: number | null;
}

export const round1 = (n: number) => Math.round(n * 10) / 10;
export const rate = (hit: number, total: number): Rate => ({ hit, total, pct: total > 0 ? round1((hit / total) * 100) : null });

/** Sum per-student count rows (the batchId = null totals) over a set of students. */
export function sumStudents(rows: CountRow[], students: Set<string>): Rate {
  let hit = 0;
  let total = 0;
  for (const r of rows) {
    if (r.batchId === null && students.has(r.studentId)) {
      hit += r.hit;
      total += r.total;
    }
  }
  return rate(hit, total);
}

/** Sum per-(student, batch) rows for one batch, over a set of students. */
export function sumBatch(rows: CountRow[], batchId: string, students: Set<string>): Rate {
  let hit = 0;
  let total = 0;
  for (const r of rows) {
    if (r.batchId === batchId && students.has(r.studentId)) {
      hit += r.hit;
      total += r.total;
    }
  }
  return rate(hit, total);
}

export interface ScoreSummary {
  /** Mean of students' exam percentages. */
  avgPct: number | null;
  /** Results that went into the mean (one per student per exam they appeared in). */
  results: number;
}

export function scoreOf(results: ResultRow[], students: Set<string>, examIds?: Set<string>): ScoreSummary {
  let sum = 0;
  let n = 0;
  for (const r of results) {
    if (r.pct == null || !students.has(r.studentId) || (examIds && !examIds.has(r.examId))) continue;
    sum += r.pct;
    n += 1;
  }
  return { avgPct: n > 0 ? round1(sum / n) : null, results: n };
}
