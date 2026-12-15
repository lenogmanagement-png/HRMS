import { malaysiaToday, addDays } from "@workspace/db/calendar";
import { Router, type IRouter } from "express";
import { SQL_TODAY } from "../lib/sqlCalendar";
import { and, eq, asc, desc, isNull, sql } from "drizzle-orm";
import { z } from "zod/v4";
import {
  db,
  employeesTable,
  employeeEmploymentHistoryTable,
  hrmsDepartmentsTable,
  hrmsGradesTable,
  hrmsSubDepartmentsTable,
  insertEmployeeSchema,
  insertEmployeeEmploymentHistorySchema,
  insertHrmsDepartmentSchema,
  insertHrmsGradeSchema,
  insertHrmsSubDepartmentSchema,
  HISTORY_TRACKED_FIELDS,
  EXIT_TYPES,
  isAttritionExit,
  ageFrom,
  daysUntil,
  edpDetails,
  edpCalendarDate,
  isCalendarDate,
  type EdpEmployee,
} from "@workspace/db";
import {
  requireModule,
  canDeleteEmployee,
  requireHrSuperAdmin,
} from "../middlewares/auth";

const router: IRouter = Router();

// Whole module is gated on the "hrms" grant.
//
// `nric` rides on that grant alone. Matching a person across HRMS, HSE and the
// manpower portal is done on NRIC, so the linking workflow needs it visible to
// whoever works in the module.
//
// There is no compensation gate here any more, because there is no
// compensation: salary bands were removed from the product, so no endpoint in
// this file returns pay data. The destructive operations keep their own gate
// (`requireHrSuperAdmin`).
router.use("/hrms", requireModule("hrms"));

/**
 * Employees are returned joined to their department and grade so the
 * frontend never has to hold its own copy of those names — the entire
 * point of the reference tables. `age` and `active` are derived here on
 * every read rather than stored, so they can never go stale.
 */
const employeeSelect = {
  id: employeesTable.id,
  empCode: employeesTable.empCode,
  fullName: employeesTable.fullName,
  nric: employeesTable.nric,
  dateOfBirth: employeesTable.dateOfBirth,
  gender: employeesTable.gender,
  educationLevel: employeesTable.educationLevel,
  education: employeesTable.education,
  departmentId: employeesTable.departmentId,
  departmentName: hrmsDepartmentsTable.name,
  subDepartmentId: employeesTable.subDepartmentId,
  subDepartmentName: hrmsSubDepartmentsTable.name,
  gradeId: employeesTable.gradeId,
  gradeCode: hrmsGradesTable.code,
  gradeLevel: hrmsGradesTable.level,
  position: employeesTable.position,
  employmentType: employeesTable.employmentType,
  location: employeesTable.location,
  workBased: employeesTable.workBased,
  joinDate: employeesTable.joinDate,
  probationMonths: employeesTable.probationMonths,
  edpDueDate: employeesTable.edpDueDate,
  edpCompletedDate: employeesTable.edpCompletedDate,
  contractEndDate: employeesTable.contractEndDate,
  exitDate: employeesTable.exitDate,
  exitReason: employeesTable.exitReason,
  exitType: employeesTable.exitType,
  email: employeesTable.email,
  phone: employeesTable.phone,
  photo: employeesTable.photo,
  createdAt: employeesTable.createdAt,
  updatedAt: employeesTable.updatedAt,
};

type EmployeeRow = Record<string, unknown> & EdpEmployee & {
  dateOfBirth: string | null;
  contractEndDate: string | null;
  exitDate: string | null;
  exitType?: string | null;
  employmentType?: string | null;
};

function shape(row: EmployeeRow) {
  return {
    ...row,
    ...edpDetails(row),
    age: ageFrom(row.dateOfBirth),
    // An employee is active until they have an exit date. Rows are never
    // deleted, so historical headcount stays correct.
    active: !row.exitDate,
    /**
     * Days until the contracted term ends — negative once it has lapsed, null
     * for open-ended employment or anyone who has already left. Derived here
     * rather than stored for the same reason as `age`: a stored countdown is
     * wrong by one every midnight.
     */
    contractDaysRemaining: row.exitDate ? null : daysUntil(row.contractEndDate),
    /**
     * Whether this exit counts against attrition. Derived rather than left to
     * each reader to work out from `exitType`, so the directory, the attrition
     * page and the dashboard cannot disagree about what a null means.
     */
    countsAsAttrition: row.exitDate ? isAttritionExit(row.exitType) : false,
  };
}

function baseQuery() {
  return db
    .select(employeeSelect)
    .from(employeesTable)
    .leftJoin(
      hrmsDepartmentsTable,
      eq(employeesTable.departmentId, hrmsDepartmentsTable.id),
    )
    .leftJoin(
      hrmsSubDepartmentsTable,
      eq(employeesTable.subDepartmentId, hrmsSubDepartmentsTable.id),
    )
    .leftJoin(hrmsGradesTable, eq(employeesTable.gradeId, hrmsGradesTable.id));
}

/**
 * A sub-department must belong to the department the same record names.
 *
 * A foreign key cannot say this — it can only check that the sub-department
 * exists — so nothing stops "Finance / Warehouse" being written by an import
 * or a stale form. Rejecting it here keeps the department rollups on the
 * dashboard from disagreeing with the team rollups underneath them.
 *
 * @returns an error message, or null when the pair is consistent.
 */
async function subDepartmentMismatch(
  departmentId: number | null | undefined,
  subDepartmentId: number | null | undefined,
): Promise<string | null> {
  if (subDepartmentId == null) return null;
  const [sub] = await db
    .select({
      name: hrmsSubDepartmentsTable.name,
      departmentId: hrmsSubDepartmentsTable.departmentId,
      departmentName: hrmsDepartmentsTable.name,
    })
    .from(hrmsSubDepartmentsTable)
    .leftJoin(
      hrmsDepartmentsTable,
      eq(hrmsSubDepartmentsTable.departmentId, hrmsDepartmentsTable.id),
    )
    .where(eq(hrmsSubDepartmentsTable.id, subDepartmentId));
  if (!sub) return "That sub-department does not exist.";
  if (departmentId == null) {
    return `"${sub.name}" belongs to ${sub.departmentName}, so the department must be set to ${sub.departmentName}.`;
  }
  if (sub.departmentId !== departmentId) {
    return `"${sub.name}" belongs to ${sub.departmentName}, not the department selected.`;
  }
  return null;
}

