import { Router, type IRouter } from "express";
import { eq, asc, desc, and, sql, inArray } from "drizzle-orm";
import {
  db,
  hrmsCoursesTable,
  hrmsTrainingSessionsTable,
  hrmsTrainingRecordsTable,
  hrmsDepartmentsTable,
  employeesTable,
  insertHrmsCourseSchema,
  insertHrmsTrainingSessionSchema,
  insertHrmsTrainingRecordSchema,
  expiryFrom,
} from "@workspace/db";
import { requireModule } from "../middlewares/auth";

const router: IRouter = Router();

router.use("/hrms/courses", requireModule("hrms"));
router.use("/hrms/training", requireModule("hrms"));

// ─── Course catalogue ──────────────────────────────────────────────────

router.get("/hrms/courses", async (_req, res): Promise<void> => {
  const rows = await db
    .select()
    .from(hrmsCoursesTable)
    .orderBy(asc(hrmsCoursesTable.code));
  res.json(rows);
});

router.post("/hrms/courses", async (req, res): Promise<void> => {
  const parsed = insertHrmsCourseSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const [created] = await db
    .insert(hrmsCoursesTable)
    .values(parsed.data)
    .returning();
  res.status(201).json(created);
});

router.patch("/hrms/courses/:id", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [existing] = await db
    .select()
    .from(hrmsCoursesTable)
    .where(eq(hrmsCoursesTable.id, id));
  if (!existing) {
    res.status(404).json({ error: "Course not found" });
    return;
  }
  const parsed = insertHrmsCourseSchema.safeParse({ ...existing, ...req.body });
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const [updated] = await db
    .update(hrmsCoursesTable)
    .set({ ...parsed.data, updatedAt: new Date() })
    .where(eq(hrmsCoursesTable.id, id))
    .returning();
  res.json(updated);
});

// ─── Sessions (planned + held) ─────────────────────────────────────────

router.get("/hrms/training/sessions", async (req, res): Promise<void> => {
  const status = req.query["status"];
  const rows = await db
    .select({
      id: hrmsTrainingSessionsTable.id,
      courseId: hrmsTrainingSessionsTable.courseId,
      courseName: hrmsCoursesTable.name,
      courseCategory: hrmsCoursesTable.category,
      title: hrmsTrainingSessionsTable.title,
      sessionDate: hrmsTrainingSessionsTable.sessionDate,
      status: hrmsTrainingSessionsTable.status,
      trainer: hrmsTrainingSessionsTable.trainer,
      hours: hrmsTrainingSessionsTable.hours,
      cost: hrmsTrainingSessionsTable.cost,
      budget: hrmsTrainingSessionsTable.budget,
      departmentScope: hrmsTrainingSessionsTable.departmentScope,
      notes: hrmsTrainingSessionsTable.notes,
      // Attendance count comes from the records themselves — never a
      // separately-maintained number that can drift out of step.
      attendeeCount: sql<number>`(
        SELECT count(*)::int FROM hrms_training_records tr
        WHERE tr.session_id = ${hrmsTrainingSessionsTable.id}
      )`,
    })
    .from(hrmsTrainingSessionsTable)
    .leftJoin(
      hrmsCoursesTable,
      eq(hrmsTrainingSessionsTable.courseId, hrmsCoursesTable.id),
    )
    .orderBy(desc(hrmsTrainingSessionsTable.sessionDate));
  res.json(
    typeof status === "string" && status
      ? rows.filter((r) => r.status === status)
      : rows,
  );
});

router.post("/hrms/training/sessions", async (req, res): Promise<void> => {
  const parsed = insertHrmsTrainingSessionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const [created] = await db
    .insert(hrmsTrainingSessionsTable)
    .values(parsed.data)
    .returning();
  res.status(201).json(created);
});

router.patch("/hrms/training/sessions/:id", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [existing] = await db
    .select()
    .from(hrmsTrainingSessionsTable)
    .where(eq(hrmsTrainingSessionsTable.id, id));
  if (!existing) {
    res.status(404).json({ error: "Session not found" });
    return;
  }
  const parsed = insertHrmsTrainingSessionSchema.safeParse({
    ...existing,
    ...req.body,
  });
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const [updated] = await db
    .update(hrmsTrainingSessionsTable)
    .set({ ...parsed.data, updatedAt: new Date() })
    .where(eq(hrmsTrainingSessionsTable.id, id))
    .returning();
  res.json(updated);
});

