/** All writes and migrations use a new synthetic-only localhost database. */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile, writeFile } from "node:fs/promises";
const apiRequire = createRequire(
  process.cwd() + "/artifacts/api-server/package.json",
);
const dbRequire = createRequire(process.cwd() + "/lib/db/package.json");
const { Client } = dbRequire("pg");
const express = apiRequire("express");
async function main() {
  const url = process.env.SURVEY_IMPORT_TEST_DATABASE_URL;
  assert.ok(
    url,
    "Set SURVEY_IMPORT_TEST_DATABASE_URL to an empty disposable local database",
  );
  assert.ok(["127.0.0.1", "localhost"].includes(new URL(url).hostname));
  const admin = new Client({ connectionString: url });
  await admin.connect();
  let server: any, pool: any;
  try {
    assert.equal(
      (await admin.query("SELECT count(*)::int AS n FROM hrms_survey_rounds"))
        .rows[0].n,
      0,
      "Use a fresh synthetic-only QA database",
    );
    await admin.query(
      "INSERT INTO hrms_departments(name) VALUES ('Synthetic QA')",
    );
    await admin.query(
      "INSERT INTO employees(emp_code,full_name,department_id) SELECT 'QA-'||i,'Synthetic Employee '||i,1 FROM generate_series(1,10) i",
    );
    await admin.query(
      "INSERT INTO hrms_survey_rounds(name,period_label,status,recorded_nps,recorded_esi,recorded_respondents) VALUES ('Historical QA','History','closed',22,3.5,80),('Import QA','QA','open',NULL,NULL,NULL),('Second QA','QA2','open',NULL,NULL,NULL)",
    );
    await admin.query(
      "INSERT INTO hrms_survey_responses(round_id,employee_id,nps_score,esi_score) VALUES(1,1,4,2),(2,10,6,3)",
    );
    const legacySnapshot = async () => ({
      rounds: (
        await admin.query(
          "SELECT to_jsonb(r) AS record FROM hrms_survey_rounds r ORDER BY id",
        )
      ).rows,
      responses: (
        await admin.query(
          "SELECT to_jsonb(r) - 'import_key' AS record FROM hrms_survey_responses r ORDER BY id",
        )
      ).rows,
    });
    const beforeMigration = await legacySnapshot();
    for (let attempt = 0; attempt < 2; attempt++) {
      await admin.query(
        await readFile("lib/db/migrations/20261020_survey_import.sql", "utf8"),
      );
      assert.deepEqual(
        await legacySnapshot(),
        beforeMigration,
        "Additive migration must preserve all stored legacy values, including on repeat execution",
      );
    }
    const fingerprint = async () =>
      (
        await admin.query(
          "SELECT md5(string_agg(to_jsonb(r)::text,'' ORDER BY id)) AS hash FROM hrms_survey_responses r WHERE round_id=1",
        )
      ).rows[0].hash;
    const before = await fingerprint();
    process.env.APP_DATABASE_URL = url;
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
      const role = req.headers["x-test-role"] || "hr";
      if (role !== "anonymous")
        req.user = {
          id: role === "other" ? 2 : 1,
          firstName: "Developer",
          lastName: "QA",
          status: "approved",
          role: ["hr", "other"].includes(role)
            ? "hr_super_admin"
            : role === "super"
              ? "super_admin"
              : "user",
          moduleAccess: role === "denied" ? [] : ["hrms"],
          moduleViewOnly: role === "viewer" ? ["hrms"] : [],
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
        process.env.SURVEY_IMPORT_BROWSER_QA ? 8083 : 0,
        "127.0.0.1",
        () => resolve(s),
      );
    });
    const base = `http://127.0.0.1:${server.address().port}`;
    async function call(path: string, body?: any, role = "hr") {
      const r = await fetch(base + "/hrms/survey" + path, {
        method: body === undefined ? "GET" : "POST",
        headers: { "content-type": "application/json", "x-test-role": role },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: r.status, body: await r.json() };
    }
    const sections = Object.fromEntries(
      [
        "enps_culture_v1",
        "enps_teamwork_v1",
        "enps_growth_v1",
        "enps_rewards_v1",
        "esi_leadership_v1",
        "esi_environment_v1",
        "esi_client_v1",
        "esi_role_v1",
      ].map((id) => [id, 4]),
    );
    const row = (responseId: string, extra = {}) => ({
      row: 2,
      responseId,
      npsScore: 10,
      esiScore: 4,
      sectionAnswers: sections,
      comment: "Confidential QA comment",
      ...extra,
    });
    const rows = [
      row("anon-A"),
      row("emp-A", { employeeCode: "QA-1", npsScore: 0 }),
      row("emp-A", { employeeCode: "QA-1" }),
      row("existing", { employeeCode: "QA-10" }),
      row("bad", { npsScore: 11 }),
      row("unknown", { employeeCode: "missing" }),
      row("empty", { npsScore: null, esiScore: null, sectionAnswers: {} }),
      row("", { responseId: "" }),
    ];
    for (const role of ["viewer", "editor", "denied", "anonymous"]) {
      assert.equal(
        (await call("/import/preview", { roundId: 2, rows }, role)).status,
        role === "anonymous" ? 401 : 403,
      );
      assert.equal(
        (await call("/import/confirm", { token: "fake" }, role)).status,
        role === "anonymous" ? 401 : 403,
      );
    }
    assert.equal(
      (await call("/import/preview", { roundId: 1, rows })).status,
      400,
    );
    assert.equal(
      (await call("/import/preview", { roundId: 9999, rows })).status,
      400,
    );
    assert.equal(
      (await call("/import/preview", { roundId: 2, rows: [] })).status,
      400,
    );
    assert.equal(
      (
        await call("/import/preview", {
          roundId: 2,
          rows: Array(201).fill(row("large")),
        })
      ).status,
      400,
    );
    const preview = await call("/import/preview", { roundId: 2, rows });
    assert.equal(preview.status, 200);
    assert.equal(preview.body.valid, 2);
    assert.equal(preview.body.duplicates, 2);
    assert.equal(preview.body.invalid, 4);
    assert.equal(preview.body.nps, 0);
    assert.equal(
      preview.body.sections.find((s: any) => s.id === "enps-advocacy")
        .percentage,
      50,
    );
    assert.ok(
      preview.body.sections
        .filter((s: any) => s.id !== "enps-advocacy")
        .every((s: any) => s.percentage === 80),
    );
    for (const secret of ["Confidential QA comment", "QA-1", "anon-A"])
      assert.ok(
        !JSON.stringify(preview.body).includes(secret),
        "Preview must not expose identifiers or comments",
      );
    assert.equal(
      (
        await admin.query(
          "SELECT count(*)::int AS n FROM hrms_survey_responses WHERE round_id=2",
        )
      ).rows[0].n,
      1,
      "Preview must not save responses",
    );
    assert.equal(
      (await call("/import/confirm", { token: preview.body.token }, "other"))
        .status,
      409,
    );
    const result = await call("/import/confirm", { token: preview.body.token });
    assert.equal(result.status, 200);
    assert.equal(result.body.imported, 2);
    assert.deepEqual(
      (await call("/import/confirm", { token: preview.body.token })).body,
      result.body,
      "Retry returns the same receipt",
    );
    const retry = await call("/import/preview", { roundId: 2, rows });
    assert.equal(retry.body.valid, 0);
    assert.equal(retry.body.duplicates, 4);
    const summaries = (await call("/rounds")).body;
    const summary = summaries.find((r: any) => r.id === 2);
    assert.equal(summary.responses, 3);
    assert.equal(summary.nps, -33);
    assert.equal(summary.esi, 3.67);
    const historical = summaries.find((r: any) => r.id === 1);
    assert.equal(historical.recordedNps, 22);
    assert.equal(historical.recordedRespondents, 80);
    assert.deepEqual(await fingerprint(), before);
    const stored = (
      await admin.query(
        "SELECT * FROM hrms_survey_responses WHERE round_id=2 AND employee_id IS NULL",
      )
    ).rows[0];
    assert.equal(stored.import_key.length, 64);
    assert.ok(!stored.import_key.includes("anon-A"));
    const sparse = (await call("/rounds/2/sections?departmentId=1")).body;
    assert.ok(sparse.every((s: any) => s.percentage === null));
    const dashboard = await (
      await fetch(base + "/hrms/dashboard?surveyRoundId=2")
    ).json();
    assert.equal(dashboard.satisfaction.latest.responses, 3);
    assert.equal(dashboard.satisfaction.latest.nps, -33);
    const concurrent = await Promise.all([
      call("/import/preview", { roundId: 2, rows: [row("concurrent")] }),
      call("/import/preview", { roundId: 2, rows: [row("concurrent")] }),
    ]);
    const saved = await Promise.all(
      concurrent.map((p) => call("/import/confirm", { token: p.body.token })),
    );
    assert.equal(
      saved.reduce((n, r) => n + r.body.imported, 0),
      1,
    );
    const closePreview = await call("/import/preview", {
      roundId: 3,
      rows: [row("close")],
    });
    await admin.query(
      "UPDATE hrms_survey_rounds SET status='closed' WHERE id=3",
    );
    assert.equal(
      (await call("/import/confirm", { token: closePreview.body.token }))
        .status,
      409,
    );
    assert.equal(
      (await call("/import/confirm", { token: "invalid" })).status,
      409,
    );
    const expiryPreview = await call("/import/preview", {
      roundId: 2,
      rows: [row("expiry")],
    });
    await admin.query(
      "UPDATE hrms_survey_import_previews SET expires_at=NOW()-INTERVAL '1 minute' WHERE token=$1",
      [expiryPreview.body.token],
    );
    assert.equal(
      (await call("/import/confirm", { token: expiryPreview.body.token }))
        .status,
      409,
    );
    const cancelPreview = await call("/import/preview", {
      roundId: 2,
      rows: [row("cancel")],
    });
    const cancelResult = await fetch(
      base + "/hrms/survey/import/preview/" + cancelPreview.body.token,
      { method: "DELETE", headers: { "x-test-role": "hr" } },
    );
    assert.equal(cancelResult.status, 200);
    assert.equal(
      (await call("/import/confirm", { token: cancelPreview.body.token }))
        .status,
      409,
    );
    const durablePreview = await call("/import/preview", {
      roundId: 2,
      rows: [row("durable")],
    });
    assert.equal(
      (
        await admin.query(
          "SELECT count(*)::int AS n FROM hrms_survey_import_previews WHERE token=$1",
          [durablePreview.body.token],
        )
      ).rows[0].n,
      1,
    );
    const repeat = await Promise.all([
      call("/import/confirm", { token: durablePreview.body.token }),
      call("/import/confirm", { token: durablePreview.body.token }),
    ]);
    assert.deepEqual(repeat[0].body, repeat[1].body);
    assert.equal(repeat[0].body.imported, 1);
    assert.deepEqual(
      (
        await admin.query(
          "SELECT rows FROM hrms_survey_import_previews WHERE token=$1",
          [durablePreview.body.token],
        )
      ).rows[0].rows,
      [],
    );
    // Confidentiality must hold in the API, including the trend and department table.
    const dashboardFor = async (
      id: number,
      department = true,
      role = "viewer",
    ) => {
      const response = await fetch(
        `${base}/hrms/dashboard?surveyRoundId=${id}${department ? "&departmentId=1" : ""}`,
        { headers: { "x-test-role": role } },
      );
      assert.equal(response.status, 200);
      return response.json();
    };
    const privacyRound = async (
      name: string,
      scores: { npsScore: number | null; esiScore: number | null; sectionAnswers?: Record<string, number> }[],
    ) => {
      const round = (
        await call("/rounds", { name, periodLabel: name, status: "open" })
      ).body;
      for (const score of scores)
        assert.equal(
          (
            await call("/responses", {
              roundId: round.id,
              departmentId: 1,
              ...score,
              sectionAnswers: score.sectionAnswers ?? { esi_role_v1: 4 },
            })
          ).status,
          201,
        );
      return round;
    };
    for (const count of [0, 1, 3, 4]) {
      const round = await privacyRound(
        `Privacy ${count}`,
        Array.from({ length: count }, () => ({ npsScore: 10, esiScore: 4 })),
      );
      for (const role of ["viewer", "hr"]) {
        const donuts = (await call(`/rounds/${round.id}/sections?departmentId=1`, undefined, role)).body;
        assert.equal(donuts.length, 9);
        for (const donut of donuts) {
          const answered = ["enps-advocacy", "esi-role"].includes(donut.id);
          assert.equal(donut.percentage, count >= 4 && answered ? (donut.id === "enps-advocacy" ? 100 : 80) : null);
          assert.equal(donut.respondents, count >= 4 && answered ? 4 : null);
          assert.equal(donut.answers, count >= 4 && answered ? 4 : null);
        }
        const departments = (await call(`/rounds/${round.id}/by-department`, undefined, role)).body;
        assert.ok(departments.every((d: any) => d.responses === (count < 4 ? null : 4) && d.nps === (count < 4 ? null : 100) && d.esi === (count < 4 ? null : 4)));
        const data = await dashboardFor(round.id, true, role);
        const summary = data.satisfaction.latest;
        if (count < 4) {
          for (const key of [
            "nps",
            "esi",
            "responses",
            "promoters",
            "detractors",
          ])
            assert.equal(
              summary[key],
              null,
              `${role}, ${count} responses: ${key} must be withheld`,
            );
          assert.match(summary.suppressedReason, /at least 4 valid responses/);
          assert.ok(
            data.satisfaction.byDepartment.every(
              (d: any) =>
                d.responses === null && d.nps === null && d.esi === null,
            ),
          );
        } else {
          assert.equal(summary.responses, 4);
          assert.equal(summary.nps, 100);
          assert.equal(summary.esi, 4);
          assert.equal(summary.promoters, 4);
          assert.equal(summary.detractors, 0);
          assert.equal(summary.suppressedReason, null);
        }
        const trend = data.satisfaction.trend.find(
          (r: any) => r.period === round.periodLabel,
        );
        assert.equal(trend.nps, count < 4 ? null : 100);
        assert.equal(trend.esi, count < 4 ? null : "4.00");
      }
    }
    const npsSparse = await privacyRound(
      "Sparse NPS",
      Array.from({ length: 4 }, (_, i) => ({
        npsScore: i === 0 ? 10 : null,
        esiScore: 4,
      })),
    );
    const sparseNpsData = await dashboardFor(npsSparse.id);
    for (const role of ["viewer", "hr"]) {
      const departments = (await call(`/rounds/${npsSparse.id}/by-department`, undefined, role)).body;
      assert.equal(departments[0].nps, null);
      assert.equal(departments[0].esi, 4);
      const donuts = (await call(`/rounds/${npsSparse.id}/sections?departmentId=1`, undefined, role)).body;
      assert.equal(donuts.find((s: any) => s.id === "enps-advocacy").respondents, null);
      assert.equal(donuts.find((s: any) => s.id === "esi-role").percentage, 80);
    }
    assert.equal(sparseNpsData.satisfaction.latest.responses, 4);
    assert.equal(sparseNpsData.satisfaction.latest.nps, null);
    assert.equal(sparseNpsData.satisfaction.latest.promoters, null);
    assert.equal(sparseNpsData.satisfaction.latest.detractors, null);
    assert.equal(sparseNpsData.satisfaction.latest.esi, 4);
    assert.equal(sparseNpsData.satisfaction.byDepartment[0].nps, null);
    assert.equal(
      sparseNpsData.satisfaction.trend.find(
        (r: any) => r.period === "Sparse NPS",
      ).nps,
      null,
    );
    const esiSparse = await privacyRound(
      "Sparse ESI",
      Array.from({ length: 4 }, (_, i) => ({
        npsScore: 10,
        esiScore: i === 0 ? 4 : null,
      })),
    );
    const sparseEsiData = await dashboardFor(esiSparse.id);
    for (const role of ["viewer", "hr"]) {
      const departments = (await call(`/rounds/${esiSparse.id}/by-department`, undefined, role)).body;
      assert.equal(departments[0].nps, 100);
      assert.equal(departments[0].esi, null);
    }
    assert.equal(sparseEsiData.satisfaction.latest.nps, 100);
    assert.equal(sparseEsiData.satisfaction.latest.esi, null);
    assert.equal(sparseEsiData.satisfaction.byDepartment[0].esi, null);
    assert.equal(
      sparseEsiData.satisfaction.trend.find(
        (r: any) => r.period === "Sparse ESI",
      ).esi,
      null,
    );
    const historicalOnly = (
      await call("/rounds", {
        name: "Historical aggregate",
        periodLabel: "History only",
        status: "closed",
        recordedNps: 22,
        recordedEsi: "3.50",
        recordedRespondents: 80,
      })
    ).body;
    const sparseSection = await privacyRound("Sparse section answers", Array.from({ length: 4 }, (_, i) => ({
      npsScore: 10, esiScore: 4, sectionAnswers: i === 0 ? { esi_role_v1: 5 } : {},
    })));
    for (const role of ["viewer", "hr"]) {
      const donuts = (await call(`/rounds/${sparseSection.id}/sections?departmentId=1`, undefined, role)).body;
      assert.equal(donuts.find((s: any) => s.id === "enps-advocacy").percentage, 100);
      const sparse = donuts.find((s: any) => s.id === "esi-role");
      assert.equal(sparse.percentage, null);
      assert.equal(sparse.respondents, null);
      assert.equal(sparse.answers, null);
      const summary = (await dashboardFor(sparseSection.id, true, role)).satisfaction.latest;
      assert.equal(summary.nps, 100);
      assert.equal(summary.esi, 4);
    }
    const companyHistory = await dashboardFor(historicalOnly.id, false);
    for (const role of ["viewer", "hr"]) {
      const donuts = (await call(`/rounds/${historicalOnly.id}/sections?departmentId=1`, undefined, role)).body;
      assert.ok(donuts.every((s: any) => s.percentage === null && s.respondents === null && s.answers === null));
    }
    assert.equal(companyHistory.satisfaction.latest.nps, 22);
    assert.equal(companyHistory.satisfaction.latest.esi, 3.5);
    assert.equal(companyHistory.satisfaction.latest.responses, 80);
    const departmentHistory = await dashboardFor(historicalOnly.id);
    for (const key of ["nps", "esi", "responses", "promoters", "detractors"])
      assert.equal(departmentHistory.satisfaction.latest[key], null);
    const historicalTrend = departmentHistory.satisfaction.trend.find(
      (r: any) => r.period === "History only",
    );
    assert.equal(historicalTrend.nps, null);
    assert.equal(historicalTrend.esi, null);
    const { satisfaction: _one, ...unrelatedOne } = await dashboardFor(
      npsSparse.id,
    );
    const { satisfaction: _two, ...unrelatedTwo } = await dashboardFor(
      esiSparse.id,
    );
    assert.deepEqual(
      unrelatedOne,
      unrelatedTwo,
      "Survey selection and confidentiality must not affect other dashboard panels",
    );
    // Failed batch save rolls back every new response, while keeping existing rows byte-identical.
    const responseSnapshot = async () =>
      (
        await admin.query(
          "SELECT to_jsonb(r) AS record FROM hrms_survey_responses r ORDER BY id",
        )
      ).rows;
    await admin.query(
      "INSERT INTO employees(emp_code,full_name) VALUES ('QA-DOOMED','Synthetic race fixture')",
    );
    const atomic = await call("/import/preview", {
      roundId: 2,
      rows: [
        row("atomic-valid"),
        row("atomic-doomed", { employeeCode: "QA-DOOMED" }),
      ],
    });
    assert.equal(atomic.body.valid, 2);
    await admin.query("DELETE FROM employees WHERE emp_code='QA-DOOMED'");
    const beforeFailedSave = await responseSnapshot();
    assert.equal(
      (await call("/import/confirm", { token: atomic.body.token })).status,
      500,
    );
    assert.deepEqual(await responseSnapshot(), beforeFailedSave);
    assert.deepEqual(await fingerprint(), before);
    const populatedBeforeRepeat = await legacySnapshot();
    const stagedBeforeRepeat = (await admin.query("SELECT to_jsonb(p) AS record FROM hrms_survey_import_previews p ORDER BY token")).rows;
    await admin.query(await readFile("lib/db/migrations/20261020_survey_import.sql", "utf8"));
    assert.deepEqual(await legacySnapshot(), populatedBeforeRepeat);
    assert.deepEqual((await admin.query("SELECT to_jsonb(p) AS record FROM hrms_survey_import_previews p ORDER BY token")).rows, stagedBeforeRepeat);
    console.log(
      "PASS: migration preserves populated legacy rows and is idempotent; per-measure department privacy at 0/1/3/4 responses, viewer and HR API redaction, trend/table bypass protection, historical fallback isolation, unchanged unrelated panels and failed-batch rollback.",
    );
    console.log(
      "PASS: append-only migration, HR permissions, preview confidentiality, validation, nine mappings, distinct eNPS, duplicate and retry safety, concurrent imports, closed-round protection, suppression, dashboard updates and historical preservation.",
    );
    if (process.env.SURVEY_IMPORT_BROWSER_QA) {
      await writeFile(
        "tmp/survey-import-qa.json",
        JSON.stringify({ base, roundId: 2 }),
      );
      console.log("Synthetic Developer View QA API ready on 8083");
      await new Promise<void>((resolve) => process.once("SIGINT", resolve));
    }
  } finally {
    if (server)
      await new Promise<void>((resolve) => server.close(() => resolve()));
    await pool?.end();
    await admin.end();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