// ─── Reference data ────────────────────────────────────────────────────

router.get("/hrms/departments", async (_req, res): Promise<void> => {
  const rows = await db
    .select()
    .from(hrmsDepartmentsTable)
    .orderBy(asc(hrmsDepartmentsTable.sortOrder), asc(hrmsDepartmentsTable.name));
  res.json(rows);
});

router.post("/hrms/departments", async (req, res): Promise<void> => {
  const parsed = insertHrmsDepartmentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const [created] = await db
    .insert(hrmsDepartmentsTable)
    .values(parsed.data)
    .returning();
  res.status(201).json(created);
});

/**
 * Renaming a department here is the whole reason it is a table rather than a
 * string union: the new name reaches every employee, request, survey response
 * and chart at once, because they all join to this row by id.
 *
 * There is no DELETE. Employees, recruitment requests and survey responses
 * reference departments, and removing one would either fail on the foreign key
 * or orphan history. `active = 0` retires a department instead — it stops
 * being offered for new records, and existing ones keep reading correctly.
 */
router.patch("/hrms/departments/:id", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [existing] = await db
    .select()
    .from(hrmsDepartmentsTable)
    .where(eq(hrmsDepartmentsTable.id, id));
  if (!existing) {
    res.status(404).json({ error: "Department not found" });
    return;
  }
  const parsed = insertHrmsDepartmentSchema.safeParse({
    ...existing,
    ...req.body,
  });
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  // Organisation chart leader: must be a current (not exited) employee.
  const leaderId = parsed.data.reportsToEmployeeId;
  if (leaderId != null && leaderId !== existing.reportsToEmployeeId) {
    const [leader] = await db
      .select({ id: employeesTable.id, exitDate: employeesTable.exitDate })
      .from(employeesTable)
      .where(eq(employeesTable.id, leaderId));
    if (!leader || leader.exitDate) {
      res.status(400).json({ error: "Choose a current employee as the department's leader." });
      return;
    }
  }
  try {
    const [updated] = await db
      .update(hrmsDepartmentsTable)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(hrmsDepartmentsTable.id, id))
      .returning();
    res.json(updated);
  } catch (err: any) {
    if (err?.cause?.code === "23505" || err?.code === "23505") {
      res.status(409).json({ error: "A department with that name already exists." });
      return;
    }
    throw err;
  }
});

/**
 * Sub-departments, optionally narrowed to one department.
 *
 * Returned with the parent department's name attached so the client can label
 * a team without a second lookup — "Warehouse" alone is ambiguous once two
 * departments each have one.
 */
router.get("/hrms/sub-departments", async (req, res): Promise<void> => {
  const departmentId = Number(req.query["departmentId"]);
  const rows = await db
    .select({
      id: hrmsSubDepartmentsTable.id,
      departmentId: hrmsSubDepartmentsTable.departmentId,
      departmentName: hrmsDepartmentsTable.name,
      name: hrmsSubDepartmentsTable.name,
      sortOrder: hrmsSubDepartmentsTable.sortOrder,
      active: hrmsSubDepartmentsTable.active,
    })
    .from(hrmsSubDepartmentsTable)
    .leftJoin(
      hrmsDepartmentsTable,
      eq(hrmsSubDepartmentsTable.departmentId, hrmsDepartmentsTable.id),
    )
    .where(
      Number.isInteger(departmentId) && departmentId > 0
        ? eq(hrmsSubDepartmentsTable.departmentId, departmentId)
        : undefined,
    )
    .orderBy(
      asc(hrmsDepartmentsTable.sortOrder),
      asc(hrmsSubDepartmentsTable.sortOrder),
      asc(hrmsSubDepartmentsTable.name),
    );
  res.json(rows);
});

router.post("/hrms/sub-departments", async (req, res): Promise<void> => {
  const parsed = insertHrmsSubDepartmentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  try {
    const [created] = await db
      .insert(hrmsSubDepartmentsTable)
      .values(parsed.data)
      .returning();
    res.status(201).json(created);
  } catch (err: any) {
    if (err?.cause?.code === "23505" || err?.code === "23505") {
      res.status(409).json({
        error: "That department already has a sub-department with this name.",
      });
      return;
    }
    if (err?.cause?.code === "23503" || err?.code === "23503") {
      res.status(400).json({ error: "That department does not exist." });
      return;
    }
    throw err;
  }
});

/**
 * As with departments there is no DELETE — employees point at these rows, so
 * `active = 0` retires a team and leaves past records reading correctly.
 */
router.patch("/hrms/sub-departments/:id", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [existing] = await db
    .select()
    .from(hrmsSubDepartmentsTable)
    .where(eq(hrmsSubDepartmentsTable.id, id));
  if (!existing) {
    res.status(404).json({ error: "Sub-department not found" });
    return;
  }
  const parsed = insertHrmsSubDepartmentSchema.safeParse({
    ...existing,
    ...req.body,
  });
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  // Moving a team to another department would strand every employee already
  // filed under it — their department would no longer match their team, which
  // is exactly what `subDepartmentMismatch` exists to prevent on the way in.
  if (parsed.data.departmentId !== existing.departmentId) {
    const [{ count }] = (await db.execute(sql`
      SELECT count(*)::int AS count FROM employees WHERE sub_department_id = ${id}
    `)).rows as { count: number }[];
    if (count > 0) {
      res.status(409).json({
        error: `${count} employee${count === 1 ? " is" : "s are"} filed under this sub-department, so it cannot be moved to another department. Retire it and create a new one instead.`,
      });
      return;
    }
  }
  try {
    const [updated] = await db
      .update(hrmsSubDepartmentsTable)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(hrmsSubDepartmentsTable.id, id))
      .returning();
    res.json(updated);
  } catch (err: any) {
    if (err?.cause?.code === "23505" || err?.code === "23505") {
      res.status(409).json({
        error: "That department already has a sub-department with this name.",
      });
      return;
    }
    throw err;
  }
});

