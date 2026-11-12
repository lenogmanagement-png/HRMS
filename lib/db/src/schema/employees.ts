import {
  pgTable,
  serial,
  text,
  integer,
  date,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import {
  hrmsDepartmentsTable,
  hrmsGradesTable,
  hrmsSubDepartmentsTable,
} from "./hrmsReference";

/**
 * The canonical person record for the whole workspace.
 *
 * Today a human can exist in `users` (staff login), `manpower_users`
 * (worker portal), `manpower` (contract costing), `hse_manpower` (HSE
 * certificate registry) and `srf_manpower` (SRF worker list) with NO
 * foreign key joining any of them — the same NRIC already appears in two
 * of those tables independently, typed twice. This table is the one place
 * a person is created; every other module links to it by `employee_id`
 * and reads name/NRIC/department through the join instead of storing its
 * own copy.
 *
 * Rollout is additive: satellites gain a NULLABLE employee_id, get
 * backfilled by NRIC match, and keep their existing columns as a fallback.
 * Nothing is dropped.
 */
export const employeesTable = pgTable("employees", {
  id: serial("id").primaryKey(),

  // ── Identity ──────────────────────────────────────────────────────
  // Company staff number (MGT-0001, LENOG-016). Unique and human-facing;
  // this is what the training matrix and other modules key against.
  empCode: text("emp_code").notNull().unique(),
  fullName: text("full_name").notNull(),
  // The natural key used to reconcile against manpower_users.nric and
  // hse_manpower.nric during backfill. Nullable because interns and new
  // joiners are sometimes registered before their IC is on file.
  nric: text("nric").unique(),
  // Derived, database-owned identity key. NULLIF preserves the old partial
  // expression index's exemption for normalized blanks; raw uniqueness stays.
  nricNormalized: text("nric_normalized").generatedAlwaysAs(
    sql`nullif(upper(regexp_replace("nric", '[[:space:]-]', '', 'g')), '')`,
  ),

  // Stored, never derived — `age` in the prototype was a static number and
  // silently goes stale every birthday. Age is computed on read from this.
  dateOfBirth: date("date_of_birth"),
  gender: text("gender"), // Male | Female
  /**
   * Two separate facts that the prototype collapsed into one free-text box.
   *
   *  - `educationLevel` is the *tier* of the qualification (SPM, Diploma,
   *    Bachelor's Degree, ...). It is a closed list, so it can be counted,
   *    charted and compared across people.
   *  - `education` is the *field* of study ("Mechanical Engineer", "Islamic
   *    Finance"). It stays free text because the discipline list is open.
   *
   * Splitting them is what makes an "Education Level" chart possible at all:
   * grouping the old column produced one bar per discipline, which is a list
   * of job titles, not a distribution.
   */
  educationLevel: text("education_level"),
  education: text("education"),

  // ── Employment ────────────────────────────────────────────────────
  departmentId: integer("department_id").references(() => hrmsDepartmentsTable.id),
  /**
   * The team within the department. Optional even when a department is set —
   * plenty of departments are small enough not to be divided, and forcing a
   * sub-department on those would invent one.
   *
   * Not validated against `departmentId` at the column level; the API checks
   * that the pair agrees, because a foreign key cannot express "must belong to
   * the department this row also names".
   */
  subDepartmentId: integer("sub_department_id").references(
    () => hrmsSubDepartmentsTable.id,
  ),
  gradeId: integer("grade_id").references(() => hrmsGradesTable.id),
  position: text("position"),
  // FTE | ICS | Intern — drives the payroll split and age-distribution charts.
  employmentType: text("employment_type").notNull().default("FTE"),
  location: text("location"), // Labuan, Sabah, Selangor, ...
  // Work base is independent of the employee's registered state (`location`).
  workBased: text("work_based"),

  // Full date, not just the year the prototype stored — headcount-growth and
  // onboarding-by-year charts both derive from this, and monthly new-hire
  // trends are impossible with a year alone.
  joinDate: date("join_date"),
  // Explicit HR classification. Null means unknown; never infer from FTE/ICS.
  probationMonths: integer("probation_months"),
  // Historical recorded date retained; the EDP display is calculated as join date + 90 days.
  edpDueDate: date("edp_due_date"),
  edpCompletedDate: date("edp_completed_date"),
  /**
   * When the current engagement is contracted to END — not when the person
   * left. ICS staff and interns are engaged for a fixed term, so the term has
   * a scheduled end that is known on day one and is required for them (see
   * the refinement on `insertEmployeeSchema`).
   *
   * Always NULL for FTE, which is permanent employment and has no contracted
   * end. The schema strips it on write rather than trusting the caller, so a
   * conversion from ICS cannot leave a stale end date behind.
   *
   * Deliberately NOT `exitDate`: a contract ending next March is a fact about
   * a currently-active employee. Writing it into `exitDate` would drop them
   * out of headcount today, because `active` is derived from that column.
   */
  contractEndDate: date("contract_end_date"),

  // Set when someone leaves. Presence of this is what makes an employee
  // inactive; rows are never deleted, so historical headcount stays correct.
  exitDate: date("exit_date"),
  exitReason: text("exit_reason"),
  /**
   * WHY the engagement ended — `resignation` or `end_of_tenure`.
   *
   * The distinction is not cosmetic: attrition measures people the company
   * lost, and a fixed-term contract reaching its agreed end date is not a
   * loss. Counting the two together inflates the attrition rate every time a
   * batch of ICS contracts lapses on schedule, which is precisely when the
   * number is read.
   *
   * Nullable, and null means `resignation`. Every exit recorded before this
   * column existed went through the one "Record exit" action, which is the
   * attrition path — so the default preserves what those rows already meant
   * rather than quietly reclassifying history. Read it through
   * `isAttritionExit()` instead of comparing to a string.
   */
  exitType: text("exit_type"),

  // ── Contact ───────────────────────────────────────────────────────
  email: text("email"),
  phone: text("phone"),

  // Data URI or uploaded filename; optional, used by the Profiles tab.
  photo: text("photo"),

  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("employees_nric_normalized_unique")
    .on(t.nricNormalized),
]);

export const EMPLOYMENT_TYPES = ["FTE", "ICS", "Intern"] as const;

/**
 * How an engagement ended.
 *
 *  - `resignation` — the person left. This is attrition.
 *  - `end_of_tenure` — the contracted term ran out and was not renewed. The
 *    person is gone and out of headcount exactly as with a resignation, but
 *    the company did not lose anybody it was trying to keep, so it is not
 *    attrition.
 */
export const EXIT_TYPES = ["resignation", "end_of_tenure"] as const;
export type ExitType = (typeof EXIT_TYPES)[number];

/**
 * Whether an exit counts against attrition. Null — every row written before
 * the column existed — means yes, because the only exit action at the time
 * was the resignation one.
 */
export function isAttritionExit(exitType: string | null | undefined): boolean {
  return exitType !== "end_of_tenure";
}

/**
 * The SQL predicate for the same rule, for the aggregate queries that cannot
 * round-trip through the function above. Written once so a dashboard tile and
 * the attrition page can never drift apart on what counts.
 *
 * `alias` is a table alias, never user input — every call site passes a
 * literal — and is interpolated because an identifier cannot be bound.
 */
export const ATTRITION_EXIT_SQL = (alias = "e") =>
  `(${alias}.exit_type IS DISTINCT FROM 'end_of_tenure')`;

/**
 * Interns are excluded from every workforce figure except their own headcount
 * tile: an internship is a programme with its own intake and its own end date,
 * and folding it into headcount, tenure, age and hiring charts moves those
 * numbers for a reason that has nothing to do with the workforce being
 * measured. Written once so every query and chart draws the line in the same
 * place.
 */
export const WORKFORCE_TYPES = ["FTE", "ICS"] as const;
export const EXCLUDE_INTERN_SQL = (alias = "e") =>
  `(${alias}.employment_type <> 'Intern')`;
export const GENDERS = ["Male", "Female"] as const;

/**
 * Engagements with a contracted term. These are the types for which a join
 * date and a contract end date are both mandatory — the term IS the contract,
 * so a record without it cannot say when the engagement lapses.
 */
export const FIXED_TERM_TYPES = ["ICS", "Intern"] as const;

/**
 * Qualification tier, coarsest to highest. A closed list on purpose: this is
 * the axis the Education Level chart groups on, and free text produces one
 * category per spelling.
 */
export const EDUCATION_LEVELS = [
  "No Certificate",
  "SPM",
  "STPM",
  "Certificate",
  "Diploma",
  "Advanced Diploma",
  "Bachelor's Degree",
  "Professional Certification",
  "Master's Degree",
  "Doctorate (PhD)",
] as const;

/**
 * Every Malaysian state and federal territory, in the official order (states
 * alphabetically, then the three federal territories).
 *
 * The prototype carried five entries — the places staff happened to live at
 * the time — which meant a new hire from anywhere else had no option to pick.
 */
export const MALAYSIAN_STATES = [
  "Johor",
  "Kedah",
  "Kelantan",
  "Melaka",
  "Negeri Sembilan",
  "Pahang",
  "Perak",
  "Perlis",
  "Pulau Pinang",
  "Sabah",
  "Sarawak",
  "Selangor",
  "Terengganu",
  "W.P. Kuala Lumpur",
  "W.P. Labuan",
  "W.P. Putrajaya",
] as const;

/**
 * Historical `location` values that predate the full state list. Kept so an
 * existing record still resolves to a state rather than reading as unknown —
 * the column is free text in the database, and nothing is rewritten in place.
 */
export const LOCATION_ALIASES: Record<string, string> = {
  Labuan: "W.P. Labuan",
  "Kuala Lumpur": "W.P. Kuala Lumpur",
  Putrajaya: "W.P. Putrajaya",
  Penang: "Pulau Pinang",
  Malacca: "Melaka",
};

const baseEmployeeSchema = createInsertSchema(employeesTable, {
  empCode: z.string().min(1, "Employee code is required"),
  fullName: z.string().min(1, "Full name is required"),
  employmentType: z.enum(EMPLOYMENT_TYPES),
  workBased: z.string().trim().nullish().transform((value) => value === undefined ? undefined : value || null),
  gender: z.enum(GENDERS).nullish(),
  educationLevel: z.enum(EDUCATION_LEVELS).nullish().or(z.literal("")),
  email: z.email("Invalid email address").nullish().or(z.literal("")),
})
  // EDP writes have their own HR-authorized endpoint. Ordinary employee edits
  // and imports must neither overwrite these values nor bypass that gate.
  .omit({ id: true, createdAt: true, updatedAt: true, probationMonths: true, edpDueDate: true, edpCompletedDate: true })
  .partial({
    nric: true,
    dateOfBirth: true,
    gender: true,
    educationLevel: true,
    education: true,
    departmentId: true,
    subDepartmentId: true,
    gradeId: true,
    position: true,
    location: true,
    workBased: true,
    joinDate: true,
    contractEndDate: true,
    exitDate: true,
    exitReason: true,
    exitType: true,
    email: true,
    phone: true,
    photo: true,
  });

/**
 * The fixed-term rule, enforced on the server rather than only in the form:
 * ICS and Intern engagements run for a stated duration, so both ends of that
 * duration are required and the end cannot precede the start.
 *
 * A row that has already exited is exempt. Historical ICS records imported
 * without a contract end date would otherwise be unpatchable — every PATCH
 * merges the full record before validating, so the rule would fire on an edit
 * to an unrelated field of a person who left two years ago.
 */
const employeeRules = baseEmployeeSchema.superRefine((v, ctx) => {
  const fixedTerm = (FIXED_TERM_TYPES as readonly string[]).includes(
    v.employmentType,
  );
  if (fixedTerm && !v.exitDate) {
    if (!v.joinDate) {
      ctx.addIssue({
        code: "custom",
        path: ["joinDate"],
        message: `${v.employmentType} employees must have a join date — the contract term starts there.`,
      });
    }
    if (!v.contractEndDate) {
      ctx.addIssue({
        code: "custom",
        path: ["contractEndDate"],
        message: `${v.employmentType} employees must have a contract end date for the specified contract duration.`,
      });
    }
  }
  if (v.joinDate && v.contractEndDate && v.contractEndDate < v.joinDate) {
    ctx.addIssue({
      code: "custom",
      path: ["contractEndDate"],
      message: "Contract end date cannot be before the join date.",
    });
  }
});

/**
 * FTE is permanent employment, so it has no contracted end — the column is
 * cleared rather than merely left optional.
 *
 * Stripped on write rather than rejected because the case that produces it is
 * the ordinary one: converting an ICS employee to FTE leaves their old
 * contract end date sitting on the record, and refusing the save would block
 * the very transition the module exists to support. For FTE the value carries
 * no meaning, so dropping it loses nothing — same treatment the server already
 * gives Stage 9 `expectedPayment` and `contracts.mcsHasOt`.
 */
export const insertEmployeeSchema = employeeRules.transform((v) => ({
  ...v,
  contractEndDate: v.employmentType === "FTE" ? null : v.contractEndDate,
}));

export type Employee = typeof employeesTable.$inferSelect;
export type InsertEmployee = z.infer<typeof insertEmployeeSchema>;

/** Whole days until a contract lapses; negative once it already has. */
export function daysUntil(dateStr: string | null): number | null {
  if (!dateStr) return null;
  const d = new Date(dateStr + "T00:00:00");
  if (isNaN(d.getTime())) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((d.getTime() - today.getTime()) / 86400000);
}

/** Age in whole years, computed on read — never stored. */
export function ageFrom(dateOfBirth: string | null): number | null {
  if (!dateOfBirth) return null;
  const dob = new Date(dateOfBirth + "T00:00:00");
  if (isNaN(dob.getTime())) return null;
  const now = new Date();
  let age = now.getFullYear() - dob.getFullYear();
  const m = now.getMonth() - dob.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < dob.getDate())) age--;
  return age >= 0 && age < 150 ? age : null;
}
