export type ClassId = string;
export type DashboardRange = "week" | "month" | "school-year";

export interface Classroom {
  id: ClassId;
  name: string;
  shortLabel: string;
  accent: string;
  createdAt: string;
  updatedAt: string;
}

export interface Settings {
  password: string;
  firstLaunchAt: string;
  appTitle: string;
  classrooms: Classroom[];
}

export interface Student {
  id: string;
  classId: ClassId;
  name: string;
  studentNo: string;
  nfcTagId?: string;
  nfcSlug: string;
  createdAt: string;
  updatedAt: string;
}

export interface Assignment {
  id: string;
  classId: ClassId;
  title: string;
  date: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Submission {
  id: string;
  assignmentId: string;
  studentId: string;
  submitted: boolean;
  score: string;
  updatedAt: string;
}

export interface AppSnapshot {
  settings: Settings;
  students: Student[];
  assignments: Assignment[];
  submissions: Submission[];
}

export interface StudentDraft {
  id?: string;
  classId: ClassId;
  name: string;
  studentNo: string;
  nfcTagId?: string;
}

export interface ClassroomDraft {
  id?: string;
  name: string;
  shortLabel: string;
  accent: string;
}

export interface DateWindow {
  label: string;
  start: Date;
  end: Date;
}

export interface PeriodAssignmentSummary {
  assignment: Assignment;
  submitted: number;
  total: number;
  pending: number;
  averageScore: string;
}

export interface PeriodStudentSummary {
  student: Student;
  expected: number;
  submitted: number;
  missing: number;
  completionRate: string;
  averageScore: string;
}

export const DEFAULT_APP_TITLE = "2025-2026学年作业记录";

export const DEFAULT_CLASSROOM_PRESETS = [
  { id: "senior-a", name: "高三A", shortLabel: "A", accent: "#173c3e" },
  { id: "senior-b", name: "高三B", shortLabel: "B", accent: "#b66f3f" }
] as const;

export const CLASSROOM_ACCENTS = [
  "#173c3e",
  "#b66f3f",
  "#315b8a",
  "#6b4bb3",
  "#427a53",
  "#9a4a68"
];
