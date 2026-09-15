import {
  pgTable,
  serial,
  integer,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { hrmsDepartmentsTable } from "./hrmsReference";

/**
 * Annual training-hour target per department.
 *
 * The prototype hardcoded these as a bare array (`[40,48,32,32,40,40,32,32]`)
 * positionally aligned to the department list — so adding or reordering a
 * department silently shifted every target onto the wrong one. Keyed on
 * department id and year instead, targets survive both, and history is kept
 * rather than overwritten each year.
 */
export const hrmsTrainingTargetsTable = pgTable(
  "hrms_training_targets",
  {
    id: serial("id").primaryKey(),
    departmentId: integer("department_id")
      .notNull()
      .references(() => hrmsDepartmentsTable.id, { onDelete: "cascade" }),
    year: integer("year").notNull(),
    // Target hours per employee per year for this department.
    targetHours: integer("target_hours").notNull().default(0),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => ({
    deptYear: uniqueIndex("hrms_training_target_dept_year_idx").on(
      t.departmentId,
      t.year,
    ),
  }),
);

export const insertHrmsTrainingTargetSchema = createInsertSchema(
  hrmsTrainingTargetsTable,
  {
    year: z.number().int().min(2000).max(2100),
    targetHours: z.number().int().min(0).max(10000),
  },
).omit({ id: true, createdAt: true, updatedAt: true });

export type HrmsTrainingTarget = typeof hrmsTrainingTargetsTable.$inferSelect;
