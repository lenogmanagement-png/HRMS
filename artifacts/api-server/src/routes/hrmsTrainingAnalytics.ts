import { trainingPriceStorageReady } from "../lib/trainingPrices";
import { Router, type IRouter } from "express";
import { desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import {
  db,
  employeesTable as employees,
  employeeEmploymentHistoryTable as periods,
  hrmsDepartmentsTable as departments,
  hrmsTrainingRecordsTable as records,
  hrmsTrainingSessionsTable as sessions,
  hrmsCoursesTable as courses,
  hrmsTrainingTargetsTable as targets,
  hrmsTrainingBudgetsTable as budgets,
  hrmsTrainingCostAllocationsTable as allocations,
  hrmsTrainingRecordPricesTable as prices,
} from "@workspace/db";
import {
  requireModule,
  requireHrSuperAdmin,
  canDeleteEmployee,
} from "../middlewares/auth";
import { annualTrainingAnalytics } from "../lib/trainingAnalytics";
const router: IRouter = Router();
router.use("/hrms/dashboard/training", requireModule("hrms"));
const yearSchema = z.coerce.number().int().min(2024).max(2100);
const money = z.preprocess(
  (v) => String(v),
  z.string().regex(/^\d{1,12}(?:\.\d{1,2})?$/),
);
async function storageReady(reader: Pick<typeof db, "execute">) {
  const result = await reader.execute(
    sql`SELECT to_regclass('hrms_training_budgets') IS NOT NULL AND to_regclass('hrms_training_cost_allocations') IS NOT NULL AS ready`,
  );
  return (result.rows[0] as { ready: boolean }).ready;
}
router.get("/hrms/dashboard/training", async (req, res) => {
  const parsed = z
    .object({
      year: yearSchema.default(new Date().getFullYear()),
      departmentId: z.coerce.number().int().positive().optional(),
      employmentType: z.enum(["FTE", "ICS"]).optional(),
      gradeId: z.coerce.number().int().positive().optional(),
      employmentStatus: z.enum(["Active", "Resigned"]).optional(),
    })
    .safeParse(req.query);
  if (!parsed.success) {
    res
      .status(400)
      .json({ error: "Invalid training reporting year or filters" });
    return;
  }
  const data = await db.transaction(
    async (tx) => {
      const ready = await storageReady(tx);
      const priceReady = await trainingPriceStorageReady(tx);
      const [
        staff,
        history,
        attendance,
        dept,
        hourTargets,
        deliveries,
        budgetRows,
        costSplits,
      ] = [
        await tx
          .select({
            id: employees.id,
            empCode: employees.empCode,
            fullName: employees.fullName,
            departmentId: employees.departmentId,
            position: employees.position,
            employmentType: employees.employmentType,
            gradeId: employees.gradeId,
            joinDate: employees.joinDate,
            exitDate: employees.exitDate,
            exitType: employees.exitType,
          })
          .from(employees),
        await tx.select().from(periods),
        await tx
          .select({
            id: records.id,
            employeeId: records.employeeId,
            sessionId: records.sessionId,
            status: records.status,
            completedDate: records.completedDate,
            sessionStatus: sessions.status,
            sessionDate: sessions.sessionDate,
            hours: records.hours,
            certificateRequired: sql<boolean>`coalesce(${records.certificateRequired},${courses.hseCertificateKey} IS NOT NULL,false)`,
            certificateReceived: records.certificateReceived,
            trainingName: sql<string>`coalesce(${records.trainingName},${courses.name},${sessions.title},'Training')`,
          })
          .from(records)
          .leftJoin(courses, eq(records.courseId, courses.id))
          .leftJoin(sessions, eq(records.sessionId, sessions.id))
          .orderBy(desc(records.completedDate), desc(records.id)),
        await tx
          .select({ id: departments.id, name: departments.name })
          .from(departments),
        await tx
          .select({
            departmentId: targets.departmentId,
            year: targets.year,
            targetHours: targets.targetHours,
          })
          .from(targets),
        await tx
          .select({
            id: sessions.id,
            title: sessions.title,
            status: sessions.status,
            sessionDate: sessions.sessionDate,
            cost: sessions.cost,
          })
          .from(sessions),
        ready ? await tx.select().from(budgets) : [],
        ready ? await tx.select().from(allocations) : [],
      ];
      const priceRows = priceReady ? await tx.select().from(prices) : [];
      const byRecord = new Map(priceRows.map((p) => [p.recordId, p.price]));
      const input = {
        employees: staff,
        periods: history,
        records: attendance.map((r) => ({
          ...r,
          trainingPrice: byRecord.get(r.id) ?? null,
        })),
        departments: dept,
        targets: hourTargets,
        sessions: deliveries,
        budgets: budgetRows,
        allocations: costSplits,
      };
      const { year, ...filters } = parsed.data;
      const report = annualTrainingAnalytics(input, year, filters);
      const trend = Array.from({ length: year - 2024 + 1 }, (_, i) => {
        const result = annualTrainingAnalytics(input, 2024 + i, filters);
        return { year: 2024 + i, ...result.summary };
      });
      return {
        ...report,
        trend,
        storageReady: ready,
        priceStorageReady: priceReady,
        canManageBudgets: ready && canDeleteEmployee(req.user!),
        departmentOptions: dept,
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
  res.set("Cache-Control", "private, no-store").json(data);
});

router.put(
  "/hrms/dashboard/training/budgets",
  requireHrSuperAdmin,
  async (req, res) => {
    const parsed = z
      .object({
        departmentId: z.number().int().positive(),
        year: yearSchema,
        amount: money,
      })
      .strict()
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error:
          "Supply department, reporting year and a non-negative budget with at most two decimals",
      });
      return;
    }
    const result = await db.transaction(async (tx) => {
      if (!(await storageReady(tx)))
        return {
          code: 503,
          error:
            "Annual budget storage is not installed. Apply the additive training budget migration before editing budgets.",
        };
      const d = await tx
        .select({ id: departments.id })
        .from(departments)
        .where(eq(departments.id, parsed.data.departmentId));
      if (!d.length) return { code: 404, error: "Department not found" };
      const [row] = await tx
        .insert(budgets)
        .values(parsed.data)
        .onConflictDoUpdate({
          target: [budgets.departmentId, budgets.year],
          set: { amount: parsed.data.amount, updatedAt: new Date() },
        })
        .returning();
      return { code: 200, row };
    });
    res
      .status(result.code)
      .json(result.error ? { error: result.error } : result.row);
  },
);
router.put(
  "/hrms/dashboard/training/sessions/:id/allocations",
  requireHrSuperAdmin,
  async (req, res) => {
    const sessionId = Number(req.params.id);
    const parsed = z
      .object({ departmentId: z.number().int().positive(), amount: money })
      .strict()
      .safeParse(req.body);
    if (!Number.isSafeInteger(sessionId) || sessionId <= 0 || !parsed.success) {
      res
        .status(400)
        .json({ error: "Invalid session or departmental cost allocation" });
      return;
    }
    const result = await db.transaction(async (tx) => {
      if (!(await storageReady(tx)))
        return {
          code: 503,
          error: "Annual training budget storage is not installed",
        };
      // All allocations for a session serialize on its row. Cost is never copied to attendance.
      const [session] = await tx
        .select()
        .from(sessions)
        .where(eq(sessions.id, sessionId))
        .for("update");
      if (!session) return { code: 404, error: "Session not found" };
      if (session.cost === null || Number(session.cost) < 0)
        return {
          code: 400,
          error: "Record a valid session cost in Sessions first",
        };
      const d = await tx
        .select({ id: departments.id })
        .from(departments)
        .where(eq(departments.id, parsed.data.departmentId));
      if (!d.length) return { code: 404, error: "Department not found" };
      const existing = await await tx
        .select()
        .from(allocations)
        .where(eq(allocations.sessionId, sessionId));
      const cents = (n: string) => Math.round(Number(n) * 100);
      const total = existing
        .filter((a) => a.departmentId !== parsed.data.departmentId)
        .reduce((s, a) => s + cents(a.amount), cents(parsed.data.amount));
      if (total > cents(session.cost))
        return {
          code: 409,
          error:
            "Departmental allocations cannot exceed the existing session cost",
        };
      const [row] = await tx
        .insert(allocations)
        .values({ ...parsed.data, sessionId })
        .onConflictDoUpdate({
          target: [allocations.sessionId, allocations.departmentId],
          set: { amount: parsed.data.amount, updatedAt: new Date() },
        })
        .returning();
      return { code: 200, row };
    });
    res
      .status(result.code)
      .json(result.error ? { error: result.error } : result.row);
  },
);
export default router;
