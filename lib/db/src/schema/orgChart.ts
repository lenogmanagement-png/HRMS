import {
  pgTable,
  uuid,
  integer,
  text,
  timestamp,
  jsonb,
  serial,
  index,
  uniqueIndex,
  check,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { employeesTable } from "./employees";
import { hrmsDepartmentsTable, hrmsSubDepartmentsTable } from "./hrmsReference";
import { usersTable } from "./users";

// Only approved structure lives here. Draft operations belong to change sets.
export const orgPositionsTable = pgTable(
  "hrms_org_positions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    departmentId: integer("department_id").references(
      () => hrmsDepartmentsTable.id,
    ),
    subDepartmentId: integer("sub_department_id").references(
      () => hrmsSubDepartmentsTable.id,
    ),
    parentId: uuid("parent_id").references(
      (): AnyPgColumn => orgPositionsTable.id,
    ),
    displayOrder: integer("display_order").notNull().default(0),
    capacity: integer("capacity").notNull().default(1),
    status: text("status").notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("org_position_parent_idx").on(t.parentId),
    check("org_position_not_self", sql`${t.id} <> ${t.parentId}`),
    check("org_position_capacity", sql`${t.capacity} BETWEEN 1 AND 1000`),
    check("org_position_status", sql`${t.status} IN ('active','retired')`),
  ],
);

export const orgAssignmentsTable = pgTable(
  "hrms_org_assignments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    positionId: uuid("position_id")
      .notNull()
      .references(() => orgPositionsTable.id),
    employeeId: integer("employee_id")
      .notNull()
      .references(() => employeesTable.id),
    managerEmployeeId: integer("manager_employee_id").references(
      () => employeesTable.id,
    ),
    startedAt: timestamp("started_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("org_employee_current_assignment")
      .on(t.employeeId)
      .where(sql`${t.endedAt} IS NULL`),
    index("org_assignment_position_idx").on(t.positionId),
    check(
      "org_assignment_not_self",
      sql`${t.employeeId} <> ${t.managerEmployeeId}`,
    ),
  ],
);

export const orgChangeSetsTable = pgTable(
  "hrms_org_change_sets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    baseVersion: integer("base_version").notNull(),
    operations: jsonb("operations").notNull(),
    status: text("status").notNull().default("draft"),
    createdBy: integer("created_by")
      .notNull()
      .references(() => usersTable.id),
    reviewedBy: integer("reviewed_by").references(() => usersTable.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  },
  (t) => [
    check(
      "org_change_status",
      sql`${t.status} IN ('draft','approved','rejected')`,
    ),
  ],
);

export const orgAuditTable = pgTable("hrms_org_audit_events", {
  id: serial("id").primaryKey(),
  changeSetId: uuid("change_set_id")
    .notNull()
    .references(() => orgChangeSetsTable.id),
  actorId: integer("actor_id")
    .notNull()
    .references(() => usersTable.id),
  action: text("action").notNull(),
  before: jsonb("before").notNull(),
  after: jsonb("after").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
