import {
  pgTable,
  serial,
  text,
  integer,
  numeric,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

/**
 * HRMS reference data — the small, slow-changing lookup tables that every
 * other HRMS table points at. These exist as tables rather than hardcoded
 * string unions so HR can add a department or grade without a code change,
 * and so a rename propagates everywhere instead of leaving stale free text
 * scattered across records (the problem `contractAttachedTo` has in HSE).
 */

export const hrmsDepartmentsTable = pgTable("hrms_departments", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  // Display order in charts/dropdowns; HR controls it without a code change.
  sortOrder: integer("sort_order").notNull().default(0),
  active: integer("active").notNull().default(1),
  /**
   * The senior leader (an employee, usually a C-level) this department
   * reports to on the organisation chart. Null: the chart matches a C-level
   * whose job title names the department, otherwise the CEO. Additive and
   * nullable; checked in the API rather than by a foreign key, because the
   * employees schema already imports this file.
   */
  reportsToEmployeeId: integer("reports_to_employee_id"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/**
 * Grades are a job-level scale — code plus level. No pay data.
 */
export const hrmsGradesTable = pgTable("hrms_grades", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(), // G1, G2, ... G14
  // "Executive" | "Non Executive" | "Management" — drives the hiring-level
  // breakdown and keeps recruitment requests consistent with employees.
  level: text("level"),
  /**
   * @deprecated Salary bands were removed from the product. Nothing reads or
   * writes this: it is absent from every API response, from the grade editor
   * and from the dashboard, which no longer reports payroll at all.
   *
   * The column is still declared **only** so the schema keeps matching the
   * live database. Deleting the declaration would make `drizzle-kit push` see
   * a column in the database that the schema does not have, which it treats as
   * a DROP — and `db:sync` then refuses to apply *anything*, blocking every
   * later additive change until someone resolves it. Dropping it for real is a
   * production data event and needs a deliberate, separate migration.
   */
  monthlyBand: numeric("monthly_band", { precision: 12, scale: 2 }),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/**
 * A team inside a department — "HSE" and "Warehouse" under Operation, "Payroll"
 * under Human Resources.
 *
 * Deliberately NOT the existing `sub_departments` table. That one keys on a
 * free-text `department` string matched against `users.department`, which is
 * the *staff-account* department vocabulary — a separate list, maintained
 * separately, that is not guaranteed to spell the HRMS department names the
 * same way. It is also gated to super admins under `/admin/sub-departments`,
 * because its job is shaping the registration form.
 *
 * This one hangs off `hrms_departments.id`, so renaming a department cannot
 * orphan its teams, and it is managed by whoever holds the HRMS module
 * alongside the departments and grades it sits with.
 */
export const hrmsSubDepartmentsTable = pgTable(
  "hrms_sub_departments",
  {
    id: serial("id").primaryKey(),
    departmentId: integer("department_id")
      .notNull()
      .references(() => hrmsDepartmentsTable.id),
    name: text("name").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    active: integer("active").notNull().default(1),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => ({
    // Unique per department, not globally: "Admin" under Finance and "Admin"
    // under Operation are different teams and both are legitimate.
    deptNameIdx: uniqueIndex("hrms_sub_dept_dept_name_idx").on(
      t.departmentId,
      t.name,
    ),
  }),
);

export const insertHrmsSubDepartmentSchema = createInsertSchema(
  hrmsSubDepartmentsTable,
  {
    name: z.string().min(1, "Sub-department name is required"),
  },
).omit({ id: true, createdAt: true, updatedAt: true });

export type HrmsSubDepartment = typeof hrmsSubDepartmentsTable.$inferSelect;
export type InsertHrmsSubDepartment = z.infer<
  typeof insertHrmsSubDepartmentSchema
>;

export const insertHrmsDepartmentSchema = createInsertSchema(hrmsDepartmentsTable, {
  name: z.string().min(1, "Department name is required"),
}).omit({ id: true, createdAt: true, updatedAt: true });

// `monthlyBand` is omitted, not optional: the API must not accept a value for
// a field the product no longer has.
export const insertHrmsGradeSchema = createInsertSchema(hrmsGradesTable, {
  code: z.string().min(1, "Grade code is required"),
}).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  monthlyBand: true,
});

export type HrmsDepartment = typeof hrmsDepartmentsTable.$inferSelect;
export type HrmsGrade = typeof hrmsGradesTable.$inferSelect;
export type InsertHrmsDepartment = z.infer<typeof insertHrmsDepartmentSchema>;
export type InsertHrmsGrade = z.infer<typeof insertHrmsGradeSchema>;
