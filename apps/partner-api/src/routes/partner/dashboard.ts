import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { cadb } from "../../db.js";
import { logAccess } from "../../lib/accessLog.js";
import { gradeMap } from "../../lib/cadbLookups.js";
import {
  addDays,
  daysBetween,
  previousWindow,
  projectAttendance,
  projectExams,
  projectMembers,
  projectSubmissions,
  round1,
  scoreOf,
  sumBatch,
  sumStudents,
  todayIST,
  type BatchRow,
  type CountRow,
  type MemberRow,
  type ResultRow,
  type Window,
} from "../../lib/metrics.js";
import { requirePartner } from "../../lib/partnerAuth.js";
import { canView, denied, hasGroups, HttpError, projectScope, requireReport, requireSchool, type ProjectScope } from "../../lib/scope.js";

// Read-only data for partner-web. Every handler: resolve the user's scope for
// the project, check the report and the school level, read project-wide
// figures (cached), then cut them down to what this user may see. Field names
// in responses are an allow-list: nothing is passed through from CADB rows.

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.");
const MAX_DAYS = 400;

const baseQuery = z.object({ projectId: z.string().min(1).max(40), from: date.optional(), to: date.optional() });
const batchQuery = baseQuery.extend({ batchId: z.string().min(1).max(40).optional() });
const searchQuery = baseQuery.extend({ search: z.string().trim().max(80).optional() });
const schoolParams = z.object({ schoolId: z.string().min(1).max(40) });
const examParams = schoolParams.extend({ examId: z.string().min(1).max(40) });
const studentParams = z.object({ studentId: z.string().min(1).max(40) });

function windowOf(q: { from?: string; to?: string }): Window {
  const to = q.to ?? todayIST();
  const from = q.from ?? addDays(to, -29);
  if (from > to) throw new HttpError(400, "The start date is after the end date.");
  if (daysBetween(from, to) + 1 > MAX_DAYS) throw new HttpError(400, `Pick a period of at most ${MAX_DAYS} days.`);
  return { from, to };
}

// ─── Shaping helpers ────────────────────────────────────────────────────────

interface SchoolCut {
  /** Every in-scope student of the school, including dropped ones, for history. */
  all: Set<string>;
  /** Students counted as enrolled now: ACTIVE, in a batch that isn't archived. */
  enrolled: Set<string>;
  members: MemberRow[];
}

const cutSchool = (members: MemberRow[], schoolId: string) => cutSchools(members, new Set([schoolId]));

function cutSchools(members: MemberRow[], schoolIds: Set<string>): SchoolCut {
  const mine = members.filter((m) => schoolIds.has(m.schoolId));
  return {
    all: new Set(mine.map((m) => m.studentId)),
    enrolled: new Set(mine.filter((m) => m.active && !m.batchArchived).map((m) => m.studentId)),
    members: mine,
  };
}

interface Figures {
  attendance: CountRow[];
  submissions: CountRow[];
  results: ResultRow[];
}

const summaryOf = (cut: SchoolCut, f: Figures) => ({
  students: cut.enrolled.size,
  attendance: sumStudents(f.attendance, cut.all),
  score: scoreOf(f.results, cut.all),
  submissions: sumStudents(f.submissions, cut.all),
});

async function figures(scope: ProjectScope, w: Window): Promise<Figures & { computedAt: Date }> {
  const [att, sub, ex] = await Promise.all([
    projectAttendance(scope.projectId, scope.batchIds, w),
    projectSubmissions(scope.projectId, scope.batchIds, w),
    projectExams(scope.projectId, scope.batchIds, w),
  ]);
  const computedAt = [att.computedAt, sub.computedAt, ex.computedAt].sort((a, b) => a.getTime() - b.getTime())[0];
  return { attendance: att.value, submissions: sub.value, results: ex.value.results, computedAt };
}

