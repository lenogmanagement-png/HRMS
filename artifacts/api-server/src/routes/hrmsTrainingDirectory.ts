import { malaysiaToday } from "@workspace/db/calendar";
import {
  trainingEmploymentAt,
  trainingWithinEmployment,
} from "../lib/trainingEmployment";
import {
  trainingPriceInput,
  trainingPriceStorageReady,
} from "../lib/trainingPrices";
import {
  trainingDepartments,
  trainingDepartmentId,
} from "../lib/trainingDepartments";
import { Router, raw, type IRouter, type ErrorRequestHandler } from "express";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import {
  db,
  employeesTable,
  hrmsDepartmentsTable,
  hrmsTrainingTargetsTable,
  hrmsTrainingRecordsTable as records,
  hrmsTrainingDocumentsTable as documents,
  hrmsCoursesTable as courses,
  hrmsTrainingSessionsTable as sessions,
  expiryFrom,
  hrmsTrainingRecordPricesTable as prices,
  employeeEmploymentHistoryTable as periods,
} from "@workspace/db";
import { requireModule, isModuleViewOnly } from "../middlewares/auth";
import {
  summarizeTraining,
  trainingDateReview,
  validateTrainingDocument,
} from "../lib/trainingDirectory";

import {
  duplicateAttendance,
  potentialDuplicateIds,
} from "../lib/trainingDuplicates";

const router: IRouter = Router();
router.use("/hrms/training/directory", requireModule("hrms"));
router.param("id", (req, res, next, id) => {
  if (
    !/^\d+$/.test(id) ||
    !Number.isSafeInteger(Number(id)) ||
    Number(id) <= 0
  ) {
    res.status(400).json({ error: "Invalid record id" });
    return;
  }
  next();
});
const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((v) => {
    const d = new Date(v + "T00:00:00Z");
    return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, "Invalid training date");
const input = z
  .object({
    employeeId: z.number().int().positive(),
    courseId: z.number().int().positive().nullable(),
    trainingName: z.string().trim().min(1).max(250),
    completedDate: date,
    hours: z.coerce.number().finite().min(0).max(10000),
    trainingPrice: trainingPriceInput,
    certificateRequired: z.boolean(),
    certificateReceived: z.boolean(),
  })
  .strict();

router.get("/hrms/training/directory", async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  const year = Number(req.query.year ?? new Date().getFullYear());
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    res
      .status(400)
      .json({ error: "Reporting year must be between 2000 and 2100" });
    return;
  }
  const employees = await db
    .select({
      id: employeesTable.id,
      empCode: employeesTable.empCode,
      fullName: employeesTable.fullName,
      departmentName: hrmsDepartmentsTable.name,
      departmentId: employeesTable.departmentId,
      exitDate: employeesTable.exitDate,
      exitType: employeesTable.exitType,
      joinDate: employeesTable.joinDate,
      employmentType: employeesTable.employmentType,
      gradeId: employeesTable.gradeId,
      position: employeesTable.position,
      requiredHours: hrmsTrainingTargetsTable.targetHours,
    })
    .from(employeesTable)
    .leftJoin(
      hrmsDepartmentsTable,
      eq(
        trainingDepartmentId(sql`${employeesTable.departmentId}`),
        hrmsDepartmentsTable.id,
      ),
    )
    .leftJoin(
      hrmsTrainingTargetsTable,
      and(
        eq(
          hrmsTrainingTargetsTable.departmentId,
          trainingDepartmentId(sql`${employeesTable.departmentId}`),
        ),
        eq(hrmsTrainingTargetsTable.year, year),
      ),
    )
    .orderBy(asc(employeesTable.empCode));
  const employmentPeriods = await db
    .select({
      id: periods.id,
      employeeId: periods.employeeId,
      departmentId: periods.departmentId,
      employmentType: periods.employmentType,
      gradeId: periods.gradeId,
      startDate: periods.startDate,
      endDate: periods.endDate,
    })
    .from(periods);
  const departments = await db
    .select({ id: hrmsDepartmentsTable.id, name: hrmsDepartmentsTable.name })
    .from(hrmsDepartmentsTable);
  const grouping = trainingDepartments(departments);
  const targets = await db
    .select({
      departmentId: hrmsTrainingTargetsTable.departmentId,
      targetHours: hrmsTrainingTargetsTable.targetHours,
    })
    .from(hrmsTrainingTargetsTable)
    .where(eq(hrmsTrainingTargetsTable.year, year));
  const today = malaysiaToday();
  const cutoff = `${year}-12-31` < today ? `${year}-12-31` : today;
  const history = await db
    .select({
      id: records.id,
      employeeId: records.employeeId,
      courseId: records.courseId,
      trainingName: sql<string>`coalesce(${records.trainingName}, ${courses.name}, ${sessions.title}, 'Training')`,
      completedDate: records.completedDate,
      hours: records.hours,
      status: records.status,
      sessionId: records.sessionId,
      sessionStatus: sessions.status,
      sessionDate: sessions.sessionDate,
      certificateRequired: sql<boolean>`coalesce(${records.certificateRequired}, ${courses.hseCertificateKey} IS NOT NULL, false)`,
      certificateReceived: records.certificateReceived,
      fileName: documents.fileName,
    })
    .from(records)
    .leftJoin(courses, eq(records.courseId, courses.id))
    .leftJoin(sessions, eq(records.sessionId, sessions.id))
    .leftJoin(documents, eq(records.id, documents.recordId))
    .orderBy(desc(records.completedDate), desc(records.id));
  const priceStorageReady = await trainingPriceStorageReady(db);
  const priceRows = priceStorageReady ? await db.select().from(prices) : [];
  const byRecord = new Map(priceRows.map((p) => [p.recordId, p.price]));
  res.json({
    year,
    priceStorageReady,
    canEdit: !isModuleViewOnly(req.user!, "hrms"),
    employees: employees.map((e) => {
      const snapshot = trainingEmploymentAt(
        e,
        employmentPeriods,
        cutoff,
        today,
      );
      const departmentId = grouping.id(snapshot.departmentId);
      const departmentName =
        departments.find((d) => d.id === departmentId)?.name ?? null;
      const requiredHours =
        snapshot.employmentStatus !== "Active"
          ? null
          : (targets.find((t) => t.departmentId === departmentId)
              ?.targetHours ?? null);
      const own = history.filter((r) => r.employeeId === e.id);
      return {
        ...e,
        ...snapshot,
        departmentId,
        departmentName,
        requiredHours,
        potentialDuplicateCount: own.filter(
          (r) => potentialDuplicateIds(r, own).length > 0,
        ).length,
        history: own.map((r) => {
          const date = r.sessionId === null ? r.completedDate : r.sessionDate;
          const atTraining = date
            ? trainingEmploymentAt(e, employmentPeriods, date, today)
            : null;
          return {
            ...r,
            trainingPrice: byRecord.get(r.id) ?? null,
            dateReview: trainingDateReview(r),
            historicalDepartmentName:
              departments.find(
                (d) => d.id === grouping.id(atTraining?.departmentId ?? null),
              )?.name ?? null,
            outsideEmployment: !trainingWithinEmployment(
              r,
              e,
              employmentPeriods,
            ),
            potentialDuplicateRecordIds: potentialDuplicateIds(r, own),
          };
        }),
        ...summarizeTraining(
          own.filter((r) => trainingWithinEmployment(r, e, employmentPeriods)),
          year,
          requiredHours,
          today,
        ),
      };
    }),
  });
});