// Grades are a job-level scale — a code and a level, no pay data — so the
// whole list rides on the module grant with nothing withheld.
router.get("/hrms/grades", async (_req, res): Promise<void> => {
  const rows = await db
    .select({
      id: hrmsGradesTable.id,
      code: hrmsGradesTable.code,
      level: hrmsGradesTable.level,
      sortOrder: hrmsGradesTable.sortOrder,
    })
    .from(hrmsGradesTable)
    .orderBy(asc(hrmsGradesTable.sortOrder), asc(hrmsGradesTable.code));
  res.json(rows);
});

router.post("/hrms/grades", async (req, res): Promise<void> => {
  const parsed = insertHrmsGradeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  try {
    const [created] = await db
      .insert(hrmsGradesTable)
      .values(parsed.data)
      .returning({
        id: hrmsGradesTable.id,
        code: hrmsGradesTable.code,
        level: hrmsGradesTable.level,
        sortOrder: hrmsGradesTable.sortOrder,
      });
    res.status(201).json(created);
  } catch (err: any) {
    if (err?.cause?.code === "23505" || err?.code === "23505") {
      res.status(409).json({ error: "A grade with that code already exists." });
      return;
    }
    throw err;
  }
});

/**
 * Renaming a grade or moving it between levels reaches every employee at once,
 * which is the point of it being a table. There is no DELETE — employees point
 * at these rows.
 */
router.patch("/hrms/grades/:id", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [existing] = await db
    .select()
    .from(hrmsGradesTable)
    .where(eq(hrmsGradesTable.id, id));
  if (!existing) {
    res.status(404).json({ error: "Grade not found" });
    return;
  }
  const parsed = insertHrmsGradeSchema.safeParse({ ...existing, ...req.body });
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  try {
    const [updated] = await db
      .update(hrmsGradesTable)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(hrmsGradesTable.id, id))
      .returning({
        id: hrmsGradesTable.id,
        code: hrmsGradesTable.code,
        level: hrmsGradesTable.level,
        sortOrder: hrmsGradesTable.sortOrder,
      });
    res.json(updated);
  } catch (err: any) {
    if (err?.cause?.code === "23505" || err?.code === "23505") {
      res.status(409).json({ error: "A grade with that code already exists." });
      return;
    }
    throw err;
  }
});

// ─── Employment history ────────────────────────────────────────────────

const TODAY = () => malaysiaToday();

/** The calendar day before `d`, as YYYY-MM-DD. */
function dayBefore(d: string): string {
  return addDays(d, -1);
}

const isDate = (v: unknown): v is string =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** The period currently in force for an employee, if any. */
async function openPeriod(employeeId: number) {
  const [row] = await db
    .select()
    .from(employeeEmploymentHistoryTable)
    .where(
      and(
        eq(employeeEmploymentHistoryTable.employeeId, employeeId),
        isNull(employeeEmploymentHistoryTable.endDate),
      ),
    )
    .orderBy(desc(employeeEmploymentHistoryTable.startDate))
    .limit(1);
  return row ?? null;
}

type EmploymentSnapshot = {
  employmentType: string;
  empCode: string | null;
  departmentId: number | null;
  subDepartmentId: number | null;
  gradeId: number | null;
  position: string | null;
};

const snapshotOf = (r: any): EmploymentSnapshot => ({
  employmentType: r.employmentType,
  empCode: r.empCode ?? null,
  departmentId: r.departmentId ?? null,
  subDepartmentId: r.subDepartmentId ?? null,
  gradeId: r.gradeId ?? null,
  position: r.position ?? null,
});

/**
 * The label for a transition, when the caller did not supply one.
 *
 * A type change is named after what the person is coming FROM, because that is
 * the question the directory is actually asked — "was this person an intern
 * before?" — and the destination is already on the new row.
 */
function describeChange(
  before: EmploymentSnapshot,
  after: EmploymentSnapshot,
): string {
  if (before.employmentType !== after.employmentType)
    return `Converted from ${before.employmentType}`;
  // A reissued staff number with no other change is still worth naming — it
  // is the mapping someone will come looking for later.
  if (before.empCode !== after.empCode)
    return `Staff number changed from ${before.empCode}`;
  if (before.gradeId !== after.gradeId) return "Grade change";
  if (
    before.departmentId !== after.departmentId ||
    before.subDepartmentId !== after.subDepartmentId
  )
    return "Transfer";
  return "Position change";
}

/**
 * Record that an employee's engagement changed: close the period in force and
 * open a new one from `effectiveDate`.
 *
 * Called by the employee PATCH handler rather than left to the user, so the
 * history is complete by construction — an HR clerk who edits someone's type
 * from ICS to FTE has recorded the conversion whether or not they knew this
 * table exists.
 *
 * Never allowed to fail the request that triggered it. The employee update is
 * the thing the user asked for and it has already committed; losing an audit
 * row is worth strictly less than rejecting a save that already happened.
 */
async function recordTransition(
  employeeId: number,
  before: EmploymentSnapshot,
  after: EmploymentSnapshot,
  effectiveDate: string,
  changeReason?: string,
): Promise<void> {
  try {
    const current = await openPeriod(employeeId);
    if (current) {
      // A transition dated on or before the period's own start is a
      // correction of that period, not a new one — closing it would leave a
      // zero-or-negative-length row in the history.
      if (effectiveDate <= current.startDate) {
        await db
          .update(employeeEmploymentHistoryTable)
          .set({ ...after, updatedAt: new Date() })
          .where(eq(employeeEmploymentHistoryTable.id, current.id));
        return;
      }
      await db
        .update(employeeEmploymentHistoryTable)
        .set({ endDate: dayBefore(effectiveDate), updatedAt: new Date() })
        .where(eq(employeeEmploymentHistoryTable.id, current.id));
    }
    await db.insert(employeeEmploymentHistoryTable).values({
      employeeId,
      ...after,
      startDate: effectiveDate,
      changeReason: changeReason || describeChange(before, after),
    });
  } catch (err) {
    console.error("[hrms] failed to record employment transition", err);
  }
}

