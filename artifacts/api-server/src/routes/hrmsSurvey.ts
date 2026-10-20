import { calculateSurveySections } from "@workspace/db/survey-sections";
import { Router, type IRouter } from "express";
import { and, eq, asc, desc, sql } from "drizzle-orm";
import {
  db,
  hrmsSurveyRoundsTable,
  hrmsSurveyResponsesTable,
  hrmsDepartmentsTable,
  employeesTable,
  insertHrmsSurveyRoundSchema,
  insertHrmsSurveyResponseSchema,
  calculateNps,
  MIN_REPORTABLE_RESPONSES,
} from "@workspace/db";
import { requireModule } from "../middlewares/auth";
import surveyImportRouter from "./hrmsSurveyImport";

const router: IRouter = Router();

router.use("/hrms/survey", requireModule("hrms"));
router.use(surveyImportRouter);

// ─── Rounds ────────────────────────────────────────────────────────────

/**
 * Rounds with their scores. Where real responses exist the score is computed
 * from them; historical rounds imported without individual responses fall
 * back to the aggregate that was recorded at the time. `source` says which,
 * so a chart never silently mixes the two without disclosing it.
 */
router.get("/hrms/survey/rounds", async (_req, res): Promise<void> => {
  const rounds = await db
    .select()
    .from(hrmsSurveyRoundsTable)
    .orderBy(asc(hrmsSurveyRoundsTable.endDate));

  const agg = await db.execute(sql`
    SELECT round_id,
           count(*)::int                                   AS responses,
           count(nps_score)::int                           AS nps_responses,
           count(*) FILTER (WHERE nps_score >= 9)::int     AS promoters,
           count(*) FILTER (WHERE nps_score BETWEEN 7 AND 8)::int AS passives,
           count(*) FILTER (WHERE nps_score <= 6)::int     AS detractors,
           AVG(esi_score)                                  AS avg_esi
    FROM hrms_survey_responses
    GROUP BY round_id
  `);
  const byRound = new Map<number, any>();
  for (const r of (agg.rows ?? agg) as any[]) byRound.set(Number(r.round_id), r);

  // Response rate is against current active headcount — the closest
  // available denominator, since historical headcount is not snapshotted.
  const [{ active }] = (await db.execute(sql`
    SELECT count(*)::int AS active FROM employees WHERE exit_date IS NULL
  `)).rows as any[];

  res.json(
    rounds.map((r) => {
      const a = byRound.get(r.id);
      const hasResponses = a && a.nps_responses > 0;
      const computedNps = hasResponses
        ? Math.round(((a.promoters - a.detractors) / a.nps_responses) * 100)
        : null;
      const computedEsi =
        a && a.avg_esi != null ? Number(Number(a.avg_esi).toFixed(2)) : null;
      return {
        ...r,
        responses: a?.responses ?? 0,
        promoters: a?.promoters ?? 0,
        passives: a?.passives ?? 0,
        detractors: a?.detractors ?? 0,
        nps: computedNps ?? r.recordedNps ?? null,
        esi: computedEsi ?? (r.recordedEsi != null ? Number(r.recordedEsi) : null),
        source: hasResponses ? "computed" : "recorded",
        responseRate:
          a?.responses && active
            ? Math.round((a.responses / active) * 100)
            : r.recordedRespondents && active
              ? Math.round((r.recordedRespondents / active) * 100)
              : null,
      };
    }),
  );
});

router.post("/hrms/survey/rounds", async (req, res): Promise<void> => {
  const parsed = insertHrmsSurveyRoundSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const [created] = await db
    .insert(hrmsSurveyRoundsTable)
    .values(parsed.data)
    .returning();
  res.status(201).json(created);
});

router.patch("/hrms/survey/rounds/:id", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [existing] = await db
    .select()
    .from(hrmsSurveyRoundsTable)
    .where(eq(hrmsSurveyRoundsTable.id, id));
  if (!existing) {
    res.status(404).json({ error: "Round not found" });
    return;
  }
  const parsed = insertHrmsSurveyRoundSchema.safeParse({
    ...existing,
    ...req.body,
  });
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const [updated] = await db
    .update(hrmsSurveyRoundsTable)
    .set({ ...parsed.data, updatedAt: new Date() })
    .where(eq(hrmsSurveyRoundsTable.id, id))
    .returning();
  res.json(updated);
});

// ─── Responses ─────────────────────────────────────────────────────────

/**
 * Records a response. The department is snapshotted from the employee at
 * submission time so a later transfer doesn't retroactively move their
 * answer into a different department's history.
 */
router.post("/hrms/survey/responses", async (req, res): Promise<void> => {
  const parsed = insertHrmsSurveyResponseSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const [round] = await db
    .select()
    .from(hrmsSurveyRoundsTable)
    .where(eq(hrmsSurveyRoundsTable.id, parsed.data.roundId));
  if (!round) {
    res.status(404).json({ error: "Survey round not found" });
    return;
  }
  if (round.status !== "open") {
    res
      .status(400)
      .json({ error: `This round is ${round.status} and is not accepting responses.` });
    return;
  }

  let departmentId = parsed.data.departmentId ?? null;
  if (!departmentId && parsed.data.employeeId) {
    const [emp] = await db
      .select({ departmentId: employeesTable.departmentId })
      .from(employeesTable)
      .where(eq(employeesTable.id, parsed.data.employeeId));
    departmentId = emp?.departmentId ?? null;
  }

  try {
    const [created] = await db
      .insert(hrmsSurveyResponsesTable)
      .values({
        ...parsed.data,
        departmentId,
        esiScore:
          parsed.data.esiScore != null ? String(parsed.data.esiScore) : null,
      })
      .returning();
    res.status(201).json(created);
  } catch (err: any) {
    if (err?.cause?.code === "23505" || err?.code === "23505") {
      res
        .status(409)
        .json({ error: "This employee has already responded to this round." });
      return;
    }
    throw err;
  }
});