// External training has no session link. Session attendance stays in its existing workflow.
router.post("/hrms/training/directory/records", async (req, res) => {
  const parsed = input.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const { trainingPrice, ...data } = parsed.data;
  const [employee] = await db
    .select({ id: employeesTable.id })
    .from(employeesTable)
    .where(eq(employeesTable.id, data.employeeId));
  if (!employee) {
    res.status(404).json({ error: "Employee not found" });
    return;
  }
  const [course] = data.courseId
    ? await db.select().from(courses).where(eq(courses.id, data.courseId))
    : [];
  if (data.courseId && !course) {
    res.status(400).json({ error: "Course not found" });
    return;
  }
  const result = await db.transaction(async (tx) => {
    const priceReady = await trainingPriceStorageReady(tx);
    if (trainingPrice !== undefined && !priceReady)
      return "price_storage_pending" as const;
    // The same lock is used by existing attendance/record writers, including concurrent requests.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(73102)`);
    const matches = await tx
      .select()
      .from(records)
      .where(
        and(
          eq(records.employeeId, data.employeeId),
          eq(records.completedDate, data.completedDate),
        ),
      );
    if (matches.some((r) => duplicateAttendance(data, r))) return null;
    const [created] = await tx
      .insert(records)
      .values({
        ...data,
        hours: String(data.hours),
        status: "completed",
        expiryDate: expiryFrom(
          data.completedDate,
          course?.validityMonths ?? null,
        ),
      })
      .returning();
    if (priceReady)
      await tx.insert(prices).values({
        recordId: created.id,
        price: trainingPrice === undefined ? "0.00" : trainingPrice,
      });
    return created;
  });
  if (result === "price_storage_pending") {
    res.status(503).json({
      error:
        "Training price storage is awaiting migration approval. The record was not saved.",
    });
    return;
  }
  if (!result) {
    res.status(409).json({
      error:
        "This training is already recorded on that date. Update the existing record or its session attendance.",
    });
    return;
  }
  res.status(201).json(result);
});