const historySelect = {
  id: employeeEmploymentHistoryTable.id,
  employeeId: employeeEmploymentHistoryTable.employeeId,
  employmentType: employeeEmploymentHistoryTable.employmentType,
  empCode: employeeEmploymentHistoryTable.empCode,
  departmentId: employeeEmploymentHistoryTable.departmentId,
  departmentName: hrmsDepartmentsTable.name,
  subDepartmentId: employeeEmploymentHistoryTable.subDepartmentId,
  subDepartmentName: hrmsSubDepartmentsTable.name,
  gradeId: employeeEmploymentHistoryTable.gradeId,
  gradeCode: hrmsGradesTable.code,
  position: employeeEmploymentHistoryTable.position,
  startDate: employeeEmploymentHistoryTable.startDate,
  endDate: employeeEmploymentHistoryTable.endDate,
  changeReason: employeeEmploymentHistoryTable.changeReason,
  remark: employeeEmploymentHistoryTable.remark,
  createdAt: employeeEmploymentHistoryTable.createdAt,
};

function historyQuery() {
  return db
    .select(historySelect)
    .from(employeeEmploymentHistoryTable)
    .leftJoin(
      hrmsDepartmentsTable,
      eq(employeeEmploymentHistoryTable.departmentId, hrmsDepartmentsTable.id),
    )
    .leftJoin(
      hrmsSubDepartmentsTable,
      eq(
        employeeEmploymentHistoryTable.subDepartmentId,
        hrmsSubDepartmentsTable.id,
      ),
    )
    .leftJoin(
      hrmsGradesTable,
      eq(employeeEmploymentHistoryTable.gradeId, hrmsGradesTable.id),
    );
}

// ─── Employees ─────────────────────────────────────────────────────────

const workBasedUpdate = z.object({
  workBased: z.string().trim().nullable().transform((value) => value || null),
}).strict();

// Use the existing HRMS employee-write permission, including its view-only gate.
// This narrow update leaves all other employee fields and employment history intact.
router.patch("/hrms/employees/:id/work-based", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  const parsed = workBasedUpdate.safeParse(req.body);
  if (!Number.isInteger(id) || id <= 0 || !parsed.success) {
    res.status(400).json({ error: "Provide a valid employee and a work location as text or null." });
    return;
  }
  const [updated] = await db.update(employeesTable)
    .set({ workBased: parsed.data.workBased, updatedAt: new Date() })
    .where(eq(employeesTable.id, id)).returning({ id: employeesTable.id });
  if (!updated) { res.status(404).json({ error: "Employee not found" }); return; }
  const [row] = await baseQuery().where(eq(employeesTable.id, id));
  res.json(shape(row as EmployeeRow));
});

const edpDate = z.string().refine(isCalendarDate, "Enter a valid calendar date (YYYY-MM-DD)").nullable();
const edpUpdateSchema = z.object({
  classification: z.enum(["pending", "confirmed", "not_applicable"]).optional(),
  notApplicableApproved: z.boolean().optional(),
  probationMonths: z.number().int().min(0).max(120).nullable().optional(),
  edpDueDate: edpDate.optional(),
  edpCompletedDate: edpDate.optional(),
}).strict();

router.patch("/hrms/employees/:id/edp", requireHrSuperAdmin, async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  const parsed = edpUpdateSchema.safeParse(req.body);
  if (!Number.isInteger(id) || id <= 0 || !parsed.success || !Object.keys(parsed.data).length) {
    res.status(400).json({ error: "Provide a valid employee and EDP fields." });
    return;
  }
  // Lock the employee so concurrent HR updates cannot complete an assessment
  // against a probation classification that has just changed.
  const result = await db.transaction(async (tx) => {
    const [existing] = await tx.select().from(employeesTable)
      .where(eq(employeesTable.id, id)).for("update");
    if (!existing) return { status: 404, error: "Employee not found" };
    if (existing.employmentType !== "FTE") {
      return { status: 400, error: "EDP tracking applies only to FTE employees. ICS employees and interns are Not Applicable." };
    }
    const { classification, notApplicableApproved, ...changes } = parsed.data;
    if (classification) {
      if (changes.probationMonths !== undefined || changes.edpDueDate !== undefined ||
          (classification !== "confirmed" && changes.edpCompletedDate !== undefined)) {
        return { status: 400, error: "Submit the EDP classification without conflicting probation settings." };
      }
      if (classification === "pending") {
        if (existing.edpCompletedDate) {
          return { status: 400, error: "This employee has a recorded confirmation. Preserve the completed assessment rather than reopening probation." };
        }
        changes.probationMonths = existing.probationMonths && existing.probationMonths > 0 ? existing.probationMonths : 3;
      } else if (classification === "confirmed") {
        changes.edpCompletedDate = changes.edpCompletedDate ?? existing.edpCompletedDate;
        if (!changes.edpCompletedDate) return { status: 400, error: "Record the EDP completion date to confirm this employee." };
      } else {
        if (!notApplicableApproved) return { status: 400, error: "Explicit HR approval is required for Not Applicable." };
        if (existing.edpCompletedDate) return { status: 400, error: "This employee is already confirmed; retain the recorded EDP confirmation." };
        changes.probationMonths = 0;
      }
    } else if (!Object.keys(changes).length) {
      return { status: 400, error: "Provide an EDP classification or tracking fields." };
    }
    if (changes.probationMonths === 0 && !notApplicableApproved) {
      return { status: 400, error: "Explicit HR approval is required for Not Applicable." };
    }
    const merged = { ...existing, ...changes };
    if (changes.edpCompletedDate) {
      if (changes.edpCompletedDate > edpCalendarDate() || (merged.joinDate && changes.edpCompletedDate < merged.joinDate)) {
        return { status: 400, error: "Completion date must be between the join date and today." };
      }
    }
    if (merged.edpDueDate && merged.joinDate && merged.edpDueDate < merged.joinDate) {
      return { status: 400, error: "EDP due date cannot be before the join date." };
    }
    await tx.update(employeesTable).set({ ...changes, updatedAt: new Date() })
      .where(eq(employeesTable.id, id));
    return null;
  });
  if (result) { res.status(result.status).json({ error: result.error }); return; }
  const [row] = await baseQuery().where(eq(employeesTable.id, id));
  res.json(shape(row as EmployeeRow));
});

