/** Run only against a fresh localhost database with an empty HRMS schema. */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { readSurveyExcel } from "../artifacts/data-app/src/lib/survey-excel";
const req = createRequire(process.cwd() + "/artifacts/api-server/package.json");
const { Client } = createRequire(process.cwd() + "/lib/db/package.json")("pg");
const express = req("express");
async function main() {
  const url = process.env.SATISFACTION_TEST_DATABASE_URL;
  assert(url && ["localhost", "127.0.0.1"].includes(new URL(url).hostname));
  process.env.APP_DATABASE_URL = url;
  const client = new Client({ connectionString: url });
  await client.connect();
  let server: any;
  let pool: any;
  try {
    assert.equal(
      (await client.query("SELECT count(*)::int n FROM hrms_survey_rounds"))
        .rows[0].n,
      0,
    );
    await client.query(
      "INSERT INTO hrms_departments(name) VALUES('QA'),('Small QA')",
    );
    await client.query(
      "INSERT INTO employees(emp_code,full_name,department_id) VALUES('QA1','Synthetic QA',1)",
    );
    await client.query(
      "INSERT INTO hrms_survey_rounds(name,period_label,status,recorded_nps,recorded_esi,recorded_respondents) VALUES ('Preserved history','History','closed',-22,3.5,100),('Reference eNPS','eNPS QA','open',NULL,NULL,NULL),('Reference ESI','ESI QA','open',NULL,NULL,NULL),('Department QA','Dept QA','open',NULL,NULL,NULL),('Concurrency QA','Concurrent','open',NULL,NULL,NULL)",
    );
    await client.query(
      "INSERT INTO hrms_survey_responses(round_id,employee_id,nps_score,esi_score,comment) VALUES(1,1,2,3,'PRIVATE LEGACY FEEDBACK')",
    );
    const history = async () =>
      (
        await client.query(
          "SELECT to_jsonb(r) r FROM hrms_survey_responses r WHERE round_id=1",
        )
      ).rows;
    const before = await history();
    const { pool: p } = await import("../lib/db/src/index");
    pool = p;
    const { default: survey } =
      await import("../artifacts/api-server/src/routes/hrmsSurvey");
    const { default: dashboard } =
      await import("../artifacts/api-server/src/routes/hrmsDashboard");
    const app = express();
    app.use(express.json({ limit: "1mb" }));
    const user = (role: string) => ({
      id: 1,
      firstName: "Synthetic",
      lastName: "QA",
      status: "approved",
      role: role === "viewer" ? "user" : "hr_super_admin",
      moduleAccess: ["hrms"],
      moduleViewOnly: role === "viewer" ? ["hrms"] : [],
    });
    app.use((r: any, _s: any, n: any) => {
      r.user = user(r.headers["x-test-role"] || "hr");
      n();
    });
    app.get("/api/auth/me", (r: any, s: any) => s.json({ user: r.user }));
    app.get("/api/auth/sso/config", (_r: any, s: any) =>
      s.json({ enabled: false, devLogin: false }),
    );
    app.get("/api/hrms/departments", async (_r: any, s: any) =>
      s.json((await client.query("SELECT * FROM hrms_departments")).rows),
    );
    app.get("/api/hrms/grades", (_r: any, s: any) => s.json([]));
    app.use("/api", survey);
    app.use("/api", dashboard);
    server = app.listen(8086, "127.0.0.1");
    await new Promise<void>((r) => server.once("listening", r));
    async function call(path: string, body?: any, role = "hr") {
      const r = await fetch("http://127.0.0.1:8086/api" + path, {
        method: body === undefined ? "GET" : "POST",
        headers: { "content-type": "application/json", "x-test-role": role },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: r.status, data: await r.json() };
    }
    const read = (n: string) => {
      const b = readFileSync("employee-satisfaction-data/" + n);
      return readSurveyExcel(
        b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength),
      );
    };
    const rows = read(
      "2025 LENOG Employee Net Promoter Score (eNPS) Survey Response.xlsx",
    );
    let p1 = await call("/hrms/survey/import/preview", { roundId: 2, rows });
    assert.equal(p1.status, 200);
    assert.equal(p1.data.valid, 18);
    const output = JSON.stringify(p1.data);
    assert(!output.includes(rows[0].comment));
    assert(!output.includes("employeeId"));
    assert(!output.includes("sectionAnswers"));
    let c = await call("/hrms/survey/import/confirm", { token: p1.data.token });
    assert.equal(c.data.imported, 18);
    assert.equal(
      (await call("/hrms/survey/import/confirm", { token: p1.data.token })).data
        .imported,
      18,
    );
    const org = read("LENOG_eNPS_Organized_Import_Data.xlsx");
    const repeat = await call("/hrms/survey/import/preview", {
      roundId: 2,
      rows: org,
    });
    assert.equal(repeat.data.duplicates, 18);
    assert.equal(repeat.data.valid, 0);
    const stored = (
      await client.query(
        "SELECT * FROM hrms_survey_responses WHERE round_id=2 ORDER BY id",
      )
    ).rows;
    assert(
      stored.every(
        (r: any) => r.employee_id === null && r.department_id === null,
      ),
    );
    assert.deepEqual(
      stored.map((r: any) => r.comment),
      rows.map((r) => r.comment),
    );
    const expected = Math.round(
      ((rows.filter((r) => Number(r.npsScore) >= 9).length -
        rows.filter((r) => Number(r.npsScore) <= 6).length) /
        18) *
        100,
    );
    const dash = await call("/hrms/dashboard?surveyRoundId=2");
    assert.equal(dash.status, 200);
    assert.equal(dash.data.satisfaction.latest.nps, expected);
    assert.equal(dash.data.satisfaction.latest.responses, 18);
    assert.equal(
      dash.data.satisfaction.latest.passives,
      rows.filter((r) => Number(r.npsScore) >= 7 && Number(r.npsScore) <= 8)
        .length,
    );
    const e = read(
      "2025 Employee Satisfaction Index (ESI) Survey Response.xlsx",
    );
    const ep = await call("/hrms/survey/import/preview", {
      roundId: 3,
      rows: e,
    });
    assert.equal(ep.data.valid, 18);
    assert.equal(
      (await call("/hrms/survey/import/confirm", { token: ep.data.token })).data
        .imported,
      18,
    );
    const ed = await call("/hrms/dashboard?surveyRoundId=3");
    assert.equal(ed.status, 200);
    assert.equal(ed.data.satisfaction.latest.nps, null);
    const expectedESI = Number(
      (e.reduce((n, r) => n + Number(r.esiScore), 0) / 18).toFixed(2),
    );
    assert.equal(ed.data.satisfaction.latest.esi, expectedESI);
    assert.equal(ed.data.satisfaction.latest.esiPercentage, 84.7);
    const base = {
      row: 2,
      responseId: "anon-qa-0001",
      department: "QA",
      npsScore: 10,
      esiScore: null,
      sectionAnswers: { enps_q11: 5 },
      comment: "PRIVATE QA FEEDBACK",
    };
    for (const count of [0, 1, 3, 4]) {
      if (count) {
        const add = count === 1 ? 1 : count === 3 ? 2 : 1;
        const current = (
          await client.query(
            "SELECT count(*)::int n FROM hrms_survey_responses WHERE round_id=4",
          )
        ).rows[0].n;
        const p = await call("/hrms/survey/import/preview", {
          roundId: 4,
          rows: Array.from({ length: add }, (_, i) => ({
            ...base,
            responseId: "suppress-" + (current + i),
            row: i + 2,
          })),
        });
        assert.equal(p.data.valid, add);
        await call("/hrms/survey/import/confirm", { token: p.data.token });
      }
      const s = await call(
        "/hrms/survey/rounds/4/sections?departmentId=1",
        undefined,
        "viewer",
      );
      const advocacy = s.data.find((s: any) => s.id === "enps-advocacy");
      assert.equal(advocacy.percentage, count === 4 ? 100 : null);
      if (count < 4) {
        assert.equal(advocacy.answers, null);
        assert.equal(advocacy.respondents, null);
      }
      const d = await call(
        "/hrms/dashboard?surveyRoundId=4&departmentId=1",
        undefined,
        "viewer",
      );
      assert.equal(d.data.satisfaction.latest.nps, count === 4 ? 100 : null);
      assert.equal(d.data.satisfaction.latest.esi, null);
      if (count < 4) assert.equal(d.data.satisfaction.latest.promoters, null);
    }
    assert.equal(
      (
        await call(
          "/hrms/survey/import/preview",
          { roundId: 4, rows: [base] },
          "viewer",
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await call(
          "/hrms/survey/responses",
          {
            roundId: 4,
            departmentId: 1,
            responseId: "manual-token-0001",
            npsScore: 5,
          },
          "viewer",
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await call("/hrms/survey/responses", {
          roundId: 4,
          employeeId: 1,
          npsScore: 5,
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await call("/hrms/survey/responses", {
          roundId: 4,
          departmentId: 1,
          responseId: "manual-token-0001",
          npsScore: 5,
        })
      ).status,
      201,
    );
    assert.equal(
      (
        await call("/hrms/survey/responses", {
          roundId: 4,
          departmentId: 1,
          responseId: "manual-token-0001",
          npsScore: 5,
        })
      ).status,
      409,
    );
    assert.equal((await call("/hrms/survey/rounds/1/comments")).status, 403);
    assert.deepEqual(
      (await call("/hrms/survey/rounds/4/outstanding")).data,
      [],
    );
    const invalid = await call("/hrms/survey/import/preview", {
      roundId: 4,
      rows: [
        { ...base, npsScore: 11 },
        { ...base, department: "No such department" },
        { ...base, sectionAnswers: { enps_q11: 2 } },
      ],
    });
    assert.equal(invalid.data.invalid, 3);
    const a = await call("/hrms/survey/import/preview", {
      roundId: 5,
      rows: [base],
    });
    const b = await call("/hrms/survey/import/preview", {
      roundId: 5,
      rows: [base],
    });
    const both = await Promise.all([
      call("/hrms/survey/import/confirm", { token: a.data.token }),
      call("/hrms/survey/import/confirm", { token: b.data.token }),
    ]);
    assert.equal(
      both.reduce((n, r) => n + r.data.imported, 0),
      1,
    );
    assert.equal(
      (await call("/hrms/survey/import/preview", { roundId: 1, rows: [base] }))
        .status,
      400,
    );
    const zeroEsi = await call("/hrms/survey/import/preview", {
      roundId: 4,
      rows: [
        {
          ...base,
          responseId: "zero-esi-token",
          department: "Small QA",
          npsScore: null,
          sectionAnswers: { esi_a01: 1 },
        },
      ],
    });
    assert.equal(zeroEsi.data.esiPercentage, 0);
    assert.equal(zeroEsi.data.esi, 0);
    await call("/hrms/survey/import/confirm", { token: zeroEsi.data.token });
    const hiddenZero = await call(
      "/hrms/dashboard?surveyRoundId=4&departmentId=2",
    );
    assert.equal(hiddenZero.data.satisfaction.latest.esiPercentage, null);
    // The same anonymous population may answer both instruments. Do not sum into employees.
    const mixed = await call("/hrms/survey/import/preview", {
      roundId: 2,
      rows: e,
    });
    assert.equal(mixed.data.valid, 18);
    await call("/hrms/survey/import/confirm", { token: mixed.data.token });
    const combined = (await call("/hrms/dashboard?surveyRoundId=2")).data
      .satisfaction.latest;
    assert.equal(combined.responses, 36);
    assert.equal(combined.enpsResponses, 18);
    assert.equal(combined.esiResponses, 18);
    assert.equal(combined.uniqueRespondents, null);
    assert.equal(combined.responseRate, null);
    assert.equal(combined.eligibleWorkforce, null);
    const sidebar = (await call("/hrms/survey/rounds")).data.find(
      (r: any) => r.id === 2,
    );
    assert.equal(sidebar.responseRate, combined.responseRate);
    assert.equal(sidebar.esiPercentage, combined.esiPercentage);
    assert.equal(sidebar.uniqueRespondents, null);
    const coverage = (await call("/hrms/survey/rounds/2/sections")).data;
    assert.equal(coverage.filter((r: any) => r.percentage !== null).length, 9);
    assert.equal(
      coverage.find((r: any) => r.id === "enps-advocacy").percentage,
      91.1,
    );
    const missing = (await call("/hrms/survey/rounds/1/sections")).data;
    assert(
      missing.every(
        (r: any) =>
          r.percentage === null && r.dataStatus === "missing-questions",
      ),
    );
    // Validate distribution against deliberately invalid pre-validation legacy ratings.
    await client.query(
      "INSERT INTO hrms_survey_responses(round_id,nps_score) VALUES(5,-1),(5,11)",
    );
    const validated = (await call("/hrms/dashboard?surveyRoundId=5")).data
      .satisfaction.latest;
    assert.equal(validated.enpsResponses, 1);
    assert.equal(validated.promoters, 1);
    assert.equal(validated.passives, 0);
    assert.equal(validated.detractors, 0);
    // Both department interfaces use the same percentage, including legacy fallback.
    const deptSidebar = (await call("/hrms/survey/rounds/4/by-department"))
      .data;
    const deptDashboard = (await call("/hrms/dashboard?surveyRoundId=4")).data
      .satisfaction.byDepartment;
    assert.deepEqual(
      deptSidebar.map((r: any) => [r.department, r.esiPercentage]),
      deptDashboard.map((r: any) => [r.department, r.esiPercentage]),
    );
    assert.deepEqual(await history(), before);
    console.log(
      `PASS: API originals eNPS=18, ESI=18; cross-format duplicates=18; eNPS=${expected}; ESI index=${expectedESI}; feedback preserved; identities absent; sparse suppression 0/1/3/4; permissions; manual token retries; invalid rows; concurrent duplicates; historical preservation.`,
    );
    if (process.env.KEEP_SATISFACTION_QA === "1") {
      console.log("Isolated browser QA API ready on 8086");
      await new Promise(() => {});
    }
  } finally {
    if (server) await new Promise<void>((r) => server.close(() => r()));
    if (pool) await pool.end();
    await client.end();
  }
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
