import { Router, type IRouter } from "express";
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  db,
  recruitmentFulfilments,
  rrfFlows,
  hrmsRecruitmentRequestsTable,
  hrmsDepartmentsTable,
  hrmsGradesTable,
  companiesTable,
  employeesTable,
  insertHrmsRecruitmentRequestSchema,
  isRecruitmentDelayed,
  recruitmentDisplayStatus,
  recruitmentDaysOverdue,
  daysToFill,
} from "@workspace/db";
import { requireModule } from "../middlewares/auth";
import {
  recruitmentRequestScope,
  recruitmentRequestTargetAllowed,
} from "../lib/recruitmentAccess";
import { recruitmentReferenceOrder } from "../lib/recruitment-order";

const router: IRouter = Router();

router.use("/hrms/recruitment", requireModule("hrms"));
router.use("/hrms/recruitment", (_req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
});

async function managedRrf(id: number) {
  const ready = await db.execute(
    sql`select to_regclass('hrms_rrf_flows') is not null as ready`,
  );
  if (!ready.rows[0]?.ready) return false;
  const [flow] = await db
    .select({ id: rrfFlows.id })
    .from(rrfFlows)
    .where(eq(rrfFlows.rrfId, id));
  return !!flow;
}

const selectShape = {
  id: hrmsRecruitmentRequestsTable.id,
  rrfNo: hrmsRecruitmentRequestsTable.rrfNo,
  position: hrmsRecruitmentRequestsTable.position,
  workLocation: hrmsRecruitmentRequestsTable.workLocation,
  companyId: hrmsRecruitmentRequestsTable.companyId,
  companyName: companiesTable.name,
  companyCode: companiesTable.code,
  departmentId: hrmsRecruitmentRequestsTable.departmentId,
  departmentName: hrmsDepartmentsTable.name,
  gradeId: hrmsRecruitmentRequestsTable.gradeId,
  gradeCode: hrmsGradesTable.code,
  level: hrmsRecruitmentRequestsTable.level,
  employmentType: hrmsRecruitmentRequestsTable.employmentType,
  headcount: hrmsRecruitmentRequestsTable.headcount,
  requestedDate: hrmsRecruitmentRequestsTable.requestedDate,
  deadline: hrmsRecruitmentRequestsTable.deadline,
  status: hrmsRecruitmentRequestsTable.status,
  closedDate: hrmsRecruitmentRequestsTable.closedDate,
  filledEmployeeId: hrmsRecruitmentRequestsTable.filledEmployeeId,
  filledEmployeeName: employeesTable.fullName,
  filledEmployeeCode: employeesTable.empCode,
  filledName: hrmsRecruitmentRequestsTable.filledName,
  requestedBy: hrmsRecruitmentRequestsTable.requestedBy,
  remark: hrmsRecruitmentRequestsTable.remark,
  createdAt: hrmsRecruitmentRequestsTable.createdAt,
  updatedAt: hrmsRecruitmentRequestsTable.updatedAt,
};

function baseQuery() {
  return db
    .select(selectShape)
    .from(hrmsRecruitmentRequestsTable)
    .leftJoin(
      hrmsDepartmentsTable,
      eq(hrmsRecruitmentRequestsTable.departmentId, hrmsDepartmentsTable.id),
    )
    .leftJoin(
      hrmsGradesTable,
      eq(hrmsRecruitmentRequestsTable.gradeId, hrmsGradesTable.id),
    )
    .leftJoin(
      companiesTable,
      eq(hrmsRecruitmentRequestsTable.companyId, companiesTable.id),
    )
    .leftJoin(
      employeesTable,
      eq(hrmsRecruitmentRequestsTable.filledEmployeeId, employeesTable.id),
    );
}

type Row = {
  id: number;
  requestedDate: string | null;
  deadline: string | null;
  closedDate: string | null;
  status: string;
  filledEmployeeName: string | null;
  filledName: string | null;
  gradeCode: string | null;
  level: string | null;
  companyName: string | null;
  companyCode: string | null;
} & Record<string, unknown>;