router.get("/hrms/employees", async (req, res): Promise<void> => {
  const includeExited = req.query["includeExited"] === "true";
  // Active means no exit date (see `shape`); filter in SQL so exited staff
  // are not fetched and shaped only to be dropped.
  const rows = await baseQuery()
    .where(includeExited ? undefined : isNull(employeesTable.exitDate))
    .orderBy(asc(employeesTable.empCode));
  res.json(rows.map((r) => shape(r as EmployeeRow)));
});

router.get("/hrms/employees/:id", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [row] = await baseQuery().where(eq(employeesTable.id, id));
  if (!row) {
    res.status(404).json({ error: "Employee not found" });
    return;
  }
  res.json(shape(row as EmployeeRow));
});

router.post("/hrms/employees", async (req, res): Promise<void> => {
  const parsed = insertEmployeeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const mismatch = await subDepartmentMismatch(
    parsed.data.departmentId,
    parsed.data.subDepartmentId,
  );
  if (mismatch) {
    res.status(400).json({ error: mismatch });
    return;
  }
  try {
    const [created] = await db
      .insert(employeesTable)
      .values(parsed.data)
      .returning();
    // Open the first employment period straight away, so a later conversion
    // has something to close and the person's history starts at day one
    // rather than at whenever someone first edited them.
    try {
      await db.insert(employeeEmploymentHistoryTable).values({
        employeeId: created.id,
        ...snapshotOf(created),
        startDate: created.joinDate ?? TODAY(),
        changeReason: "Joined",
      });
    } catch (histErr) {
      console.error("[hrms] failed to open initial employment period", histErr);
    }
    const [row] = await baseQuery().where(eq(employeesTable.id, created.id));
    res.status(201).json(shape(row as EmployeeRow));
  } catch (err: any) {
    // Surface the duplicate-key case as a readable message rather than a
    // raw Postgres constraint string in the toast.
    if (err?.cause?.code === "23505" || err?.code === "23505") {
      res.status(409).json({
        error: "An employee with that code or NRIC already exists.",
      });
      return;
    }
    throw err;
  }
});

router.patch("/hrms/employees/:id", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [existing] = await db
    .select()
    .from(employeesTable)
    .where(eq(employeesTable.id, id));
  if (!existing) {
    res.status(404).json({ error: "Employee not found" });
    return;
  }
  // Merge before validating so a partial PATCH still satisfies the full
  // record schema — same convention as the rest of the API.
  //
  // `effectiveDate` and `changeReason` are about the transition, not the
  // employee, so they are pulled out before the merge — leaving them in would
  // put unknown keys into the insert schema's input.
  const { effectiveDate, changeReason, ...employeeBody } = req.body ?? {};
  const merged = { ...existing, ...employeeBody };
  const parsed = insertEmployeeSchema.safeParse(merged);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const mismatch = await subDepartmentMismatch(
    parsed.data.departmentId,
    parsed.data.subDepartmentId,
  );
  if (mismatch) {
    res.status(400).json({ error: mismatch });
    return;
  }
  try {
    await db
      .update(employeesTable)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(employeesTable.id, id));

    // An ICS-to-FTE or Intern-to-FTE conversion, a transfer, a promotion or a
    // regrade all land here as a plain field edit. Detecting them by diff is
    // what lets the directory hold one row per person while still answering
    // "what were they before?".
    const before = snapshotOf(existing);
    const after = snapshotOf(parsed.data);
    const changed = HISTORY_TRACKED_FIELDS.some(
      (f) => before[f] !== after[f],
    );
    if (changed) {
      await recordTransition(
        id,
        before,
        after,
        isDate(effectiveDate) ? effectiveDate : TODAY(),
        typeof changeReason === "string" ? changeReason : undefined,
      );
    }

    const [row] = await baseQuery().where(eq(employeesTable.id, id));
    res.json(shape(row as EmployeeRow));
  } catch (err: any) {
    if (err?.cause?.code === "23505" || err?.code === "23505") {
      res.status(409).json({
        error: "An employee with that code or NRIC already exists.",
      });
      return;
    }
    throw err;
  }
});

/**
 * Employees are never hard-deleted — headcount history and (later) training
 * records depend on the row surviving. "Deleting" records an exit date.
 *
 * `exitType` says whether the departure counts against attrition. It is
 * whitelisted rather than passed through: the value drives a reported metric,
 * and an unrecognised string here would silently create a third category that
 * every aggregate would then have to guess about. Anything unrecognised —
 * including the field being absent, which is every caller written before it
 * existed — falls back to `resignation`, the meaning those callers already had.
 */
router.delete("/hrms/employees/:id", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const exitDate =
    typeof req.body?.exitDate === "string"
      ? req.body.exitDate
      : malaysiaToday();
  const exitType = (EXIT_TYPES as readonly string[]).includes(req.body?.exitType)
    ? (req.body.exitType as string)
    : "resignation";
  const [updated] = await db
    .update(employeesTable)
    .set({
      exitDate,
      exitReason: req.body?.exitReason ?? null,
      exitType,
      updatedAt: new Date(),
    })
    .where(eq(employeesTable.id, id))
    .returning();
  if (!updated) {
    res.status(404).json({ error: "Employee not found" });
    return;
  }
  // Close the period in force on the exit date, so the history has no row
  // left hanging open for someone who has left.
  try {
    const current = await openPeriod(id);
    if (current) {
      await db
        .update(employeeEmploymentHistoryTable)
        .set({
          endDate: exitDate < current.startDate ? current.startDate : exitDate,
          changeReason: current.changeReason ?? "Joined",
          updatedAt: new Date(),
        })
        .where(eq(employeeEmploymentHistoryTable.id, current.id));
    }
  } catch (err) {
    console.error("[hrms] failed to close employment period on exit", err);
  }
  res.json({ ok: true, exitDate, exitType });
});

/**
 * The exit register: everyone who has left, with how long they stayed.
 *
 * Serves both exit screens — Resigned & Attrition and End of Contract — via
 * `?exitType=`. The path is still `/hrms/attrition` because that is what it
 * has always been and renaming it would break nothing but gain nothing.
 *
 * A separate endpoint rather than a client-side filter of `?includeExited=true`
 * for two reasons: tenure is a date calculation that belongs next to the data,
 * and the summary underneath it (exits per year, per department, per reason)
 * has to be computed over the whole set, not over whatever page the client is
 * showing.
 *
 * Tenure is measured from `join_date`, which means *continuous service* — an
 * intern who converted to FTE has one tenure spanning both, because that is
 * what a long-service calculation is asking for. The employment history is
 * where the split lives.
 */
