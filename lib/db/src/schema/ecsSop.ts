import {
  bigint,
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
import type {
  CmStatus,
  Figures,
  LinkedContract,
  InfotechReport,
  SignatoryRole,
  SopLine,
  SopPhase,
  SopStatus,
} from "../ecs-sop";
import { externalManpowerTable } from "./externalManpower";
import { usersTable } from "./users";

/* ECS payroll document review and approval (SOP). Rules in ../ecs-sop.ts.
   Production tables come from migrations/20261216_ecs_sop.sql, which also
   installs the triggers that keep submitted versions, events, the access log
   and final PDFs unchangeable. */

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});

/** Who HR (and super admins) allow to review or approve ECS payroll. */
export const ecsSopSignatories = pgTable(
  "ecs_sop_signatories",
  {
    userId: integer("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    role: text("role").$type<SignatoryRole>().notNull(),
    addedBy: integer("added_by").notNull(),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ name: "ecs_sop_signatories_pkey", columns: [t.userId, t.role] })],
);

/** The Infotech employee code of each ECS person, so later files find them. */
export const ecsSopPeople = pgTable("ecs_sop_people", {
  code: text("code").primaryKey(),
  manpowerId: integer("manpower_id")
    .notNull()
    .references(() => externalManpowerTable.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Original Infotech files, kept as the source attachment. */
export const ecsSopUploads = pgTable("ecs_sop_uploads", {
  id: serial("id").primaryKey(),
  fileName: text("file_name").notNull(),
  content: bytea("content").notNull(),
  sha256: text("sha256").notNull(),
  period: text("period").notNull(),
  phase: text("phase").$type<SopPhase>().notNull(),
  report: jsonb("report").$type<InfotechReport>().notNull(),
  uploadedBy: integer("uploaded_by").notNull(),
  uploadedAt: timestamp("uploaded_at", { withTimezone: true }).notNull().defaultNow(),
});

/** One contract's payroll for one month and phase. */
export const ecsSopSubmissions = pgTable(
  "ecs_sop_submissions",
  {
    id: serial("id").primaryKey(),
    reference: text("reference").notNull().unique(),
    period: text("period").notNull(),
    phase: text("phase").$type<SopPhase>().notNull(),
    contractCode: text("contract_code").notNull(),
    contractName: text("contract_name").notNull(),
    status: text("status").$type<SopStatus>().notNull().default("draft"),
    initiatorId: integer("initiator_id").notNull(),
    reviewerId: integer("reviewer_id"),
    approverId: integer("approver_id"),
    currentVersion: integer("current_version").notNull().default(1),
    /** The rejected submission this one resubmits. */
    linkedFromId: integer("linked_from_id"),
    lockVersion: integer("lock_version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("ecs_sop_submissions_period_idx").on(t.period, t.contractCode, t.phase),
    index("ecs_sop_submissions_status_idx").on(t.status),
  ],
);

/** Each version of a submission. Frozen once submitted. */
export const ecsSopVersions = pgTable(
  "ecs_sop_versions",
  {
    submissionId: integer("submission_id")
      .notNull()
      .references(() => ecsSopSubmissions.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    uploadId: integer("upload_id")
      .notNull()
      .references(() => ecsSopUploads.id),
    lines: jsonb("lines").$type<SopLine[]>().notNull(),
    totals: jsonb("totals").$type<Figures>().notNull(),
    totalPax: integer("total_pax").notNull(),
    totalNettSen: bigint("total_nett_sen", { mode: "number" }).notNull(),
    preparedBy: integer("prepared_by"),
    preparedAt: timestamp("prepared_at", { withTimezone: true }),
    reviewerId: integer("reviewer_id"),
    approverId: integer("approver_id"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ name: "ecs_sop_versions_pkey", columns: [t.submissionId, t.version] })],
);

/** Who did what, when, on which version. Append only. */
export const ecsSopEvents = pgTable(
  "ecs_sop_events",
  {
    id: serial("id").primaryKey(),
    submissionId: integer("submission_id").notNull(),
    version: integer("version").notNull(),
    action: text("action").notNull(),
    actorId: integer("actor_id").notNull(),
    actorName: text("actor_name").notNull(),
    comment: text("comment").notNull().default(""),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("ecs_sop_events_submission_idx").on(t.submissionId, t.id)],
);

/** Every open, PDF and source download. Append only. */
export const ecsSopAccessLog = pgTable(
  "ecs_sop_access_log",
  {
    id: serial("id").primaryKey(),
    submissionId: integer("submission_id").notNull(),
    userId: integer("user_id").notNull(),
    action: text("action").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("ecs_sop_access_submission_idx").on(t.submissionId, t.id)],
);

/** The signed PDF, stored once at approval. Never replaced. */
export const ecsSopFinalPdfs = pgTable("ecs_sop_final_pdfs", {
  submissionId: integer("submission_id")
    .primaryKey()
    .references(() => ecsSopSubmissions.id),
  content: bytea("content").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Reference numbers: ECS-YYYY-NNNN. */
export const ecsSopCounters = pgTable("ecs_sop_counters", {
  year: integer("year").primaryKey(),
  seq: integer("seq").notNull().default(0),
});

/**
 * A worker's month as Contract Management sees it: Basic and OT added
 * together, sent to ODOS once both have passed the Reviewer. The id is what
 * ODOS keys the record by.
 */
export const ecsSopWorkerMonths = pgTable(
  "ecs_sop_worker_months",
  {
    id: serial("id").primaryKey(),
    manpowerId: integer("manpower_id")
      .notNull()
      .references(() => externalManpowerTable.id),
    period: text("period").notNull(),
    code: text("code").notNull(),
    contractCode: text("contract_code").notNull(),
    status: text("status").$type<CmStatus>().notNull(),
    basicSubmissionId: integer("basic_submission_id").notNull(),
    otSubmissionId: integer("ot_submission_id").notNull(),
    figures: jsonb("figures").$type<Figures>().notNull(),
    /** The worker's own Contract Management contract pick (from the latest part's line). */
    odosContractId: integer("odos_contract_id"),
    /** Of what was last queued, so an unchanged month is not sent again. */
    hash: text("hash").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("ecs_sop_worker_month_unique").on(t.manpowerId, t.period)],
);

/**
 * Which ODOS master contract an ECS contract code (the start of the Infotech
 * Extra Classification Name, such as C26-015) belongs to. ODOS numbers its
 * contracts by the client's own reference, so the two never match by text;
 * HR picks the ODOS contract once and every later upload reuses it.
 */
export const ecsSopContractLinks = pgTable("ecs_sop_contract_links", {
  contractCode: text("contract_code").primaryKey(),
  odosContractId: integer("odos_contract_id").notNull(),
  odosLabel: text("odos_label").notNull(),
  odosCtrNumber: text("odos_ctr_number"),
  /**
   * More ODOS contracts for the same code, after the main one above. With any,
   * each worker is given one of them at import (one worker, one contract).
   */
  others: jsonb("others").$type<LinkedContract[]>().notNull().default([]),
  updatedBy: integer("updated_by").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
