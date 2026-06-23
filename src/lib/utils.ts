import type {
  Assignment,
  ClassId,
  Classroom,
  ClassroomDraft,
  DashboardRange,
  DateWindow,
  PeriodAssignmentSummary,
  PeriodStudentSummary,
  Settings,
  Student,
  StudentDraft,
  Submission
} from "./types";
import {
  CLASSROOM_ACCENTS,
  DEFAULT_APP_TITLE,
  DEFAULT_CLASSROOM_PRESETS
} from "./types";

function nowIso() {
  return new Date().toISOString();
}

function normalizeLookupValue(value: string | null | undefined) {
  return (value ?? "")
    .toString()
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, "");
}

function slugify(value: string) {
  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return normalized || crypto.randomUUID().slice(0, 8);
}

function localDate(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function parseDateValue(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(year, (month || 1) - 1, day || 1);
}

export function toInputDate(date: Date) {
  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function createDefaultClassrooms(createdAt = nowIso()): Classroom[] {
  return DEFAULT_CLASSROOM_PRESETS.map((preset) => ({
    ...preset,
    createdAt,
    updatedAt: createdAt
  }));
}

export function createDefaultSettings(): Settings {
  const createdAt = nowIso();
  return {
    password: "0000",
    firstLaunchAt: createdAt,
    appTitle: DEFAULT_APP_TITLE,
    classrooms: createDefaultClassrooms(createdAt)
  };
}

export function normalizeSettings(
  incoming: Partial<Settings> | undefined,
  linkedClassIds: string[] = []
): Settings {
  const fallback = createDefaultSettings();
  const sourceClassrooms =
    incoming?.classrooms && incoming.classrooms.length
      ? incoming.classrooms
      : fallback.classrooms;

  const normalizedClassrooms = sourceClassrooms.map((classroom, index) => {
    const createdAt = classroom.createdAt || nowIso();
    return {
      id: classroom.id || `${slugify(classroom.name || classroom.shortLabel || `class-${index + 1}`)}`,
      name: classroom.name?.trim() || `班级${index + 1}`,
      shortLabel: classroom.shortLabel?.trim() || classroom.name?.trim().slice(-1) || `${index + 1}`,
      accent: classroom.accent || CLASSROOM_ACCENTS[index % CLASSROOM_ACCENTS.length],
      createdAt,
      updatedAt: classroom.updatedAt || createdAt
    };
  });

  for (const linkedClassId of linkedClassIds) {
    if (!linkedClassId) {
      continue;
    }

    if (!normalizedClassrooms.some((item) => item.id === linkedClassId)) {
      const createdAt = nowIso();
      normalizedClassrooms.push({
        id: linkedClassId,
        name: linkedClassId.toUpperCase(),
        shortLabel: linkedClassId.slice(0, 2).toUpperCase(),
        accent:
          CLASSROOM_ACCENTS[
            normalizedClassrooms.length % CLASSROOM_ACCENTS.length
          ],
        createdAt,
        updatedAt: createdAt
      });
    }
  }

  return {
    password: incoming?.password || fallback.password,
    firstLaunchAt: incoming?.firstLaunchAt || fallback.firstLaunchAt,
    appTitle: incoming?.appTitle?.trim() || DEFAULT_APP_TITLE,
    classrooms: normalizedClassrooms
  };
}

export function getClassroom(classrooms: Classroom[], classId: ClassId) {
  return classrooms.find((item) => item.id === classId) ?? classrooms[0];
}

export function resolveClassroomId(
  classrooms: Classroom[],
  value: string | null | undefined
): ClassId | null {
  const normalized = normalizeLookupValue(value);
  if (!normalized) {
    return null;
  }

  const matched = classrooms.find((item) => {
    return [
      item.id,
      item.name,
      item.shortLabel,
      item.name.replace(/^高三/, "")
    ]
      .map((candidate) => normalizeLookupValue(candidate))
      .includes(normalized);
  });

  return matched?.id ?? null;
}

export function sanitizeStudentNo(value: string) {
  return value.replace(/\s+/g, "").trim();
}

export function sanitizeTagId(value: string | undefined) {
  return value?.trim() || "";
}

function buildStudentSlugBase(classId: ClassId, studentNo: string, nfcTagId?: string) {
  if (nfcTagId?.trim()) {
    return `tag-${slugify(nfcTagId)}`;
  }

  return `${slugify(classId)}-${sanitizeStudentNo(studentNo).toLowerCase()}`;
}

function ensureUniqueStudentSlug(
  students: Student[],
  baseSlug: string,
  currentId?: string
) {
  let index = 1;
  let candidate = baseSlug;

  while (
    students.some(
      (student) => student.nfcSlug === candidate && student.id !== currentId
    )
  ) {
    index += 1;
    candidate = `${baseSlug}-${index}`;
  }

  return candidate;
}

export function buildNfcUrl(slug: string) {
  if (typeof window === "undefined") {
    return `/nfc/${slug}`;
  }

  return `${window.location.origin}/nfc/${slug}`;
}

export function formatDateLabel(date: string) {
  if (!date) {
    return "未设置日期";
  }

  const [year, month, day] = date.split("-");
  return `${year}年${Number(month)}月${Number(day)}日`;
}

export function toAssignmentTitle(date: string) {
  if (!date) {
    return "本次作业";
  }

  const [, month, day] = date.split("-");
  return `${Number(month)}月${Number(day)}日作业`;
}

export function upsertClassroomList(
  classrooms: Classroom[],
  draft: ClassroomDraft
): { classrooms: Classroom[]; classroom: Classroom } {
  const now = nowIso();
  const existing = draft.id
    ? classrooms.find((item) => item.id === draft.id)
    : undefined;
  const baseId =
    existing?.id ||
    slugify(draft.name) ||
    `class-${classrooms.length + 1}`;

  let nextId = baseId;
  let duplicateIndex = 1;
  while (
    classrooms.some(
      (item) =>
        item.id === nextId &&
        item.id !== existing?.id
    )
  ) {
    duplicateIndex += 1;
    nextId = `${baseId}-${duplicateIndex}`;
  }

  const classroom: Classroom = {
    id: nextId,
    name: draft.name.trim(),
    shortLabel: draft.shortLabel.trim() || draft.name.trim().slice(-1),
    accent: draft.accent || CLASSROOM_ACCENTS[0],
    createdAt: existing?.createdAt || now,
    updatedAt: now
  };

  return {
    classroom,
    classrooms: [...classrooms.filter((item) => item.id !== classroom.id), classroom]
  };
}

export function upsertStudentList(
  students: Student[],
  draft: StudentDraft
): Student[] {
  const now = nowIso();
  const studentId = draft.id ?? crypto.randomUUID();
  const existing = students.find((item) => item.id === studentId);
  const normalizedTagId = sanitizeTagId(draft.nfcTagId) || undefined;
  const slugBase = buildStudentSlugBase(
    draft.classId,
    draft.studentNo,
    normalizedTagId
  );
  const nextStudent: Student = {
    id: studentId,
    classId: draft.classId,
    name: draft.name.trim(),
    studentNo: sanitizeStudentNo(draft.studentNo),
    nfcTagId: normalizedTagId,
    nfcSlug: ensureUniqueStudentSlug(students, slugBase, studentId),
    createdAt: existing?.createdAt || now,
    updatedAt: now
  };

  return [...students.filter((item) => item.id !== studentId), nextStudent].sort(
    (left, right) =>
      left.studentNo.localeCompare(right.studentNo, "zh-CN", { numeric: true })
  );
}

export function createAssignmentRecord(
  classId: ClassId,
  date: string,
  title: string
): Assignment {
  const now = nowIso();
  return {
    id: crypto.randomUUID(),
    classId,
    date,
    title: title.trim() || toAssignmentTitle(date),
    active: true,
    createdAt: now,
    updatedAt: now
  };
}

export function findSubmission(
  submissions: Submission[],
  assignmentId: string,
  studentId: string
) {
  return submissions.find(
    (item) => item.assignmentId === assignmentId && item.studentId === studentId
  );
}

export function ensureSubmission(
  submissions: Submission[],
  assignmentId: string,
  studentId: string
): Submission {
  return (
    findSubmission(submissions, assignmentId, studentId) ?? {
      id: crypto.randomUUID(),
      assignmentId,
      studentId,
      submitted: false,
      score: "",
      updatedAt: nowIso()
    }
  );
}

export function formatRate(part: number, total: number) {
  if (!total) {
    return "--";
  }

  return `${Math.round((part / total) * 100)}%`;
}

export function assignmentStats(
  assignment: Assignment,
  students: Student[],
  submissions: Submission[]
) {
  const classStudents = students.filter((item) => item.classId === assignment.classId);
  const related = submissions.filter((item) => item.assignmentId === assignment.id);
  const submitted = related.filter((item) => item.submitted).length;
  const scores = related
    .map((item) => Number(item.score))
    .filter((value) => Number.isFinite(value));

  return {
    total: classStudents.length,
    submitted,
    pending: Math.max(classStudents.length - submitted, 0),
    averageScore: scores.length
      ? (scores.reduce((sum, value) => sum + value, 0) / scores.length).toFixed(1)
      : "--"
  };
}

function endOfDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999);
}