/**
 * Bulk attendance: mark a list of employees as having attended a session.
 *
 * This is the replacement for the prototype's `pax: ["Fa'iq","Siti NH"]`
 * nickname arrays — attendees are picked by employee id, so hours land on a
 * real person and the competency matrix updates itself.
 */
router.post(
  "/hrms/training/sessions/:id/attendance",
  async (req, res): Promise<void> => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const employeeIds = Array.isArray(req.body?.employeeIds)
      ? req.body.employeeIds.filter((n: unknown) => Number.isInteger(n))
      : null;
    if (!employeeIds || employeeIds.length === 0) {
      res.status(400).json({ error: "employeeIds must be a non-empty array" });
      return;
    }

    const [session] = await db
      .select()
      .from(hrmsTrainingSessionsTable)
      .where(eq(hrmsTrainingSessionsTable.id, id));
    if (!session) {
      res.status(404).json({ error: "Session not found" });
      return;
    }
    if (!session.courseId) {
      res.status(400).json({
        error: "Attach this session to a course before recording attendance.",
      });
      return;
    }

    const [course] = await db
      .select()
      .from(hrmsCoursesTable)
      .where(eq(hrmsCoursesTable.id, session.courseId));

    // Attending a session that has already happened means completed;
    // a future/planned session records intent instead.
    const status = session.status === "completed" ? "completed" : "planned";
    const completedDate = status === "completed" ? session.sessionDate : null;
    const expiryDate = expiryFrom(
      completedDate,
      course?.validityMonths ?? null,
    );

    const values = [...new Set<number>(employeeIds)].map(
      (employeeId: number) => ({
        employeeId,
        courseId: session.courseId!,
        sessionId: session.id,
        status,
        completedDate,
        expiryDate,
        hours:
          session.hours ??
          (course?.hours != null ? String(course.hours) : null),
      }),
    );

    const inserted = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(73102)`);
      const existing = await tx
        .select()
        .from(hrmsTrainingRecordsTable)
        .where(eq(hrmsTrainingRecordsTable.sessionId, session.id));
      // Re-recording attendance after a planned session is completed updates
      // its original intent row rather than creating another completion.
      if (status === "completed") {
        for (const prior of existing.filter(
          (r) => employeeIds.includes(r.employeeId) && r.status !== "completed",
        )) {
          await tx
            .update(hrmsTrainingRecordsTable)
            .set({
              status,
              completedDate,
              expiryDate,
              hours:
                session.hours ??
                (course?.hours != null ? String(course.hours) : prior.hours),
              updatedAt: new Date(),
            })
            .where(eq(hrmsTrainingRecordsTable.id, prior.id));
        }
      }
      const missing = values.filter(
        (v) => !existing.some((r) => r.employeeId === v.employeeId),
      );
      const inserted = [];
      for (const value of missing) {
        const [prior] = completedDate
          ? await tx
              .select()
              .from(hrmsTrainingRecordsTable)
              .where(
                and(
                  eq(hrmsTrainingRecordsTable.employeeId, value.employeeId),
                  eq(hrmsTrainingRecordsTable.courseId, value.courseId),
                  eq(hrmsTrainingRecordsTable.completedDate, completedDate),
                ),
              )
          : [];
        if (prior) {
          // Link a manually entered completion instead of counting the same training twice.
          if (!prior.sessionId)
            await tx
              .update(hrmsTrainingRecordsTable)
              .set({ sessionId: session.id, updatedAt: new Date() })
              .where(eq(hrmsTrainingRecordsTable.id, prior.id));
          continue;
        }
        const [created] = await tx
          .insert(hrmsTrainingRecordsTable)
          .values(value)
          .returning();
        inserted.push(created);
      }
      return inserted;
    });
    res.status(201).json({ added: inserted.length, records: inserted });
  },
);

// ─── Competency matrix ─────────────────────────────────────────────────

/**
 * The matrix: one row per active employee, one cell per course.
 *
 * Where an employee has several records for the same course (renewals), the
 * most recent wins — that is the current competency state. Cells with no
 * record at all come back as null, matching the prototype's "not assigned".
 */
router.get("/hrms/training/matrix", async (_req, res): Promise<void> => {
  const courses = await db
    .select()
    .from(hrmsCoursesTable)
    .where(eq(hrmsCoursesTable.active, 1))
    .orderBy(asc(hrmsCoursesTable.code));

  const employees = await db
    .select({
      id: employeesTable.id,
      empCode: employeesTable.empCode,
      fullName: employeesTable.fullName,
      departmentId: employeesTable.departmentId,
      departmentName: hrmsDepartmentsTable.name,
      position: employeesTable.position,
      exitDate: employeesTable.exitDate,
    })
    .from(employeesTable)
    .leftJoin(
      hrmsDepartmentsTable,
      eq(employeesTable.departmentId, hrmsDepartmentsTable.id),
    )
    .orderBy(asc(employeesTable.empCode));

  const active = employees.filter((e) => !e.exitDate);

  // Latest record per (employee, course).
  const records = await db
    .select()
    .from(hrmsTrainingRecordsTable)
    .orderBy(
      asc(hrmsTrainingRecordsTable.employeeId),
      asc(hrmsTrainingRecordsTable.courseId),
      desc(hrmsTrainingRecordsTable.completedDate),
      desc(hrmsTrainingRecordsTable.id),
    );
  const latest = new Map<string, (typeof records)[number]>();
  for (const r of records) {
    const key = `${r.employeeId}:${r.courseId}`;
    if (!latest.has(key)) latest.set(key, r);
  }

  const rows = active.map((e) => ({
    employeeId: e.id,
    empCode: e.empCode,
    fullName: e.fullName,
    departmentName: e.departmentName,
    position: e.position,
    cells: courses.map((c) => {
      const r = latest.get(`${e.id}:${c.id}`);
      // A course required for this employee's department but with no record
      // is a genuine gap, not merely "unassigned" — flag it so the matrix can
      // show required-but-missing distinctly from not-applicable.
      const required =
        c.requiredDepartmentIds == null ||
        (e.departmentId != null &&
          c.requiredDepartmentIds.includes(e.departmentId));
      return {
        courseId: c.id,
        status: r?.status ?? null,
        completedDate: r?.completedDate ?? null,
        expiryDate: r?.expiryDate ?? null,
        required,
        gap:
          required &&
          (!r || r.status === "planned" || r.status === "in_progress"),
      };
    }),
  }));

  res.json({ courses, rows });
});

/** Per-employee training history, newest first. */
router.get("/hrms/training/employee/:id", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const rows = await db
    .select({
      id: hrmsTrainingRecordsTable.id,
      courseId: hrmsTrainingRecordsTable.courseId,
      courseCode: hrmsCoursesTable.code,
      courseName: hrmsCoursesTable.name,
      category: hrmsCoursesTable.category,
      status: hrmsTrainingRecordsTable.status,
      completedDate: hrmsTrainingRecordsTable.completedDate,
      expiryDate: hrmsTrainingRecordsTable.expiryDate,
      hours: hrmsTrainingRecordsTable.hours,
      remark: hrmsTrainingRecordsTable.remark,
      sessionId: hrmsTrainingRecordsTable.sessionId,
    })
    .from(hrmsTrainingRecordsTable)
    .leftJoin(
      hrmsCoursesTable,
      eq(hrmsTrainingRecordsTable.courseId, hrmsCoursesTable.id),
    )
    .where(eq(hrmsTrainingRecordsTable.employeeId, id))
    .orderBy(desc(hrmsTrainingRecordsTable.completedDate));
  res.json(rows);
});

// ─── Individual records ────────────────────────────────────────────────

router.post("/hrms/training/records", async (req, res): Promise<void> => {
  const parsed = insertHrmsTrainingRecordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  // Derive expiry from the course's validity period unless one was supplied
  // explicitly (externally-issued certificates carry their own date).
  let expiryDate = parsed.data.expiryDate ?? null;
  if (!expiryDate && parsed.data.completedDate) {
    const [course] = await db
      .select()
      .from(hrmsCoursesTable)
      .where(eq(hrmsCoursesTable.id, parsed.data.courseId ?? -1));
    expiryDate = expiryFrom(
      parsed.data.completedDate,
      course?.validityMonths ?? null,
    );
  }
  const created = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(73102)`);
    const candidates = await tx
      .select()
      .from(hrmsTrainingRecordsTable)
      .where(eq(hrmsTrainingRecordsTable.employeeId, parsed.data.employeeId));
    if (
      candidates.some(
        (r) =>
          (parsed.data.sessionId && r.sessionId === parsed.data.sessionId) ||
          (parsed.data.courseId &&
            parsed.data.completedDate &&
            r.courseId === parsed.data.courseId &&
            r.completedDate === parsed.data.completedDate),
      )
    )
      return null;
    const [row] = await tx
      .insert(hrmsTrainingRecordsTable)
      .values({ ...parsed.data, expiryDate })
      .returning();
    return row;
  });
  if (!created) {
    res
      .status(409)
      .json({ error: "Training already recorded; update the existing record" });
    return;
  }
  res.status(201).json(created);
});

