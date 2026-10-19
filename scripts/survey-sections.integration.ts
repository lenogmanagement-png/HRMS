/** Bundled with esbuild; source records are fingerprinted and all writes use an isolated schema. */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { writeFile } from "node:fs/promises";
import { calculateSurveySections } from "../lib/db/src/survey-sections";
const requireApi = createRequire(
  process.cwd() + "/artifacts/api-server/package.json",
);
const requireDb = createRequire(process.cwd() + "/lib/db/package.json");
const express = requireApi("express");
const { Client } = requireDb("pg");
async function main() {
  const url = process.env.SURVEY_TEST_DATABASE_URL;
  assert.ok(
    url,
    "Set SURVEY_TEST_DATABASE_URL to a disposable local HRMS database",
  );
  assert.ok(
    ["127.0.0.1", "localhost", "[::1]"].includes(new URL(url).hostname),
    "Survey integration tests require a local database",
  );
  const admin = new Client({ connectionString: url });
  await admin.connect();
  const schema = `survey_test_${process.pid}`;
  const fingerprint = async () =>
    (
      await admin.query(
        `SELECT md5(string_agg((to_jsonb(r) - 'section_answers')::text, '' ORDER BY id)) AS hash, count(*)::int AS count FROM public.hrms_survey_responses r`,
      )
    ).rows[0];
  const before = await fingerprint();
  let server: any, pool: any;
  try {
    await admin.query(`CREATE SCHEMA ${schema}`);
    for (const table of [
      "hrms_survey_rounds",
      "hrms_survey_responses",
      "employees",
      "hrms_departments",
    ]) {
      await admin.query(
        `CREATE TABLE ${schema}.${table} (LIKE public.${table} INCLUDING ALL)`,
      );
      await admin.query(
        `INSERT INTO ${schema}.${table} SELECT * FROM public.${table}`,
      );
    }
    await admin.query(
      `ALTER TABLE ${schema}.hrms_survey_responses ADD COLUMN IF NOT EXISTS section_answers jsonb`,
    );
    // Replace defaults in the copies so tests never advance source sequences.
    for (const table of ["hrms_survey_rounds", "hrms_survey_responses"]) {
      await admin.query(
        `CREATE SEQUENCE ${schema}.${table}_qa_seq START 1000000`,
      );
      await admin.query(
        `ALTER TABLE ${schema}.${table} ALTER COLUMN id SET DEFAULT nextval('${schema}.${table}_qa_seq')`,
      );
    }
    const isolatedUrl = new URL(url!);
    isolatedUrl.searchParams.set("options", `-c search_path=${schema},public`);
    process.env.APP_DATABASE_URL = isolatedUrl.toString();
    const dbModule = await import("../lib/db/src/index");
    pool = dbModule.pool;
    const { default: router } =
      await import("../artifacts/api-server/src/routes/hrmsSurvey");
    const { default: dashboardRouter } =
      await import("../artifacts/api-server/src/routes/hrmsDashboard");
    const { default: employeesRouter } =
      await import("../artifacts/api-server/src/routes/employees");
    const app = express();
    app.use(express.json());
    app.use((req: any, _res: any, next: any) => {
      if (req.headers["x-test-role"] !== "anonymous")
        req.user = {
          id: 0,
          firstName: "QA",
          lastName: "User",
          status: "approved",
          role: ["viewer", "denied"].includes(
            String(req.headers["x-test-role"]),
          )
            ? "user"
            : "hr_super_admin",
          moduleAccess: req.headers["x-test-role"] === "denied" ? [] : ["hrms"],
          moduleViewOnly:
            req.headers["x-test-role"] === "viewer" ? ["hrms"] : [],
        };
      next();
    });
    app.get("/auth/me", (req: any, res: any) => res.json({ user: req.user }));
    app.use(router);
    app.use(dashboardRouter);
    app.use(employeesRouter);
    app.use((err: any, _req: any, res: any, _next: any) =>
      res.status(500).json({ error: err.message }),
    );
    server = await new Promise<any>((resolve) => {
      const s = app.listen(
        process.env.SURVEY_BROWSER_QA ? 8082 : 0,
        "127.0.0.1",
        () => resolve(s),
      );
    });
    const base = `http://127.0.0.1:${server.address().port}/hrms/survey`;
    async function call(path: string, method = "GET", body?: any, role = "hr") {
      const response = await fetch(base + path, {
        method,
        headers: { "content-type": "application/json", "x-test-role": role },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: response.status, body: await response.json() };
    }
    const roundsBefore = (await call("/rounds")).body;
    for (const round of roundsBefore) {
      const rows = (
        await admin.query(
          `SELECT nps_score AS "npsScore", section_answers AS "sectionAnswers" FROM ${schema}.hrms_survey_responses WHERE round_id=$1`,
          [round.id],
        )
      ).rows;
      const scores = await call(`/rounds/${round.id}/sections`);
      assert.equal(scores.status, 200);
      assert.deepEqual(scores.body, calculateSurveySections(rows));
    }
    console.log(
      `Verified all nine aggregates against recorded answers in ${roundsBefore.length} existing rounds (${before.count} source responses).`,
    );
    assert.deepEqual((await call("/rounds")).body, roundsBefore);
    const round = (
      await call("/rounds", "POST", {
        name: "Section QA",
        periodLabel: "QA",
        status: "open",
      })
    ).body;
    for (const [npsScore, rating] of [
      [10, 5],
      [0, 2],
    ]) {
      const sectionAnswers = Object.fromEntries(
        [
          "enps_culture_v1",
          "enps_teamwork_v1",
          "enps_growth_v1",
          "enps_rewards_v1",
          "esi_leadership_v1",
          "esi_environment_v1",
          "esi_client_v1",
          "esi_role_v1",
        ].map((id) => [id, rating]),
      );
      assert.equal(
        (
          await call("/responses", "POST", {
            roundId: round.id,
            npsScore,
            esiScore: rating,
            sectionAnswers,
          })
        ).status,
        201,
      );
    }
    const scores = (await call(`/rounds/${round.id}/sections`)).body;
    assert.ok(
      scores.every(
        (s: any) => s.percentage === (s.id === "enps-advocacy" ? 50 : 70),
      ),
    );
    const summary = (await call("/rounds")).body.find(
      (r: any) => r.id === round.id,
    );
    assert.equal(summary.responses, 2);
    assert.equal(summary.nps, 0);
    assert.equal(summary.esi, 3.5);
    for (const sectionAnswers of [
      { esi_role_v1: 6 },
      { esi_role_v1: "5" },
      { unknown: 4 },
      { npsScore: 5 },
    ])
      assert.equal(
        (
          await call("/responses", "POST", {
            roundId: round.id,
            sectionAnswers,
          })
        ).status,
        400,
      );
    const employeeId = (
      await admin.query(`SELECT id FROM ${schema}.employees LIMIT 1`)
    ).rows[0].id;
    assert.equal(
      (
        await call("/responses", "POST", {
          roundId: round.id,
          employeeId,
          npsScore: 8,
        })
      ).status,
      201,
    );
    assert.equal(
      (
        await call("/responses", "POST", {
          roundId: round.id,
          employeeId,
          npsScore: 8,
        })
      ).status,
      409,
    );
    const department = (await call(`/rounds/${round.id}/by-department`)).body;
    assert.ok(
      department.every(
        (d: any) => !d.reportable && d.nps === null && d.esi === null,
      ),
    );
    await call(`/rounds/${round.id}`, "PATCH", { status: "closed" });
    assert.equal(
      (await call("/responses", "POST", { roundId: round.id, npsScore: 8 }))
        .status,
      400,
    );
    assert.equal(
      (
        await call(
          `/rounds/${round.id}/sections`,
          "GET",
          undefined,
          "anonymous",
        )
      ).status,
      401,
    );
    assert.equal((await call("/rounds/999999999/sections")).status, 404);
    assert.equal((await call("/rounds/invalid/sections")).status, 400);
    const empty = (
      await call("/rounds", "POST", {
        name: "Empty QA",
        periodLabel: "Empty",
        status: "draft",
      })
    ).body;
    assert.ok(
      (await call(`/rounds/${empty.id}/sections`)).body.every(
        (s: any) => s.percentage === null,
      ),
    );
    // All writes target the isolated copy. Verify filter semantics and dashboard refresh data.
    const departmentIds = (
      await admin.query(
        `SELECT id FROM ${schema}.hrms_departments ORDER BY id LIMIT 2`,
      )
    ).rows.map((r: any) => r.id);
    assert.equal(departmentIds.length, 2);
    const filterRound = (
      await call("/rounds", "POST", {
        name: "Filter QA",
        periodLabel: "Filter QA",
        status: "open",
      })
    ).body;
    const allQuestions = [
      "enps_culture_v1",
      "enps_teamwork_v1",
      "enps_growth_v1",
      "enps_rewards_v1",
      "esi_leadership_v1",
      "esi_environment_v1",
      "esi_client_v1",
      "esi_role_v1",
    ];
    for (const [departmentId, count, rating] of [
      [departmentIds[0], 4, 4],
      [departmentIds[1], 2, 2],
    ]) {
      for (let index = 0; index < count; index++)
        assert.equal(
          (
            await call("/responses", "POST", {
              roundId: filterRound.id,
              departmentId,
              npsScore: 10,
              esiScore: rating,
              sectionAnswers: Object.fromEntries(
                allQuestions.map((id) => [id, rating]),
              ),
            })
          ).status,
          201,
        );
    }
    const full = (
      await call(
        `/rounds/${filterRound.id}/sections?departmentId=${departmentIds[0]}`,
      )
    ).body;
    assert.ok(
      full.every(
        (s: any) => s.percentage === (s.id === "enps-advocacy" ? 100 : 80),
      ),
    );
    const sparse = (
      await call(
        `/rounds/${filterRound.id}/sections?departmentId=${departmentIds[1]}`,
      )
    ).body;
    assert.ok(
      sparse.every(
        (s: any) =>
          s.percentage === null && !s.reportable && s.suppressedReason,
      ),
    );
    assert.deepEqual(
      (
        await call(
          `/rounds/${filterRound.id}/sections?departmentId=${departmentIds[0]}&employmentType=FTE&gradeId=1`,
        )
      ).body,
      full,
    );
    assert.equal(
      (await call(`/rounds/${filterRound.id}/sections?departmentId=invalid`))
        .status,
      400,
    );
    for (const role of ["viewer", "denied"])
      assert.equal(
        (
          await call(
            "/responses",
            "POST",
            { roundId: filterRound.id, npsScore: 10 },
            role,
          )
        ).status,
        403,
      );
    assert.equal(
      (
        await call(
          `/rounds/${filterRound.id}/sections`,
          "GET",
          undefined,
          "viewer",
        )
      ).status,
      200,
    );
    const dashboard = async (query: string) => {
      const response = await fetch(
        base.replace("/survey", "/dashboard") + query,
        { headers: { "x-test-role": "hr" } },
      );
      assert.equal(response.status, 200);
      return response.json();
    };
    const firstDashboard = await dashboard(
      `?surveyRoundId=${roundsBefore[0].id}`,
    );
    const selectedDashboard = await dashboard(
      `?surveyRoundId=${filterRound.id}&departmentId=${departmentIds[0]}`,
    );
    assert.equal(selectedDashboard.satisfaction.latest.period, "Filter QA");
    assert.equal(selectedDashboard.satisfaction.latest.responses, 4);
    assert.equal(selectedDashboard.satisfaction.latest.nps, 100);
    assert.equal(selectedDashboard.satisfaction.latest.esi, 4);
    assert.equal(
      firstDashboard.satisfaction.latest.period,
      roundsBefore[0].periodLabel,
    );
    const sameFilters = await dashboard(
      `?surveyRoundId=${roundsBefore[0].id}&departmentId=${departmentIds[0]}`,
    );
    const { satisfaction: _old, ...oldRest } = sameFilters;
    const { satisfaction: _new, ...newRest } = selectedDashboard;
    assert.deepEqual(
      oldRest,
      newRest,
      "Survey round selection must not change other dashboard panels",
    );
    const uiRound = (
      await call("/rounds", "POST", {
        name: "UI QA",
        periodLabel: "UI QA",
        status: "open",
      })
    ).body;
    const uiEmployee = (
      await admin.query(
        `SELECT id,department_id FROM ${schema}.employees WHERE department_id IS NOT NULL AND exit_date IS NULL LIMIT 1`,
      )
    ).rows[0];
    assert.deepEqual(await fingerprint(), before);
    console.log(
      "PASS: scoring, empty states, round isolation, legacy summary, validation, duplicates, closed rounds, authentication and confidentiality; source records unchanged.",
    );
    if (process.env.SURVEY_BROWSER_QA) {
      await writeFile(
        "tmp/survey-qa.json",
        JSON.stringify({
          roundId: round.id,
          uiRoundId: uiRound.id,
          uiEmployeeId: uiEmployee.id,
          filterRoundId: filterRound.id,
          departmentIds,
          emptyId: empty.id,
          rounds: roundsBefore.length,
        }),
      );
      console.log("Browser QA server ready on 8082; press Ctrl+C to clean up.");
      await new Promise<void>((resolve) => process.once("SIGINT", resolve));
    }
  } finally {
    if (server)
      await new Promise<void>((resolve) => server.close(() => resolve()));
    await pool?.end();
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    assert.deepEqual(await fingerprint(), before);
    await admin.end();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
