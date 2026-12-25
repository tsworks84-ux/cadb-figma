export type Level = "FULL" | "SUMMARY" | "BENCHMARK";
export type DataGroup = "IDENTITY" | "ACADEMIC" | "PERSONAL" | "PARENT_CONTACT" | "FEES";

export interface Me {
  user: { name: string; email: string; mustChangePassword: boolean };
  partner: { displayName: string; brandColor: string | null };
  blockedReason: string | null;
  projects: {
    projectId: string;
    displayName: string;
    type: "SIP" | "ASP";
    /** schoolId is null for anonymised (Benchmark) schools. */
    schools: { schoolId: string | null; label: string; level: Level; named: boolean; city: string | null }[];
  }[];
  reports: { key: string; name: string; canDownload: boolean; dataGroups: DataGroup[] }[];
}

export interface Window {
  from: string;
  to: string;
}

export interface Rate {
  hit: number;
  total: number;
  pct: number | null;
}

export interface Score {
  avgPct: number | null;
  results: number;
}

export interface Summary {
  students: number;
  attendance: Rate;
  score: Score;
  submissions: Rate;
}

export interface Home {
  window: Window;
  previousWindow: Window;
  computedAt: string;
  total: Summary & { previous: Summary };
  schools: (Summary & { schoolId: string; name: string; city: string | null; level: Level; previous: Summary })[];
  hasComparison: boolean;
}

export interface SchoolOverview {
  window: Window;
  previousWindow: Window;
  computedAt: string;
  school: { schoolId: string; name: string; city: string | null; level: Level };
  project: { projectId: string; displayName: string };
  summary: Summary & { previous: Summary };
  sections: { enrolment: boolean; attendance: boolean; exams: boolean; assignments: boolean; students: boolean };
}

export interface Enrolment {
  computedAt: string;
  level: Level;
  total: number;
  grades: { gradeId: string | null; gradeName: string; students: number }[];
  batches: { batchId: string; batchName: string; gradeName: string | null; isArchived: boolean; shared: boolean; target: number | null; students: number }[] | null;
}

export interface RateSection {
  window: Window;
  computedAt: string;
  level: Level;
  total: Rate;
  grades: (Rate & { gradeId: string | null; gradeName: string })[];
  batches: (Rate & { batchId: string; batchName: string; gradeName: string | null; isArchived: boolean })[] | null;
  studentsAllowed: boolean;
  students: (Rate & { studentId: string; name: string; rollNumber: string | null })[] | null;
}

export interface ExamList {
  window: Window;
  computedAt: string;
  studentsAllowed: boolean;
  exams: { examId: string; name: string; examDate: string; maxMarks: number | null; appeared: number; absent: number; avgPct: number | null; highestPct: number | null; lowestPct: number | null }[];
}

export interface ExamDetail {
  exam: { examId: string; name: string; examDate: string; maxMarks: number | null; subjects: { name: string; maxMarks: number | null }[]; sat: number };
  rows: { studentId: string; name: string; rollNumber: string | null; attended: boolean; marks: (number | null)[]; total: number | null; pct: number | null; rank: number | null }[];
}

export interface StudentList {
  students: { studentId: string; name: string; rollNumber: string | null; gradeName: string | null; batches: string[]; enrolled: boolean }[];
}

export interface StudentCard {
  window: Window;
  identity: { studentId: string; name: string; rollNumber: string | null; studentCode: string; status: string; school: string; schoolId: string; gradeName: string | null; batches: string[] };
  academic: {
    attendance: Rate;
    submissions: Rate;
    score: Score;
    exams: { examId: string; name: string; examDate: string; attended: boolean; total: number | null; maxMarks: number | null; pct: number | null; rank: number | null; sat: number | null }[];
  } | null;
  personal: { gender: string | null; dateOfBirth: string | null } | null;
  parentContact: Record<string, string | null> | null;
  fees: { total: number; discount: number; paid: number; refunded: number; balance: number } | null;
}

export interface Comparison {
  window: Window;
  computedAt: string;
  count: number;
  /** Anonymised rows carry percentages only: students, hit, total and results are null. */
  schools: {
    key: string;
    schoolId: string | null;
    name: string;
    named: boolean;
    level: Level;
    students: number | null;
    attendance: { hit: number | null; total: number | null; pct: number | null };
    score: { avgPct: number | null; results: number | null };
    submissions: { hit: number | null; total: number | null; pct: number | null };
  }[];
  groupAverage: { attendance: number | null; score: number | null; submissions: number | null };
}