/** One student → the grade we group them under (their own grade, else their batch's). */
function gradeOfStudents(members: MemberRow[]) {
  const out = new Map<string, string | null>();
  for (const m of members) if (!out.has(m.studentId) || out.get(m.studentId) == null) out.set(m.studentId, m.gradeId);
  return out;
}

async function gradeGroups(cut: SchoolCut) {
  const grades = await gradeMap();
  const byStudent = gradeOfStudents(cut.members);
  const groups = new Map<string, Set<string>>();
  for (const [studentId, gradeId] of byStudent) {
    const key = gradeId ?? "";
    if (!groups.has(key)) groups.set(key, new Set());
    groups.get(key)!.add(studentId);
  }
  return [...groups.entries()]
    .map(([gradeId, students]) => ({
      gradeId: gradeId || null,
      gradeName: gradeId ? (grades.get(gradeId)?.name ?? "—") : "No grade",
      sort: gradeId ? (grades.get(gradeId)?.sortOrder ?? 999) : 1000,
      students,
    }))
    .sort((a, b) => a.sort - b.sort || a.gradeName.localeCompare(b.gradeName));
}

/**
 * The batches a Full-level school has students in, with only that school's
 * students counted. A batch that also lists or holds another school's
 * students is marked shared, and its target (set for the whole batch) is not
 * shown, because comparing it to one school's head-count would mislead.
 */
async function batchGroups(cut: SchoolCut, allMembers: MemberRow[], batches: BatchRow[], schoolId: string) {
  const grades = await gradeMap();
  const byId = new Map(batches.map((b) => [b.id, b]));
  const groups = new Map<string, { all: Set<string>; enrolled: Set<string> }>();
  for (const m of cut.members) {
    if (!groups.has(m.batchId)) groups.set(m.batchId, { all: new Set(), enrolled: new Set() });
    const g = groups.get(m.batchId)!;
    g.all.add(m.studentId);
    if (m.active && !m.batchArchived) g.enrolled.add(m.studentId);
  }
  return [...groups.entries()]
    .map(([batchId, g]) => {
      const b = byId.get(batchId);
      const shared =
        (b?.schoolIds.some((s) => s !== schoolId) ?? false) || allMembers.some((m) => m.batchId === batchId && m.schoolId !== schoolId);
      return {
        batchId,
        batchName: b?.name ?? "—",
        gradeName: b?.gradeId ? (grades.get(b.gradeId)?.name ?? null) : null,
        isArchived: b?.isArchived ?? false,
        shared,
        target: shared ? null : (b?.targetStrength ?? null),
        students: g,
      };
    })
    .sort((a, b) => Number(a.isArchived) - Number(b.isArchived) || a.batchName.localeCompare(b.batchName));
}

const fullName = (s: { firstName: string; middleName: string | null; lastName: string }) =>
  [s.firstName, s.middleName, s.lastName].filter(Boolean).join(" ");

async function studentNames(ids: string[]) {
  if (ids.length === 0) return new Map<string, { name: string; rollNumber: string | null }>();
  const rows = await cadb.student.findMany({
    where: { id: { in: ids } },
    select: { id: true, firstName: true, middleName: true, lastName: true, rollNumber: true },
  });
  return new Map(rows.map((s) => [s.id, { name: fullName(s), rollNumber: s.rollNumber }]));
}

const sortByName = <T extends { name: string }>(rows: T[]) => rows.sort((a, b) => a.name.localeCompare(b.name));

// ─── Routes ─────────────────────────────────────────────────────────────────

