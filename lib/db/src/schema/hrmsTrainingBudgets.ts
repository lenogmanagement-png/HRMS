import {
  pgTable,
  serial,
  integer,
  numeric,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { hrmsDepartmentsTable } from "./hrmsReference";
import { hrmsTrainingSessionsTable } from "./hrmsTraining";

/** Explicit annual allocations; absent rows mean Not Set, including historical years. */
export const hrmsTrainingBudgetsTable = pgTable(
  "hrms_training_budgets",
  {
    id: serial("id").primaryKey(),
    departmentId: integer("department_id")
      .notNull()
      .references(() => hrmsDepartmentsTable.id),
    year: integer("year").notNull(),
    amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => ({
    departmentYear: uniqueIndex("hrms_training_budget_department_year_idx").on(
      t.departmentId,
      t.year,
    ),
  }),
);

/** A split of a session's existing cost, never an additional expense. */
export const hrmsTrainingCostAllocationsTable = pgTable(
  "hrms_training_cost_allocations",
  {
    id: serial("id").primaryKey(),
    sessionId: integer("session_id")
      .notNull()
      .references(() => hrmsTrainingSessionsTable.id),
    departmentId: integer("department_id")
      .notNull()
      .references(() => hrmsDepartmentsTable.id),
    amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => ({
    sessionDepartment: uniqueIndex(
      "hrms_training_cost_session_department_idx",
    ).on(t.sessionId, t.departmentId),
  }),
);
