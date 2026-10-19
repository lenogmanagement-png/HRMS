/** Isolated GET-route test: PostgreSQL query generation over synthetic in-memory SQLite data. No configured database is accessed. */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../", import.meta.url)).replace(/\/$/, "");
const require = createRequire(root + "/artifacts/api-server/package.json");
const { build } = require("esbuild");
const storage = new DatabaseSync(":memory:");
globalThis.__trainingYearStorage = storage;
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
          contents: `export * from '${root}/lib/db/src/schema/index.ts'; import {drizzle} from '${require.resolve("drizzle-orm/pg-proxy")}'; export const getUserBySessionToken=()=>{throw Error('Source auth access forbidden')}; export const db=drizzle(async(sql,params)=>{if(!sql.trim().toLowerCase().startsWith('select'))throw Error('Read-only route test');const statement=globalThis.__trainingYearStorage.prepare(sql.replace(/\\$\\d+/g,'?'));statement.setReturnArrays(true);return {rows:statement.all(...params)};});`,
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
storage.exec(`
CREATE TABLE employees(id integer primary key,emp_code text,full_name text,department_id integer,position text);
CREATE TABLE hrms_departments(id integer primary key,name text);
CREATE TABLE hrms_training_targets(id integer primary key,department_id integer,year integer,target_hours integer,unique(department_id,year));
CREATE TABLE hrms_courses(id integer primary key,name text,hse_certificate_key text);
CREATE TABLE hrms_training_sessions(id integer primary key,title text,status text,session_date text);
CREATE TABLE hrms_training_records(id integer primary key,employee_id integer,course_id integer,training_name text,completed_date text,hours text,status text,session_id integer,certificate_required integer,certificate_received integer);
CREATE TABLE hrms_training_documents(record_id integer primary key,file_name text);
INSERT INTO employees VALUES(1,'QA-1','Cross-year duplicate',10,'Synthetic QA'),(2,'QA-2','Separate employee',10,'Synthetic QA'),(3,'QA-3','Unverified session dates',20,'Synthetic QA'),(4,'QA-4','Legitimate repeat sessions',10,'Synthetic QA'),(5,'QA-5','External training',20,'Synthetic QA');
INSERT INTO hrms_departments VALUES(10,'Department A'),(20,'Department B');
INSERT INTO hrms_training_targets VALUES(1,10,2026,40),(2,20,2026,48),(3,10,2025,24),(4,20,2025,32);
INSERT INTO hrms_courses VALUES(1,'Safety training',null);
INSERT INTO hrms_training_sessions VALUES(1,'Safety training','completed','2025-12-31'),(2,'Undated session','completed',null),(3,'Safety training','completed','2026-01-10'),(4,'Invalid date','completed','2026-02-30'),(5,'Cancelled','cancelled','2026-01-10');
INSERT INTO hrms_training_records VALUES
(1,1,1,null,'2025-12-31','2.50','completed',1,1,0),
(2,1,1,null,'2026-01-01','2.50','completed',1,1,1),
(3,2,1,null,'2025-12-31','7.00','completed',1,0,0),
(4,3,1,null,'2026-01-01','4.00','completed',2,1,1),
(5,4,1,null,'2025-12-31','2.50','completed',1,1,1),
(6,4,1,null,'2026-01-10','2.50','completed',3,1,1),
(7,5,null,'External training','2026-01-01','1.25','completed',null,0,0),
(8,3,1,null,'2026-02-28','4.00','completed',4,1,1),
(9,4,1,null,'2026-01-10','80.00','completed',5,1,0);
INSERT INTO hrms_training_documents VALUES(1,'historical.pdf'),(2,'received.pdf');
`);
const fingerprint = () =>
  storage
    .prepare(
      "SELECT group_concat(sql,'') AS schema FROM sqlite_master WHERE type='table'",
    )
    .get().schema +
  [
    "employees",
    "hrms_training_records",
    "hrms_training_sessions",
    "hrms_training_documents",
    "hrms_training_targets",
    "hrms_courses",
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
  const metric = (e) => [
    e.requiredHours,
    e.completedHours,
    e.remainingHours,
    e.progress,
    e.certificateStatus,
  ];
  assert.deepEqual(fixtures[2025].employees.map(metric), [
    [24, 2.5, 21.5, 10.42, "Yes"],
    [24, 7, 17, 29.17, "Not Applicable"],
    [32, 0, 32, 0, "Not Applicable"],
    [24, 2.5, 21.5, 10.42, "Yes"],
    [32, 0, 32, 0, "Not Applicable"],
  ]);
  assert.deepEqual(fixtures[2026].employees.map(metric), [
    [40, 0, 40, 0, "Not Applicable"],
    [40, 0, 40, 0, "Not Applicable"],
    [48, 0, 48, 0, "Not Applicable"],
    [40, 2.5, 37.5, 6.25, "Yes"],
    [48, 1.25, 46.75, 2.6, "Not Applicable"],
  ]);
  assert.equal(fixtures[2025].employees[0].dateReviewCount, 1);
  assert.equal(fixtures[2026].employees[2].dateReviewCount, 2);
  const current = fixtures[2025].employees[0].history.find((r) => r.id === 2);
  assert.equal(current.sessionDate, "2025-12-31");
  assert.equal(current.completedDate, "2026-01-01");
  assert.match(current.dateReview, /differs/);
  assert.deepEqual(
    fixtures[2025].employees[0].history.map((r) => r.fileName),
    ["received.pdf", "historical.pdf"],
  );
  assert.ok(
    fixtures[2026].employees[2].history.every((r) =>
      r.dateReview.includes("Excluded"),
    ),
  );
  assert.equal(fixtures[2025].employees[0].latestTrainingDate, "2025-12-31");
  assert.equal(
    fixtures[2025].employees[0].completedHours +
      fixtures[2026].employees[0].completedHours,
    2.5,
  );
  assert.equal(
    fixtures[2025].employees[3].completedHours +
      fixtures[2026].employees[3].completedHours,
    5,
  );
  assert.equal(fingerprint(), original);
  // Optional synthetic fixtures for browser verification, never real records.
  if (process.env.TRAINING_YEAR_QA_FIXTURES)
    await fs.writeFile(
      process.env.TRAINING_YEAR_QA_FIXTURES,
      JSON.stringify(fixtures),
    );
  console.log(
    "PASS: isolated real directory GET queries; official dates, cross-year deduplication, different employees, repeat sessions, missing/invalid dates, cancelled sessions, external training, Annual Targets, KPI arithmetic, Step 1 certificates, review flags, and unchanged history/documents.",
  );
} finally {
  await new Promise((r) => server.close(r));
  storage.close();
  delete globalThis.__trainingYearStorage;
}
