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
const schema = `training_prices_qa_${Date.now()}`;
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
  const directory = "/hrms/training/directory",
    records = directory + "/records",
    report = "/hrms/dashboard/training?year=2026";
  const input = {
    employeeId: 1,
    courseId: null,
    trainingName: "Price API Test",
    completedDate: "2026-02-01",
    hours: 2.75,
    certificateRequired: false,
    certificateReceived: false,
  };
  const original = (
    await pool.query(
      "SELECT * FROM hrms_training_records WHERE id IN (1,2) ORDER BY id",
    )
  ).rows;
  const documents = (await pool.query("SELECT * FROM hrms_training_documents"))
    .rows;
  assert.equal((await call(directory)).body.priceStorageReady, false);
  assert.equal((await call(report)).body.summary.totalRecordedSpend, 100);
  const blocked = await call(records, "POST", {
    ...input,
    trainingPrice: "250.00",
  });
  assert.equal(blocked.status, 503);
  assert.equal(
    (await pool.query("SELECT count(*)::int n FROM hrms_training_records"))
      .rows[0].n,
    2,
  );
  // Run proposed DDL ONLY in this disposable local schema. Existing HRMS migration remains pending approval.
  await pool.query(
    await fs.readFile(
      "lib/db/migrations/20261023_training_record_prices.sql",
      "utf8",
    ),
  );
  let d = (await call(directory)).body;
  assert.equal(d.priceStorageReady, true);
  assert.equal(
    d.employees[0].history.find((r) => r.id === 2).trainingPrice,
    null,
  );
  for (const price of [
    "-1",
    "-0.01",
    "250.001",
    "1,50.00",
    "NaN",
    "1e3",
    "1000000000000",
    -10,
  ])
    assert.equal(
      (await call(records, "POST", { ...input, trainingPrice: price })).status,
      400,
      `reject ${price}`,
    );
  assert.equal(
    (
      await call(
        records,
        "POST",
        { ...input, trainingPrice: "250.00" },
        "viewer",
      )
    ).status,
    403,
  );
  let created = await call(records, "POST", {
    ...input,
    trainingPrice: "1,500.00",
  });
  assert.equal(created.status, 201, JSON.stringify(created));
  const id = created.body.id;
  assert.equal(
    (await call(records, "POST", { ...input, trainingPrice: "1,500.00" }))
      .status,
    409,
  );
  let a = (await call(report)).body;
  assert.equal(a.summary.allocatedSpend, 1600);
  assert.equal(a.summary.totalRecordedSpend, 1600);
  assert.equal(a.departments.find((x) => x.departmentId === 10).spent, 1560);
  assert.equal(
    a.departments.find((x) => x.departmentId === 10).remainingBudget,
    3440,
  );
  assert.equal(
    a.departments.find((x) => x.departmentId === 10).budgetUtilisation,
    31.2,
  );
  assert.equal(
    (
      await call(records + `/${id}`, "PATCH", {
        ...input,
        trainingPrice: "250.25",
      })
    ).status,
    200,
  );
  a = (await call(report)).body;
  assert.equal(a.summary.totalRecordedSpend, 350.25);
  assert.equal(
    (
      await pool.query(
        "SELECT count(*)::int n FROM hrms_training_record_prices WHERE record_id=$1",
        [id],
      )
    ).rows[0].n,
    1,
  );
  // Omitted field on edit must preserve the saved price, not reset to the new-record default.
  assert.equal((await call(records + `/${id}`, "PATCH", input)).status, 200);
  assert.equal(
    (
      await pool.query(
        "SELECT price FROM hrms_training_record_prices WHERE record_id=$1",
        [id],
      )
    ).rows[0].price,
    "250.25",
  );
  const zero = await call(records, "POST", {
    ...input,
    trainingName: "Default Zero",
  });
  assert.equal(zero.status, 201);
  assert.equal(
    (
      await pool.query(
        "SELECT price FROM hrms_training_record_prices WHERE record_id=$1",
        [zero.body.id],
      )
    ).rows[0].price,
    "0.00",
  );
  const blank = await call(records, "POST", {
    ...input,
    trainingName: "Unassigned Price",
    trainingPrice: null,
  });
  assert.equal(blank.status, 201);
  assert.equal(
    (
      await pool.query(
        "SELECT price FROM hrms_training_record_prices WHERE record_id=$1",
        [blank.body.id],
      )
    ).rows[0].price,
    null,
  );
  assert.equal(
    (
      await call(records + "/1", "PATCH", {
        ...input,
        courseId: 1,
        trainingName: "Existing Session",
        completedDate: "2026-01-10",
        hours: 2,
        trainingPrice: "500",
      })
    ).status,
    409,
  );
  // Even an imported/legacy per-attendee price cannot duplicate session spending.
  await pool.query(
    "INSERT INTO hrms_training_record_prices(record_id,price) VALUES(1,999)",
  );
  assert.equal((await call(report)).body.summary.totalRecordedSpend, 350.25);
  const historical = await call(records, "POST", {
    ...input,
    trainingName: "Historical Price",
    completedDate: "2025-04-01",
    trainingPrice: "600",
  });
  assert.equal(historical.status, 201);
  const historic = (await call("/hrms/dashboard/training?year=2025")).body;
  assert.equal(
    historic.departments.find((x) => x.departmentId === 20).spent,
    600,
  );
  assert.equal(historic.summary.totalRecordedSpend, 600);
  assert.equal(
    (
      await call(records, "POST", {
        ...input,
        employeeId: 3,
        trainingName: "Unverified Historical",
        completedDate: "2025-04-01",
        trainingPrice: "40",
      })
    ).status,
    201,
  );
  const unknown = (await call("/hrms/dashboard/training?year=2025")).body;
  assert.equal(unknown.summary.totalRecordedSpend, 640);
  assert.equal(unknown.summary.unallocatedSpend, 40);
  assert.equal(unknown.summary.allocatedSpend, 600);
  assert.equal(
    (
      await call(records, "POST", {
        ...input,
        employeeId: 2,
        trainingName: "Departed Price",
        trainingPrice: "70",
      })
    ).status,
    201,
  );
  a = (await call(report)).body;
  assert.equal(a.summary.totalRecordedSpend, 420.25);
  assert.equal(a.departments.find((x) => x.departmentId === 20).spent, 110);
  const filtered = (
    await call(report + "&departmentId=10&employmentType=ICS&gradeId=2")
  ).body;
  assert.equal(filtered.summary.allocatedSpend, 310.25);
  assert.equal(filtered.summary.eligibleEmployees, 0);
  assert.equal(
    (await call(records + `/${id}`, "PATCH", { ...input, trainingPrice: "-1" }))
      .status,
    400,
  );
  assert.equal((await call(report)).body.summary.totalRecordedSpend, 420.25);
  assert.deepEqual(
    (
      await pool.query(
        "SELECT * FROM hrms_training_records WHERE id IN (1,2) ORDER BY id",
      )
    ).rows,
    original,
  );
  assert.deepEqual(
    (await pool.query("SELECT * FROM hrms_training_documents")).rows,
    documents,
  );
  // Fresh connection verifies persistent storage rather than a cached response.
  const fresh = new (dbReq("pg").Client)({
    connectionString: "postgresql://runner@127.0.0.1:25543/postgres",
  });
  await fresh.connect();
  assert.equal(
    (
      await fresh.query(
        `SELECT price FROM ${schema}.hrms_training_record_prices WHERE record_id=$1`,
        [id],
      )
    ).rows[0].price,
    "250.25",
  );
  await fresh.end();
  if (process.env.TRAINING_PRICE_BROWSER === "1")
    await new Promise((resolve, reject) => {
      const p = spawn(
        process.execPath,
        ["scripts/training-price.browser.mjs"],
        {
          stdio: "inherit",
          env: { ...process.env, TRAINING_PRICE_QA_API: base },
        },
      );
      p.on("exit", (c) =>
        c === 0 ? resolve() : reject(Error(`Browser failed ${c}`)),
      );
    });
  console.log(
    "PASS: isolated PostgreSQL + actual routes: migration pending fallback, decimal/grouped RM validation, default zero/legacy null, Add/Edit persistence, department/year attribution, departed workforce, unverified expenses, budget utilisation/remaining, session deduplication, permissions, hours/certificate/document preservation. No application database access.",
  );
} finally {
  if (server) await new Promise((r) => server.close(r));
  await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
  await pool.end();
}
