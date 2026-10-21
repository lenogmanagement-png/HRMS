/** Real HTTP routes and PostgreSQL, confined to a synthetic schema on a dedicated local QA server.
 * Requires: initdb/pg_ctl local instance on 127.0.0.1:25432. Never uses configured app DB URLs.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs/promises";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../", import.meta.url));
const require = createRequire(root + "artifacts/api-server/package.json");
const dbRequire = createRequire(root + "lib/db/package.json");
const { Pool } = dbRequire("pg");
const pool = new Pool({
  connectionString: "postgresql://runner@127.0.0.1:25432/postgres",
  max: 1,
});
const schema = `attendance_qa_${Date.now()}`;
await pool.query(`CREATE SCHEMA ${schema}`);
pool.options.options = `-c search_path=${schema}`;
await pool.query(`SET search_path TO ${schema}`);
await pool.query(`
CREATE TABLE employees(id serial primary key,emp_code text unique,full_name text,department_id integer,position text,exit_date date,nric text);
CREATE TABLE hrms_departments(id serial primary key,name text);
CREATE TABLE hrms_training_targets(id serial primary key,department_id integer,year integer,target_hours integer);
CREATE TABLE hrms_courses(id serial primary key,code text unique,name text,short_name text,category text,hours integer,required_department_ids jsonb,hse_certificate_key text,validity_months integer,active integer default 1,created_at timestamp default now(),updated_at timestamp default now());
CREATE TABLE hrms_training_sessions(id serial primary key,course_id integer references hrms_courses,title text,session_date date,status text,trainer text,hours numeric(8,2),cost numeric,budget numeric,department_scope text,notes text,created_at timestamp default now(),updated_at timestamp default now());
CREATE TABLE hrms_training_records(id serial primary key,employee_id integer not null references employees,course_id integer references hrms_courses,session_id integer references hrms_training_sessions,status text,completed_date date,expiry_date date,hours numeric(8,2),remark text,training_name text,certificate_required boolean,certificate_received boolean default false,created_at timestamp default now(),updated_at timestamp default now());
CREATE TABLE hrms_training_documents(record_id integer primary key references hrms_training_records,file_name text,mime_type text,size integer,data text,updated_at timestamp default now());
INSERT INTO employees(id,emp_code,full_name,department_id,position,exit_date) VALUES(1,'QA-01','Isolated repeat attendance',10,'QA',null),(2,'QA-02','Isolated separate employee',10,'QA',null);
INSERT INTO hrms_departments VALUES(10,'Synthetic QA');
INSERT INTO hrms_training_targets VALUES(1,10,2026,40),(2,10,2025,24);
INSERT INTO hrms_courses(id,code,name,hours,validity_months,hse_certificate_key) VALUES(1,'QA','Safety training',2,12,'qaCertificate');
INSERT INTO hrms_training_sessions(id,course_id,title,session_date,status,hours) VALUES
(1,1,'Morning session','2026-01-10','completed',2.50),
(2,1,'Afternoon session','2026-01-10','completed',3.25),
(3,1,'Repeat next day','2026-01-11','completed',1.25),
(4,1,'Planned transition','2026-01-12','planned',1.50),
(5,1,'Manual second session','2026-01-10','completed',0.75),
(6,1,'Concurrent session','2026-01-13','completed',1);
-- Historical rows and bytes: never updated by attendance creation.
INSERT INTO hrms_training_records(id,employee_id,course_id,status,completed_date,hours,certificate_required,certificate_received,remark) VALUES
(100,1,1,'completed','2026-01-10',4,true,true,'Historical unlinked entry');
INSERT INTO hrms_training_documents VALUES(100,'historical.pdf','application/pdf',8,'JVBERi1RQQ==',now());
SELECT setval(pg_get_serial_sequence('hrms_training_records','id'),100);
`);
globalThis.__attendanceQaPool = pool;
const { build } = require("esbuild");
const built = await build({
  stdin: {
    contents: `export {default as training} from '${root}artifacts/api-server/src/routes/hrmsTraining.ts'; export {default as directory} from '${root}artifacts/api-server/src/routes/hrmsTrainingDirectory.ts'; export {default as dashboard} from '${root}artifacts/api-server/src/routes/hrmsDashboard.ts'; export {default as analytics} from '${root}artifacts/api-server/src/routes/hrmsTrainingAnalytics.ts';`,
    resolveDir: root,
    loader: "ts",
  },
  bundle: true,
  write: false,
  platform: "node",
  format: "cjs",
  plugins: [
    {
      name: "isolated-local-db",
      setup(b) {
        b.onResolve({ filter: /^@workspace\/db$/ }, () => ({
          path: "qa-db",
          namespace: "qa",
        }));
        b.onLoad({ filter: /.*/, namespace: "qa" }, () => ({
          contents: `export * from '${root}lib/db/src/schema/index.ts'; import {drizzle} from '${require.resolve("drizzle-orm/node-postgres")}'; export const db=drizzle(globalThis.__attendanceQaPool); export const getUserBySessionToken=()=>{throw Error('Auth DB forbidden in QA')};`,
          loader: "ts",
          resolveDir: root,
        }));
      },
    },
  ],
});
const mod = { exports: {} };
new Function("require", "module", "exports", built.outputFiles[0].text)(
  require,
  mod,
  mod.exports,
);
const express = require("express"),
  app = express();
