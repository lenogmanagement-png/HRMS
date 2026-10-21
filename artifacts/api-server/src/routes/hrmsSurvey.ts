import { surveyParticipation } from "@workspace/db/survey-sections";
import { surveyEsiSql, surveyParticipationSql } from "../lib/surveyScores";
import { createHash } from "node:crypto";
import {
  calculateSurveySections,
  ORIGINAL_QUESTIONS,
  agreementPercentage,
} from "@workspace/db/survey-sections";
import { Router, type IRouter } from "express";
import { and, eq, asc, sql } from "drizzle-orm";
import {
  db,
  hrmsSurveyRoundsTable,
  hrmsSurveyResponsesTable,
  hrmsDepartmentsTable,
  insertHrmsSurveyRoundSchema,
  insertHrmsSurveyResponseSchema,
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
    SELECT round_id, ${surveyParticipationSql()},
           count(*)::int                                   AS responses,
           count(*) FILTER (WHERE nps_score BETWEEN 0 AND 10)::int                           AS nps_responses,
           count(*) FILTER (WHERE nps_score BETWEEN 9 AND 10)::int     AS promoters,
           count(*) FILTER (WHERE nps_score BETWEEN 7 AND 8)::int AS passives,
           count(*) FILTER (WHERE nps_score BETWEEN 0 AND 6)::int     AS detractors,
           ${surveyEsiSql()}                                  AS avg_esi
    FROM hrms_survey_responses
    GROUP BY round_id
  `);
  const byRound = new Map<number, any>();
  for (const r of (agg.rows ?? agg) as any[])
    byRound.set(Number(r.round_id), r);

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
        ...surveyParticipation(
          a ?? {
            responses: 0,
            nps_responses: 0,
            esi_responses: 0,
            unique_respondents: r.recordedRespondents == null ? 0 : null,
          },
        ),
        responses: a?.responses ?? 0,
        promoters: a?.promoters ?? 0,
        passives: a?.passives ?? 0,
        detractors: a?.detractors ?? 0,
        nps: computedNps ?? r.recordedNps ?? null,
        esiPercentage:
          a?.avg_esi != null
            ? Number((Number(a.avg_esi) * 20).toFixed(1))
            : r.recordedEsi != null
              ? Number((Number(r.recordedEsi) * 20).toFixed(1))
              : null,
        esi:
          computedEsi ?? (r.recordedEsi != null ? Number(r.recordedEsi) : null),
        source: a?.responses > 0 ? "computed" : "recorded",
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
 * Records a response with Department only. Legacy identity links remain stored
 * but are neither used to attribute new responses nor exposed in reporting.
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
    res.status(400).json({
      error: `This round is ${round.status} and is not accepting responses.`,
    });
    return;
  }

  if (req.body.employeeId != null) {
    res
      .status(400)
      .json({ error: "Responses must be anonymous. Record Department only." });
    return;
  }
  const departmentId = parsed.data.departmentId;
  if (
    !departmentId ||
    !(
      await db
        .select({ id: hrmsDepartmentsTable.id })
        .from(hrmsDepartmentsTable)
        .where(eq(hrmsDepartmentsTable.id, departmentId))
    ).length
  ) {
    res.status(400).json({ error: "Select an existing department." });
    return;
  }
  const data = parsed.data;
  const esi = data.esiScore == null ? null : Number(data.esiScore);
  if (
    (esi !== null && (!Number.isFinite(esi) || esi < 0 || esi > 5)) ||
    (data.npsScore == null &&
      esi === null &&
      !Object.keys(data.sectionAnswers ?? {}).length)
  ) {
    res.status(400).json({ error: "Provide valid survey ratings." });
    return;
  }

  const responseId = req.body.responseId;
  if (
    typeof responseId !== "string" ||
    !/^[a-zA-Z0-9-]{8,100}$/.test(responseId)
  ) {
    res
      .status(400)
      .json({ error: "A stable anonymous response token is required." });
    return;
  }
  const esiAnswers = ORIGINAL_QUESTIONS.filter((q) =>
    q.id.startsWith("esi_"),
  ).flatMap((q) =>
    data.sectionAnswers?.[q.id] === undefined
      ? []
      : [data.sectionAnswers[q.id]],
  );
  const percentage = agreementPercentage(esiAnswers);
  try {
    const created = await db.transaction(async (tx) => {
      const [lockedRound] = await tx
        .select()
        .from(hrmsSurveyRoundsTable)
        .where(eq(hrmsSurveyRoundsTable.id, data.roundId))
        .for("update");
      if (lockedRound?.status !== "open") throw new Error("ROUND_CLOSED");
      const [response] = await tx
        .insert(hrmsSurveyResponsesTable)
        .values({
          ...parsed.data,
          employeeId: null,
          importKey: createHash("sha256")
            .update(`${data.roundId}\0${responseId}`)
            .digest("hex"),
          departmentId,
          esiScore:
            percentage !== null
              ? String(percentage / 20)
              : parsed.data.esiScore != null
                ? String(parsed.data.esiScore)
                : null,
        })
        .returning();
      return response;
    });
    res.status(201).json({ id: created.id });
  } catch (err: any) {
    if (err?.message === "ROUND_CLOSED") {
      res
        .status(409)
        .json({ error: "This round no longer accepts responses." });
      return;
    }
    if (err?.cause?.code === "23505" || err?.code === "23505") {
      res.status(409).json({
        error:
          "This anonymous response token has already been recorded in this round.",
      });
      return;
    }
    res.status(500).json({ error: "Unable to save survey response." });
  }
});

/**
 * Anonymous questionnaires cannot establish individual completion status.
 */
router.get(
  "/hrms/survey/rounds/:id/outstanding",
  async (req, res): Promise<void> => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    res.json([]); // Anonymous surveys cannot establish who has or has not answered.
  },
);

/** Round section aggregates. Department slices retain the existing anonymity threshold. */
router.get(
  "/hrms/survey/rounds/:id/sections",
  async (req, res): Promise<void> => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const departmentId =
      req.query.departmentId === undefined
        ? null
        : Number(req.query.departmentId);
    if (
      departmentId !== null &&
      (!Number.isInteger(departmentId) || departmentId < 1)
    ) {
      res.status(400).json({ error: "Invalid department id" });
      return;
    }
    const [round] = await db
      .select({ id: hrmsSurveyRoundsTable.id })
      .from(hrmsSurveyRoundsTable)
      .where(eq(hrmsSurveyRoundsTable.id, id));
    if (!round) {
      res.status(404).json({ error: "Survey round not found" });
      return;
    }
    const responses = await db
      .select({
        npsScore: hrmsSurveyResponsesTable.npsScore,
        sectionAnswers: hrmsSurveyResponsesTable.sectionAnswers,
      })
      .from(hrmsSurveyResponsesTable)
      .where(
        and(
          eq(hrmsSurveyResponsesTable.roundId, id),
          departmentId === null
            ? undefined
            : eq(hrmsSurveyResponsesTable.departmentId, departmentId),
        ),
      );
    res.json(
      calculateSurveySections(
        responses,
        departmentId === null ? 0 : MIN_REPORTABLE_RESPONSES,
      ).map((section) =>
        departmentId !== null && !section.reportable
          ? { ...section, answers: null, respondents: null }
          : section,
      ),
    );
  },
);

// ─── Aggregates ────────────────────────────────────────────────────────

/**
 * Department breakdown for one round.
 *
 * Groups with fewer than MIN_REPORTABLE_RESPONSES are returned with their
 * scores suppressed rather than omitted — hiding the row entirely would leak
 * that the group exists but scored badly, while showing the score in a
 * three-person department effectively attributes it to individuals.
 */
router.get(
  "/hrms/survey/rounds/:id/by-department",
  async (req, res): Promise<void> => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const rows = await db.execute(sql`
    SELECT d.name                                         AS department,
           count(*)::int                                  AS responses,
           count(*) FILTER (WHERE r.nps_score BETWEEN 9 AND 10)::int   AS promoters,
           count(*) FILTER (WHERE r.nps_score BETWEEN 0 AND 6)::int   AS detractors,
           count(*) FILTER (WHERE r.nps_score BETWEEN 0 AND 10)::int                         AS nps_responses,
           count(*) FILTER (WHERE r.nps_score BETWEEN 0 AND 10)::int AS valid_nps_responses,
           count(*) FILTER (WHERE r.esi_score BETWEEN 0 AND 5)::int AS valid_esi_responses,
           ${surveyEsiSql("r")}                                AS avg_esi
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
          department: r.department ?? "Unspecified",
          responses: reportable ? r.responses : null,
          reportable,
          suppressedReason: reportable
            ? null
            : `Fewer than ${MIN_REPORTABLE_RESPONSES} responses — scores withheld to protect respondent anonymity.`,
          nps:
            r.valid_nps_responses >= MIN_REPORTABLE_RESPONSES &&
            r.nps_responses > 0
              ? Math.round(
                  ((r.promoters - r.detractors) / r.nps_responses) * 100,
                )
              : null,
          esiPercentage:
            r.valid_esi_responses >= MIN_REPORTABLE_RESPONSES &&
            r.avg_esi != null
              ? Number((Number(r.avg_esi) * 20).toFixed(1))
              : null,
          esi:
            r.valid_esi_responses >= MIN_REPORTABLE_RESPONSES &&
            r.avg_esi != null
              ? Number(Number(r.avg_esi).toFixed(2))
              : null,
        };
      }),
    );
  },
);

/** Retain confidential feedback privately; narratives can identify respondents. */
router.get(
  "/hrms/survey/rounds/:id/comments",
  async (req, res): Promise<void> => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    res.status(403).json({
      error:
        "Confidential survey feedback is retained privately and is not exposed through reporting.",
    });
  },
);

export default router;
