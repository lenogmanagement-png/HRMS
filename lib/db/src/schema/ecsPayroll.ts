import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type {
  ContractDefaults,
  CycleConfig,
  CycleState,
  Manpower,
} from "../ecs-payroll";

export const ecsContracts = pgTable("ecs_payroll_contracts", {
  number: text("number").primaryKey(),
  name: text("name").notNull(),
  projectCode: text("project_code").notNull(),
  active: boolean("active").notNull().default(true),
  version: integer("version").notNull().default(1),
  defaults: jsonb("defaults").$type<ContractDefaults>().notNull(),
});

export const ecsManpower = pgTable("ecs_payroll_manpower", {
  staffId: text("staff_id").primaryKey(),
  profile: jsonb("profile")
    .$type<Manpower & { removedOn?: string }>()
    .notNull(),
  effectiveFrom: date("effective_from").notNull(),
  version: integer("version").notNull().default(1),
});

export const ecsAssignments = pgTable(
  "ecs_payroll_assignments",
  {
    staffId: text("staff_id")
      .notNull()
      .references(() => ecsManpower.staffId),
    from: date("effective_from").notNull(),
    until: date("effective_until"),
    revision: integer("revision").notNull().default(1),
    superseded: boolean("superseded").notNull().default(false),
    contractNumber: text("contract_number")
      .notNull()
      .references(() => ecsContracts.number),
    profile: jsonb("profile").$type<Omit<Manpower, "identity">>().notNull(),
  },
  (table) => [
    primaryKey({
      name: "ecs_payroll_assignments_pkey",
      columns: [table.staffId, table.from, table.revision],
    }),
    uniqueIndex("ecs_payroll_assignment_current_date_idx")
      .on(table.staffId, table.from)
      .where(sql`NOT ${table.superseded}`),
    index("ecs_payroll_assignment_contract_idx").on(
      table.contractNumber,
      table.from,
    ),
    check(
      "ecs_payroll_assignment_range",
      sql`${table.until} IS NULL OR ${table.until} > ${table.from}`,
    ),
  ],
);

export const ecsCycles = pgTable(
  "ecs_payroll_cycles",
  {
    id: serial("id").primaryKey(),
    contractNumber: text("contract_number")
      .notNull()
      .references(() => ecsContracts.number),
    contractName: text("contract_name").notNull(),
    projectCode: text("project_code").notNull(),
    period: text("period").notNull(),
    config: jsonb("config").$type<CycleConfig>().notNull(),
    state: jsonb("state").$type<CycleState>().notNull(),
    version: integer("version").notNull().default(1),
    createdBy: integer("created_by").notNull(),
    approvedVersion: integer("approved_version"),
  },
  (table) => [
    unique("ecs_payroll_contract_period_unique").on(
      table.contractNumber,
      table.period,
    ),
    index("ecs_payroll_cycle_period_idx").on(table.period),
  ],
);

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});
export const ecsDocuments = pgTable(
  "ecs_payroll_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    cycleId: integer("cycle_id")
      .notNull()
      .references(() => ecsCycles.id),
    name: text("name").notNull(),
    scope: text("scope", { enum: ["preparation", "post"] }).notNull(),
    content: bytea("content").notNull(),
    uploadedBy: integer("uploaded_by").notNull(),
    uploadedAt: timestamp("uploaded_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("ecs_payroll_document_cycle_idx").on(table.cycleId)],
);

export const ecsAudit = pgTable(
  "ecs_payroll_audit",
  {
    id: serial("id").primaryKey(),
    cycleId: integer("cycle_id").references(() => ecsCycles.id),
    actorId: integer("actor_id").notNull(),
    actorName: text("actor_name").notNull(),
    action: text("action").notNull(),
    subject: text("subject").notNull(),
    oldValue: jsonb("old_value"),
    newValue: jsonb("new_value"),
    reason: text("reason").notNull().default(""),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("ecs_payroll_audit_cycle_idx").on(table.cycleId, table.id)],
);

export const ecsNotifications = pgTable(
  "ecs_payroll_notifications",
  {
    id: serial("id").primaryKey(),
    cycleId: integer("cycle_id")
      .notNull()
      .references(() => ecsCycles.id),
    recipientId: integer("recipient_id").notNull(),
    message: text("message").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    readAt: timestamp("read_at", { withTimezone: true }),
  },
  (table) => [
    index("ecs_payroll_notification_recipient_idx").on(
      table.recipientId,
      table.id,
    ),
  ],
);

export const ecsImportPreviews = pgTable("ecs_payroll_import_previews", {
  actorId: integer("actor_id").primaryKey(),
  token: uuid("token").notNull(),
  fingerprint: text("fingerprint").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});