/**
 * Who in the active workforce has not yet responded to an open round.
 * Returns names only for chasing purposes — never their scores.
 */
router.get("/hrms/survey/rounds/:id/outstanding", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const rows = await db.execute(sql`
    SELECT e.id, e.emp_code, e.full_name, d.name AS department_name
    FROM employees e
    LEFT JOIN hrms_departments d ON d.id = e.department_id
    WHERE e.exit_date IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM hrms_survey_responses r
        WHERE r.round_id = ${id} AND r.employee_id = e.id
      )
    ORDER BY e.emp_code
  `);
  res.json(rows.rows ?? rows);
});

/** Round section aggregates. Department slices retain the existing anonymity threshold. */
router.get("/hrms/survey/rounds/:id/sections", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const departmentId = req.query.departmentId === undefined ? null : Number(req.query.departmentId);
  if (departmentId !== null && (!Number.isInteger(departmentId) || departmentId < 1)) {
    res.status(400).json({ error: "Invalid department id" });
    return;
  }
  const [round] = await db.select({ id: hrmsSurveyRoundsTable.id }).from(hrmsSurveyRoundsTable).where(eq(hrmsSurveyRoundsTable.id, id));
  if (!round) {
    res.status(404).json({ error: "Survey round not found" });
    return;
  }
  const responses = await db.select({ npsScore: hrmsSurveyResponsesTable.npsScore, sectionAnswers: hrmsSurveyResponsesTable.sectionAnswers })
    .from(hrmsSurveyResponsesTable).where(and(
      eq(hrmsSurveyResponsesTable.roundId, id),
      departmentId === null ? undefined : eq(hrmsSurveyResponsesTable.departmentId, departmentId),
    ));
  res.json(calculateSurveySections(responses, departmentId === null ? 0 : MIN_REPORTABLE_RESPONSES).map((section) =>
    departmentId !== null && !section.reportable
      ? { ...section, answers: null, respondents: null }
      : section,
  ));
});

// ─── Aggregates ────────────────────────────────────────────────────────

/**
 * Department breakdown for one round.
 *
 * Groups with fewer than MIN_REPORTABLE_RESPONSES are returned with their
 * scores suppressed rather than omitted — hiding the row entirely would leak
 * that the group exists but scored badly, while showing the score in a
 * three-person department effectively attributes it to individuals.
 */
router.get("/hrms/survey/rounds/:id/by-department", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const rows = await db.execute(sql`
    SELECT d.name                                         AS department,
           count(*)::int                                  AS responses,
           count(*) FILTER (WHERE r.nps_score >= 9)::int   AS promoters,
           count(*) FILTER (WHERE r.nps_score <= 6)::int   AS detractors,
           count(r.nps_score)::int                         AS nps_responses,
           count(*) FILTER (WHERE r.nps_score BETWEEN 0 AND 10)::int AS valid_nps_responses,
           count(*) FILTER (WHERE r.esi_score BETWEEN 1 AND 5)::int AS valid_esi_responses,
           AVG(r.esi_score)                                AS avg_esi
    FROM hrms_survey_responses r
    LEFT JOIN hrms_departments d ON d.id = r.department_id
    WHERE r.round_id = ${id}
    GROUP BY d.name
    ORDER BY d.name
  `);
  res.json(
    ((rows.rows ?? rows) as any[]).map((r) => {
      const reportable = r.responses >= MIN_REPORTABLE_RESPONSES;
      return {
        department: r.department,
        responses: reportable ? r.responses : null,
        reportable,
        suppressedReason: reportable
          ? null
          : `Fewer than ${MIN_REPORTABLE_RESPONSES} responses — scores withheld to protect respondent anonymity.`,
        nps: r.valid_nps_responses >= MIN_REPORTABLE_RESPONSES && r.nps_responses > 0
          ? Math.round(((r.promoters - r.detractors) / r.nps_responses) * 100)
          : null,
        esi: r.valid_esi_responses >= MIN_REPORTABLE_RESPONSES && r.avg_esi != null
          ? Number(Number(r.avg_esi).toFixed(2))
          : null,
      };
    }),
  );
});

/** Free-text comments for a round, always detached from who wrote them. */
router.get("/hrms/survey/rounds/:id/comments", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const rows = await db
    .select({ comment: hrmsSurveyResponsesTable.comment })
    .from(hrmsSurveyResponsesTable)
    .where(eq(hrmsSurveyResponsesTable.roundId, id))
    .orderBy(desc(hrmsSurveyResponsesTable.id));
  res.json(rows.filter((r) => r.comment && r.comment.trim()).map((r) => r.comment));
});

export default router;
