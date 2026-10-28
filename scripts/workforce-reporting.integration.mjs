/** Actual dashboard GET route and permission middleware, with SELECT-only
 * synthetic storage. No configured DB, migrations, writes, or real records.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
const root = process.cwd(),
  require = createRequire(root + "/artifacts/api-server/package.json");
const { getTableName } = require("drizzle-orm");
const compile = async (entry, plugins = []) =>
  require("esbuild").build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    platform: "node",
    format: "cjs",
    plugins,
  });
const evaluate = (result) => {
  const module = { exports: {} };
  new Function("require", "module", "exports", result.outputFiles[0].text)(
    require,
    module,
    module.exports,
  );
  return module.exports;
};
const { fixture } = evaluate(
  await compile("scripts/workforce-reporting.fixture.ts"),
);
let selects = 0;
globalThis.__workforceReadDb = {
  select() {
    return {
      async from(table) {
        selects++;
        const name = getTableName(table);
        const key = {
          employees: "employees",
          employee_employment_history: "periods",
          hrms_departments: "departments",
          hrms_grades: "grades",
        }[name];
        assert.ok(key, "Unexpected table " + name);
        return fixture[key];
      },
    };
  },
};
const built = await compile(
  "artifacts/api-server/src/routes/hrmsDashboard.ts",
  [
    {
      name: "select-only-fixture",
      setup(b) {
        b.onResolve({ filter: /^@workspace\/db$/ }, () => ({
          path: "synthetic-db",
          namespace: "qa",
        }));
        b.onLoad({ filter: /.*/, namespace: "qa" }, () => ({
          contents: `export * from '${root}/lib/db/src/schema/index';export const db=globalThis.__workforceReadDb;export const MIN_REPORTABLE_RESPONSES=4;export const getUserBySessionToken=()=>{throw Error('Auth database access forbidden')};`,
          loader: "ts",
          resolveDir: root,
        }));
      },
    },
  ],
);
const app = require("express")();
app.use((req, _res, next) => {
  const role = req.headers["x-qa-role"] ?? "viewer";
  if (role !== "anonymous")
    req.user = {
      id: 1,
      status: "approved",
      role: "user",
      moduleAccess: role === "no-access" ? [] : ["hrms"],
      moduleViewOnly: ["hrms"],
    };
  next();
});
app.use("/api", evaluate(built).default);
app.use((error, _req, res, _next) => {
  res.status(500).json({ error: String(error) });
});
const server = app.listen(0, "127.0.0.1");
await new Promise((r) => server.once("listening", r));
const base = `http://127.0.0.1:${server.address().port}`;
const original = JSON.stringify(fixture);
try {
  for (const year of [2024, 2025, 2026, 2027]) {
    const response = await fetch(
      `${base}/api/hrms/dashboard?reportingYear=${year}`,
    );
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.reporting.year, year);
    assert.ok(!("hiring" in body));
    assert.ok(!("training" in body));
    assert.ok(!("satisfaction" in body));
  }
  assert.equal(selects, 16);
  for (const year of [
    "overview",
    "2023",
    "2028",
    "2024;DROP TABLE employees",
    "invalid",
  ])
    assert.equal(
      (
        await fetch(
          `${base}/api/hrms/dashboard?reportingYear=${encodeURIComponent(year)}`,
        )
      ).status,
      400,
    );
  for (const [role, status] of [
    ["anonymous", 401],
    ["no-access", 403],
  ])
    assert.equal(
      (
        await fetch(`${base}/api/hrms/dashboard?reportingYear=2024`, {
          headers: { "x-qa-role": role },
        })
      ).status,
      status,
    );
  assert.equal(
    selects,
    16,
    "Invalid/unauthorized requests must not query data",
  );
  const filtered = await (
    await fetch(
      `${base}/api/hrms/dashboard?reportingYear=2024&departmentId=1&employmentType=ICS&gradeId=1`,
    )
  ).json();
  assert.equal(filtered.headline.total, 1);
  if (process.env.WORKFORCE_BROWSER === "1") {
    const child = spawn(
      process.execPath,
      ["scripts/workforce-reporting.browser.mjs"],
      { stdio: "inherit", env: { ...process.env, WORKFORCE_QA_API: base } },
    );
    await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (code) =>
        code === 0 ? resolve() : reject(Error("Browser QA failed: " + code)),
      );
    });
  }
  assert.equal(JSON.stringify(fixture), original);
  console.log(
    "PASS: actual yearly dashboard GET route, validated years, combined filters, view-only reads, 401/403 access checks; source fixtures unchanged. No application database access or writes.",
  );
} finally {
  await new Promise((r) => server.close(r));
  delete globalThis.__workforceReadDb;
}