export function getDateWindow(
  range: DashboardRange,
  referenceDate = new Date()
): DateWindow {
  const current = localDate(referenceDate);

  if (range === "week") {
    const day = current.getDay();
    const mondayOffset = day === 0 ? -6 : 1 - day;
    const start = new Date(current);
    start.setDate(current.getDate() + mondayOffset);
    const end = new Date(start);
    end.setDate(start.getDate() + 6);

    return {
      label: `本周 · ${formatDateLabel(toInputDate(start))} - ${formatDateLabel(
        toInputDate(end)
      )}`,
      start,
      end: endOfDay(end)
    };
  }

  if (range === "month") {
    const start = new Date(current.getFullYear(), current.getMonth(), 1);
    const end = new Date(current.getFullYear(), current.getMonth() + 1, 0);

    return {
      label: `${current.getFullYear()}年${current.getMonth() + 1}月`,
      start,
      end: endOfDay(end)
    };
  }

  const schoolYearStartYear =
    current.getMonth() >= 7 ? current.getFullYear() : current.getFullYear() - 1;
  const start = new Date(schoolYearStartYear, 7, 1);
  const end = new Date(schoolYearStartYear + 1, 6, 31);

  return {
    label: `${schoolYearStartYear}-${schoolYearStartYear + 1}学年`,
    start,
    end: endOfDay(end)
  };
}