router.patch("/hrms/training/records/:id", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [existing] = await db
    .select()
    .from(hrmsTrainingRecordsTable)
    .where(eq(hrmsTrainingRecordsTable.id, id));
  if (!existing) {
    res.status(404).json({ error: "Record not found" });
    return;
  }
  const parsed = insertHrmsTrainingRecordSchema.safeParse({
    ...existing,
    ...req.body,
  });
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const updated = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(73102)`);
    const candidates = await tx
      .select()
      .from(hrmsTrainingRecordsTable)
      .where(eq(hrmsTrainingRecordsTable.employeeId, parsed.data.employeeId));
    if (
      candidates.some(
        (r) =>
          r.id !== id &&
          ((parsed.data.sessionId && r.sessionId === parsed.data.sessionId) ||
            (parsed.data.courseId &&
              parsed.data.completedDate &&
              r.courseId === parsed.data.courseId &&
              r.completedDate === parsed.data.completedDate)),
      )
    )
      return null;
    const [row] = await tx
      .update(hrmsTrainingRecordsTable)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(hrmsTrainingRecordsTable.id, id))
      .returning();
    return row;
  });
  if (!updated) {
    res
      .status(409)
      .json({ error: "Training already recorded; update the existing record" });
    return;
  }
  res.json(updated);
});

// ─── HSE bridge ────────────────────────────────────────────────────────

/**
 * Certificates expiring within `days` (default 90), for courses that map to
 * an HSE certificate column. This is the read HSE should use instead of
 * keeping its own copy of these dates in `hse_manpower`.
 */
router.get("/hrms/training/expiring", async (req, res): Promise<void> => {
  const days = Number(req.query["days"] ?? 90);
  const window = Number.isFinite(days) && days > 0 ? Math.floor(days) : 90;
  const rows = await db.execute(sql`
    SELECT e.id            AS employee_id,
           e.emp_code      AS emp_code,
           e.full_name     AS full_name,
           e.nric          AS nric,
           d.name          AS department_name,
           c.code          AS course_code,
           c.name          AS course_name,
           c.hse_certificate_key AS hse_certificate_key,
           tr.completed_date,
           tr.expiry_date,
           (tr.expiry_date - CURRENT_DATE) AS days_remaining
    FROM hrms_training_records tr
    JOIN employees e      ON e.id = tr.employee_id
    JOIN hrms_courses c   ON c.id = tr.course_id
    LEFT JOIN hrms_departments d ON d.id = e.department_id
    WHERE tr.status = 'completed'
      AND tr.expiry_date IS NOT NULL
      AND e.exit_date IS NULL
      -- Cast is required: a bare bound parameter is untyped here, and
      -- Postgres cannot resolve "date + unknown".
      AND tr.expiry_date <= CURRENT_DATE + CAST(${window} AS integer)
    ORDER BY tr.expiry_date ASC
  `);
  res.json(rows.rows ?? rows);
});

/** Training hours by department — actual vs the target the dashboard charts. */
router.get("/hrms/training/summary", async (_req, res): Promise<void> => {
  const rows = await db.execute(sql`
    SELECT d.name                                   AS department,
           count(*) FILTER (WHERE tr.status='completed')::int   AS completed,
           count(*) FILTER (WHERE tr.status='in_progress')::int AS in_progress,
           count(*) FILTER (WHERE tr.status='planned')::int     AS planned,
           COALESCE(sum(tr.hours) FILTER (WHERE tr.status='completed'),0)::int AS actual_hours
    FROM hrms_training_records tr
    JOIN employees e ON e.id = tr.employee_id AND e.exit_date IS NULL
    LEFT JOIN hrms_departments d ON d.id = e.department_id
    GROUP BY d.name
    ORDER BY d.name
  `);
  const byCategory = await db.execute(sql`
    SELECT c.category,
           COALESCE(sum(s.cost),0)::numeric   AS spent,
           COALESCE(sum(s.budget),0)::numeric AS budget
    FROM hrms_training_sessions s
    LEFT JOIN hrms_courses c ON c.id = s.course_id
    GROUP BY c.category
  `);
  res.json({
    byDepartment: rows.rows ?? rows,
    byCategory: byCategory.rows ?? byCategory,
  });
});

export default router;