router.get("/hrms/attrition", async (req, res): Promise<void> => {
  /**
   * Which half of the register to return.
   *
   *  - `resignation`   — people the company lost. This is attrition.
   *  - `end_of_tenure` — contracts that ran their agreed course.
   *  - omitted         — everybody who has left.
   *
   * The two are separate screens because they are separate questions: one is
   * "are we losing people", the other is "whose contract has lapsed". Scoping
   * happens here rather than in the client so the summary rows and the
   * year/department/reason breakdowns are computed over the same set the table
   * shows — filtering `rows` in the browser would leave every figure above it
   * counting the other half as well.
   *
   * Whitelisted: it reaches a WHERE clause.
   */
  const exitTypeRaw = req.query["exitType"];
  const exitType = (EXIT_TYPES as readonly string[]).includes(
    exitTypeRaw as string,
  )
    ? (exitTypeRaw as string)
    : null;

  /**
   * The scope predicate as a trailing `AND ...`, for a query using `column`
   * to refer to `employees.exit_type`.
   *
   * `resignation` has to match NULL too — every exit recorded before
   * `exit_type` existed went through the resignation path, and excluding them
   * would empty the attrition register of its own history.
   *
   * Takes the column rather than a table alias because the aggregate queries
   * below are hand-written SQL with three different aliases (`e`, and none at
   * all) while the row query goes through Drizzle, where the alias is the
   * table name.
   */
  const exitScope = (column: unknown) =>
    exitType === "end_of_tenure"
      ? sql` AND ${column} = 'end_of_tenure'`
      : exitType === "resignation"
        ? sql` AND ${column} IS DISTINCT FROM 'end_of_tenure'`
        : sql``;

  const rows = await baseQuery()
    .where(
      sql`${employeesTable.exitDate} IS NOT NULL ${exitScope(employeesTable.exitType)}`,
    )
    .orderBy(desc(employeesTable.exitDate));

  const shaped = rows.map((r) => {
    const row = shape(r as EmployeeRow);
    const join = (r as EmployeeRow).joinDate as string | null;
    const exit = (r as EmployeeRow).exitDate as string | null;
    // Whole months between joining and leaving; null when the join date was
    // never recorded, rather than a zero that would drag the average down.
    let tenureMonths: number | null = null;
    if (join && exit) {
      const a = new Date(join + "T00:00:00");
      const b = new Date(exit + "T00:00:00");
      if (!isNaN(a.getTime()) && !isNaN(b.getTime())) {
        const months =
          (b.getFullYear() - a.getFullYear()) * 12 +
          (b.getMonth() - a.getMonth()) -
          (b.getDate() < a.getDate() ? 1 : 0);
        tenureMonths = months >= 0 ? months : null;
      }
    }
    return { ...row, tenureMonths };
  });

  /**
   * Attrition counts people the company LOST. A fixed-term contract reaching
   * its agreed end date is not a loss, so `end_of_tenure` exits are excluded
   * from every attrition figure while staying on the list below — they left,
   * and the register is a record of who left.
   *
   * Interns are excluded from the rate on both sides of the division, for the
   * same reason the headcount tile excludes them: an internship ends by
   * design, and a cohort finishing on schedule would otherwise read as a
   * hiring crisis. The exit *list* still shows them.
   */
  /**
   * Deliberately NOT scoped: these are the whole-register figures, so both
   * screens agree on how many people have left in total and on the company
   * attrition rate, and neither reports a rate computed over its own half.
   * The scoped counts ride alongside as `scoped_*`.
   */
  const [summary] = (await db.execute(sql`
    SELECT
      count(*)::int AS total_exits,
      count(*) FILTER (WHERE exit_type IS DISTINCT FROM 'end_of_tenure')::int AS attrition_exits,
      count(*) FILTER (WHERE exit_type = 'end_of_tenure')::int AS tenure_end_exits,
      count(*) FILTER (WHERE exit_date >= ${SQL_TODAY} - interval '12 months')::int AS exits_last_12m,
      count(*) FILTER (
        WHERE exit_date >= ${SQL_TODAY} - interval '12 months'
          AND exit_type IS DISTINCT FROM 'end_of_tenure'
          AND employment_type <> 'Intern'
      )::int AS attrition_last_12m,
      count(*) FILTER (WHERE true ${exitScope(sql.raw("exit_type"))})::int AS scoped_exits,
      count(*) FILTER (
        WHERE exit_date >= ${SQL_TODAY} - interval '12 months'
          ${exitScope(sql.raw("exit_type"))}
      )::int AS scoped_last_12m,
      (SELECT count(*)::int FROM employees
        WHERE exit_date IS NULL AND employment_type <> 'Intern') AS active_headcount
    FROM employees WHERE exit_date IS NOT NULL
  `)).rows as Record<string, number>[];

  // The three breakdowns are scoped the same way the table is, so the badges
  // above it describe the rows underneath rather than the whole register.
  const byYear = (await db.execute(sql`
    SELECT EXTRACT(YEAR FROM exit_date)::int AS year, count(*)::int AS value
    FROM employees
    WHERE exit_date IS NOT NULL ${exitScope(sql.raw("exit_type"))}
    GROUP BY 1 ORDER BY 1
  `)).rows;

  const byDepartment = (await db.execute(sql`
    SELECT COALESCE(d.name, 'Unassigned') AS name, count(*)::int AS value
    FROM employees e LEFT JOIN hrms_departments d ON d.id = e.department_id
    WHERE e.exit_date IS NOT NULL ${exitScope(sql.raw("e.exit_type"))}
    GROUP BY d.name ORDER BY count(*) DESC
  `)).rows;

  const byReason = (await db.execute(sql`
    SELECT COALESCE(NULLIF(TRIM(exit_reason), ''), 'Not recorded') AS name,
           count(*)::int AS value
    FROM employees
    WHERE exit_date IS NOT NULL ${exitScope(sql.raw("exit_type"))}
    GROUP BY 1 ORDER BY count(*) DESC
  `)).rows;

  /**
   * Average tenure at the point of leaving, over the rows in scope, interns
   * excluded — a three-month placement that ended as planned is not evidence
   * about how long people stay.
   *
   * With no scope this stays attrition-only, which is what the field has
   * always meant and what the dashboard reads it as; a scoped request
   * averages exactly what it asked for.
   */
  const tenureRows = exitType ? shaped : shaped.filter((r) => r.countsAsAttrition);
  const tenures = tenureRows
    .filter((r) => r.employmentType !== "Intern")
    .map((r) => r.tenureMonths)
    .filter((t): t is number => t != null);

  res.json({
    /** Echoed back so the client can label what it is looking at. */
    exitType,
    rows: shaped,
    summary: {
      totalExits: summary?.total_exits ?? 0,
      attritionExits: summary?.attrition_exits ?? 0,
      tenureEndExits: summary?.tenure_end_exits ?? 0,
      exitsLast12Months: summary?.exits_last_12m ?? 0,
      attritionLast12Months: summary?.attrition_last_12m ?? 0,
      /** Exits matching the requested `exitType` — the rows actually returned. */
      scopedExits: summary?.scoped_exits ?? 0,
      scopedLast12Months: summary?.scoped_last_12m ?? 0,
      activeHeadcount: summary?.active_headcount ?? 0,
      /**
       * Attrition exits in the last 12 months over current active headcount —
       * the same definition the HRMS dashboard tile uses, so the two agree.
       * Null rather than 0 when there is nobody to divide by, so an empty
       * system does not read as "0% attrition".
       */
      attritionRate:
        summary?.active_headcount > 0
          ? Number(
              (
                (summary.attrition_last_12m / summary.active_headcount) *
                100
              ).toFixed(1),
            )
          : null,
      avgTenureMonths: tenures.length
        ? Number(
            (tenures.reduce((a, b) => a + b, 0) / tenures.length).toFixed(1),
          )
        : null,
    },
    byYear,
    byDepartment,
    byReason,
  });
});