export function isAssignmentInWindow(assignment: Assignment, window: DateWindow) {
  const assignmentDate = parseDateValue(assignment.date);
  return assignmentDate >= window.start && assignmentDate <= window.end;
}

export function getPeriodAssignmentSummaries(
  classId: ClassId,
  assignments: Assignment[],
  students: Student[],
  submissions: Submission[],
  window: DateWindow
): PeriodAssignmentSummary[] {
  return assignments
    .filter(
      (assignment) =>
        assignment.classId === classId && isAssignmentInWindow(assignment, window)
    )
    .sort((left, right) => right.date.localeCompare(left.date))
    .map((assignment) => ({
      assignment,
      ...assignmentStats(assignment, students, submissions)
    }));
}

export function getPeriodStudentSummaries(
  classId: ClassId,
  assignments: Assignment[],
  students: Student[],
  submissions: Submission[],
  window: DateWindow
): PeriodStudentSummary[] {
  const classStudents = students.filter((student) => student.classId === classId);
  const periodAssignments = assignments.filter(
    (assignment) =>
      assignment.classId === classId && isAssignmentInWindow(assignment, window)
  );

  return classStudents
    .map((student) => {
      const relatedSubmissions = submissions.filter(
        (submission) =>
          submission.studentId === student.id &&
          periodAssignments.some(
            (assignment) => assignment.id === submission.assignmentId
          )
      );
      const submitted = relatedSubmissions.filter((submission) => submission.submitted)
        .length;
      const numericScores = relatedSubmissions
        .map((submission) => Number(submission.score))
        .filter((value) => Number.isFinite(value));
      const expected = periodAssignments.length;

      return {
        student,
        expected,
        submitted,
        missing: Math.max(expected - submitted, 0),
        completionRate: formatRate(submitted, expected),
        averageScore: numericScores.length
          ? (
              numericScores.reduce((sum, value) => sum + value, 0) /
              numericScores.length
            ).toFixed(1)
          : "--"
      };
    })
    .sort((left, right) => {
      if (left.missing !== right.missing) {
        return right.missing - left.missing;
      }

      return left.student.studentNo.localeCompare(right.student.studentNo, "zh-CN", {
        numeric: true
      });
    });
}

export function parseCsvRows(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  const normalizedText = text
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");

  let current = "";
  let row: string[] = [];
  let quoted = false;

  for (let index = 0; index < normalizedText.length; index += 1) {
    const char = normalizedText[index];

    if (quoted) {
      if (char === '"') {
        if (normalizedText[index + 1] === '"') {
          current += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        current += char;
      }
      continue;
    }

    if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(current);
      current = "";
    } else if (char === "\n") {
      row.push(current);
      rows.push(row);
      row = [];
      current = "";
    } else {
      current += char;
    }
  }

  if (current.length || row.length) {
    row.push(current);
    rows.push(row);
  }

  const cleanedRows = rows.filter((cells) =>
    cells.some((cell) => cell.trim() !== "")
  );
  if (!cleanedRows.length) {
    return [];
  }

  const headers = cleanedRows[0].map((header) => header.trim());
  return cleanedRows.slice(1).map((cells) => {
    const record: Record<string, string> = {};
    headers.forEach((header, index) => {
      record[header] = cells[index]?.trim() || "";
    });
    return record;
  });
}