app.use(express.json());
app.use((req, _res, next) => {
  if (req.headers["x-qa-role"] !== "anonymous")
    req.user = {
      role: req.headers["x-qa-role"] === "hr-admin" ? "hr_super_admin" : "user",
      moduleAccess: ["hrms"],
      moduleViewOnly: req.headers["x-qa-role"] === "viewer" ? ["hrms"] : [],
    };
  next();
});
app.use(mod.exports.directory);
app.use(mod.exports.training);
app.use(mod.exports.dashboard);
app.use(mod.exports.analytics);
app.use((err, _req, res, _next) =>
  res.status(500).json({ error: err.message }),
);
const server = app.listen(0, "127.0.0.1");
await new Promise((r) => server.once("listening", r));
const base = `http://127.0.0.1:${server.address().port}`;
async function call(path, method = "GET", body, role = "hr") {
  const res = await fetch(base + "/hrms/training/" + path, {
    method,
    headers: { "content-type": "application/json", "x-qa-role": role },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: await res.json() };
}
async function bulk(id, employeeIds = [1, 2]) {
  const r = await call(`sessions/${id}/attendance`, "POST", { employeeIds });
  assert.equal(r.status, 201, JSON.stringify(r));
  return r.body;
}
const manual = {
  employeeId: 1,
  courseId: 1,
  sessionId: 5,
  status: "completed",
  completedDate: "2026-01-10",
  hours: "0.75",
  certificateRequired: true,
  certificateReceived: true,
};
const original = (
  await pool.query("SELECT * FROM hrms_training_records WHERE id=100")
).rows;
const originalDocs = (await pool.query("SELECT * FROM hrms_training_documents"))
  .rows;
try {
  assert.equal(
    (
      await call(
        "sessions/1/attendance",
        "POST",
        { employeeIds: [1] },
        "viewer",
      )
    ).status,
    403,
  );
  assert.equal(
    (await call("records", "POST", manual, "anonymous")).status,
    401,
  );
  assert.equal(
    (await call("sessions/999/attendance", "POST", { employeeIds: [1] }))
      .status,
    404,
  );
  assert.equal(
    (await call("sessions/1/attendance", "POST", { employeeIds: [] })).status,
    400,
  );
  assert.equal(
    (await call("records", "POST", { ...manual, status: "invalid" })).status,
    400,
  );
  assert.equal(
    (await call("records", "POST", { ...manual, sessionId: 999 })).status,
    500,
  ); // FK still protects invalid session IDs.
  assert.equal((await bulk(1, [1, 1, 2])).added, 2);
  assert.equal((await bulk(1)).added, 0);
  assert.deepEqual((await bulk(1)).alreadyRecordedEmployeeIds.sort(), [1, 2]);
  assert.equal((await bulk(2)).added, 2); // Same employee/course/day, separate session: both persist.
  assert.equal((await bulk(3)).added, 2);
  const created = await call("records", "POST", manual);
  assert.equal(created.status, 201, JSON.stringify(created));
  assert.equal(created.body.expiryDate, "2027-01-10");
  assert.equal((await call("records", "POST", manual)).status, 409);
  const s1 = (
    await pool.query(
      "SELECT id FROM hrms_training_records WHERE session_id=1 AND employee_id=1",
    )
  ).rows[0].id;
  assert.equal(
    (await call(`records/${created.body.id}`, "PATCH", { sessionId: 1 }))
      .status,
    409,
  );
  assert.equal(
    (
      await call(`records/${created.body.id}`, "PATCH", {
        remark: "Legitimate second session",
      })
    ).status,
    200,
  );
  const directoryInput = {
    employeeId: 2,
    courseId: 1,
    trainingName: "Safety training",
    completedDate: "2026-01-10",
    hours: 0.5,
    certificateRequired: true,
    certificateReceived: true,
  };
  const external = await call("directory/records", "POST", directoryInput);
  assert.equal(external.status, 201, JSON.stringify(external));
  assert.equal(
    (await call("directory/records", "POST", directoryInput)).status,
    409,
  );
  assert.equal(
    (await call("records", "POST", { ...manual, sessionId: null })).status,
    409,
  ); // Unlinked historical match remains protected.
  assert.equal(
    (
      await call(`directory/records/${created.body.id}`, "PATCH", {
        ...directoryInput,
        employeeId: 1,
        hours: 0.75,
      })
    ).status,
    200,
  ); // Certificate edit across same-day sessions.
  assert.equal(
    (
      await call(`directory/records/${created.body.id}`, "PATCH", {
        ...directoryInput,
        employeeId: 1,
        hours: 99,
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await call("records", "POST", {
        ...manual,
        sessionId: null,
        completedDate: "2026-02-01",
      })
    ).status,
    201,
  );
  // All writers share the transaction lock: concurrent bulk/manual calls create exactly one session row.
  const concurrent = await Promise.all([
    bulk(6, [1]),
    call("records", "POST", {
      ...manual,
      sessionId: 6,
      completedDate: "2026-01-13",
      hours: "1",
    }),
  ]);
  assert.ok([201, 409].includes(concurrent[1].status));
  assert.equal(
    (
      await pool.query(
        "SELECT count(*)::int n FROM hrms_training_records WHERE employee_id=1 AND session_id=6",
      )
    ).rows[0].n,
    1,
  );
  assert.equal((await bulk(4, [2])).added, 1);
  await pool.query(
    "UPDATE hrms_training_sessions SET status='completed' WHERE id=4",
  );
  assert.equal((await bulk(4, [2])).added, 0);
  assert.equal(
    (
      await pool.query(
        "SELECT status FROM hrms_training_records WHERE employee_id=2 AND session_id=4",
      )
    ).rows[0].status,
    "completed",
  );
  let directory = (await call("directory?year=2026")).body;
  assert.equal(directory.employees[0].completedHours, 13.5);
  assert.equal(directory.employees[1].completedHours, 9);
  assert.equal(directory.employees[0].certificateStatus, "No");
  assert.equal(directory.employees[1].certificateStatus, "No");
  assert.equal(directory.employees[0].potentialDuplicateCount, 4); // history + sessions 1,2,5
  assert.equal(directory.employees[1].potentialDuplicateCount, 3);
  const pre2025 = (await call("directory?year=2025")).body;
  assert.ok(
    pre2025.employees.every(
      (e) =>
        e.completedHours === 0 &&
        e.certificateStatus === "Not Applicable" &&
        e.requiredHours === 24,
    ),
  );
  // Receive certificates through existing manual PATCH; verify all separate sessions contribute.
  for (const r of directory.employees
    .flatMap((e) => e.history)
    .filter((r) => r.sessionId))
    assert.equal(
      (await call(`records/${r.id}`, "PATCH", { certificateReceived: true }))
        .status,
      200,
    );
  directory = (await call("directory?year=2026")).body;
  assert.deepEqual(
    directory.employees.map((e) => [e.completedHours, e.certificateStatus]),
    [
      [13.5, "Yes"],
      [9, "Yes"],
    ],
  );
  assert.deepEqual(
    (await pool.query("SELECT * FROM hrms_training_records WHERE id=100")).rows,
    original,
  );
  assert.deepEqual(
    (await pool.query("SELECT * FROM hrms_training_documents")).rows,
    originalDocs,
  );
  assert.equal(
    directory.employees[0].history.find((r) => r.id === 100).fileName,
    "historical.pdf",
  );
  // Optional browser fixtures generated by the actual POST/GET routes.
  await fs.writeFile(
    "/tmp/lenog-attendance-qa-fixtures.json",
    JSON.stringify(directory),
  );
  if (process.env.TRAINING_ANALYTICS_QA === "1") {
    await pool.query(`
      ALTER TABLE employees ADD COLUMN employment_type text DEFAULT 'FTE', ADD COLUMN grade_id integer DEFAULT 1, ADD COLUMN join_date date DEFAULT '2023-01-01';
      CREATE TABLE employee_employment_history(id serial primary key,employee_id integer,employment_type text,emp_code text,department_id integer,sub_department_id integer,grade_id integer,position text,start_date date,end_date date,change_reason text,remark text,created_at timestamp default now(),updated_at timestamp default now());
      INSERT INTO employees(id,emp_code,full_name,department_id,position) VALUES(3,'QA-03','No Training Employee',10,'Engineer');
    `);
    const request = async (path, method = "GET", body, role = "hr-admin") => {
      const r = await fetch(base + "/hrms/dashboard/training" + path, {
        method,
        headers: { "content-type": "application/json", "x-qa-role": role },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: r.status, body: await r.json() };
    };
    const before = JSON.stringify(
      (await pool.query("SELECT * FROM hrms_training_records ORDER BY id"))
        .rows,
    );
    const absent = await request("?year=2026");
    assert.equal(absent.status, 200, JSON.stringify(absent));
    assert.equal(absent.body.storageReady, false);
    assert.equal(
      (
        await request("/budgets", "PUT", {
          departmentId: 10,
          year: 2026,
          amount: "1000",
        })
      ).status,
      503,
    );
    await pool.query(
      await fs.readFile(
        root + "lib/db/migrations/20261019_training_annual_budgets.sql",
        "utf8",
      ),
    );
    const budget = { departmentId: 10, year: 2026, amount: "1000.50" };
    assert.equal(
      (await request("/budgets", "PUT", budget, "viewer")).status,
      403,
    );
    assert.equal((await request("/budgets", "PUT", budget, "hr")).status, 403);
    assert.equal(
      (await request("/budgets", "PUT", budget, "anonymous")).status,
      401,
    );
    assert.equal((await request("/budgets", "PUT", budget)).status, 200);
    assert.equal(
      (await request("/budgets", "PUT", { ...budget, amount: "-1" })).status,
      400,
    );
    assert.equal((await request("?year=2023")).status, 400);
    assert.equal((await request("?employmentType=Intern")).status, 400);
    await pool.query(
      "UPDATE hrms_training_sessions SET cost='100.50' WHERE id=1",
    );
    assert.equal(
      (
        await request("/sessions/1/allocations", "PUT", {
          departmentId: 10,
          amount: "60.25",
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await request("/sessions/1/allocations", "PUT", {
          departmentId: 10,
          amount: "100.51",
        })
      ).status,
      409,
    );
    const report = await request("?year=2026");
    assert.equal(report.status, 200, JSON.stringify(report));
    assert.equal(report.body.summary.completedHours, 22.5);
    assert.equal(report.body.summary.eligibleEmployees, 3);
    assert.equal(report.body.summary.employeesNotTrained, 1);
    assert.equal(report.body.summary.allocatedSpend, 60.25);
    assert.equal(report.body.summary.unallocatedSpend, 40.25);
    assert.equal(report.body.departments[0].annualBudget, 1000.5);
    assert.equal(report.body.departments[0].remainingBudget, 940.25);
    assert.equal((await request("?year=2027")).body.summary.completedHours, 0);
    assert.equal(
      (await request("?year=2026&departmentId=999")).body.employees.length,
      0,
    );
    const races = await Promise.all([
      request("/sessions/1/allocations", "PUT", {
        departmentId: 10,
        amount: "99",
      }),
      request("/sessions/1/allocations", "PUT", {
        departmentId: 10,
        amount: "100.51",
      }),
    ]);
    assert.deepEqual(
      races.map((r) => r.status),
      [200, 409],
    );
    await pool.query(
      "INSERT INTO hrms_departments(id,name) VALUES(20,'Technical QA')",
    );
    await request("/sessions/1/allocations", "PUT", {
      departmentId: 10,
      amount: "0",
    });
    const sharedRace = await Promise.all([
      request("/sessions/1/allocations", "PUT", {
        departmentId: 10,
        amount: "60",
      }),
      request("/sessions/1/allocations", "PUT", {
        departmentId: 20,
        amount: "60",
      }),
    ]);
    assert.deepEqual(sharedRace.map((r) => r.status).sort(), [200, 409]);
    await request("/sessions/1/allocations", "PUT", {
      departmentId: 20,
      amount: "0",
    });
    await request("/sessions/1/allocations", "PUT", {
      departmentId: 10,
      amount: "99",
    });
    assert.equal(
      (
        await request("/budgets", "PUT", {
          departmentId: 10,
          year: 2025,
          amount: "50",
        })
      ).status,
      200,
    );
    assert.equal(
      (await request("?year=2025")).body.departments.find(
        (d) => d.departmentId === 10,
      ).annualBudget,
      50,
    );
    assert.equal(
      (await request("?year=2026", "GET", undefined, "viewer")).body
        .canManageBudgets,
      false,
    );
    assert.equal(
      before,
      JSON.stringify(
        (await pool.query("SELECT * FROM hrms_training_records ORDER BY id"))
          .rows,
      ),
    );
    if (process.env.TRAINING_ANALYTICS_BROWSER === "1") {
      const child = spawn(
        process.execPath,
        [root + "scripts/training-analytics.browser.mjs"],
        {
          stdio: "inherit",
          env: { ...process.env, TRAINING_FINAL_QA_API: base },
        },
      );
      await new Promise((resolve, reject) => {
        child.once("error", reject);
        child.once("exit", (code) =>
          code === 0
            ? resolve()
            : reject(new Error("Analytics browser QA failed: " + code)),
        );
      });
    }
    assert.equal(
      before,
      JSON.stringify(
        (await pool.query("SELECT * FROM hrms_training_records ORDER BY id"))
          .rows,
      ),
    );
    assert.deepEqual(
      (await pool.query("SELECT * FROM hrms_training_documents")).rows,
      originalDocs,
    );
    console.log(
      "PASS: real annual training API/PostgreSQL: missing-storage fallback, additive migration, budgets, permissions, exact-cent shared costs, over-allocation rejection, concurrency, year/filter calculations, and unchanged attendance/certificate bytes.",
    );
  }
  if (process.env.TRAINING_FINAL_BROWSER === "1") {
    // Browser writes are confined to this newly created synthetic schema.
    await pool.query(`
      ALTER TABLE employees ADD COLUMN nric text;
      ALTER TABLE hrms_departments ADD COLUMN sort_order integer DEFAULT 0;
      ALTER TABLE hrms_training_targets ADD COLUMN updated_at timestamp DEFAULT now();
      CREATE UNIQUE INDEX qa_target_department_year ON hrms_training_targets(department_id,year);
      INSERT INTO hrms_departments(id,name) VALUES(20,'Technical QA');
      INSERT INTO employees VALUES(3,'QA-03','Alice Tan',20,'QA Engineer',null),(4,'QA-04','Unassigned Learner',null,'QA',null);
      INSERT INTO hrms_training_targets(id,department_id,year,target_hours) VALUES(3,20,2026,20),(4,20,2025,12);
      SELECT setval(pg_get_serial_sequence('hrms_training_targets','id'),4);
      INSERT INTO hrms_training_records(employee_id,training_name,status,completed_date,hours,certificate_required,certificate_received) VALUES
        (3,'Technical','completed','2026-02-01',7,false,false),
        (3,'Historical course','completed','2025-02-01',3,false,false);
      INSERT INTO hrms_training_sessions(id,course_id,title,session_date,status,hours) VALUES(7,1,'Browser fresh attendance','2026-04-01','completed',1.25);
    `);
    const child = spawn(
      process.execPath,
      [root + "scripts/training-directory-final.browser.mjs"],
      {
        stdio: "inherit",
        env: { ...process.env, TRAINING_FINAL_QA_API: base },
      },
    );
    await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (code) =>
        code === 0
          ? resolve()
          : reject(new Error(`Final browser QA exited ${code}`)),
      );
    });
    assert.deepEqual(
      (await pool.query("SELECT * FROM hrms_training_records WHERE id=100"))
        .rows,
      original,
    );
    assert.deepEqual(
      (
        await pool.query(
          "SELECT * FROM hrms_training_documents WHERE record_id=100",
        )
      ).rows,
      originalDocs,
    );
  }
  console.log(
    "PASS: real PostgreSQL + HTTP: same-session duplicates; repeat same-day/different-day sessions; bulk multiple sessions; manual create/edit; concurrent writers; planned completion; preserved unlinked history and document bytes; HR review flags; 13.5/9 training hours and No→Yes certificates; reporting-year, validation and permission protections. Source database never accessed.",
  );
} finally {
  await new Promise((r) => server.close(r));
  await pool.end();
  delete globalThis.__attendanceQaPool;
}
