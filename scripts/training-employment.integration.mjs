/** Dedicated disposable local PostgreSQL only. Never reads configured application DB URLs.
 * Start a local QA cluster on 127.0.0.1:25543; optionally TRAINING_PRICE_BROWSER=1.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs/promises";
import { spawn } from "node:child_process";
const root = process.cwd(),
  req = createRequire(root + "/artifacts/api-server/package.json"),
  dbReq = createRequire(root + "/lib/db/package.json");
const pool = new (dbReq("pg").Pool)({
  connectionString: "postgresql://runner@127.0.0.1:25543/postgres",
  max: 1,
});
const schema = `training_employment_qa_${Date.now()}`;
let server;
try {
  await pool.query(`CREATE SCHEMA ${schema}`);
  pool.options.options = `-c search_path=${schema}`;
  await pool.query(`SET search_path TO ${schema}`);
  // Synthetic fixtures, no copying of production/preview records.
  await pool.query(`
CREATE TABLE employees(id serial primary key,emp_code text,full_name text,department_id integer,position text,exit_date date,join_date date,employment_type text,grade_id integer);
CREATE TABLE hrms_departments(id serial primary key,name text);
CREATE TABLE hrms_training_targets(id serial primary key,department_id integer,year integer,target_hours integer);
CREATE TABLE hrms_courses(id serial primary key,code text,name text,short_name text,category text,hours integer,required_department_ids jsonb,hse_certificate_key text,validity_months integer,active integer default 1,created_at timestamp default now(),updated_at timestamp default now());
CREATE TABLE hrms_training_sessions(id serial primary key,course_id integer,title text,session_date date,status text,trainer text,hours numeric(8,2),cost numeric,budget numeric,department_scope text,notes text,created_at timestamp default now(),updated_at timestamp default now());
CREATE TABLE hrms_training_records(id serial primary key,employee_id integer,course_id integer,session_id integer,status text,completed_date date,expiry_date date,hours numeric(8,2),remark text,training_name text,certificate_required boolean,certificate_received boolean default false,created_at timestamp default now(),updated_at timestamp default now());
CREATE TABLE hrms_training_documents(record_id integer primary key,file_name text,mime_type text,size integer,data text,updated_at timestamp default now());
CREATE TABLE employee_employment_history(id serial primary key,employee_id integer,employment_type text,emp_code text,department_id integer,sub_department_id integer,grade_id integer,position text,start_date date,end_date date,change_reason text,remark text,created_at timestamp default now(),updated_at timestamp default now());
CREATE TABLE hrms_training_budgets(id serial primary key,department_id integer,year integer,amount numeric,updated_at timestamp default now());
CREATE TABLE hrms_training_cost_allocations(id serial primary key,session_id integer,department_id integer,amount numeric,updated_at timestamp default now());
INSERT INTO hrms_departments VALUES(10,'Operation'),(20,'Finance');
INSERT INTO employees VALUES(1,'QA-01','Price Test Employee',10,'Engineer',null,'2023-01-01','FTE',1),(2,'QA-02','Departed Employee',20,'Analyst','2026-08-01','2023-01-01','ICS',2),(3,'QA-03','Unverified Employee',20,'Analyst',null,'2023-01-01','FTE',1);
INSERT INTO employee_employment_history(employee_id,employment_type,department_id,grade_id,start_date,end_date) VALUES(1,'FTE',20,1,'2023-01-01','2025-12-31'),(1,'FTE',10,1,'2026-01-01',null),(2,'ICS',20,2,'2023-01-01','2026-08-01');
INSERT INTO hrms_training_targets VALUES(1,10,2026,40),(2,20,2026,40);
INSERT INTO hrms_training_budgets(department_id,year,amount) VALUES(10,2026,5000),(20,2026,5000),(20,2025,5000);
INSERT INTO hrms_courses(id,code,name,hours,validity_months) VALUES(1,'QA','QA Course',2,12);
INSERT INTO hrms_training_sessions(id,course_id,title,session_date,status,hours,cost) VALUES(1,1,'Existing Session','2026-01-10','completed',2,100);
INSERT INTO hrms_training_cost_allocations(session_id,department_id,amount) VALUES(1,10,60),(1,20,40);
INSERT INTO hrms_training_records(employee_id,course_id,session_id,status,completed_date,hours,training_name,certificate_required,certificate_received) VALUES(1,1,1,'completed','2026-01-10',2,'Existing Session',true,true),(1,null,null,'completed','2026-01-11',3,'Legacy Unpriced',true,true);
INSERT INTO hrms_training_documents VALUES(2,'existing.pdf','application/pdf',8,'JVBERi1RQQ==',now());
`);
  await pool.query("ALTER TABLE employees ADD COLUMN exit_type text");
  globalThis.__trainingPriceQaPool = pool;
  const built = await req("esbuild").build({
    stdin: {
      contents: `export {default as directory} from '${root}/artifacts/api-server/src/routes/hrmsTrainingDirectory';export {default as analytics} from '${root}/artifacts/api-server/src/routes/hrmsTrainingAnalytics';`,
      resolveDir: root,
      loader: "ts",
    },
    bundle: true,
    platform: "node",
    format: "cjs",
    write: false,
    plugins: [
      {
        name: "local-qa-db",
        setup(b) {
          b.onResolve({ filter: /^@workspace\/db$/ }, () => ({
            path: "qa-db",
            namespace: "qa",
          }));
          b.onLoad({ filter: /.*/, namespace: "qa" }, () => ({
            contents: `export * from '${root}/lib/db/src/schema/index.ts';import {drizzle} from '${req.resolve("drizzle-orm/node-postgres")}';export const db=drizzle(globalThis.__trainingPriceQaPool);export const getUserBySessionToken=()=>{throw Error("Auth DB forbidden in QA")};`,
            loader: "ts",
            resolveDir: root,
          }));
        },
      },
    ],
  });
  const mod = { exports: {} };
  new Function("require", "module", "exports", built.outputFiles[0].text)(
    req,
    mod,
    mod.exports,
  );
  const app = req("express")();
  app.use(req("express").json());
  app.use((r, _s, n) => {
    r.user = {
      role: "user",
      moduleAccess: ["hrms"],
      moduleViewOnly: r.headers["x-qa-role"] === "viewer" ? ["hrms"] : [],
    };
    n();
  });
  app.use(mod.exports.directory, mod.exports.analytics);
  app.use((e, _r, s, _n) => s.status(500).json({ error: e.message }));
  server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  async function call(path, method = "GET", body, role = "editor") {
    const r = await fetch(base + path, {
      method,
      headers: { "content-type": "application/json", "x-qa-role": role },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: r.status, body: r.status === 204 ? null : await r.json() };
  }
  await pool.query(`
INSERT INTO hrms_training_records(employee_id,course_id,session_id,status,completed_date,hours,training_name,certificate_required,certificate_received) VALUES
(2,null,null,'completed','2024-04-01',2,'Historical 2024',true,true),
(2,null,null,'completed','2025-04-01',3,'Historical 2025',true,true),
(2,1,1,'completed','2026-01-10',2,'Existing Session',true,true),
(2,null,null,'completed','2026-08-01',7,'Resignation Day',true,true),
(2,null,null,'completed','2026-08-02',99,'After Resignation',true,false);
INSERT INTO hrms_training_documents SELECT id,'resigned-certificate.pdf','application/pdf',8,'JVBERi1RQQ==',now() FROM hrms_training_records WHERE training_name='Historical 2025';
`);
  const snapshot = async () => ({
    employees: (await pool.query("SELECT * FROM employees ORDER BY id")).rows,
    records: (
      await pool.query("SELECT * FROM hrms_training_records ORDER BY id")
    ).rows,
    documents: (
      await pool.query(
        "SELECT * FROM hrms_training_documents ORDER BY record_id",
      )
    ).rows,
    periods: (
      await pool.query("SELECT * FROM employee_employment_history ORDER BY id")
    ).rows,
    sessions: (
      await pool.query("SELECT * FROM hrms_training_sessions ORDER BY id")
    ).rows,
    allocations: (
      await pool.query(
        "SELECT * FROM hrms_training_cost_allocations ORDER BY id",
      )
    ).rows,
  });
  const original = await snapshot();
  const directory = "/hrms/training/directory";
  let d = (await call(directory + "?year=2026")).body;
  assert.equal(d.priceStorageReady, false);
  assert.equal(d.employees.length, 3);
  assert.equal(new Set(d.employees.map((e) => e.id)).size, 3);
  const resigned = d.employees.find((e) => e.id === 2);
  assert.equal(resigned.employmentStatus, "Resigned");
  assert.equal(resigned.effectiveExitDate, "2026-08-01");
  assert.equal(resigned.completedHours, 9);
  assert.equal(resigned.requiredHours, null);
  assert.equal(resigned.progress, null);
  assert.equal(resigned.certificateStatus, "Yes");
  assert.equal(resigned.history.length, 5);
  assert.equal(
    resigned.history.find((r) => r.trainingName === "After Resignation")
      .outsideEmployment,
    true,
  );
  assert.equal(
    resigned.history.find((r) => r.trainingName === "Historical 2025")
      .historicalDepartmentName,
    "Finance",
  );
  const doc = resigned.history.find(
    (r) => r.trainingName === "Historical 2025",
  );
  assert.equal(doc.fileName, "resigned-certificate.pdf");
  const download = await fetch(
    base + directory + `/records/${doc.id}/document`,
    { headers: { "x-qa-role": "viewer" } },
  );
  assert.equal(download.status, 200);
  assert.equal(
    Buffer.from(await download.arrayBuffer()).toString("base64"),
    "JVBERi1RQQ==",
  );
  for (const [year, hours] of [
    [2024, 2],
    [2025, 3],
  ]) {
    const x = (await call(directory + `?year=${year}`)).body.employees.find(
      (e) => e.id === 2,
    );
    assert.equal(x.employmentStatus, "Active");
    assert.equal(x.completedHours, hours);
  }
  for (const year of [2024, 2025, 2026, 2027]) {
    const r = await call("/hrms/dashboard/training?year=" + year);
    assert.equal(r.status, 200, JSON.stringify(r.body));
  }
  const a = (await call("/hrms/dashboard/training?year=2026")).body;
  assert.equal(a.summary.eligibleEmployees, 2);
  assert.equal(a.summary.resignedTrainingHours, 9);
  assert.equal(a.summary.resignedTrainingEmployees, 1);
  assert.equal(a.summary.activeTrainingHours, 5);
  assert.equal(a.summary.totalRecordedSpend, 100);
  assert.equal(
    a.departments.find((x) => x.departmentId === 20).resignedTrainingHours,
    9,
  );
  assert.equal(a.departments.find((x) => x.departmentId === 20).spent, 40);
  const only = (
    await call(
      "/hrms/dashboard/training?year=2026&employmentStatus=Resigned&departmentId=20",
    )
  ).body;
  assert.equal(only.summary.activeTrainingHours, 0);
  assert.equal(only.summary.resignedTrainingHours, 9);
  assert.equal(only.summary.eligibleEmployees, 1);
  assert.equal(only.summary.totalRecordedSpend, 100);
  const viewer = (
    await call(directory + "?year=2026", "GET", undefined, "viewer")
  ).body;
  assert.equal(viewer.canEdit, false);
  assert.equal(viewer.employees.find((e) => e.id === 2).history.length, 5);
  assert.equal(
    (await call(directory + "/records", "POST", { employeeId: 2 }, "viewer"))
      .status,
    403,
  );
  if (process.env.TRAINING_EMPLOYMENT_BROWSER === "1")
    await new Promise((resolve, reject) => {
      const p = spawn(
        process.execPath,
        ["scripts/training-employment.browser.mjs"],
        {
          stdio: "inherit",
          env: { ...process.env, TRAINING_EMPLOYMENT_QA_API: base },
        },
      );
      p.on("exit", (c) =>
        c === 0 ? resolve() : reject(Error(`Browser failed ${c}`)),
      );
    });
  assert.deepEqual(await snapshot(), original);
  console.log(
    "PASS: actual training routes in disposable local PostgreSQL: status/history for 2024–2027, resignation-day included/post-exit excluded, unique IDs, resigned certificate download, department attribution, active KPI isolation, shared-session costs once, status/department filters, view-only permissions; all employee/period/training/document/session/allocation rows unchanged. No application DB changes or migrations.",
  );
} finally {
  if (server) await new Promise((r) => server.close(r));
  await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
  await pool.end();
}
