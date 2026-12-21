import {
  bigint,
  check,
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  unique,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { usersTable } from "./users";
import type {
  FteDraft,
  FteFigureSet,
  FteItem,
  FteParts,
  FteRoundRow,
  FteSummary,
} from "../fte-ics";

/* FTE & ICS payroll review and approval inside HRMS. Rules: src/fte-ics.ts.
   Additive tables; migrations/20261218_fte_ics_payroll.sql creates them with
   the guards that keep versions, files, rounds and events from being
   changed or deleted. */

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});

/** The one reviewer of each payroll department (the primary key keeps it one). */
export const fteIcsReviewers = pgTable(
  "fte_ics_reviewers",
  {
    department: text("department").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    assignedBy: integer("assigned_by").notNull(),
    assignedAt: timestamp("assigned_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      "fte_ics_reviewers_department_check",
      sql`${t.department} IN ('operation','hr','finance','project','smt')`,
    ),
  ],
);

/** One payroll cycle per company and month. */
export const fteIcsCycles = pgTable(
  "fte_ics_cycles",
  {
    id: serial("id").primaryKey(),
    reference: text("reference").notNull().unique(),
    company: text("company").notNull(),
    period: text("period").notNull(),
    status: text("status").notNull().default("preparing"),
    round: integer("round").notNull().default(0),
    lockVersion: integer("lock_version").notNull().default(1),
    createdBy: integer("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
  },
  (t) => [
    unique("fte_ics_cycles_company_period").on(t.company, t.period),
    check("fte_ics_cycles_company_check", sql`${t.company} IN ('LSB','LPS')`),
    check("fte_ics_cycles_period_check", sql`${t.period} ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'`),
    check("fte_ics_cycles_status_check", sql`${t.status} IN ('preparing','with_ceo','approved')`),
  ],
);

/** Each payroll department within a cycle, with HR's working draft. */
export const fteIcsDepartments = pgTable(
  "fte_ics_departments",
  {
    id: serial("id").primaryKey(),
    cycleId: integer("cycle_id")
      .notNull()
      .references(() => fteIcsCycles.id),
    department: text("department").notNull(),
    status: text("status").notNull().default("draft"),
    draft: jsonb("draft").$type<FteDraft>().notNull(),
    version: integer("version").notNull().default(0),
    returnReason: text("return_reason"),
    returnedBy: text("returned_by"),
    lockVersion: integer("lock_version").notNull().default(1),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("fte_ics_departments_cycle_department").on(t.cycleId, t.department),
    check(
      "fte_ics_departments_department_check",
      sql`${t.department} IN ('operation','hr','finance','project','smt')`,
    ),
    check(
      "fte_ics_departments_status_check",
      sql`${t.status} IN ('draft','with_reviewer','returned','reviewed','not_applicable')`,
    ),
  ],
);

/** What HR sent to the reviewer each time. Frozen once reviewed. */
export const fteIcsDeptVersions = pgTable(
  "fte_ics_dept_versions",
  {
    departmentId: integer("department_id")
      .notNull()
      .references(() => fteIcsDepartments.id),
    version: integer("version").notNull(),
    parts: jsonb("parts").$type<FteParts>().notNull(),
    totals: jsonb("totals").$type<FteSummary>().notNull(),
    submittedBy: integer("submitted_by").notNull(),
    submittedAt: timestamp("submitted_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    reviewerId: integer("reviewer_id"),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewNote: text("review_note"),
  },
  (t) => [primaryKey({ columns: [t.departmentId, t.version] })],
);

/** Infotech payroll Excel files, encrypted with AES-256-GCM (FTE_ICS_FILE_KEY). */
export const fteIcsFiles = pgTable(
  "fte_ics_files",
  {
    id: serial("id").primaryKey(),
    cycleId: integer("cycle_id")
      .notNull()
      .references(() => fteIcsCycles.id),
    department: text("department").notNull(),
    fileName: text("file_name").notNull(),
    size: integer("size").notNull(),
    sha256: text("sha256").notNull(),
    keyId: text("key_id").notNull(),
    iv: bytea("iv").notNull(),
    tag: bytea("tag").notNull(),
    content: bytea("content").notNull(),
    uploadedBy: integer("uploaded_by").notNull(),
    uploadedAt: timestamp("uploaded_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("fte_ics_files_cycle_idx").on(t.cycleId, t.department)],
);

/** Each time a company report went to the CEO, and the CEO's decision. */
export const fteIcsCeoRounds = pgTable(
  "fte_ics_ceo_rounds",
  {
    cycleId: integer("cycle_id")
      .notNull()
      .references(() => fteIcsCycles.id),
    round: integer("round").notNull(),
    rows: jsonb("rows").$type<FteRoundRow[]>().notNull(),
    totals: jsonb("totals").$type<FteSummary>().notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
    decision: text("decision"),
    decidedBy: integer("decided_by"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    reason: text("reason"),
    returnedDepartments: jsonb("returned_departments").$type<string[]>(),
    pdfKeyId: text("pdf_key_id"),
    pdfIv: bytea("pdf_iv"),
    pdfTag: bytea("pdf_tag"),
    pdf: bytea("pdf"),
  },
  (t) => [
    primaryKey({ columns: [t.cycleId, t.round] }),
    check("fte_ics_ceo_rounds_decision_check", sql`${t.decision} IN ('approved','rejected','recalled')`),
  ],
);

/** The audit trail of each cycle. Append only. */
export const fteIcsEvents = pgTable(
  "fte_ics_events",
  {
    id: serial("id").primaryKey(),
    cycleId: integer("cycle_id").notNull(),
    department: text("department"),
    action: text("action").notNull(),
    actorId: integer("actor_id").notNull(),
    actorName: text("actor_name").notNull(),
    comment: text("comment").notNull().default(""),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("fte_ics_events_cycle_idx").on(t.cycleId, t.id)],
);

/** Every employee line of an approved company report. Append only. */
export const fteIcsApprovedLines = pgTable(
  "fte_ics_approved_lines",
  {
    id: serial("id").primaryKey(),
    cycleId: integer("cycle_id")
      .notNull()
      .references(() => fteIcsCycles.id),
    round: integer("round").notNull(),
    reference: text("reference").notNull(),
    company: text("company").notNull(),
    period: text("period").notNull(),
    department: text("department").notNull(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    /** The Employee Directory match at approval (by code, else by name). */
    employeeId: integer("employee_id"),
    figures: jsonb("figures").$type<FteFigureSet>().notNull(),
    additionItems: jsonb("addition_items").$type<FteItem[]>().notNull(),
    deductionItems: jsonb("deduction_items").$type<FteItem[]>().notNull(),
    nettSen: bigint("nett_sen", { mode: "number" }).notNull(),
    totalCostSen: bigint("total_cost_sen", { mode: "number" }).notNull(),
    approvedAt: timestamp("approved_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    index("fte_ics_approved_lines_period_idx").on(t.period, t.company),
    index("fte_ics_approved_lines_code_idx").on(t.code),
  ],
);
