import { openDB } from "idb";
import type { AppSnapshot, Assignment, Settings, Student, Submission } from "./types";
import { normalizeSettings } from "./utils";

const DB_NAME = "nfc-homework-system";
const DB_VERSION = 2;
const SETTINGS_KEY = "settings";

async function getDb() {
  return openDB(DB_NAME, DB_VERSION, {
    upgrade(db) {
      if (!db.objectStoreNames.contains("settings")) {
        db.createObjectStore("settings");
      }

      if (!db.objectStoreNames.contains("students")) {
        db.createObjectStore("students", { keyPath: "id" });
      }

      if (!db.objectStoreNames.contains("assignments")) {
        db.createObjectStore("assignments", { keyPath: "id" });
      }

      if (!db.objectStoreNames.contains("submissions")) {
        db.createObjectStore("submissions", { keyPath: "id" });
      }
    }
  });
}

export async function bootstrapDb() {
  const db = await getDb();
  const settings = await db.get("settings", SETTINGS_KEY);

  if (!settings) {
    await db.put("settings", normalizeSettings(undefined), SETTINGS_KEY);
  }
}

export async function readAppSnapshot(): Promise<AppSnapshot> {
  const db = await getDb();
  const [rawSettings, students, assignments, submissions] = await Promise.all([
    db.get("settings", SETTINGS_KEY),
    db.getAll("students"),
    db.getAll("assignments"),
    db.getAll("submissions")
  ]);

  const studentList = (students as Student[]).sort((left, right) =>
    left.studentNo.localeCompare(right.studentNo, "zh-CN", { numeric: true })
  );
  const assignmentList = (assignments as Assignment[]).sort((left, right) =>
    right.date.localeCompare(left.date)
  );
  const linkedClassIds = [
    ...new Set(
      studentList
        .map((student) => student.classId)
        .concat(assignmentList.map((assignment) => assignment.classId))
    )
  ];

  return {
    settings: normalizeSettings(rawSettings as Partial<Settings> | undefined, linkedClassIds),
    students: studentList,
    assignments: assignmentList,
    submissions: submissions as Submission[]
  };
}

export async function writeAppSnapshot(snapshot: AppSnapshot) {
  const db = await getDb();
  const transaction = db.transaction(
    ["settings", "students", "assignments", "submissions"],
    "readwrite"
  );

  await transaction.objectStore("settings").clear();
  await transaction
    .objectStore("settings")
    .put(snapshot.settings, SETTINGS_KEY);

  await transaction.objectStore("students").clear();
  for (const student of snapshot.students) {
    await transaction.objectStore("students").put(student);
  }

  await transaction.objectStore("assignments").clear();
  for (const assignment of snapshot.assignments) {
    await transaction.objectStore("assignments").put(assignment);
  }

  await transaction.objectStore("submissions").clear();
  for (const submission of snapshot.submissions) {
    await transaction.objectStore("submissions").put(submission);
  }

  await transaction.done;
}
