import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  integer,
  jsonb,
  numeric,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  unique,
  index,
  date,
  customType,
  primaryKey,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import type {
  PayrollStoredDetails,
  PayrollRecord,
  PayrollWorkflow,
} from "../freelance-payroll";
import type { GroupOdosSrf } from "../icp-srf";
import { usersTable } from "./users";

export const freelanceManpowerTable = pgTable("freelance_manpower", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  nric: text("nric").notNull(),
  bankName: text("bank_name").notNull(),
  bankAccount: text("bank_account").notNull(),
  position: text("position").notNull(),
  remark: text("remark").notNull(),
  version: integer("version").notNull().default(1),
});
export const freelanceCategoriesTable = pgTable("freelance_categories", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  department: text("department").notNull(),
  isProject: boolean("is_project").notNull().default(false),
  projectCodes: text("project_codes").array().notNull().default([]),
  version: integer("version").notNull().default(1),
  /**
   * The ODOS (Contract Management) master contract this category is, when
   * mapped. Only a mapped category offers HR the SRF picker. Additive and
   * nullable: an unmapped category keeps the free text reference. The label
   * is a copy, so the list reads without ODOS awake.
   */
  odosContractId: integer("odos_contract_id"),
  odosContractLabel: text("odos_contract_label"),
});
export const freelanceProjectCodesTable = pgTable("freelance_project_codes", {
  key: text("key").primaryKey(),
  code: text("code").notNull(),
});
export const freelancePayrollBatchesTable = pgTable(
  "freelance_payroll_batches",
  {
    id: serial("id").primaryKey(),
    name: text("name").notNull(),
    records: jsonb("records").$type<PayrollRecord[]>().notNull(),
    sourceBatchId: integer("source_batch_id").references(
      (): AnyPgColumn => freelancePayrollBatchesTable.id,
    ),
    workflow: jsonb("workflow").$type<PayrollWorkflow>().notNull().default({}),
    approvedBy: integer("approved_by").references(() => usersTable.id),
    approvedByName: text("approved_by_name"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    paymentStatus: text("payment_status")
      .$type<"PENDING" | "DONE">()
      .notNull()
      .default("PENDING"),
    paymentDate: date("payment_date"),
    version: integer("version").notNull().default(1),
    updatedBy: integer("updated_by").references(() => usersTable.id),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    total: numeric("total", { precision: 16, scale: 2 }).notNull(),
    createdBy: integer("created_by").references(() => usersTable.id),
    preparedBy: text("prepared_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("freelance_payroll_batch_source_idx").on(t.sourceBatchId)],
);

export const freelancePayrollGroupsTable = pgTable(
  "freelance_payroll_groups",
  {
    id: serial("id").primaryKey(),
    categoryId: integer("category_id")
      .notNull()
      .references(() => freelanceCategoriesTable.id),
    reference: text("reference").notNull(),
    referenceKey: text("reference_key").notNull(),
    year: integer("year").notNull(),
    month: integer("month").notNull(),
    /**
     * The ODOS Daily Manpower SRF this group's payroll is cost against, or
     * null for No SRF. The id, not the reference text, because ODOS does not
     * keep SRF references unique. `odos_srf` holds what HR saw when linking
     * and whether they confirmed an additional payment. Both additive.
     */
    odosSrfId: integer("odos_srf_id"),
    odosSrf: jsonb("odos_srf").$type<GroupOdosSrf>(),
  },
  (t) => [
    index("freelance_payroll_group_odos_srf_idx").on(t.odosSrfId),
    check(
      "freelance_payroll_groups_year_check",
      sql`${t.year} BETWEEN 2000 AND 2100`,
    ),
    check(
      "freelance_payroll_groups_month_check",
      sql`${t.month} BETWEEN 1 AND 12`,
    ),
    unique("freelance_payroll_group_scope_key").on(
      t.categoryId,
      t.referenceKey,
      t.year,
      t.month,
    ),
  ],
);

export const freelancePayrollTable = pgTable(
  "freelance_payroll",
  {
    id: serial("id").primaryKey(),
    groupId: integer("group_id").references(
      () => freelancePayrollGroupsTable.id,
    ),
    batchId: integer("batch_id").references(
      () => freelancePayrollBatchesTable.id,
    ),
    manpowerId: integer("manpower_id")
      .notNull()
      .references(() => freelanceManpowerTable.id),
    categoryId: integer("category_id")
      .notNull()
      .references(() => freelanceCategoriesTable.id),
    categoryName: text("category_name").notNull(),
    details: jsonb("details").$type<PayrollStoredDetails>().notNull(),
    year: integer("year").notNull(),
    subtotal: numeric("subtotal", { precision: 14, scale: 2 }).notNull(),
    grandTotal: numeric("grand_total", { precision: 14, scale: 2 }).notNull(),
    sourceKey: text("source_key"),
    version: integer("version").notNull().default(1),
    approvedBy: integer("approved_by").references(() => usersTable.id),
    approvedByName: text("approved_by_name"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    createdBy: integer("created_by").references(() => usersTable.id),
    updatedBy: integer("updated_by").references(() => usersTable.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("freelance_payroll_source_key_idx").on(t.sourceKey),
    index("freelance_payroll_year_idx").on(t.year),
    index("freelance_payroll_batch_idx").on(t.batchId),
    index("freelance_payroll_group_idx").on(t.groupId),
    index("freelance_payroll_manpower_idx").on(t.manpowerId),
  ],
);

const pdfBytes = customType<{ data: Buffer }>({ dataType: () => "bytea" });

export const freelancePayrollPayslipsTable = pgTable(
  "freelance_payroll_payslips",
  {
    // Keep issued PDFs for audit if an entry is removed after a reversal.
    payrollId: integer("payroll_id").notNull(),
    version: integer("version").notNull(),
    fingerprint: text("fingerprint").notNull(),
    pdf: pdfBytes("pdf").notNull(),
    generatedBy: integer("generated_by").references(() => usersTable.id, {
      onDelete: "set null",
    }),
    generatedAt: timestamp("generated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.payrollId, t.version] })],
);

/**
 * What HRMS last queued for ODOS per SRF, so a payroll change only sends the
 * SRFs whose totals actually moved (lib/icpSrfSync.ts). A row is kept when
 * the totals return to zero, so ODOS is told and the pull keeps reporting it.
 */
export const icpSrfSyncStateTable = pgTable("icp_srf_sync_state", {
  srfId: integer("srf_id").primaryKey(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  payloadHash: text("payload_hash").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