/**
 * Undo an exit — the person did not actually leave, or came back.
 *
 * Clearing the date is all that is needed: `active` is derived from it, so the
 * row rejoins headcount immediately and every chart follows. The employment
 * period that was closed on the exit stays closed; a return is a new period,
 * not a reopening of the old one.
 */
router.post("/hrms/employees/:id/reinstate", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [updated] = await db
    .update(employeesTable)
    .set({
      exitDate: null,
      exitReason: null,
      exitType: null,
      updatedAt: new Date(),
    })
    .where(eq(employeesTable.id, id))
    .returning();
  if (!updated) {
    res.status(404).json({ error: "Employee not found" });
    return;
  }
  res.json({ ok: true });
});

/**
 * What a permanent delete would destroy or unlink, counted before it happens.
 *
 * Deleting an employee is not one action — the foreign keys make it several,
 * and they do different things. Two tables cascade and the rows are gone; five
 * are `ON DELETE SET NULL`, so the record survives with the link severed and
 * falls back to the name it stores locally. Nobody should have to know which
 * is which to answer "is this safe", so the confirmation is shown the counts.
 */
router.get("/hrms/employees/:id/delete-impact", requireHrSuperAdmin, async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [employee] = await baseQuery().where(eq(employeesTable.id, id));
  if (!employee) {
    res.status(404).json({ error: "Employee not found" });
    return;
  }
  const [counts] = (await db.execute(sql`
    SELECT
      (SELECT count(*)::int FROM employee_employment_history WHERE employee_id = ${id}) AS employment_periods,
      (SELECT count(*)::int FROM hrms_training_records       WHERE employee_id = ${id}) AS training_records,
      (SELECT count(*)::int FROM hse_manpower                WHERE employee_id = ${id}) AS hse_manpower,
      (SELECT count(*)::int FROM manpower_users              WHERE employee_id = ${id}) AS manpower_users,
      (SELECT count(*)::int FROM manpower                    WHERE employee_id = ${id}) AS manpower,
      (SELECT count(*)::int FROM hse_ppe_issuance            WHERE employee_id = ${id}) AS ppe_issuances,
      (SELECT count(*)::int FROM hrms_survey_responses       WHERE employee_id = ${id}) AS survey_responses,
      (SELECT count(*)::int FROM hrms_recruitment_requests   WHERE filled_employee_id = ${id}) AS recruitment_requests
  `)).rows as Record<string, number>[];
  res.json({
    employee: { id: employee.id, empCode: employee.empCode, fullName: employee.fullName },
    // Rows that go with the employee.
    destroyed: {
      employmentPeriods: counts.employment_periods,
      trainingRecords: counts.training_records,
    },
    // Rows that survive with `employee_id` set to null.
    unlinked: {
      hseManpower: counts.hse_manpower,
      manpowerUsers: counts.manpower_users,
      manpower: counts.manpower,
      ppeIssuances: counts.ppe_issuances,
      surveyResponses: counts.survey_responses,
      recruitmentRequests: counts.recruitment_requests,
    },
  });
});

/**
 * Destroy an employee record outright.
 *
 * The ordinary way to remove someone is `DELETE /hrms/employees/:id`, which
 * records an exit and keeps the row so headcount history stays correct. This
 * is the other thing — for a record created in error, a duplicate, a test row
 * — and it is not reversible.
 *
 * Guarded three ways rather than one, because the ordinary delete on this
 * resource is non-destructive and muscle memory is a real hazard: the HR super
 * admin role, a distinct `/permanent` path, and `?confirm=<empCode>` echoing
 * back the code of the row being destroyed.
 */
router.delete("/hrms/employees/:id/permanent", requireHrSuperAdmin, async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [existing] = await db
    .select()
    .from(employeesTable)
    .where(eq(employeesTable.id, id));
  if (!existing) {
    res.status(404).json({ error: "Employee not found" });
    return;
  }
  const confirm = req.query["confirm"];
  if (confirm !== existing.empCode) {
    res.status(400).json({
      error: `To delete this record permanently, confirm with the employee code ${existing.empCode}.`,
    });
    return;
  }
  await db.delete(employeesTable).where(eq(employeesTable.id, id));
  console.warn(
    `[hrms] employee ${existing.empCode} (${existing.fullName}) permanently deleted by user ${req.user!.id}`,
  );
  res.json({ ok: true, empCode: existing.empCode, fullName: existing.fullName });
});