router.patch("/hrms/training/directory/records/:id", async (req, res) => {
  const parsed = input.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(73102)`);
    const [existing] = await tx
      .select()
      .from(records)
      .where(eq(records.id, Number(req.params.id)));
    if (!existing || existing.employeeId !== parsed.data.employeeId)
      return { code: 404, error: "Record not found" };
    const { trainingPrice, ...data } = parsed.data;
    if (trainingPrice !== undefined) {
      if (!(await trainingPriceStorageReady(tx)))
        return {
          code: 503,
          error:
            "Training price storage is awaiting migration approval. The record was not saved.",
        };
      if (existing.sessionId && trainingPrice !== null)
        return {
          code: 409,
          error:
            "Session training costs are managed through Sessions and department allocations, not per attendee.",
        };
    }
    if (
      existing.sessionId &&
      (existing.courseId !== data.courseId ||
        existing.completedDate !== data.completedDate ||
        Number(existing.hours) !== data.hours)
    )
      return {
        code: 409,
        error:
          "Update attendance details through Sessions. Certificate information can be edited here.",
      };
    const [course] = data.courseId
      ? await tx.select().from(courses).where(eq(courses.id, data.courseId))
      : [];
    if (data.courseId && !course)
      return { code: 400, error: "Course not found" };
    const matches = await tx
      .select()
      .from(records)
      .where(
        and(
          eq(records.employeeId, data.employeeId),
          eq(records.completedDate, data.completedDate),
        ),
      );
    if (
      matches.some(
        (r) =>
          r.id !== existing.id &&
          duplicateAttendance({ ...data, sessionId: existing.sessionId }, r),
      )
    )
      return {
        code: 409,
        error: "This employee already has this training on that date",
      };
    const [updated] = await tx
      .update(records)
      .set({
        ...data,
        hours: String(data.hours),
        trainingName: existing.sessionId
          ? existing.trainingName
          : data.trainingName,
        expiryDate:
          existing.completedDate === data.completedDate &&
          existing.courseId === data.courseId
            ? existing.expiryDate
            : expiryFrom(data.completedDate, course?.validityMonths ?? null),
        updatedAt: new Date(),
      })
      .where(eq(records.id, existing.id))
      .returning();
    if (trainingPrice !== undefined && !existing.sessionId) {
      await tx
        .insert(prices)
        .values({ recordId: existing.id, price: trainingPrice })
        .onConflictDoUpdate({
          target: prices.recordId,
          set: { price: trainingPrice, updatedAt: new Date() },
        });
    }
    return { code: 200, record: updated };
  });
  res
    .status(result.code)
    .json(result.error ? { error: result.error } : result.record);
});

router.delete("/hrms/training/directory/records/:id", async (req, res) => {
  if (req.body?.confirm !== true) {
    res.status(400).json({ error: "Removal confirmation required" });
    return;
  }
  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(73102)`);
    const [existing] = await tx
      .select()
      .from(records)
      .where(eq(records.id, Number(req.params.id)));
    if (!existing) return { code: 404, error: "Record not found" };
    if (existing.sessionId)
      return {
        code: 409,
        error: "Session attendance must be managed through Sessions",
      };
    await tx.delete(records).where(eq(records.id, existing.id));
    return null;
  });
  if (result) {
    res.status(result.code).json({ error: result.error });
    return;
  }
  res.status(204).end();
});

router.put(
  "/hrms/training/directory/records/:id/document",
  raw({ type: "application/octet-stream", limit: "5mb" }),
  async (req, res) => {
    const validated = validateTrainingDocument(
      req.body,
      req.query.name,
      req.query.type,
    );
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }
    const recordId = Number(req.params.id);
    const [existing] = await db
      .select({ id: records.id })
      .from(records)
      .where(eq(records.id, recordId));
    if (!existing) {
      res.status(404).json({ error: "Record not found" });
      return;
    }
    await db
      .insert(documents)
      .values({ recordId, ...validated.document })
      .onConflictDoUpdate({
        target: documents.recordId,
        set: { ...validated.document, updatedAt: new Date() },
      });
    res.json({ fileName: validated.document.fileName });
  },
);
router.get(
  "/hrms/training/directory/records/:id/document",
  async (req, res) => {
    const [doc] = await db
      .select()
      .from(documents)
      .where(eq(documents.recordId, Number(req.params.id)));
    if (!doc) {
      res.status(404).json({ error: "Document not found" });
      return;
    }
    res.set({
      "Content-Type": doc.mimeType,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
      "Content-Security-Policy": "sandbox",
      "Content-Disposition": `${req.query.download === "1" ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(doc.fileName)}`,
    });
    res.send(Buffer.from(doc.data, "base64"));
  },
);
const uploadErrors: ErrorRequestHandler = (err, _req, res, next) => {
  if (err?.type === "entity.too.large") {
    res.status(413).json({ error: "File must be at most 5 MB" });
    return;
  }
  next(err);
};
router.use(uploadErrors);
export default router;
