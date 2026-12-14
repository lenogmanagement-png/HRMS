import {
  boolean,
  check,
  jsonb,
  primaryKey,
  date,
  index,
  integer,
  numeric,
  pgTable,
  serial,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import type {
  SubmissionStatus,
  ContractTerm,
  ManpowerLevel,
  ManpowerEventAction,
  TerminationReason,
} from "../external-manpower";
import { usersTable } from "./users";

export const projectLocationsTable = pgTable("project_locations", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  remark: text("remark").notNull().default(""),
  version: integer("version").notNull().default(1),
});

export const externalManpowerTable = pgTable(
  "external_manpower",
  {
    id: serial("id").primaryKey(),
    name: text("name").notNull(),
    // Restrict: a location still in use cannot be deleted out from under it.
    projectLocationId: integer("project_location_id").references(
      () => projectLocationsTable.id,
      { onDelete: "restrict" },
    ),
    contractPic: text("contract_pic").notNull().default(""),
    contractTerm: text("contract_term").$type<ContractTerm>().notNull(),
    icNumber: text("ic_number").notNull().default(""),
    age: integer("age"),
    phone: text("phone").notNull().default(""),
    position: text("position").notNull().default(""),
    level: text("level").$type<ManpowerLevel>().notNull(),
    basicSalary: numeric("basic_salary", { precision: 12, scale: 2 })
      .notNull()
      .default("0"),
    basicEpf: numeric("basic_epf", { precision: 12, scale: 2 })
      .notNull()
      .default("0"),
    basicSocso: numeric("basic_socso", { precision: 12, scale: 2 })
      .notNull()
      .default("0"),
    basicEis: numeric("basic_eis", { precision: 12, scale: 2 })
      .notNull()
      .default("0"),
    otherAllowances: numeric("other_allowances", { precision: 12, scale: 2 })
      .notNull()
      .default("0"),
    contractStartDate: date("contract_start_date"),
    contractEndDate: date("contract_end_date"),
    remark: text("remark").notNull().default(""),
    // ODOS placement ids this person was copied from in the one-time import.
    // Set only by that import and echoed to ODOS so it links exactly.
    odosManpowerIds: integer("odos_manpower_ids").array().notNull().default([]),
    // Termination (2026-12-14): a person is terminated, not deleted. All
    // null while employed; see TERMINATION_REASONS in ../external-manpower.
    lastWorkingDay: date("last_working_day"),
    terminationReason: text("termination_reason").$type<TerminationReason>(),
    terminationNote: text("termination_note").notNull().default(""),
    terminatedBy: integer("terminated_by").references(() => usersTable.id),
    terminatedAt: timestamp("terminated_at", { withTimezone: true }),
    // Start of the current engagement after a rehire. ODOS leaves placements
    // that ended on or before it Inactive.
    rehiredOn: date("rehired_on"),
    version: integer("version").notNull().default(1),
    createdBy: integer("created_by").references(() => usersTable.id),
    updatedBy: integer("updated_by").references(() => usersTable.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    // Bumped on every edit, so systems that copy from here can pull changes.
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("external_manpower_location_idx").on(t.projectLocationId),
    index("external_manpower_updated_idx").on(t.updatedAt),
    index("external_manpower_odos_ids_idx").using("gin", t.odosManpowerIds),
  ],
);

// Monthly status, with the legacy checkbox kept in sync for compatibility.
export const documentSubmissionsTable = pgTable(
  "external_document_submissions",
  {
    manpowerId: integer("manpower_id")
      .notNull()
      .references(() => externalManpowerTable.id, { onDelete: "cascade" }),
    month: text("month").notNull(),
    received: boolean("received").notNull().default(false),
    status: text("status")
      .$type<SubmissionStatus>()
      .notNull()
      .default("Not Available"),
    version: integer("version").notNull().default(1),
    updatedBy: integer("updated_by").references(() => usersTable.id, {
      onDelete: "set null",
    }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.manpowerId, t.month] }),
    check(
      "external_document_submissions_status_check",
      sql`${t.status} IN ('Not Available', 'Pending', 'Received', 'Returned', 'Approved')`,
    ),
  ],
);

// Contract IDs and placement IDs come from the ODOS contract export.
export const externalContractsTable = pgTable("external_contracts", {
  id: integer("id").primaryKey(),
  name: text("name").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
export const externalContractPlacementsTable = pgTable(
  "external_contract_placements",
  {
    contractId: integer("contract_id")
      .notNull()
      .references(() => externalContractsTable.id, { onDelete: "cascade" }),
    odosManpowerId: integer("odos_manpower_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.contractId, t.odosManpowerId] }),
    index("external_contract_placements_manpower_idx").on(t.odosManpowerId),
  ],
);

/**
 * Every termination, edit, undo, rehire and delete of an external manpower
 * record. Append only: a trigger (lib/manpowerEvents.ts and migration
 * 20261214) refuses UPDATE and DELETE. No foreign key to the person, so the
 * history of a deleted record stays readable; `person_name` keeps who it was.
 */
export const externalManpowerEventsTable = pgTable(
  "external_manpower_events",
  {
    id: serial("id").primaryKey(),
    manpowerId: integer("manpower_id").notNull(),
    personName: text("person_name").notNull(),
    action: text("action").$type<ManpowerEventAction>().notNull(),
    reason: text("reason").notNull().default(""),
    note: text("note").notNull().default(""),
    before: jsonb("before").$type<Record<string, unknown>>(),
    after: jsonb("after").$type<Record<string, unknown>>(),
    actorId: integer("actor_id"),
    actorName: text("actor_name").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("external_manpower_events_person_idx").on(t.manpowerId, t.createdAt)],
);