/** Time-to-fill is derived on read so it can never disagree with the dates. */
function shape(r: Row) {
  const today = new Date().toISOString().slice(0, 10);
  return {
    ...r,
    daysToFill: daysToFill(r.requestedDate, r.closedDate),
    /**
     * One field for the client to render, resolved server-side so every page
     * agrees on which of the two sources wins. The linked employee always
     * takes precedence: it is the live record, so it follows a legal name
     * change, while the typed name is a snapshot of what was known at offer.
     */
    filledByName: r.filledEmployeeName ?? r.filledName ?? null,
    filledByLinked: r.filledEmployeeName != null,
    /**
     * One field for the client to render. The linked grade wins; the old free
     * text `level` is the fallback, so requests raised before grades were
     * available here still show what they were raised for.
     */
    gradeLabel: r.gradeCode ?? r.level ?? null,
    /**
     * One field for the client to render: the short code where the company has
     * one, else its registered name. Resolved here so a table cell and a chart
     * axis cannot disagree about what to call the same entity.
     */
    companyLabel: r.companyCode || r.companyName || null,
    /**
     * Late: past the date it was meant to be filled by, and still open.
     *
     * Derived per read, never stored — nothing would ever set a stored flag,
     * and it would be wrong from the midnight after it was written. The stored
     * `status` stays Open when overdue. On-hold requests keep their status.
     * The legacy `delayed` field is an overdue indicator, never a status.
     */
    delayed: isRecruitmentDelayed(r.deadline, r.status, today),
    /** Deadline timing does not change the displayed status. */
    displayStatus: recruitmentDisplayStatus(r.deadline, r.status),
    /**
     * Whole days past the deadline; null when it has not been passed. Signed
     * the way `daysToFill` is, so a table can sort on lateness directly.
     */
    daysLate: recruitmentDaysOverdue(r.deadline, r.status, today),
  };
}

async function withFulfilments<T extends { id: number }>(rows: T[]) {
  const ready = await db.execute(
    sql`select to_regclass('hrms_recruitment_fulfilments') is not null as ready`,
  );
  const children =
    ready.rows[0]?.ready && rows.length
      ? await db
          .select({
            rrfId: recruitmentFulfilments.rrfId,
            applicationId: recruitmentFulfilments.applicationId,
            employeeId: recruitmentFulfilments.employeeId,
            employeeName: employeesTable.fullName,
            employeeCode: employeesTable.empCode,
            joinedAt: recruitmentFulfilments.joinedAt,
          })
          .from(recruitmentFulfilments)
          .innerJoin(
            employeesTable,
            eq(recruitmentFulfilments.employeeId, employeesTable.id),
          )
          .where(
            inArray(
              recruitmentFulfilments.rrfId,
              rows.map((r) => r.id),
            ),
          )
      : [];
  const flowReady = await db.execute(
    sql`select to_regclass('hrms_rrf_flows') is not null as ready`,
  );
  const flows =
    flowReady.rows[0]?.ready && rows.length
      ? await db
          .select({
            rrfId: rrfFlows.rrfId,
            stage: rrfFlows.stage,
            status: rrfFlows.status,
          })
          .from(rrfFlows)
          .where(
            inArray(
              rrfFlows.rrfId,
              rows.map((r) => r.id),
            ),
          )
      : [];
  return rows.map((r) => ({
    ...r,
    workflow: flows.find((f) => f.rrfId === r.id) ?? null,
    fulfilments: children.filter((c) => c.rrfId === r.id),
  }));
}

router.get("/hrms/recruitment/requests", async (req, res): Promise<void> => {
  const rows = await baseQuery()
    .where(await recruitmentRequestScope(req.user!))
    .orderBy(
      ...recruitmentReferenceOrder(
        hrmsRecruitmentRequestsTable.rrfNo,
        hrmsRecruitmentRequestsTable.id,
      ),
    );
  const status = req.query["status"];
  const overdue = req.query["overdue"];
  const workLocation = req.query["workLocation"];
  const shaped = await withFulfilments(
    rows
      .filter((r) =>
        typeof workLocation === "string"
          ? (r.workLocation ?? "") === workLocation.trim()
          : true,
      )
      .map((r) => shape(r as Row)),
  );
  // Status and overdue timing are independent. Keep the legacy delayed query
  // as an overdue-only shortcut for existing API consumers.
  res.json(
    shaped.filter((r) => {
      if (status === "delayed" && !r.delayed) return false;
      if (
        typeof status === "string" &&
        status &&
        status !== "delayed" &&
        r.status !== status
      )
        return false;
      if (overdue === "true" && !r.delayed) return false;
      if (overdue === "false" && r.delayed) return false;
      return true;
    }),
  );
});