/**
 * The employment periods of one person, newest first.
 *
 * Employees created before this table existed have no rows at all, so the
 * handler synthesises the period their `employees` row implies rather than
 * returning an empty list — an established employee showing "no history" would
 * read as a data-loss bug. `synthetic: true` marks it so the client can say it
 * was inferred, and it is not written to the database.
 */
router.get("/hrms/employees/:id/history", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [employee] = await baseQuery().where(eq(employeesTable.id, id));
  if (!employee) {
    res.status(404).json({ error: "Employee not found" });
    return;
  }
  const rows = await historyQuery()
    .where(eq(employeeEmploymentHistoryTable.employeeId, id))
    .orderBy(desc(employeeEmploymentHistoryTable.startDate));
  // Whether this reader may rewrite what they are looking at, so the client
  // shows editable fields or plain text rather than offering controls that
  // would 403 on save.
  const editable = canDeleteEmployee(req.user!);
  if (rows.length > 0) {
    res.json(rows.map((r) => ({ ...r, synthetic: false, editable })));
    return;
  }
  res.json([
    {
      id: null,
      employeeId: id,
      employmentType: employee.employmentType,
      empCode: employee.empCode,
      departmentId: employee.departmentId,
      departmentName: employee.departmentName,
      subDepartmentId: employee.subDepartmentId,
      subDepartmentName: employee.subDepartmentName,
      gradeId: employee.gradeId,
      gradeCode: employee.gradeCode,
      position: employee.position,
      startDate: employee.joinDate,
      endDate: employee.exitDate,
      changeReason: "Joined",
      remark: null,
      createdAt: employee.createdAt,
      synthetic: true,
      editable,
    },
  ]);
});

/**
 * Add a period by hand. This is the backfill path: periods that predate the
 * system, or an ICS term that was served before the person was ever entered
 * here, cannot be produced by diffing edits.
 */
router.post("/hrms/employees/:id/history", requireHrSuperAdmin, async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [employee] = await db
    .select()
    .from(employeesTable)
    .where(eq(employeesTable.id, id));
  if (!employee) {
    res.status(404).json({ error: "Employee not found" });
    return;
  }
  const parsed = insertEmployeeEmploymentHistorySchema.safeParse({
    ...req.body,
    employeeId: id,
  });
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  // At most one period may be open at a time, or "what is this person now?"
  // has two answers. A second open period is rejected rather than silently
  // closing the first, because which one is current is the caller's call.
  if (!parsed.data.endDate) {
    const current = await openPeriod(id);
    if (current) {
      res.status(409).json({
        error:
          "This employee already has an open period. Give the new period an end date, or close the existing one first.",
      });
      return;
    }
  }
  const [created] = await db
    .insert(employeeEmploymentHistoryTable)
    .values(parsed.data)
    .returning();
  const [row] = await historyQuery().where(
    eq(employeeEmploymentHistoryTable.id, created.id),
  );
  res.status(201).json({ ...row, synthetic: false });
});

/** Correct a recorded period — a mistyped date or the wrong reason. */
router.patch("/hrms/employees/history/:historyId", requireHrSuperAdmin, async (req, res): Promise<void> => {
  const historyId = Number(req.params.historyId);
  if (!Number.isInteger(historyId)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [existing] = await db
    .select()
    .from(employeeEmploymentHistoryTable)
    .where(eq(employeeEmploymentHistoryTable.id, historyId));
  if (!existing) {
    res.status(404).json({ error: "Employment period not found" });
    return;
  }
  const parsed = insertEmployeeEmploymentHistorySchema.safeParse({
    ...existing,
    ...req.body,
  });
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  await db
    .update(employeeEmploymentHistoryTable)
    .set({ ...parsed.data, updatedAt: new Date() })
    .where(eq(employeeEmploymentHistoryTable.id, historyId));
  const [row] = await historyQuery().where(
    eq(employeeEmploymentHistoryTable.id, historyId),
  );
  res.json({ ...row, synthetic: false });
});

/** Remove a period entered in error. The employee row is untouched. */
router.delete("/hrms/employees/history/:historyId", requireHrSuperAdmin, async (req, res): Promise<void> => {
  const historyId = Number(req.params.historyId);
  if (!Number.isInteger(historyId)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [deleted] = await db
    .delete(employeeEmploymentHistoryTable)
    .where(eq(employeeEmploymentHistoryTable.id, historyId))
    .returning();
  if (!deleted) {
    res.status(404).json({ error: "Employment period not found" });
    return;
  }
  res.json({ ok: true });
});

/**
 * Candidate links between the employee master and the person records that
 * already exist elsewhere in the system, matched on NRIC. Read-only — it
 * proposes matches for review rather than writing any link, so nothing is
 * joined together on a guess.
 */
router.get("/hrms/employees/link/candidates", async (_req, res): Promise<void> => {
  const rows = await db.execute(sql`
    SELECT e.id            AS employee_id,
           e.emp_code      AS emp_code,
           e.full_name     AS full_name,
           mu.id           AS manpower_user_id,
           mu.name         AS manpower_user_name,
           hm.id           AS hse_manpower_id,
           hm.name         AS hse_manpower_name
    FROM employees e
    LEFT JOIN manpower_users mu ON mu.nric = e.nric AND e.nric IS NOT NULL
    LEFT JOIN hse_manpower  hm ON hm.nric = e.nric AND e.nric IS NOT NULL
    WHERE mu.id IS NOT NULL OR hm.id IS NOT NULL
  `);
  res.json(rows.rows ?? rows);
});

/** Employees with no NRIC yet — these are the ones blocking cross-module linking. */
router.get("/hrms/employees/link/missing-nric", async (_req, res): Promise<void> => {
  const rows = await db
    .select({
      id: employeesTable.id,
      empCode: employeesTable.empCode,
      fullName: employeesTable.fullName,
    })
    .from(employeesTable)
    .where(isNull(employeesTable.nric))
    .orderBy(asc(employeesTable.empCode));
  res.json(rows);
});

export default router;
