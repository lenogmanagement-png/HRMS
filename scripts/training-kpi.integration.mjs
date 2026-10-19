/** Step 2C isolated KPI GET-route test: PostgreSQL query generation over synthetic in-memory SQLite data. No configured database is accessed. */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../", import.meta.url)).replace(/\/$/, "");
const require = createRequire(root + "/artifacts/api-server/package.json");
const { build } = require("esbuild");
const storage = new DatabaseSync(":memory:");
globalThis.__trainingKpiStorage = storage;
const result = await build({
  stdin: {
    contents: `export {default} from '${root}/artifacts/api-server/src/routes/hrmsTrainingDirectory.ts'`,
    resolveDir: root,
    loader: "ts",
  },
  bundle: true,
  write: false,
  platform: "node",
  format: "cjs",
  plugins: [
    {
      name: "isolated-db",
      setup(b) {
        b.onResolve({ filter: /^@workspace\/db$/ }, () => ({
          path: "isolated-db",
          namespace: "test",
        }));
        b.onLoad({ filter: /.*/, namespace: "test" }, () => ({
          contents: `export * from '${root}/lib/db/src/schema/index.ts'; import {drizzle} from '${require.resolve("drizzle-orm/pg-proxy")}'; export const getUserBySessionToken=()=>{throw Error('Source auth access forbidden')}; export const db=drizzle(async(sql,params)=>{if(!sql.trim().toLowerCase().startsWith('select'))throw Error('Read-only route test');const statement=globalThis.__trainingKpiStorage.prepare(sql.replace(/\\$\\d+/g,'?'));statement.setReturnArrays(true);return {rows:statement.all(...params)};});`,
          loader: "ts",
          resolveDir: root,
        }));
      },
    },
  ],
});
const module = { exports: {} };
new Function("require", "module", "exports", result.outputFiles[0].text)(
  require,
  module,
  module.exports,
);
const scenarios = [
  {
    name: "Zero hours",
    target: 40,
    hours: [],
    completed: 0,
    remaining: 40,
    progress: 0,
    status: "Incomplete",
  },
  {
    name: "Partial hours",
    target: 40,
    hours: ["13.50"],
    completed: 13.5,
    remaining: 26.5,
    progress: 33.75,
    status: "Incomplete",
  },
  {
    name: "One hundredth short",
    target: 40,
    hours: ["39.99"],
    completed: 39.99,
    remaining: 0.01,
    progress: 99.98,
    status: "Incomplete",
  },
  {
    name: "Exactly achieved",
    target: 40,
    hours: ["40.00"],
    completed: 40,
    remaining: 0,
    progress: 100,
    status: "Complete",
  },
  {
    name: "Above target",
    target: 40,
    hours: ["45.25"],
    completed: 45.25,
    remaining: 0,
    progress: 100,
    status: "Complete",
  },
  {
    name: "Missing target",
    target: null,
    hours: ["1.25"],
    completed: 1.25,
    remaining: null,
    progress: null,
    status: "Not set",
  },
  {
    name: "Zero target",
    target: 0,
    hours: [],
    completed: 0,
    remaining: 0,
    progress: 100,
    status: "Complete",
  },
  {
    name: "Zero target with hours",
    target: 0,
    hours: ["2.50"],
    completed: 2.5,
    remaining: 0,
    progress: 100,
    status: "Complete",
  },
  {
    name: "Decimal accumulation",
    target: 1,
    hours: ["0.10", "0.20", "0.70"],
    completed: 1,
    remaining: 0,
    progress: 100,
    status: "Complete",
  },
  {
    name: "Rounding boundary",
    target: 10000,
    hours: ["9999.99"],
    completed: 9999.99,
    remaining: 0.01,
    progress: 99.99,
    status: "Incomplete",
  },
];
storage.exec(`
CREATE TABLE employees(id integer primary key,emp_code text,full_name text,department_id integer,position text);
CREATE TABLE hrms_departments(id integer primary key,name text);
CREATE TABLE hrms_training_targets(id integer primary key,department_id integer,year integer,target_hours integer,unique(department_id,year));
CREATE TABLE hrms_courses(id integer primary key,name text,hse_certificate_key text);
CREATE TABLE hrms_training_sessions(id integer primary key,title text,status text,session_date text);
CREATE TABLE hrms_training_records(id integer primary key,employee_id integer,course_id integer,training_name text,completed_date text,hours text,status text,session_id integer,certificate_required integer,certificate_received integer);
CREATE TABLE hrms_training_documents(record_id integer primary key,file_name text);
`);
let recordId = 0;
for (const [index, scenario] of scenarios.entries()) {
  const id = index + 1;
  storage
    .prepare("INSERT INTO employees VALUES(?,?,?,?,?)")
    .run(
      id,
      `KPI-${String(id).padStart(2, "0")}`,
      scenario.name,
      id,
      "Synthetic QA",
    );
  storage
    .prepare("INSERT INTO hrms_departments VALUES(?,?)")
    .run(id, `QA Department ${id}`);
  if (scenario.target !== null)
    storage
      .prepare("INSERT INTO hrms_training_targets VALUES(?,?,2026,?)")
      .run(id, id, scenario.target);
  for (const hours of scenario.hours) {
    storage
      .prepare(
        "INSERT INTO hrms_training_records VALUES(?,?,null,'Synthetic training','2026-01-01',?,'completed',null,1,1)",
      )
      .run(++recordId, id, hours);
    storage
      .prepare("INSERT INTO hrms_training_documents VALUES(?,?)")
      .run(recordId, `qa-${recordId}.pdf`);
  }
}
const fingerprint = () =>
  [
    "employees",
    "hrms_departments",
    "hrms_training_targets",
    "hrms_courses",
    "hrms_training_sessions",
    "hrms_training_records",
    "hrms_training_documents",
  ]
    .map((t) =>
      JSON.stringify(storage.prepare(`SELECT * FROM ${t} ORDER BY 1`).all()),
    )
    .join("");