router.get(
  "/hrms/recruitment/requests/:id",
  async (req, res): Promise<void> => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const [row] = await baseQuery().where(
      and(
        eq(hrmsRecruitmentRequestsTable.id, id),
        await recruitmentRequestScope(req.user!),
      ),
    );
    if (!row) {
      res.status(404).json({ error: "Request not found" });
      return;
    }
    res.json((await withFulfilments([shape(row as Row)]))[0]);
  },
);

router.post("/hrms/recruitment/requests", async (req, res): Promise<void> => {
  const parsed = insertHrmsRecruitmentRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  if (
    !(await recruitmentRequestTargetAllowed(
      req.user!,
      parsed.data.companyId,
      parsed.data.departmentId,
    ))
  ) {
    res
      .status(403)
      .json({ error: "Recruitment company/department assignment required" });
    return;
  }
  const [created] = await db
    .insert(hrmsRecruitmentRequestsTable)
    .values(parsed.data)
    .returning();
  const [row] = await baseQuery().where(
    eq(hrmsRecruitmentRequestsTable.id, created.id),
  );
  res.status(201).json(shape(row as Row));
});

router.patch(
  "/hrms/recruitment/requests/:id",
  async (req, res): Promise<void> => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const [existing] = await db
      .select()
      .from(hrmsRecruitmentRequestsTable)
      .where(
        and(
          eq(hrmsRecruitmentRequestsTable.id, id),
          await recruitmentRequestScope(req.user!, true),
        ),
      );
    if (!existing) {
      res.status(404).json({ error: "Request not found" });
      return;
    }
    if (await managedRrf(id)) {
      res
        .status(409)
        .json({
          error:
            "This RRF is managed by the seven-stage workflow. Use its explicit workflow actions.",
        });
      return;
    }
    const merged = { ...existing, ...req.body };
    // Closing a request stamps the close date if the caller didn't supply one,
    // so time-to-fill is never left uncomputable by accident.
    if (
      merged.status === "completed" &&
      !merged.closedDate &&
      existing.status !== "completed"
    ) {
      merged.closedDate = new Date().toISOString().slice(0, 10);
    }
    const parsed = insertHrmsRecruitmentRequestSchema.safeParse(merged);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    if (
      !(await recruitmentRequestTargetAllowed(
        req.user!,
        parsed.data.companyId,
        parsed.data.departmentId,
      ))
    ) {
      res.status(403).json({
        error:
          "Target company/department is outside your recruitment assignment",
      });
      return;
    }
    await db
      .update(hrmsRecruitmentRequestsTable)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(hrmsRecruitmentRequestsTable.id, id));
    const [row] = await baseQuery().where(
      and(
        eq(hrmsRecruitmentRequestsTable.id, id),
        await recruitmentRequestScope(req.user!),
      ),
    );
    res.json((await withFulfilments([shape(row as Row)]))[0]);
  },
);

router.delete(
  "/hrms/recruitment/requests/:id",
  async (req, res): Promise<void> => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const [existing] = await db
      .select({ id: hrmsRecruitmentRequestsTable.id })
      .from(hrmsRecruitmentRequestsTable)
      .where(
        and(
          eq(hrmsRecruitmentRequestsTable.id, id),
          await recruitmentRequestScope(req.user!, true),
        ),
      );
    if (!existing) {
      res.status(404).json({ error: "Request not found" });
      return;
    }
    if (await managedRrf(id)) {
      res
        .status(409)
        .json({
          error:
            "This RRF is managed by the seven-stage workflow. Use its explicit workflow actions.",
        });
      return;
    }
    const [deleted] = await db
      .delete(hrmsRecruitmentRequestsTable)
      .where(
        and(
          eq(hrmsRecruitmentRequestsTable.id, id),
          await recruitmentRequestScope(req.user!, true),
        ),
      )
      .returning();
    if (!deleted) {
      res.status(404).json({ error: "Request not found" });
      return;
    }
    res.json({ ok: true });
  },
);

