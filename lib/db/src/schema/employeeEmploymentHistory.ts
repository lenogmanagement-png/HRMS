import {
  pgTable,
  serial,
  text,
  integer,
  date,
  timestamp,
  index,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { employeesTable, EMPLOYMENT_TYPES } from "./employees";
import {
  hrmsDepartmentsTable,
  hrmsGradesTable,
  hrmsSubDepartmentsTable,
} from "./hrmsReference";

/**
 * One row per engagement period of one person — the answer to "how do we
 * record someone who moves from ICS to FTE, or Intern to FTE?".
 *
 * The rule is: **the person keeps exactly one `employees` row, for their whole
 * time with the company.** A conversion is a new *period*, not a new person.
 * Creating a second employee row would fork their NRIC (which is unique, so
 * it cannot even be repeated), split their training and HSE records in two,
 * and count them twice in headcount.
 *
 * So the split of responsibility is:
 *
 *  - `employees` holds what is true TODAY — current type, grade, department,
 *    position. Every existing chart, filter and join keeps reading it and is
 *    unaffected by this table's existence.
 *  - `employee_employment_history` holds what was true BEFORE, as closed
 *    periods, plus the currently-open one. `end_date IS NULL` marks the
 *    period in force; there is at most one such row per employee.
 *
 * An intern who joined 01-Jul-2024, converted to FTE on 01-Jan-2025 and was
 * promoted in Jul-2025 is three rows here and one row in `employees`:
 *
 *   Intern | 2024-07-01 → 2024-12-31 | Joined
 *   FTE    | 2025-01-01 → 2025-06-30 | Converted from Intern
 *   FTE    | 2025-07-01 → (open)     | Promotion
 *
 * `employees.join_date` therefore keeps meaning *continuous service start* —
 * the first day of the earliest period — which is what long-service and
 * headcount-growth reporting need. The date the person became permanent is
 * the start of their first FTE period here, not a second column on the
 * employee.
 *
 * The server writes these rows itself whenever an employment field changes,
 * so HR never has to remember to log a transition (see `routes/employees.ts`).
 * Rows can also be entered by hand to backfill periods that predate the
 * system.
 */
export const employeeEmploymentHistoryTable = pgTable(
  "employee_employment_history",
  {
    id: serial("id").primaryKey(),
    employeeId: integer("employee_id")
      .notNull()
      .references(() => employeesTable.id, { onDelete: "cascade" }),

    // The snapshot in force during this period. Stored as IDs, not names, so
    // a department rename still reads correctly in history.
    employmentType: text("employment_type").notNull(),
    /**
     * The staff number the person carried during this period.
     *
     * Converting from ICS to FTE reissues the code — LENOGCS005 becomes
     * LENOG-040 — and the old number is what every document, timesheet and
     * certificate filed before the conversion still says. Keeping it here is
     * the only place that mapping survives, since `employees.emp_code` is
     * unique and holds one value: the current one.
     */
    empCode: text("emp_code"),
    departmentId: integer("department_id").references(
      () => hrmsDepartmentsTable.id,
    ),
    subDepartmentId: integer("sub_department_id").references(
      () => hrmsSubDepartmentsTable.id,
    ),
    gradeId: integer("grade_id").references(() => hrmsGradesTable.id),
    position: text("position"),

    startDate: date("start_date").notNull(),
    /** Null while this is the period in force. */
    endDate: date("end_date"),

    /**
     * Why the period started — "Joined", "Converted from ICS", "Promotion",
     * "Transfer", "Contract renewal". Free text with suggested values rather
     * than an enum: HR keeps finding cases the list did not anticipate, and a
     * wrong-but-close label is more useful than a forced one.
     */
    changeReason: text("change_reason"),
    remark: text("remark"),

    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => ({
    employeeIdx: index("employee_history_employee_idx").on(t.employeeId),
    startIdx: index("employee_history_start_idx").on(t.startDate),
  }),
);

/** Suggested `changeReason` values, offered in the form but not enforced. */
export const EMPLOYMENT_CHANGE_REASONS = [
  "Joined",
  "Converted from Intern",
  "Converted from ICS",
  "Contract renewal",
  "Promotion",
  "Transfer",
  "Grade change",
  "Exit",
] as const;

export const insertEmployeeEmploymentHistorySchema = createInsertSchema(
  employeeEmploymentHistoryTable,
  {
    employmentType: z.enum(EMPLOYMENT_TYPES),
    startDate: z.string().min(1, "Start date is required"),
  },
)
  .omit({ id: true, createdAt: true, updatedAt: true })
  .partial({
    empCode: true,
    departmentId: true,
    subDepartmentId: true,
    gradeId: true,
    position: true,
    endDate: true,
    changeReason: true,
    remark: true,
  })
  .superRefine((v, ctx) => {
    if (v.endDate && v.endDate < v.startDate) {
      ctx.addIssue({
        code: "custom",
        path: ["endDate"],
        message: "End date cannot be before the start date.",
      });
    }
  });

export type EmployeeEmploymentHistory =
  typeof employeeEmploymentHistoryTable.$inferSelect;
export type InsertEmployeeEmploymentHistory = z.infer<
  typeof insertEmployeeEmploymentHistorySchema
>;

/**
 * The employment fields whose change opens a new period. Contact details,
 * education and photo deliberately are not here — correcting a phone number
 * is not an employment event, and treating it as one would bury the real
 * transitions in noise.
 *
 * `empCode` is here because a conversion reissues it, and the form only offers
 * it inside the Employment Change panel — so a code edit is always a stated
 * transition rather than an incidental one.
 */
export const HISTORY_TRACKED_FIELDS = [
  "employmentType",
  "empCode",
  "departmentId",
  "subDepartmentId",
  "gradeId",
  "position",
] as const;