const original = fingerprint();
const express = require("express"),
  app = express();
app.use((req, _res, next) => {
  assert.equal(req.method, "GET");
  req.user = { role: "user", moduleAccess: ["hrms"], moduleViewOnly: ["hrms"] };
  next();
});
app.use(module.exports.default);
app.use((error, _req, res, _next) =>
  res.status(500).json({ error: error.message }),
);
const server = app.listen(0, "127.0.0.1");
await new Promise((r) => server.once("listening", r));
try {
  const fixtures = {};
  for (const year of [2025, 2026]) {
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}/hrms/training/directory?year=${year}`,
    );
    assert.equal(response.status, 200);
    fixtures[year] = await response.json();
  }
  for (const [index, expected] of scenarios.entries()) {
    const actual = fixtures[2026].employees[index];
    assert.deepEqual(
      [
        actual.requiredHours,
        actual.completedHours,
        actual.remainingHours,
        actual.progress,
        actual.kpiStatus,
      ],
      [
        expected.target,
        expected.completed,
        expected.remaining,
        expected.progress,
        expected.status,
      ],
      expected.name,
    );
    assert.equal(
      actual.certificateStatus,
      expected.hours.length ? "Yes" : "Not Applicable",
    );
    assert.equal(actual.history.length, expected.hours.length);
    assert.ok(actual.history.every((r) => r.fileName));
  }
  assert.ok(
    fixtures[2025].employees.every(
      (e) =>
        e.completedHours === 0 &&
        e.progress === null &&
        e.remainingHours === null &&
        e.kpiStatus === "Not set" &&
        e.certificateStatus === "Not Applicable",
    ),
  );
  assert.equal(fingerprint(), original);
  await fs.writeFile(
    "/tmp/lenog-kpi-qa-fixtures.json",
    JSON.stringify(fixtures),
  );
  console.log(
    "PASS: isolated directory GET route: 10 KPI scenarios, two reporting years, exact percentages/statuses/remaining hours, preserved certificates/attachments/targets and read-only data fingerprint. No source database accessed.",
  );
} finally {
  await new Promise((r) => server.close(r));
  storage.close();
  delete globalThis.__trainingKpiStorage;
}