export async function partnerDashboardRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requirePartner);

  const ctx = async (request: FastifyRequest, projectId: string) => projectScope(request.partner!, projectId);

  // Headline numbers for every school the user may see by name.
  app.get("/home", async (request) => {
    const q = baseQuery.parse(request.query);
    const w = windowOf(q);
    const me = request.partner!;
    requireReport(me, "school_overview");
    const scope = await ctx(request, q.projectId);
    const prev = previousWindow(w);
    const [members, now, before] = await Promise.all([
      projectMembers(scope.projectId, scope.batchIds),
      figures(scope, w),
      figures(scope, prev),
    ]);

    const named = scope.schools.filter((s) => s.named);
    const schools = named.map((s) => {
      const cut = cutSchool(members.value.members, s.schoolId);
      return { schoolId: s.schoolId, name: s.label, city: s.city, level: s.level, ...summaryOf(cut, now), previous: summaryOf(cut, before) };
    });
    // Total across the named schools only; Benchmark schools never add to it.
    const namedIds = new Set(named.map((s) => s.schoolId));
    const total = cutSchools(members.value.members, namedIds);

    await logAccess(request, { action: "VIEW", reportKey: "school_overview", projectId: scope.projectId, schoolIds: named.map((s) => s.schoolId), filters: { ...w, screen: "home" } });
    return {
      window: w,
      previousWindow: prev,
      computedAt: now.computedAt,
      total: { ...summaryOf(total, now), previous: summaryOf(total, before) },
      schools,
      hasComparison: canView(me, "group_benchmark") && scope.schools.length > 1,
    };
  });

  // School overview: the same headline numbers for one school, plus which
  // sections the user may open for it.
  app.get("/schools/:schoolId", async (request) => {
    const { schoolId } = schoolParams.parse(request.params);
    const q = baseQuery.parse(request.query);
    const w = windowOf(q);
    const me = request.partner!;
    requireReport(me, "school_overview");
    const scope = await ctx(request, q.projectId);
    const school = requireSchool(scope, schoolId, "school_overview");
    const prev = previousWindow(w);
    const [members, now, before] = await Promise.all([projectMembers(scope.projectId, scope.batchIds), figures(scope, w), figures(scope, prev)]);
    const cut = cutSchool(members.value.members, schoolId);

    const sectionOpen = (key: string) => {
      try {
        requireReport(me, key);
        requireSchool(scope, schoolId, key);
        return true;
      } catch {
        return false;
      }
    };

    await logAccess(request, { action: "VIEW", reportKey: "school_overview", projectId: scope.projectId, schoolIds: [schoolId], filters: { ...w } });
    return {
      window: w,
      previousWindow: prev,
      computedAt: now.computedAt,
      school: { schoolId, name: school.label, city: school.city, level: school.level },
      project: { projectId: scope.projectId, displayName: scope.displayName },
      summary: { ...summaryOf(cut, now), previous: summaryOf(cut, before) },
      sections: {
        enrolment: sectionOpen("enrolment_vs_target"),
        attendance: sectionOpen("attendance"),
        exams: sectionOpen("exam_results"),
        assignments: sectionOpen("assignment_submissions"),
        students: sectionOpen("student_card") && hasGroups(dataGroupsOf(me, "student_card"), "IDENTITY"),
      },
    };
  });

  app.get("/schools/:schoolId/enrolment", async (request) => {
    const { schoolId } = schoolParams.parse(request.params);
    const q = baseQuery.parse(request.query);
    const me = request.partner!;
    requireReport(me, "enrolment_vs_target");
    const scope = await ctx(request, q.projectId);
    const school = requireSchool(scope, schoolId, "enrolment_vs_target");
    const members = await projectMembers(scope.projectId, scope.batchIds);
    const cut = cutSchool(members.value.members, schoolId);
    const enrolledCut = { ...cut, members: cut.members.filter((m) => cut.enrolled.has(m.studentId)) };

    const grades = (await gradeGroups(enrolledCut)).map((g) => ({ gradeId: g.gradeId, gradeName: g.gradeName, students: g.students.size }));
    const batches =
      school.level === "FULL"
        ? (await batchGroups(cut, members.value.members, members.value.batches, schoolId)).map((b) => ({
            batchId: b.batchId,
            batchName: b.batchName,
            gradeName: b.gradeName,
            isArchived: b.isArchived,
            shared: b.shared,
            target: b.target,
            students: b.students.enrolled.size,
          }))
        : null;

    await logAccess(request, { action: "VIEW", reportKey: "enrolment_vs_target", projectId: scope.projectId, schoolIds: [schoolId] });
    return { computedAt: members.computedAt, level: school.level, total: cut.enrolled.size, grades, batches };
  });

  // Attendance and assignment submissions share a shape: totals by grade,
  // by batch at Full, and student by student for one batch at Full when the
  // role includes identity and academic data.
  const rateSection = (reportKey: "attendance" | "assignment_submissions", load: (scope: ProjectScope, w: Window) => Promise<{ value: CountRow[]; computedAt: Date }>) =>
    async (request: FastifyRequest) => {
      const { schoolId } = schoolParams.parse(request.params);
      const q = batchQuery.parse(request.query);
      const w = windowOf(q);
      const me = request.partner!;
      const perm = requireReport(me, reportKey);
      const scope = await ctx(request, q.projectId);
      const school = requireSchool(scope, schoolId, reportKey);
      const [members, rows] = await Promise.all([projectMembers(scope.projectId, scope.batchIds), load(scope, w)]);
      const cut = cutSchool(members.value.members, schoolId);

      const grades = (await gradeGroups(cut)).map((g) => ({ gradeId: g.gradeId, gradeName: g.gradeName, ...sumStudents(rows.value, g.students) }));
      const full = school.level === "FULL";
      const batchList = full ? await batchGroups(cut, members.value.members, members.value.batches, schoolId) : [];
      const batches = full
        ? batchList.map((b) => ({ batchId: b.batchId, batchName: b.batchName, gradeName: b.gradeName, isArchived: b.isArchived, ...sumBatch(rows.value, b.batchId, b.students.all) }))
        : null;

      const studentsAllowed = full && hasGroups(perm.dataGroups, "IDENTITY", "ACADEMIC");
      let students: { studentId: string; name: string; rollNumber: string | null; hit: number; total: number; pct: number | null }[] | null = null;
      if (q.batchId) {
        const batch = batchList.find((b) => b.batchId === q.batchId);
        if (!batch || !studentsAllowed) throw denied();
        const ids = [...batch.students.all];
        const names = await studentNames(ids);
        students = sortByName(
          ids.map((id) => {
            const r = sumBatch(rows.value, batch.batchId, new Set([id]));
            return { studentId: id, name: names.get(id)?.name ?? "—", rollNumber: names.get(id)?.rollNumber ?? null, ...r };
          }),
        );
      }

      await logAccess(request, {
        action: "VIEW",
        reportKey,
        projectId: scope.projectId,
        schoolIds: [schoolId],
        filters: { ...w, ...(q.batchId ? { batchId: q.batchId } : {}) },
        rowCount: students?.length,
      });
      return {
        window: w,
        computedAt: rows.computedAt,
        level: school.level,
        total: sumStudents(rows.value, cut.all),
        grades,
        batches,
        studentsAllowed,
        students,
      };
    };

  app.get("/schools/:schoolId/attendance", rateSection("attendance", (s, w) => projectAttendance(s.projectId, s.batchIds, w)));
  app.get("/schools/:schoolId/assignments", rateSection("assignment_submissions", (s, w) => projectSubmissions(s.projectId, s.batchIds, w)));

  // Released exams this school's students sat, with the school's average.
  app.get("/schools/:schoolId/exams", async (request) => {
    const { schoolId } = schoolParams.parse(request.params);
    const q = baseQuery.parse(request.query);
    const w = windowOf(q);
    const me = request.partner!;
    const perm = requireReport(me, "exam_results");
    const scope = await ctx(request, q.projectId);
    requireSchool(scope, schoolId, "exam_results");
    const [members, ex] = await Promise.all([projectMembers(scope.projectId, scope.batchIds), projectExams(scope.projectId, scope.batchIds, w)]);
    const cut = cutSchool(members.value.members, schoolId);

    const exams = ex.value.exams
      .map((e) => {
        const mine = ex.value.results.filter((r) => r.examId === e.id && cut.all.has(r.studentId));
        const appeared = mine.filter((r) => r.attended);
        const pcts = appeared.map((r) => r.pct).filter((p): p is number => p != null);
        return {
          examId: e.id,
          name: e.name,
          examDate: e.examDate,
          maxMarks: e.maxMarks,
          appeared: appeared.length,
          absent: mine.length - appeared.length,
          avgPct: pcts.length ? round1(pcts.reduce((a, b) => a + b, 0) / pcts.length) : null,
          highestPct: pcts.length ? round1(Math.max(...pcts)) : null,
          lowestPct: pcts.length ? round1(Math.min(...pcts)) : null,
        };
      })
      .filter((e) => e.appeared + e.absent > 0);

    await logAccess(request, { action: "VIEW", reportKey: "exam_results", projectId: scope.projectId, schoolIds: [schoolId], filters: { ...w } });
    return { window: w, computedAt: ex.computedAt, exams, studentsAllowed: hasGroups(perm.dataGroups, "IDENTITY", "ACADEMIC") };
  });

  // One exam, student by student, for one school. Ranks are among everyone
  // who sat the exam, as on the student's own report; other schools'
  // students are never listed.
  app.get("/schools/:schoolId/exams/:examId", async (request) => {
    const { schoolId, examId } = examParams.parse(request.params);
    const q = baseQuery.parse(request.query);
    const me = request.partner!;
    const perm = requireReport(me, "exam_results");
    if (!hasGroups(perm.dataGroups, "IDENTITY", "ACADEMIC")) throw denied();
    const scope = await ctx(request, q.projectId);
    requireSchool(scope, schoolId, "exam_results");
    const members = await projectMembers(scope.projectId, scope.batchIds);
    const cut = cutSchool(members.value.members, schoolId);

    const exam = await cadb.exam.findFirst({
      where: {
        id: examId,
        resultsReleasedAt: { not: null },
        status: { notIn: ["CANCELLED", "ARCHIVED"] },
        batches: { some: { batchId: { in: scope.batchIds } } },
      },
      select: {
        id: true,
        name: true,
        examDate: true,
        totalMarks: true,
        subjects: { select: { paperNum: true, subjectSlot: true, maxMarks: true, subject: { select: { name: true } } }, orderBy: [{ paperNum: "asc" }, { subjectSlot: "asc" }] },
        batches: { select: { batchId: true } },
      },
    });
    if (!exam) throw denied();
    const examBatches = new Set(exam.batches.map((b) => b.batchId).filter((b) => scope.batchIds.includes(b)));
    // This school's students who belong to one of the exam's project batches.
    const eligible = new Set(cut.members.filter((m) => examBatches.has(m.batchId)).map((m) => m.studentId));
    // An exam this school had nobody in is "not available", the same as one
    // that doesn't exist, so its name and head-count never leak.
    if (eligible.size === 0) throw denied();

    const ranked = await cadb.$queryRaw<{ studentId: string; total: number; rank: number }[]>`
      WITH totals AS (
        SELECT r."studentId", SUM(m.marks)::float8 AS total
        FROM "ExamResult" r
        JOIN "Student" s ON s.id = r."studentId" AND NOT s."isArchived"
        JOIN "ExamMark" m ON m."examResultId" = r.id AND m.marks IS NOT NULL
        WHERE r."examId" = ${exam.id} AND r.attended AND NOT r."isExcluded"
        GROUP BY r."studentId"
      )
      SELECT "studentId", total, RANK() OVER (ORDER BY total DESC)::int AS rank FROM totals`;
    const rankOf = new Map(ranked.map((r) => [r.studentId, r]));

    const results = await cadb.examResult.findMany({
      where: { examId: exam.id, isExcluded: false, studentId: { in: [...eligible] } },
      select: { studentId: true, attended: true, marks: { select: { paperNum: true, subjectSlot: true, marks: true } } },
    });
    const names = await studentNames(results.map((r) => r.studentId));
    const max =
      exam.totalMarks ??
      (exam.subjects.length > 0 && exam.subjects.every((s) => s.maxMarks != null) ? exam.subjects.reduce((a, s) => a + (s.maxMarks ?? 0), 0) : null);

    const rows = results.map((r) => {
      const rank = rankOf.get(r.studentId);
      const total = r.attended && rank ? Math.round(rank.total * 100) / 100 : null;
      return {
        studentId: r.studentId,
        name: names.get(r.studentId)?.name ?? "—",
        rollNumber: names.get(r.studentId)?.rollNumber ?? null,
        attended: r.attended,
        marks: exam.subjects.map((s) => (r.attended ? (r.marks.find((m) => m.paperNum === s.paperNum && m.subjectSlot === s.subjectSlot)?.marks ?? null) : null)),
        total,
        pct: total != null && max ? round1((total / max) * 100) : null,
        rank: r.attended ? (rank?.rank ?? null) : null,
      };
    });
    rows.sort((a, b) => (b.total ?? -1) - (a.total ?? -1) || a.name.localeCompare(b.name));

    await logAccess(request, { action: "VIEW", reportKey: "exam_results", projectId: scope.projectId, schoolIds: [schoolId], filters: { examId }, rowCount: rows.length });
    return {
      exam: {
        examId: exam.id,
        name: exam.name,
        examDate: exam.examDate.toISOString().slice(0, 10),
        maxMarks: max,
        subjects: exam.subjects.map((s) => ({ name: s.subject?.name ?? `Paper ${s.paperNum} · ${s.subjectSlot}`, maxMarks: s.maxMarks })),
        sat: ranked.length,
      },
      rows,
    };
  });

  // Students of one Full-level school, for opening a student card.
  app.get("/schools/:schoolId/students", async (request) => {
    const { schoolId } = schoolParams.parse(request.params);
    const q = searchQuery.parse(request.query);
    const me = request.partner!;
    const perm = requireReport(me, "student_card");
    if (!hasGroups(perm.dataGroups, "IDENTITY")) throw denied();
    const scope = await ctx(request, q.projectId);
    requireSchool(scope, schoolId, "student_card");
    const members = await projectMembers(scope.projectId, scope.batchIds);
    const cut = cutSchool(members.value.members, schoolId);
    const grades = await gradeMap();
    const batchName = new Map(members.value.batches.map((b) => [b.id, b.name]));
    const names = await studentNames([...cut.all]);
    const gradeOf = gradeOfStudents(cut.members);
    const needle = q.search?.toLowerCase();

    const rows = sortByName(
      [...cut.all].map((id) => ({
        studentId: id,
        name: names.get(id)?.name ?? "—",
        rollNumber: names.get(id)?.rollNumber ?? null,
        gradeName: grades.get(gradeOf.get(id) ?? "")?.name ?? null,
        batches: cut.members.filter((m) => m.studentId === id).map((m) => batchName.get(m.batchId) ?? "—"),
        enrolled: cut.enrolled.has(id),
      })),
    ).filter((r) => !needle || r.name.toLowerCase().includes(needle) || (r.rollNumber ?? "").toLowerCase().includes(needle));

    await logAccess(request, { action: "VIEW", reportKey: "student_card", projectId: scope.projectId, schoolIds: [schoolId], filters: q.search ? { search: q.search } : undefined, rowCount: rows.length });
    return { students: rows };
  });

  // One student's card. The student must belong to a Full-level school of the
  // project and be in one of its batches; data groups decide which sections
  // are filled.
  app.get("/students/:studentId", async (request) => {
    const { studentId } = studentParams.parse(request.params);
    const q = baseQuery.parse(request.query);
    const w = windowOf(q);
    const me = request.partner!;
    const perm = requireReport(me, "student_card");
    if (!hasGroups(perm.dataGroups, "IDENTITY")) throw denied();
    const scope = await ctx(request, q.projectId);
    const members = await projectMembers(scope.projectId, scope.batchIds);
    const mine = members.value.members.filter((m) => m.studentId === studentId);
    if (mine.length === 0) throw denied();
    const school = requireSchool(scope, mine[0].schoolId, "student_card");

    const groups = perm.dataGroups;
    const s = await cadb.student.findUniqueOrThrow({
      where: { id: studentId },
      select: {
        firstName: true, middleName: true, lastName: true, rollNumber: true, studentCode: true, status: true,
        ...(hasGroups(groups, "PERSONAL") ? { gender: true, dateOfBirth: true } : {}),
        ...(hasGroups(groups, "PARENT_CONTACT")
          ? { parentName: true, parentPhone: true, parentEmail: true, parentRelation: true, motherName: true, motherPhone: true, motherEmail: true, address: true }
          : {}),
        ...(hasGroups(groups, "FEES") ? { totalFee: true, paidFee: true, discountAmount: true, refundAmount: true } : {}),
      },
    });
    const grades = await gradeMap();
    const batchById = new Map(members.value.batches.map((b) => [b.id, b]));
    const gradeId = gradeOfStudents(mine).get(studentId) ?? null;

    let academic = null;
    if (hasGroups(groups, "ACADEMIC")) {
      const [att, sub, ex] = await Promise.all([
        projectAttendance(scope.projectId, scope.batchIds, w),
        projectSubmissions(scope.projectId, scope.batchIds, w),
        projectExams(scope.projectId, scope.batchIds, w),
      ]);
      const only = new Set([studentId]);
      const myResults = ex.value.results.filter((r) => r.studentId === studentId);
      const ranks = myResults.length
        ? await cadb.$queryRaw<{ examId: string; rank: number; sat: number }[]>`
            WITH totals AS (
              SELECT r."examId", r."studentId", SUM(m.marks)::float8 AS total
              FROM "ExamResult" r
              JOIN "Student" s ON s.id = r."studentId" AND NOT s."isArchived"
              JOIN "ExamMark" m ON m."examResultId" = r.id AND m.marks IS NOT NULL
              WHERE r."examId" = ANY(${myResults.map((r) => r.examId)}::text[]) AND r.attended AND NOT r."isExcluded"
              GROUP BY r."examId", r."studentId"
            ), ranked AS (
              SELECT "examId", "studentId", RANK() OVER (PARTITION BY "examId" ORDER BY total DESC)::int AS rank,
                     COUNT(*) OVER (PARTITION BY "examId")::int AS sat
              FROM totals
            )
            SELECT "examId", rank, sat FROM ranked WHERE "studentId" = ${studentId}`
        : [];
      const rankBy = new Map(ranks.map((r) => [r.examId, r]));
      const examById = new Map(ex.value.exams.map((e) => [e.id, e]));
      academic = {
        attendance: sumStudents(att.value, only),
        submissions: sumStudents(sub.value, only),
        score: scoreOf(ex.value.results, only),
        exams: myResults
          .map((r) => {
            const e = examById.get(r.examId)!;
            return {
              examId: r.examId,
              name: e.name,
              examDate: e.examDate,
              attended: r.attended,
              total: r.total,
              maxMarks: e.maxMarks,
              pct: r.pct != null ? round1(r.pct) : null,
              rank: rankBy.get(r.examId)?.rank ?? null,
              sat: rankBy.get(r.examId)?.sat ?? null,
            };
          })
          .sort((a, b) => b.examDate.localeCompare(a.examDate)),
      };
    }

    const pick = <K extends string>(keys: K[]) => Object.fromEntries(keys.map((k) => [k, (s as Record<string, unknown>)[k] ?? null]));
    await logAccess(request, { action: "VIEW", reportKey: "student_card", projectId: scope.projectId, schoolIds: [school.schoolId], filters: { studentId, ...w }, rowCount: 1 });
    return {
      window: w,
      identity: {
        studentId,
        name: fullName(s),
        rollNumber: s.rollNumber,
        studentCode: s.studentCode,
        status: s.status,
        school: school.label,
        schoolId: school.schoolId,
        gradeName: gradeId ? (grades.get(gradeId)?.name ?? null) : null,
        batches: mine.map((m) => batchById.get(m.batchId)?.name ?? "—"),
      },
      academic,
      personal: hasGroups(groups, "PERSONAL")
        ? { gender: (s as { gender?: string | null }).gender ?? null, dateOfBirth: (s as { dateOfBirth?: Date | null }).dateOfBirth?.toISOString().slice(0, 10) ?? null }
        : null,
      parentContact: hasGroups(groups, "PARENT_CONTACT")
        ? pick(["parentName", "parentRelation", "parentPhone", "parentEmail", "motherName", "motherPhone", "motherEmail", "address"])
        : null,
      fees: hasGroups(groups, "FEES")
        ? (() => {
            const f = s as { totalFee?: number | null; paidFee?: number | null; discountAmount?: number | null; refundAmount?: number | null };
            const total = Number(f.totalFee ?? 0);
            const paid = Number(f.paidFee ?? 0);
            const discount = Number(f.discountAmount ?? 0);
            const refunded = Number(f.refundAmount ?? 0);
            return { total, discount, paid, refunded, balance: Math.max(0, total - discount - (paid - refunded)) };
          })()
        : null,
    };
  });

  // Schools side by side. Full and Summary schools are named; Benchmark
  // schools appear as "School N" with no city or other detail.
  //
  // The comparison is a report in its own right: granting group_benchmark
  // grants these three measures for every school in it, the user's own
  // included, whatever their other reports say. Roles are set up with that
  // in mind (the admin console describes the report the same way).
  app.get("/comparison", async (request) => {
    const q = baseQuery.parse(request.query);
    const w = windowOf(q);
    const me = request.partner!;
    requireReport(me, "group_benchmark");
    const scope = await ctx(request, q.projectId);
    const [members, now] = await Promise.all([projectMembers(scope.projectId, scope.batchIds), figures(scope, w)]);
    // Anonymised schools get percentages only: a head-count or a denominator
    // ("412 students", "1,155 class seats") is often enough to tell which
    // school "School 3" is.
    const pctOnly = (r: { pct: number | null }) => ({ hit: null, total: null, pct: r.pct });
    const schools = scope.schools.map((s) => {
      const cut = cutSchool(members.value.members, s.schoolId);
      const sum = summaryOf(cut, now);
      const base = { key: s.named ? s.schoolId : `anon-${s.label}`, schoolId: s.named ? s.schoolId : null, name: s.label, named: s.named, level: s.level };
      return s.named
        ? { ...base, ...sum }
        : { ...base, students: null, attendance: pctOnly(sum.attendance), score: { avgPct: sum.score.avgPct, results: null }, submissions: pctOnly(sum.submissions) };
    });
    const all = schools.length;
    const avg = (pick: (x: (typeof schools)[number]) => number | null) => {
      const xs = schools.map(pick).filter((v): v is number => v != null);
      return xs.length ? round1(xs.reduce((a, b) => a + b, 0) / xs.length) : null;
    };
    await logAccess(request, { action: "VIEW", reportKey: "group_benchmark", projectId: scope.projectId, schoolIds: scope.schools.map((s) => s.schoolId), filters: { ...w } });
    return {
      window: w,
      computedAt: now.computedAt,
      schools,
      groupAverage: { attendance: avg((x) => x.attendance.pct), score: avg((x) => x.score.avgPct), submissions: avg((x) => x.submissions.pct) },
      count: all,
    };
  });
}

function dataGroupsOf(partner: NonNullable<FastifyRequest["partner"]>, key: string) {
  return partner.access.reports.find((r) => r.reportKey === key)?.dataGroups ?? [];
}