/**
 * Employees who joined but aren't linked to any recruitment request, and
 * completed requests with nobody attached. Surfacing both sides makes the
 * recruitment→employee link easy to close without hunting.
 */
router.get("/hrms/recruitment/unlinked", async (req, res): Promise<void> => {
  const requests = await db
    .select({
      id: hrmsRecruitmentRequestsTable.id,
      rrfNo: hrmsRecruitmentRequestsTable.rrfNo,
      position: hrmsRecruitmentRequestsTable.position,
      departmentName: hrmsDepartmentsTable.name,
      requestedDate: hrmsRecruitmentRequestsTable.requestedDate,
    })
    .from(hrmsRecruitmentRequestsTable)
    .leftJoin(
      hrmsDepartmentsTable,
      eq(hrmsRecruitmentRequestsTable.departmentId, hrmsDepartmentsTable.id),
    )
    .where(
      sql`${hrmsRecruitmentRequestsTable.status} = 'completed'
          AND ${hrmsRecruitmentRequestsTable.filledEmployeeId} IS NULL AND ${await recruitmentRequestScope(req.user!)}`,
    )
    .orderBy(
      ...recruitmentReferenceOrder(
        hrmsRecruitmentRequestsTable.rrfNo,
        hrmsRecruitmentRequestsTable.id,
      ),
    );
  res.json({
    completedWithoutEmployee: (await withFulfilments(requests)).filter(
      (r) => !r.fulfilments.length,
    ),
  });
});

/** KPI + chart aggregates for the Hiring tab. */
router.get("/hrms/recruitment/summary", async (req, res): Promise<void> => {
  const scope = await recruitmentRequestScope(req.user!);
  const scopeR = await recruitmentRequestScope(req.user!, false, "r");
  // Overdue is a subset of Open, not a separate status bucket.
  const byStatus = await db.execute(sql`
    SELECT status, count(*)::int AS count
    FROM hrms_recruitment_requests WHERE ${scope}
    GROUP BY 1
  `);
  const byDepartment = await db.execute(sql`
    SELECT d.name AS department, count(*)::int AS count
    FROM hrms_recruitment_requests r
    LEFT JOIN hrms_departments d ON d.id = r.department_id
    WHERE ${scopeR}
    GROUP BY d.name ORDER BY count(*) DESC
  `);
  const byLevel = await db.execute(sql`
    SELECT level, count(*)::int AS count
    FROM hrms_recruitment_requests WHERE ${scope} GROUP BY level
  `);
  const avgFill = await db.execute(sql`
    SELECT ROUND(AVG(closed_date - requested_date))::int AS avg_days
    FROM hrms_recruitment_requests
    WHERE ${scope} AND status='completed' AND closed_date IS NOT NULL AND requested_date IS NOT NULL
  `);
  const delayed = await db.execute(sql`
    SELECT count(*)::int AS count
    FROM hrms_recruitment_requests
    WHERE ${scope} AND status = 'open'
      AND deadline IS NOT NULL AND deadline < CURRENT_DATE
  `);
  res.json({
    byStatus: byStatus.rows ?? byStatus,
    byDepartment: byDepartment.rows ?? byDepartment,
    byLevel: byLevel.rows ?? byLevel,
    avgDaysToFill: (avgFill.rows ?? avgFill)[0]?.avg_days ?? null,
    delayed: (delayed.rows ?? delayed)[0]?.count ?? 0,
  });
});

router.use(((err: any, _req: any, res: any, _next: any) => {
  const code = err.code ?? err.cause?.code;
  if (code === "23503") {
    res.status(409).json({
      error:
        "This RRF has linked records. Preserve the record and use its status to close it.",
    });
    return;
  }
  if (code === "P0001") {
    res.status(409).json({
      error:
        "This change conflicts with linked candidate applications or accepted headcount. Review the recruitment workflow first.",
    });
    return;
  }
  res.status(500).json({
    error: "Recruitment register request failed; contact the administrator",
  });
}) as import("express").ErrorRequestHandler);
export default router;
