/** Bundle with esbuild. Tests the real routes on isolated copies of directory records. */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { writeFile } from "node:fs/promises";
const apiRequire = createRequire(process.cwd() + "/artifacts/api-server/package.json");
const dbRequire = createRequire(process.cwd() + "/lib/db/package.json");
const express = apiRequire("express");
const { Client } = dbRequire("pg");
async function main() {
  const originalUrl = process.env.APP_DATABASE_URL || process.env.DATABASE_URL;
  if (!originalUrl) throw Error("A workspace database is required");
  const admin = new Client({ connectionString: originalUrl });
  await admin.connect();
  const schema = `edp_test_${process.pid}`;
  const fingerprint = async () => (await admin.query(`SELECT md5(string_agg(row_to_json(e)::text, '' ORDER BY id)) AS hash FROM public.employees e`)).rows[0].hash;
  const before = await fingerprint();
  let pool: any;
  let server: any;
  try {
    await admin.query(`CREATE SCHEMA ${schema}`);
    for (const table of ["employees", "hrms_departments", "hrms_grades", "hrms_sub_departments"]) {
      await admin.query(`CREATE TABLE ${schema}.${table} (LIKE public.${table} INCLUDING ALL)`);
      await admin.query(`INSERT INTO ${schema}.${table} SELECT * FROM public.${table}`);
    }
    const url = new URL(originalUrl);
    url.searchParams.set("options", `-c search_path=${schema},public`);
    process.env.APP_DATABASE_URL = url.toString();
    const dbModule = await import("../lib/db/src/index");
    pool = dbModule.pool;
    const { default: router } = await import("../artifacts/api-server/src/routes/employees");
    const app = express();
    app.use(express.json());
    app.use((req: any, _res: any, next: any) => {
      const role = req.headers["x-test-role"];
      if (role !== "anonymous") req.user = {
        role: role === "hr" ? "hr_super_admin" : "user",
        moduleAccess: role === "denied" ? [] : ["hrms"],
        moduleViewOnly: role === "viewer" ? ["hrms"] : [],
      };
      next();
    });
    app.use(router);
    app.use((err: any, _req: any, res: any, _next: any) => res.status(500).json({ error: err.message }));
    server = await new Promise<any>((resolve) => {
      const s = app.listen(process.env.EDP_BROWSER_QA === "1" ? 8081 : 0, "127.0.0.1", () => resolve(s));
    });
    const base = `http://127.0.0.1:${server.address().port}/hrms/employees`;
    async function call(path = "", method = "GET", body?: any, role = "hr") {
      const r = await fetch(base + path, { method, headers: { "content-type": "application/json", "x-test-role": role },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: r.status, body: await r.json() };
    }
    const initial = await call();
    assert.equal(initial.status, 200);
    const actual = (await admin.query(`SELECT * FROM public.employees WHERE exit_date IS NULL ORDER BY emp_code`)).rows;
    assert.equal(initial.body.length, actual.length);
    for (const employee of initial.body) {
      const source = actual.find((e: any) => e.id === employee.id);
      assert.ok(source);
      const eligible = source.probation_months > 0 && source.employment_type === "FTE" && !source.edp_completed_date;
      assert.equal(employee.probationStatus === "On Probation", eligible);
    }
    const historical = (await call("?includeExited=true")).body;
    const auditRecords = (await admin.query(`SELECT id, to_char(join_date + 90, 'YYYY-MM-DD') AS deadline FROM public.employees`)).rows;
    assert.equal(historical.length, auditRecords.length);
    for (const source of auditRecords) {
      const employee = historical.find((e: any) => e.id === source.id);
      assert.equal(employee.edpDeadline, source.deadline);
    }
    console.log(`Reconciled audit dates for all ${auditRecords.length} existing and historical employee records against PostgreSQL join_date + 90.`);
    console.log(`Verified ${actual.length} actual active directory records; ${initial.body.filter((e: any) => e.edpReminder).length} live reminders.`);
    const candidates = actual.filter((e: any) => e.employment_type === "FTE" && e.probation_months == null && !e.edp_completed_date).slice(0, 9);
    assert.equal(candidates.length, 9, "Need nine unclassified source records for isolated scenarios");
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kuala_Lumpur", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    const shift = (days: number) => { const d = new Date(`${today}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
    async function setup(index: number, elapsed: number, months: number | null = 3, completed: string | null = null) {
      await admin.query(`UPDATE ${schema}.employees SET probation_months=$1,join_date=$2,edp_completed_date=$3 WHERE id=$4`, [months, shift(-elapsed), completed, candidates[index].id]);
    }
    // Review and classify an unknown employee through the actual HR-only API.
    assert.equal((await call(`/${candidates[0].id}/edp`, "PATCH", { classification: "pending" })).status, 200);
    const historicalConfirmation = await call(`/${candidates[1].id}/edp`, "PATCH", { classification: "confirmed", edpCompletedDate: today });
    assert.equal(historicalConfirmation.status, 200);
    assert.equal(historicalConfirmation.body.probationMonths, null);
    assert.equal(historicalConfirmation.body.probationStatus, "Confirmed");
    assert.equal(historicalConfirmation.body.edpReminder, false);
    await setup(0, 70);
    let rows = (await call()).body;
    assert.deepEqual(rows.filter((e: any) => e.edpReminder).map((e: any) => e.id), [candidates[0].id]);
    assert.equal(rows.find((e: any) => e.id === candidates[0].id).edpDaysRemaining, 20);
    for (const role of ["anonymous", "denied", "user", "viewer"]) {
      assert.equal((await call(`/${candidates[0].id}/edp`, "PATCH", { edpCompletedDate: today }, role)).status, role === "anonymous" ? 401 : 403);
    }
    const resolved = await call(`/${candidates[0].id}/edp`, "PATCH", { classification: "confirmed", edpCompletedDate: today });
    assert.equal(resolved.status, 200);
    assert.equal(resolved.body.edpReminder, false);
    assert.equal(resolved.body.probationStatus, "Confirmed");
    assert.equal((await call()).body.filter((e: any) => e.edpReminder).length, 0);
    await setup(0, 70);
    await setup(1, 100);
    await setup(2, 60, 6);
    await setup(3, 59);
    await setup(4, 90);
    await setup(5, 80, 3, today);
    await setup(6, 80, 0);
    await setup(7, 80, null);
    await setup(8, 75);
    const ics = actual.find((e: any) => e.employment_type === "ICS");
    if (ics) {
      await admin.query(`UPDATE ${schema}.employees SET probation_months=3,join_date=$1 WHERE id=$2`, [shift(-80), ics.id]);
      assert.equal((await call(`/${ics.id}/edp`, "PATCH", { classification: "pending" })).status, 400);
    }
    const intern = actual.find((e: any) => e.employment_type === "Intern");
    if (intern) await admin.query(`UPDATE ${schema}.employees SET probation_months=3,join_date=$1 WHERE id=$2`, [shift(-80), intern.id]);
    // Historical dates remain visible without generating reminders.
    await setup(8, 5000);
    rows = (await call()).body;
    for (const e of rows.filter((e: any) => e.employmentType !== "FTE")) {
      assert.equal(e.probationStatus, "Not Applicable");
      assert.equal(e.edpReminder, false);
    }
    const due = rows.filter((e: any) => e.edpReminder);
    assert.deepEqual(due.map((e: any) => e.id).sort((a: number,b: number) => a-b), [0,2,4].map(i=>candidates[i].id).sort((a,b)=>a-b));
    for (const [index, remaining] of [[0,20],[1,-10],[2,30],[3,31],[4,0]]) {
      const employee = rows.find((e: any) => e.id === candidates[index].id);
      assert.equal(employee.edpDaysRemaining, remaining);
      assert.equal(employee.edpDeadline, shift(remaining));
      assert.equal(employee.edpReminderStartDate, shift(remaining-30));
    }
    assert.equal((await call(`/${candidates[7].id}/edp`, "PATCH", { classification: "not_applicable" })).status, 400);
    const exempted = await call(`/${candidates[7].id}/edp`, "PATCH", { classification: "not_applicable", notApplicableApproved: true });
    assert.equal(exempted.status, 200);
    assert.equal(exempted.body.probationStatus, "Not Applicable");
    assert.equal(exempted.body.edpReminder, false);
    // Existing confirmed FTEs need no artificial probation period or join cutoff.
    const confirmed = await call(`/${candidates[6].id}/edp`, "PATCH", { classification: "confirmed", edpCompletedDate: today });
    assert.equal(confirmed.status, 200);
    assert.equal(confirmed.body.probationStatus, "Confirmed");
    assert.equal(confirmed.body.edpReminder, false);
    assert.equal((await call(`/${candidates[0].id}/edp`, "PATCH", { edpCompletedDate: shift(1) })).status, 400);
    assert.equal((await call(`/${candidates[0].id}/edp`, "PATCH", { edpCompletedDate: shift(-71) })).status, 400);
    const missing = actual.find((e: any) => !candidates.some(c => c.id === e.id) && e.employment_type === "FTE");
    assert.ok(missing);
    await admin.query(`UPDATE ${schema}.employees SET join_date=NULL WHERE id=$1`, [missing.id]);
    const exited = (await admin.query(`SELECT id FROM ${schema}.employees WHERE exit_date IS NOT NULL LIMIT 1`)).rows[0];
    if (exited) {
      await admin.query(`UPDATE ${schema}.employees SET join_date=$1, probation_months=3 WHERE id=$2`, [shift(-80), exited.id]);
      const historicalRow = (await call("?includeExited=true")).body.find((e: any) => e.id === exited.id);
      assert.equal(historicalRow.edpDeadline, shift(10));
      assert.equal(historicalRow.edpReminder, false);
    }
    rows = (await call()).body;
    assert.equal(rows.find((e: any) => e.id === missing.id).edpDeadline, null);
    assert.equal(rows.find((e: any) => e.id === missing.id).edpReminder, false);
    assert.equal(rows.find((e: any) => e.id === candidates[1].id).edpReminder, false);
    assert.equal(rows.find((e: any) => e.id === candidates[8].id).edpReminder, false);
    assert.equal(await fingerprint(), before, "Original directory records must remain unchanged");
    console.log("PASS: single/multiple reminders, inclusive 0–30 day reminders, historical dates, missing dates, type/status exclusions, HR-only resolution, view-only protection and source-record integrity.");
    if (process.env.EDP_BROWSER_QA === "1") {
      await writeFile("tmp/edp-qa-expectations.json", JSON.stringify({ employees: rows, due, singleId: candidates[0].id, unknownId: candidates[3].id, unknownName: candidates[3].full_name, originalActiveCount: actual.length }));
      console.log("Isolated copy ready on 8081 for browser QA. Send a newline to clean up.");
      await new Promise<void>(resolve => { process.stdin.resume(); process.stdin.once("data", () => { process.stdin.pause(); resolve(); }); });
    }
  } finally {
    if (server) await new Promise<void>(resolve => server.close(() => resolve()));
    if (pool) await pool.end();
    const after = await fingerprint();
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin.end();
    assert.equal(after, before, "Original directory records must remain unchanged after browser QA");
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
