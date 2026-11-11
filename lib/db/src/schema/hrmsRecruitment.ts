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
import { employeesTable } from "./employees";
import { companiesTable } from "./companies";
import { hrmsDepartmentsTable, hrmsGradesTable } from "./hrmsReference";

/**
 * Recruitment Request Form (RRF) register.
 *
 * `rrfNo` is deliberately NOT unique. In the source data HR-RRF-001 appears
 * twice — the same requisition number reused when the position was raised
 * again a few months later. Forcing uniqueness would have meant discarding
 * or renumbering one of them, so the number is indexed for lookup while the
 * row identity stays on `id`.
 */
export const hrmsRecruitmentRequestsTable = pgTable(
  "hrms_recruitment_requests",
  {
    id: serial("id").primaryKey(),
    rrfNo: text("rrf_no").notNull(),
    position: text("position").notNull(),
    /** Intended work location. Existing requests stay unassigned until edited. */
    workLocation: text("work_location"),
    /**
     * Which legal entity the head is being raised for. The group hires through
     * more than one, and a request that does not say which one it belongs to
     * cannot be approved, budgeted or reported against the right company.
     *
     * Nullable and additive: requests raised before the register existed stay
     * unattributed rather than being silently assigned to whichever company
     * happened to be first in the list.
     */
    companyId: integer("company_id").references(() => companiesTable.id),
    departmentId: integer("department_id").references(() => hrmsDepartmentsTable.id),
    /**
     * The grade being recruited for — G9, G12 — pointing at the same table the
     * employee record does, so a request can be compared against the grade
     * eventually filled without matching on a string.
     */
    gradeId: integer("grade_id").references(() => hrmsGradesTable.id),
    /**
     * @deprecated Superseded by `gradeId`. Held the broad band ("Executive",
     * "Non Executive") that recruitment used before grades were available
     * here, and is kept so historical requests still say what they said. New
     * requests leave it null; readers prefer the joined grade code and fall
     * back to this.
     */
    level: text("level"),
    /**
     * Contract or permanent. What is being asked for is a different thing in
     * each case — a fixed-term head against a project, or a permanent
     * addition to the establishment — and the two are approved, budgeted and
     * reported on separately.
     *
     * Nullable and additive: requests raised before this stay unanswered
     * rather than being silently reported as one or the other.
     */
    employmentType: text("employment_type"),

    // How many people this request covers. The prototype implied one per
    // row; making it explicit avoids duplicating a request to hire two.
    headcount: integer("headcount").notNull().default(1),

    requestedDate: date("requested_date"),
    /**
     * The date the position is meant to be filled by.
     *
     * Stored, because it is a commitment made when the request is raised —
     * not derived from the requested date plus a fixed service level, which
     * would be the same promise for a driver and for a department head.
     *
     * Open requests past this date have a separate overdue indicator; their
     * status stays Open. Requests without a deadline are never overdue.
     */
    deadline: date("deadline"),
    status: text("status").notNull().default("open"),
    closedDate: date("closed_date"),

    /**
     * The employee eventually hired against this request. This is the link
     * that stops a new joiner being typed twice — once in recruitment and
     * again in the employee directory. Nullable: still-open requests have
     * nobody, and historical rows may never be reconciled.
     */
    filledEmployeeId: integer("filled_employee_id").references(
      () => employeesTable.id,
      { onDelete: "set null" },
    ),

    /**
     * Who was hired, as plain text, for the window where that person is not
     * an employee record yet.
     *
     * A request is closed the moment an offer is accepted, which is weeks
     * before the joiner is onboarded into the directory — and the directory
     * is also empty on day one of the module. Making `filledEmployeeId` the
     * only way to answer "filled by whom" meant the field simply could not be
     * completed in either case, so it went unanswered.
     *
     * The link is still the goal, not this column: once the person exists,
     * setting `filledEmployeeId` takes over and the joined employee name is
     * what gets displayed. This is the fallback, not a parallel truth.
     */
    filledName: text("filled_name"),

    requestedBy: text("requested_by"),
    remark: text("remark"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => ({
    rrfNoIdx: index("hrms_rrf_no_idx").on(t.rrfNo),
    statusIdx: index("hrms_rrf_status_idx").on(t.status),
  }),
);

/**
 * Stored lowercase/underscored; the prototype's display labels
 * ("Not Completed", "Hold") are presentation and live in the frontend.
 */
export const RECRUITMENT_STATUSES = [
  "open",
  "completed",
  "on_hold",
  "not_completed",
  "cancelled",
] as const;
export type RecruitmentStatus = (typeof RECRUITMENT_STATUSES)[number];

/** Stored as written — these are the labels the form shows. */
export const RECRUITMENT_EMPLOYMENT_TYPES = ["Contract", "Permanent"] as const;
export type RecruitmentEmploymentType =
  (typeof RECRUITMENT_EMPLOYMENT_TYPES)[number];

export const RECRUITMENT_LEVELS = [
  "Top Management",
  "Executive",
  "Non Executive",
] as const;

export const insertHrmsRecruitmentRequestSchema = createInsertSchema(
  hrmsRecruitmentRequestsTable,
  {
    rrfNo: z.string().min(1, "RRF number is required"),
    position: z.string().min(1, "Position is required"),
    workLocation: z.string().trim().transform((value) => value || null).nullish(),
    status: z.enum(RECRUITMENT_STATUSES),
    employmentType: z.enum(RECRUITMENT_EMPLOYMENT_TYPES).nullish(),
    headcount: z.number().int().min(1).max(999),
  },
)
  .omit({ id: true, createdAt: true, updatedAt: true })
  .partial({
    companyId: true,
    workLocation: true,
    departmentId: true,
    gradeId: true,
    level: true,
    headcount: true,
    requestedDate: true,
    deadline: true,
    closedDate: true,
    filledEmployeeId: true,
    filledName: true,
    requestedBy: true,
    remark: true,
  });

export type HrmsRecruitmentRequest =
  typeof hrmsRecruitmentRequestsTable.$inferSelect;
export type InsertHrmsRecruitmentRequest = z.infer<
  typeof insertHrmsRecruitmentRequestSchema
>;

/**
 * Only active, open requests can be overdue. On-hold requests are paused and
 * must keep their selected status even after the deadline has passed.
 */
export const RECRUITMENT_OPEN_STATUSES = ["open"] as const;

/**
 * Whether a request has run past the date it was meant to be filled by.
 *
 * Derived on every read, never stored — the same treatment open action items
 * give `overdue`, and for the same reason: a stored flag is wrong from the
 * midnight after it is written, and nothing would ever set it.
 *
 * `today` is injectable so the server and the client can be asked the same
 * question about the same day rather than each consulting its own clock.
 */
export function isRecruitmentDelayed(
  deadline: string | null,
  status: string,
  today: string = new Date().toISOString().slice(0, 10),
): boolean {
  if (!deadline) return false;
  if (!(RECRUITMENT_OPEN_STATUSES as readonly string[]).includes(status))
    return false;
  return deadline < today;
}

/**
 * Deadline timing never changes the selected recruitment status.
 */
export function recruitmentDisplayStatus(
  _deadline: string | null,
  status: string,
  _today?: string,
): string {
  return status;
}

/** Whole calendar days overdue, independent of local timezone and DST. */
export function recruitmentDaysOverdue(
  deadline: string | null,
  status: string,
  today: string = new Date().toISOString().slice(0, 10),
): number | null {
  if (!deadline || !isRecruitmentDelayed(deadline, status, today)) return null;
  const days =
    (Date.parse(today + "T00:00:00Z") - Date.parse(deadline + "T00:00:00Z")) /
    86400000;
  return Number.isFinite(days) ? days : null;
}

/** Whole days between request and close; null while still open. */
export function daysToFill(
  requestedDate: string | null,
  closedDate: string | null,
): number | null {
  if (!requestedDate || !closedDate) return null;
  const a = new Date(requestedDate + "T00:00:00");
  const b = new Date(closedDate + "T00:00:00");
  if (isNaN(a.getTime()) || isNaN(b.getTime())) return null;
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}
