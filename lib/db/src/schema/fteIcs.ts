import {
  bigserial,
  boolean,
  check,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { usersTable } from "./users";
import { hrmsDepartmentsTable } from "./hrmsReference";

export const ftePermissions = pgTable(
  "fte_ics_permissions",
  {
    userId: integer("user_id")
      .primaryKey()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    mode: text("access_mode").$type<"none" | "view" | "edit">().notNull(),
    initiator: boolean("initiator").notNull().default(false),
    hod: boolean("hod").notNull().default(false),
    ceo: boolean("ceo").notNull().default(false),
    departmentId: integer("department_id").references(
      () => hrmsDepartmentsTable.id,
    ),
    revision: integer("revision").notNull().default(1),
  },
  (t) => [
    check("fte_mode", sql`${t.mode} in ('none','view','edit')`),
    check("fte_department", sql`${t.hod} = (${t.departmentId} is not null)`),
    check(
      "fte_disabled",
      sql`${t.mode} <> 'none' or not (${t.initiator} or ${t.hod} or ${t.ceo})`,
    ),
  ],
);

export const fteHodDepartments = pgTable(
  "fte_ics_hod_departments",
  {
    userId: integer("user_id")
      .notNull()
      .references(() => ftePermissions.userId, { onDelete: "cascade" }),
    departmentId: integer("department_id")
      .notNull()
      .references(() => hrmsDepartmentsTable.id),
  },
  (t) => [primaryKey({ columns: [t.userId, t.departmentId] })],
);

export const fteAudit = pgTable("fte_ics_audit", {
  id: bigserial("id", { mode: "bigint" }).primaryKey(),
  occurredAt: timestamp("occurred_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  actorId: integer("actor_id").notNull(),
  event: text("event").notNull(),
  subjectId: integer("subject_id"),
  resourceId: text("resource_id"),
  details: jsonb("details"),
});
