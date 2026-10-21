/** Synthetic fixtures only, in a fresh localhost QA database. Source schema is copied read-only, never source rows. */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
const require = createRequire(
  process.cwd() + "/artifacts/api-server/package.json",
);
const { Client } = createRequire(process.cwd() + "/lib/db/package.json")("pg");
const url = "postgresql://runner@127.0.0.1:25436/postgres";
const client = new Client({ connectionString: url });
await client.connect();
let server, pool;
try {
  assert.equal(
    (await client.query("SELECT to_regclass('hrms_departments') present"))
      .rows[0].present,
    null,
    "Use a fresh QA database.",
  );
  const sourceUrl = new URL(
    process.env.APP_DATABASE_URL || process.env.DATABASE_URL,
  );
  const schema = execFileSync(
    "pg_dump",
    ["--schema-only", "--no-owner", "--no-privileges", "--schema=public"],
    {
      env: {
        ...process.env,
        PGHOST: sourceUrl.hostname,
        PGPORT: sourceUrl.port || "5432",
        PGUSER: decodeURIComponent(sourceUrl.username),
        PGPASSWORD: decodeURIComponent(sourceUrl.password),
        PGDATABASE: decodeURIComponent(sourceUrl.pathname.slice(1)),
        PGOPTIONS: "-c default_transaction_read_only=on",
      },
      encoding: "utf8",
      maxBuffer: 20000000,
    },
  );
  execFileSync(
    "psql",
    [
      "-h",
      "127.0.0.1",
      "-p",
      "25436",
      "-U",
      "runner",
      "-d",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
    ],
    {
      input: schema.replace(
        "CREATE SCHEMA public;",
        "CREATE SCHEMA IF NOT EXISTS public;",
      ),
      stdio: ["pipe", "ignore", "pipe"],
    },
  );
  process.env.APP_DATABASE_URL = url;
  await client.query(
    "INSERT INTO hrms_departments(id,name,sort_order) VALUES(10,'CEO',1),(20,'C-Level',2),(30,'Engineering',3)",
  );
  await client.query(
    "INSERT INTO employees(id,emp_code,full_name,department_id,position,employment_type,join_date) VALUES(1,'QA-CEO','Synthetic CEO',10,'CEO','FTE','2023-01-01'),(2,'QA-CFO','Synthetic CFO',20,'CFO','FTE','2023-01-01'),(3,'QA-ENG','Synthetic engineer with CEO title',30,'CEO','FTE','2023-01-01'),(4,'QA-UNKNOWN','Synthetic unassigned',NULL,'CEO','FTE','2023-01-01'),(5,'QA-INTERN','Synthetic intern',20,'Intern','Intern','2023-01-01')",
  );
  await client.query(
    "INSERT INTO employee_employment_history(employee_id,emp_code,department_id,employment_type,start_date) SELECT id,emp_code,department_id,employment_type,'2023-01-01' FROM employees WHERE id IN(1,2,3)",
  );
  for (const year of [2024, 2025, 2026, 2027, 2030]) {
    await client.query(
      "INSERT INTO hrms_training_targets(department_id,year,target_hours) VALUES(10,$1,80),(20,$1,40),(30,$1,24)",
      [year],
    );
    const session = (
      await client.query(
        "INSERT INTO hrms_training_sessions(title,session_date,status,hours) VALUES($1,$2,'completed',10) RETURNING id",
        ["Synthetic " + year, `${year}-01-10`],
      )
    ).rows[0].id;
    await client.query(
      "INSERT INTO hrms_training_records(employee_id,session_id,status,completed_date,hours,training_name,certificate_required) VALUES(1,$1,'completed',$2,10,'Synthetic executive',false),(1,$1,'completed',$2,10,'Synthetic duplicate attendance',false),(2,NULL,'completed',$2,20,'Synthetic external',false)",
      [session, `${year}-01-10`],
    );
  }
  const fingerprint = async () => {
    const result = {};
    for (const t of [
      "hrms_departments",
      "employees",
      "hrms_training_targets",
      "hrms_training_records",
      "employee_employment_history",
    ])
      result[t] = (
        await client.query(
          `SELECT count(*)::int count,md5(string_agg(to_jsonb(t)::text,'' ORDER BY id)) hash FROM ${t} t`,
        )
      ).rows[0];
    return result;
  };
  const before = await fingerprint();
  const esbuild = require("esbuild");
  const bundle = await esbuild.build({
    stdin: {
      contents: `export {pool} from './lib/db/src/index';export {default as training} from './artifacts/api-server/src/routes/hrmsTraining';export {default as directory} from './artifacts/api-server/src/routes/hrmsTrainingDirectory';export {default as analytics} from './artifacts/api-server/src/routes/hrmsTrainingAnalytics';export {default as dashboard} from './artifacts/api-server/src/routes/hrmsDashboard';`,
      resolveDir: process.cwd(),
      loader: "ts",
    },
    bundle: true,
    write: false,
    platform: "node",
    format: "cjs",
    external: ["pg-native"],
  });
  const mod = { exports: {} };
  new Function("require", "module", "exports", bundle.outputFiles[0].text)(
    require,
    mod,
    mod.exports,
  );
  pool = mod.exports.pool;
  const express = require("express"),
    app = express();
  app.use(express.json());
  const user = (role) => ({
    id: 0,
    firstName: "Synthetic",
    lastName: "QA",
    status: "approved",
    role: role === "viewer" ? "user" : "hr_super_admin",
    moduleAccess: ["hrms"],
    moduleViewOnly: role === "viewer" ? ["hrms"] : [],
  });
  app.use((r, _s, n) => {
    r.user = user(r.headers["x-qa-role"]);
    n();
  });
  app.get("/api/auth/me", (r, s) => s.json({ user: r.user }));
  app.get("/api/auth/sso/config", (_r, s) =>
    s.json({ enabled: false, portalUrl: null }),
  );
  app.get("/api/hrms/departments", async (_r, s) =>
    s.json(
      (await client.query("SELECT id,name,active FROM hrms_departments")).rows,
    ),
  );
  app.get("/api/hrms/grades", (_r, s) => s.json([]));
  app.get("/api/hrms/employees", (_r, s) => s.json([]));
  app.get("/api/hrms/survey/rounds", (_r, s) => s.json([]));
  for (const router of ["training", "directory", "analytics", "dashboard"])
    app.use("/api", mod.exports[router]);
  app.use((err, _r, s, _n) => s.status(500).json({ error: err.message }));
  server = app.listen(8088, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const get = async (path) => {
    const r = await fetch("http://127.0.0.1:8088/api" + path);
    const j = await r.json();
    assert.equal(r.status, 200, JSON.stringify(j));
    return j;
  };
  const currentYear = new Date().getUTCFullYear();
  for (const year of [2024, 2025, 2026, 2027, 2030]) {
    const targets = await get("/hrms/dashboard/targets?year=" + year);
    assert.deepEqual(
      targets.map((t) => t.department),
      ["C-Level", "Engineering"],
    );
    assert.equal(targets[0].target_hours, 40);
    const report = await get("/hrms/dashboard/training?year=" + year);
    assert(!report.departments.some((d) => d.name === "CEO"));
    const c = report.departments.find((d) => d.name === "C-Level");
    assert.equal(c.eligibleEmployees, 2);
    assert.equal(c.requiredHours, 80);
    assert.equal(c.actualHours, year <= currentYear ? 30 : 0);
    assert.equal(c.completionPercentage, year <= currentYear ? 37.5 : 0);
    assert.equal(
      new Set(report.employees.map((e) => e.id)).size,
      report.employees.length,
    );
    assert.equal(report.employees.find((e) => e.id === 3).departmentId, 30);
    assert.equal(report.employees.find((e) => e.id === 4).departmentId, null);
    for (const departmentId of [10, 20]) {
      const f = await get(
        `/hrms/dashboard/training?year=${year}&departmentId=${departmentId}`,
      );
      assert.deepEqual(
        f.employees.map((e) => e.id),
        [1, 2],
      );
      assert.equal(f.departments.length, 1);
    }
    const directory = await get("/hrms/training/directory?year=" + year);
    assert.equal(
      directory.employees.find((e) => e.id === 1).departmentName,
      "C-Level",
    );
    assert.equal(directory.employees.find((e) => e.id === 1).requiredHours, 40);
    assert.equal(directory.employees.filter((e) => e.id === 1).length, 1);
  }
  const summary = await get("/hrms/training/summary");
  assert(!summary.byDepartment.some((d) => d.department === "CEO"));
  assert.equal(
    summary.byDepartment.filter((d) => d.department === "C-Level").length,
    1,
  );
  for (const departmentId of [undefined, 10, 20]) {
    const dashboard = await get(
      "/hrms/dashboard" + (departmentId ? "?departmentId=" + departmentId : ""),
    );
    const c = dashboard.training.targets.find((d) => d.name === "C-Level");
    assert(c);
    assert.equal(c.target_hours, 80);
    assert(!dashboard.training.targets.some((d) => d.name === "CEO"));
    assert(dashboard.training.byDepartment.some((d) => d.name === "C-Level"));
    assert(!dashboard.training.byDepartment.some((d) => d.name === "CEO"));
  }
  assert.deepEqual(await fingerprint(), before);
  console.log(
    "PASS: real PostgreSQL/API targets, directory, annual analytics, legacy dashboard and executive filters in 2024/2025/2026/2027/2030; no duplicate employees; source targets, employees, departments, attendance and history unchanged.",
  );
  if (process.env.KEEP_EXECUTIVE_QA === "1") {
    console.log("Developer View QA API ready at localhost:8088");
    await new Promise(() => {});
  }
} finally {
  if (server) await new Promise((r) => server.close(r));
  if (pool) await pool.end();
  await client.end();
}
