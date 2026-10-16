import {
  pgTable,
  serial,
  text,
  integer,
  boolean,
  numeric,
  date,
  jsonb,
  timestamp,
  index,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { employeesTable } from "./employees";

/**
 * Training catalogue. One row per course the company runs, independent of
 * any particular delivery of it.
 */
export const hrmsCoursesTable = pgTable("hrms_courses", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(), // C01, C02, ...
  name: text("name").notNull(),
  // Short label used as the competency-matrix column header.
  shortName: text("short_name"),
  category: text("category"), // Safety | Technical | Leadership | Compliance
  hours: integer("hours"),

  // Which departments must hold this course. NULL means every department —
  // stored as department ids rather than the prototype's free-text
  // ['Operation','Engineering'] so a department rename can't orphan it.
  requiredDepartmentIds: jsonb("required_department_ids").$type<
    number[] | null
  >(),

  /**
   * Maps this course onto one of the ten certificate-validity columns in
   * `hse_manpower` (e.g. "safetyBriefingValidity", "wahValidity"). This is
   * what lets HSE stop maintaining its own copy: a completed training
   * record with an expiry date becomes the authoritative validity for that
   * certificate, instead of being typed a second time in the HSE registry.
   * NULL for courses with no HSE certificate equivalent.
   */
  hseCertificateKey: text("hse_certificate_key"),

  // How long a completion stays valid. Drives expiry_date on new records
  // and the renewal reminders HSE needs. NULL = never expires.
  validityMonths: integer("validity_months"),

  active: integer("active").notNull().default(1),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/**
 * A specific delivery of a course — planned or already held. This is the
 * "Planned Training 2026" and "Recent Training Sessions" tables from the
 * prototype, unified: they were two separate lists holding the same shape,
 * distinguished only by whether the date had passed.
 */
export const hrmsTrainingSessionsTable = pgTable("hrms_training_sessions", {
  id: serial("id").primaryKey(),
  courseId: integer("course_id").references(() => hrmsCoursesTable.id),
  // Free title for the specific run, e.g. "Safety Induction Batch 1".
  title: text("title").notNull(),
  sessionDate: date("session_date"),
  status: text("status").notNull().default("planned"), // planned | completed | cancelled
  trainer: text("trainer"),
  hours: numeric("hours", { precision: 8, scale: 2 }),
  // Actual spend for a held session; budget for a planned one. Kept apart so
  // the Budget Utilisation chart can compare the two rather than guessing.
  cost: numeric("cost", { precision: 12, scale: 2 }),
  budget: numeric("budget", { precision: 12, scale: 2 }),
  // Human-readable scope ("All Staff", "Project/Engineering") for display.
  departmentScope: text("department_scope"),
  notes: text("notes"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/**
 * Employee × course competency. This is the matrix, and it replaces the
 * prototype's `pax: ["Fa'iq", "Siti NH", "Cheok"]` nickname arrays — those
 * could never be matched back to a person, so per-employee training hours
 * were impossible to count.
 *
 * Multiple rows per (employee, course) are allowed on purpose: certificates
 * expire and get renewed, and that history matters for HSE. "Current" state
 * is the most recent row, resolved on read.
 */
export const hrmsTrainingRecordsTable = pgTable(
  "hrms_training_records",
  {
    id: serial("id").primaryKey(),
    employeeId: integer("employee_id")
      .notNull()
      .references(() => employeesTable.id, { onDelete: "cascade" }),
    courseId: integer("course_id").references(() => hrmsCoursesTable.id, {
      onDelete: "cascade",
    }),
    // Set when the record came from attending a specific session; null for
    // externally-obtained or historically-backfilled certificates.
    sessionId: integer("session_id").references(
      () => hrmsTrainingSessionsTable.id,
    ),
    status: text("status").notNull(), // completed | in_progress | planned | not_required
    completedDate: date("completed_date"),
    // Derived from completedDate + course.validityMonths at write time, but
    // overridable — externally-issued certificates carry their own date.
    expiryDate: date("expiry_date"),
    hours: numeric("hours", { precision: 8, scale: 2 }),
    remark: text("remark"),
    trainingName: text("training_name"),
    certificateRequired: boolean("certificate_required"),
    certificateReceived: boolean("certificate_received")
      .notNull()
      .default(false),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => ({
    employeeSessionIdx: index("hrms_training_employee_session_idx").on(
      t.employeeId,
      t.sessionId,
    ),
    employeeCourseIdx: index("hrms_training_emp_course_idx").on(
      t.employeeId,
      t.courseId,
    ),
  }),
);

export const TRAINING_STATUSES = [
  "completed",
  "in_progress",
  "planned",
  "not_required",
] as const;
export type TrainingStatus = (typeof TRAINING_STATUSES)[number];

export const SESSION_STATUSES = ["planned", "completed", "cancelled"] as const;
export const COURSE_CATEGORIES = [
  "Safety",
  "Technical",
  "Leadership",
  "Compliance",
] as const;

/** Matrix cell codes used by the prototype, kept for display parity. */
export const TRAINING_STATUS_CODE: Record<TrainingStatus, string> = {
  completed: "C",
  in_progress: "I",
  planned: "P",
  not_required: "N",
};

export const insertHrmsCourseSchema = createInsertSchema(hrmsCoursesTable, {
  code: z.string().min(1, "Course code is required"),
  name: z.string().min(1, "Course name is required"),
  // drizzle-zod widens jsonb to a generic Json, which loses the number[]
  // element type and no longer satisfies the column on insert. Restate it.
  requiredDepartmentIds: z.array(z.number().int()).nullable(),
})
  .omit({ id: true, createdAt: true, updatedAt: true })
  .partial({
    shortName: true,
    category: true,
    hours: true,
    requiredDepartmentIds: true,
    hseCertificateKey: true,
    validityMonths: true,
    active: true,
  });

export const insertHrmsTrainingSessionSchema = createInsertSchema(
  hrmsTrainingSessionsTable,
  {
    title: z.string().min(1, "Title is required"),
    status: z.enum(SESSION_STATUSES),
  },
)
  .omit({ id: true, createdAt: true, updatedAt: true })
  .partial({
    courseId: true,
    sessionDate: true,
    trainer: true,
    hours: true,
    cost: true,
    budget: true,
    departmentScope: true,
    notes: true,
  });

export const insertHrmsTrainingRecordSchema = createInsertSchema(
  hrmsTrainingRecordsTable,
  { status: z.enum(TRAINING_STATUSES) },
)
  .omit({ id: true, createdAt: true, updatedAt: true })
  .partial({
    trainingName: true,
    certificateRequired: true,
    certificateReceived: true,
    courseId: true,
    sessionId: true,
    completedDate: true,
    expiryDate: true,
    hours: true,
    remark: true,
  });

export type HrmsCourse = typeof hrmsCoursesTable.$inferSelect;
export type HrmsTrainingSession = typeof hrmsTrainingSessionsTable.$inferSelect;
export type HrmsTrainingRecord = typeof hrmsTrainingRecordsTable.$inferSelect;

/** completedDate + validityMonths, as a YYYY-MM-DD string. */
export function expiryFrom(
  completedDate: string | null,
  validityMonths: number | null,
): string | null {
  if (!completedDate || !validityMonths) return null;
  const d = new Date(completedDate + "T00:00:00");
  if (isNaN(d.getTime())) return null;
  d.setMonth(d.getMonth() + validityMonths);
  return d.toISOString().slice(0, 10);
}

/** Private document bytes are fetched only through authenticated training routes. */
export const hrmsTrainingDocumentsTable = pgTable("hrms_training_documents", {
  recordId: integer("record_id")
    .primaryKey()
    .references(() => hrmsTrainingRecordsTable.id, { onDelete: "cascade" }),
  fileName: text("file_name").notNull(),
  mimeType: text("mime_type").notNull(),
  size: integer("size").notNull(),
  data: text("data").notNull(), // base64, never included in directory JSON
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});
