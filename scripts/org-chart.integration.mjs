/** Creates and owns a disposable PostgreSQL cluster. Never reads configured DB URLs.
 * DDL is allowed only after SHOW data_directory proves ownership of this exact cluster.
 * Tests production auth middleware with real synthetic sessions and the complete app.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import {
  readFile,
  mkdtemp,
  rm,
  mkdir,
  writeFile,
  cp,
  realpath,
} from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { randomUUID, createHash } from "node:crypto";
import { tmpdir } from "node:os";
const root = process.cwd(),
  require = createRequire(root + "/artifacts/api-server/package.json"),
  dbRequire = createRequire(root + "/lib/db/package.json");
for (const key of Object.keys(process.env))
  if (
    /^(APP_DATABASE_URL|DATABASE_URL|LIVE_DATABASE_URL|SSO_|SMTP_|ODOS_|PREVIEW_OPEN_ACCESS|DEV_LOGIN)/.test(
      key,
    )
  )
    delete process.env[key];
process.env.NODE_ENV = "production";
process.env.LOG_LEVEL = "silent";
const dir = await mkdtemp(tmpdir() + "/lenog-org-qa-");
const probe = createServer();
await new Promise((r) => probe.listen(0, "127.0.0.1", r));
const port = probe.address().port;
await new Promise((r) => probe.close(r));
let pool,
  server,
  clusterStarted = false;
const results = [];
let assertions = 0;
function check(condition, message) {
  assert.ok(condition, message);
  assertions++;
}
async function group(name, fn) {
  if ((await fn()) === false) return;
  results.push({ name, status: "PASSED" });
  console.log("PASS:", name);
}
const quote = (s) => '"' + s.replaceAll('"', '""') + '"';
try {
  for (const [cmd, args] of [
    [
      "initdb",
      [
        "-D",
        dir + "/pg",
        "-A",
        "trust",
        "--no-locale",
        "--encoding=UTF8",
        "-U",
        "org_qa",
      ],
    ],
    [
      "pg_ctl",
      [
        "-D",
        dir + "/pg",
        "-l",
        dir + "/pg.log",
        "-o",
        `-h 127.0.0.1 -p ${port} -k ${dir}`,
        "start",
      ],
    ],
  ]) {
    const r = spawnSync(cmd, args, { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    if (cmd === "pg_ctl") clusterStarted = true;
  }
  pool = new (dbRequire("pg").Pool)({
    connectionString: `postgresql://org_qa@127.0.0.1:${port}/postgres`,
    max: 8,
  });
  const owned = await pool.query("SHOW data_directory");
  assert.equal(
    await realpath(owned.rows[0].data_directory),
    await realpath(dir + "/pg"),
  );
  console.log(
    "PASS: migration target is this harness's newly created local cluster; no configured database URL used",
  );
  globalThis.__orgQaDb = dbRequire("drizzle-orm/node-postgres").drizzle(pool);
  globalThis.__orgQaPool = pool;
  const built = await require("esbuild").build({
    stdin: {
      contents: `export {default as app} from './artifacts/api-server/src/app';export * as schema from './lib/db/src/schema';export {createSession} from './lib/db/src/auth/session';export * as domain from './artifacts/api-server/src/lib/orgChart';export * as reference from './artifacts/api-server/src/lib/orgChartReference';export * as layout from './artifacts/data-app/src/lib/org-chart-layout';export {pdfTiles} from './artifacts/data-app/src/lib/org-chart-export';export * as hrmsApi from './artifacts/data-app/src/lib/hrms-api';export * as orgApi from './artifacts/data-app/src/lib/org-chart-api';export {queryClient} from './artifacts/data-app/src/lib/query-client';`,
      resolveDir: root,
      loader: "ts",
    },
    bundle: true,
    write: false,
    platform: "node",
    format: "cjs",
    loader: { ".jpeg": "dataurl" },
    external: [
      "pino",
      "pino-pretty",
      "thread-stream",
      "drizzle-orm",
      "drizzle-orm/pg-core",
    ],
    plugins: [
      {
        name: "owned-disposable-db",
        setup(build) {
          build.onLoad({ filter: /lib\/db\/src\/client\.ts$/ }, () => ({
            contents:
              "export const db=globalThis.__orgQaDb;export const pool=globalThis.__orgQaPool;",
            loader: "ts",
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
  const m = mod.exports;
  const { getTableConfig, PgDialect } = dbRequire("drizzle-orm/pg-core"),
    dialect = new PgDialect();
  const coreTables = new Set();
  for (const table of Object.values(m.schema)) {
    let config;
    try {
      config = getTableConfig(table);
    } catch {
      continue;
    }
    if (
      !config?.name ||
      coreTables.has(config.name) ||
      config.name.startsWith("hrms_org_") ||
      config.name.startsWith("hrms_rrf_") ||
      (config.name.startsWith("hrms_recruitment_") &&
        config.name !== "hrms_recruitment_requests")
    )
      continue;
    const columns = config.columns.map(
      (c) =>
        `${quote(c.name)} ${c.getSQLType()}${c.generated ? " GENERATED ALWAYS AS (" + dialect.sqlToQuery(typeof c.generated.as === "function" ? c.generated.as() : c.generated.as).sql + ") STORED" : ""}${c.primary ? " PRIMARY KEY" : ""}${c.notNull ? " NOT NULL" : ""}${c.isUnique ? " UNIQUE" : ""}${c.default !== undefined ? " DEFAULT " + (typeof c.default === "object" ? (typeof c.default.toQuery === "function" ? dialect.sqlToQuery(c.default).sql : Array.isArray(c.default) ? "'{}'" : "'" + JSON.stringify(c.default).replaceAll("'", "''") + "'") : typeof c.default === "string" ? "'" + c.default.replaceAll("'", "''") + "'" : c.default) : ""}`,
    );
    await pool.query(
      `CREATE TABLE ${quote(config.name)} (${columns.join(",")})`,
    );
    coreTables.add(config.name);
  }
  for (const file of [
    "20261104_recruitment_workflow.sql",
    "20261104_recruitment_qa_hardening.sql",
    "20261104_rrf_seven_stage_workflow.sql",
    "20261112_employee_nric_generated_index.sql",
  ])
    await pool.query(
      await readFile(root + "/lib/db/migrations/" + file, "utf8"),
    );
  for (let id = 1; id <= 7; id++)
    await pool.query(
      "INSERT INTO users(id,first_name,last_name,company_type,email,phone,password_hash,role,status,module_access,module_view_only,is_management,is_payroll_hr) VALUES($1,'Synthetic','Tester','lenog',$2,'QA','disabled',$3,$4,$5,$6,$7,$8)",
      [
        id,
        `org-${id}@example.test`,
        id === 1 ? "super_admin" : id === 2 ? "hr_super_admin" : "user",
        id === 6 ? "pending" : "approved",
        id === 5
          ? []
          : id === 7
            ? ["hr-administration"]
            : ["hrms", "hr-administration"],
        id === 4 ? ["hrms", "hr-administration"] : [],
        id === 1,
        id === 1,
      ],
    );
  await pool.query(
    "INSERT INTO companies(id,name) VALUES(1,'Synthetic LENOG')",
  );
  await pool.query(
    "INSERT INTO hrms_departments(id,name) VALUES(1,'Engineering'),(2,'Finance')",
  );
  await pool.query(
    "INSERT INTO hrms_sub_departments(id,department_id,name) VALUES(1,1,'Technical'),(2,2,'Accounting')",
  );
  for (const [id, name, department, exit] of [
    [1, "QA Chief", 1, null],
    [2, "QA Engineer", 1, null],
    [3, "QA Second Engineer", 1, null],
    [4, "QA Finance", 2, null],
    [5, "QA Former Employee", 1, "2026-01-01"],
    [6, "QA Parallel Engineer", 1, null],
  ])
    await pool.query(
      "INSERT INTO employees(id,emp_code,full_name,nric,position,department_id,employment_type,join_date,exit_date,email,phone) VALUES($1,$2,$3,$4,'Original title',$5,'FTE','2025-01-01',$6,'private@example.test','PRIVATE-PHONE')",
      [id, `QA-${id}`, name, `CONFIDENTIAL-NRIC-${id}`, department, exit],
    );
  await pool.query("SELECT setval(pg_get_serial_sequence('employees','id'),6)");
  await pool.query(
    "INSERT INTO employee_employment_history(employee_id,employment_type,position,start_date,end_date,remark) VALUES(1,'FTE','Historical title','2024-01-01','2024-12-31','Historical record must remain untouched')",
  );
  await pool.query(
    "INSERT INTO external_contracts(id,name) VALUES(1,'Synthetic historical contract')",
  );
  await pool.query(
    "INSERT INTO freelance_manpower(name,nric,bank_name,bank_account,position,remark) VALUES('QA Contractor','PRIVATE-NRIC','PRIVATE-BANK','PRIVATE-ACCOUNT','QA','Historical payroll fixture')",
  );
  await pool.query(
    "INSERT INTO freelance_categories(name,department) VALUES('QA Category','Engineering')",
  );
  await pool.query(
    "INSERT INTO freelance_payroll(manpower_id,category_id,category_name,details,year,subtotal,grand_total) VALUES(1,1,'QA Category','{}',2025,123.45,123.45)",
  );
  const sessions = {};
  for (let id = 1; id <= 7; id++)
    sessions[id] = (await m.createSession(id)).token;
  server = m.app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const host = `http://127.0.0.1:${server.address().port}`,
    base = "/api/hrms/organisation-chart";
  async function request(
    path = "",
    body,
    role = 1,
    expected = 200,
    method,
    headers = {},
  ) {
    const response = await fetch(
      host + (path.startsWith("/api/") ? path : base + path),
      {
        method: method ?? (body === undefined ? "GET" : "POST"),
        headers: {
          ...(role ? { cookie: "session=" + sessions[role] } : {}),
          ...(body === undefined ? {} : { "content-type": "application/json" }),
          ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
    );
    const result = await response.json();
    assert.equal(
      response.status,
      expected,
      `${path} ${role}: ${JSON.stringify(result)}`,
    );
    assertions++;
    return result;
  }
  const snapshot = async (table) =>
    (
      await pool.query(
        `SELECT md5(coalesce(string_agg(row_to_json(t)::text,',' ORDER BY row_to_json(t)::text),'')) digest FROM ${quote(table)} t`,
      )
    ).rows[0].digest;
  const protectedTables = [
    "employees",
    "users",
    "employee_employment_history",
    "external_contracts",
    "freelance_payroll",
    "freelance_manpower",
  ];
  const initial = Object.fromEntries(
    await Promise.all(protectedTables.map(async (t) => [t, await snapshot(t)])),
  );
  const migration = await readFile(
    root + "/lib/db/migrations/20261111_company_organisation_chart.sql",
    "utf8",
  );
  check(
    !/\b(DROP|ALTER|DELETE|UPDATE|INSERT|TRUNCATE)\b/i.test(
      migration.replace(/--[^\n]*/g, ""),
    ),
    "Migration must contain additive DDL only",
  );
  const backup = spawnSync(
    "pg_dump",
    [
      "-h",
      "127.0.0.1",
      "-p",
      String(port),
      "-U",
      "org_qa",
      "-d",
      "postgres",
      "-Fc",
      "-f",
      dir + "/before-org.dump",
    ],
    { encoding: "utf8" },
  );
  assert.equal(backup.status, 0, backup.stderr);
  await group(
    "Missing migration degrades safely; anonymous access denied",
    async () => {
      check((await request()).ready === false, "setup pending response");
      await request("", undefined, 0, 401);
    },
  );
  await pool.query("BEGIN");
  await pool.query(migration);
  await pool.query("COMMIT");
  await group(
    "Additive migration preserves existing synthetic records and installs FK constraints",
    async () => {
      for (const table of protectedTables)
        assert.equal(await snapshot(table), initial[table], table);
      check((await request()).ready, "migration ready");
      const fk = await pool.query(
        "SELECT count(*)::int n FROM pg_constraint WHERE contype='f' AND conrelid='hrms_org_assignments'::regclass",
      );
      check(fk.rows[0].n === 3, "Assignment FKs installed");
    },
  );
  const pos = (title, parentId = null, departmentId = null, capacity = 1) => ({
    id: randomUUID(),
    title,
    parentId,
    departmentId,
    subDepartmentId: null,
    displayOrder: 0,
    capacity,
    status: "active",
  });
  const ceo = pos("Chief Executive Officer"),
    manager = pos("Engineering Manager", ceo.id, 1),
    engineers = pos("Engineer", manager.id, 1, 2),
    finance = pos("Finance Executive", ceo.id, 2),
    vacant = pos("Chief Technical Officer", ceo.id);
  async function draft(
    operations,
    title = "Synthetic reviewed change",
    expected = 201,
    role = 1,
  ) {
    const current = await request();
    return request(
      "/admin/changes",
      { title, baseVersion: current.version, operations },
      role,
      expected,
    );
  }
  async function apply(operations) {
    const d = await draft(operations);
    await request(`/admin/changes/${d.id}/approve`, {}, 1);
    return d;
  }
  const assignment = (employeeId, positionId, managerEmployeeId = null) => ({
    type: "assign",
    assignment: { id: randomUUID(), employeeId, positionId, managerEmployeeId },
  });
  await group(
    "Draft isolation, approval, multi-occupancy and vacant positions",
    async () => {
      const pending = await request("/admin");
      check(
        pending.summary.totalPositions === 0 &&
          pending.summary.unassignedEligibleEmployees === 5,
        "unassigned Directory records are visible before any approved structure",
      );
      check(
        pending.unassignedEmployees.some(
          (e) => e.id === 4 && e.empCode === "QA-4",
        ) && !pending.unassignedEmployees.some((e) => e.id === 5),
        "eligible list uses stable employee IDs/codes and excludes inactive records",
      );
      const d = await draft(
        [engineers, manager, ceo, finance, vacant].map((position) => ({
          type: "position",
          position,
        })),
      );
      check((await request()).positions.length === 0, "draft must not leak");
      await request(`/admin/changes/${d.id}/approve`, {}, 2);
      await apply([
        assignment(1, ceo.id),
        assignment(2, manager.id, 1),
        assignment(3, engineers.id, 2),
        assignment(6, engineers.id, 2),
      ]);
      const chart = await request();
      check(chart.positions.length === 5, "all approved positions");
      const adminData = await request("/admin");
      assert.deepEqual(adminData.summary, {
        totalPositions: 5,
        assignedPositions: 3,
        vacantPositions: 2,
        unassignedEligibleEmployees: 1,
        assignmentsRequiringReview: 0,
      });
      check(
        adminData.version === chart.version &&
          adminData.unassignedEmployees[0].id === 4,
        "summary and assignment version come from the same authoritative snapshot",
      );
      const chief = chart.positions.find((p) => p.id === ceo.id).occupants[0];
      check(
        chief.empCode === "QA-1" &&
          chief.employmentType === "FTE" &&
          chief.employmentStatus === "active",
        "safe Directory code, type and active status are projected without copying records",
      );
      check(
        chart.positions.find((p) => p.id === vacant.id).vacant,
        "CTO vacancy retained",
      );
      check(
        chart.positions.find((p) => p.id === engineers.id).openPlaces === 0 &&
          chart.positions.find((p) => p.id === engineers.id).occupants
            .length === 2,
        "capacity supports multiple occupants",
      );
    },
  );
  await group(
    "Backend authentication, roles, status, origin and confidential-data protection",
    async () => {
      await request("", undefined, 0, 401);
      await request("", undefined, 5, 403);
      await request("", undefined, 6, 403);
      await request("", undefined, 7, 403);
      check(
        !(await request("", undefined, 4)).canAdmin,
        "viewer has no admin capability",
      );
      for (const role of [3, 4]) {
        await request("/admin", undefined, role, 403);
        await request("/admin/reference", undefined, role, 403);
        await request("/admin/changes", {}, role, 403);
        await request("/admin/audit", undefined, role, 403);
      }
      await request("/admin/changes", {}, 1, 403, "POST", {
        origin: "https://untrusted.invalid",
      });
      const text = JSON.stringify(await request("", undefined, 4));
      const adminText = JSON.stringify(await request("/admin"));
      for (const forbidden of [
        "nric",
        "birth",
        "bank",
        "password",
        "email",
        "phone",
        "CONFIDENTIAL",
        "PRIVATE",
        "exitReason",
      ]) {
        check(
          !text.toLowerCase().includes(forbidden.toLowerCase()),
          "No confidential field: " + forbidden,
        );
        check(
          !adminText.toLowerCase().includes(forbidden.toLowerCase()),
          "No confidential employee field in assignment queue: " + forbidden,
        );
      }
      check(
        (await request("/api/auth/me", undefined, 4)).user.id === 4,
        "real cookie authentication works",
      );
      await request("/api/auth/dev/login", { code: "anything" }, 0, 404);
      await request("/reference-preview", undefined, 1, 404);
    },
  );
  await group(
    "Cycle, self-reference, missing references, capacity and inactive-employee validation",
    async () => {
      await draft(
        [{ type: "position", position: { ...ceo, parentId: engineers.id } }],
        "cycle",
        400,
      );
      await draft(
        [{ type: "position", position: { ...ceo, parentId: ceo.id } }],
        "self",
        400,
      );
      await draft(
        [{ type: "position", position: { ...ceo, parentId: randomUUID() } }],
        "missing parent",
        400,
      );
      await draft([assignment(99999, engineers.id)], "missing employee", 400);
      await draft([assignment(5, engineers.id)], "inactive", 400);
      await draft([assignment(4, engineers.id)], "department mismatch", 400);
      await draft(
        [assignment(3, engineers.id, 3)],
        "employee self-report",
        400,
      );
      await draft(
        [assignment(3, engineers.id, 1)],
        "wrong manager position",
        400,
      );
      await draft(
        [{ type: "position", position: { ...manager, subDepartmentId: 2 } }],
        "bad team",
        400,
      );
      await draft([assignment(3, manager.id)], "capacity conflict", 400);
      await draft(
        [{ type: "position", position: { ...manager, status: "retired" } }],
        "retirement with children",
        400,
      );
    },
  );
  await group(
    "Stale proposals and concurrent approvals cannot overwrite structure",
    async () => {
      const a = await draft([
        { type: "position", position: { ...vacant, title: "CTO updated" } },
      ]);
      const b = await draft([
        {
          type: "position",
          position: { ...finance, title: "Finance updated" },
        },
      ]);
      const statuses = await Promise.all(
        [a, b].map((c) =>
          fetch(host + base + `/admin/changes/${c.id}/approve`, {
            method: "POST",
            headers: {
              cookie: "session=" + sessions[1],
              "content-type": "application/json",
            },
            body: "{}",
          }).then((r) => r.status),
        ),
      );
      assert.deepEqual(statuses.sort(), [200, 409]);
      assertions++;
      const chart = await request();
      check(
        chart.positions.find((p) => p.id === ceo.id).parentId === null,
        "root intact",
      );
    },
  );
  await group(
    "Failed audit insert rolls back approved structure and review status",
    async () => {
      const d = await draft([
        { type: "position", position: { ...vacant, title: "MUST ROLLBACK" } },
      ]);
      const before = JSON.stringify((await request()).positions);
      await pool.query(
        "CREATE FUNCTION org_qa_audit_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='apply' THEN RAISE EXCEPTION 'synthetic audit failure'; END IF; RETURN NEW; END $$",
      );
      await pool.query(
        "CREATE TRIGGER org_qa_fail_audit BEFORE INSERT ON hrms_org_audit_events FOR EACH ROW EXECUTE FUNCTION org_qa_audit_failure()",
      );
      const error = await request(`/admin/changes/${d.id}/approve`, {}, 1, 500);
      check(
        !JSON.stringify(error).includes("synthetic audit"),
        "sanitized error",
      );
      assert.equal(JSON.stringify((await request()).positions), before);
      check(
        (await request("/admin")).changes.find((c) => c.id === d.id).status ===
          "draft",
        "review rolled back",
      );
      await pool.query(
        "DROP TRIGGER org_qa_fail_audit ON hrms_org_audit_events",
      );
      await pool.query("DROP FUNCTION org_qa_audit_failure()");
      await request(`/admin/changes/${d.id}/reject`, {});
    },
  );
  await group(
    "Organisation writes preserve employees, accounts, contract, employment and payroll history",
    async () => {
      for (const table of protectedTables)
        assert.equal(await snapshot(table), initial[table], table);
      const events = await request("/admin/audit");
      check(
        events.some(
          (e) =>
            e.action === "apply" && e.before.positions && e.after.positions,
        ),
        "before/after audit retained",
      );
    },
  );
  await group(
    "Live name/title/photo changes and department transfer read through without copied employee data",
    async () => {
      const photo =
        "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2lL8AAAAASUVORK5CYII=";
      // These intentional employee changes affect disposable fixtures only.
      await request(
        "/api/hrms/employees/3",
        { fullName: "QA Updated Engineer", position: "Promoted title", photo },
        2,
        200,
        "PATCH",
      );
      const e = (await request()).positions
        .find((p) => p.id === engineers.id)
        .occupants.find((e) => e.id === 3);
      check(
        e.fullName === "QA Updated Engineer" &&
          e.position === "Promoted title" &&
          e.photo === photo,
        "live values reflected",
      );
      await request(
        "/api/hrms/employees/3",
        { departmentId: 2, subDepartmentId: null },
        2,
        200,
        "PATCH",
      );
      check(
        (await request()).positions
          .find((p) => p.id === engineers.id)
          .occupants.every((e) => e.id !== 3) &&
          !(await request()).positions.find((p) => p.id === engineers.id)
            .vacant,
        "transfer removes this occupant while retaining the other active occupant",
      );
      check(
        (await request("/admin")).issues.some(
          (i) => i.employeeId === 3 && /department/.test(i.reason),
        ),
        "transfer reconciliation",
      );
      const transferReview = await request("/admin");
      check(
        transferReview.unassignedEmployees.some((e) => e.id === 3) &&
          transferReview.summary.assignmentsRequiringReview === 1,
        "department transfer enters an administrator-only review queue until approved",
      );
      await apply([assignment(3, finance.id, 1)]);
      check(
        (await request()).positions.find((p) => p.id === finance.id)
          .occupants[0].departmentName === "Finance",
        "approved transfer placement",
      );
    },
  );
  await group(
    "Automatic matching previews Directory identities and requires explicit, current HR confirmation",
    async () => {
      const p = pos("Original title", ceo.id, 2);
      await apply([{ type: "position", position: p }]);
      for (const role of [3, 4])
        await request("/admin/matching/preview", { options: {} }, role, 403);
      await request("/admin/matching/preview", { options: {} }, 0, 401);
      const before = await snapshot("employees"),
        oldAssignments = (
          await pool.query("SELECT count(*)::int n FROM hrms_org_assignments")
        ).rows[0].n;
      let report = await request("/admin/matching/preview", { options: {} });
      check(
        report.matches.length === 1 && report.matches[0].employee.id === 4,
        "unique department/team/title uses the actual unassigned employee ID, not PDF names",
      );
      check(
        report.summary.existingApprovedEmployees === 4,
        "approved assignments win even where the current job-title label differs",
      );
      check(
        (await request()).positions.find((n) => n.id === p.id).vacant,
        "read-only proposals do not appear as approved occupancy",
      );
      assert.equal(await snapshot("employees"), before);
      check(
        (await pool.query("SELECT count(*)::int n FROM hrms_org_assignments"))
          .rows[0].n === oldAssignments,
        "matching preview performs no assignment writes",
      );
      await request(
        "/admin/matching/draft",
        { options: {}, fingerprint: report.fingerprint },
        1,
        400,
      );
      await request(
        "/admin/matching/draft",
        { options: {}, fingerprint: report.fingerprint, confirmed: true },
        3,
        403,
      );
      await request(
        "/api/hrms/employees/4",
        { fullName: "QA Finance Updated Matching Name" },
        2,
        200,
        "PATCH",
      );
      await request(
        "/admin/matching/draft",
        { options: {}, fingerprint: report.fingerprint, confirmed: true },
        1,
        409,
      );
      report = await request("/admin/matching/preview", { options: {} });
      check(
        report.matches[0].employee.fullName ===
          "QA Finance Updated Matching Name",
        "saved Directory name changes refresh proposed chart names on read",
      );
      await request(
        "/api/hrms/employees/4",
        { fullName: "QA Finance" },
        2,
        200,
        "PATCH",
      );
      report = await request("/admin/matching/preview", { options: {} });
      let d = await request(
        "/admin/matching/draft",
        { options: {}, fingerprint: report.fingerprint, confirmed: true },
        1,
        201,
      );
      await request(
        "/api/hrms/employees/4",
        {
          position: "Changed after matching preview",
          effectiveDate: "2026-11-05",
        },
        2,
        200,
        "PATCH",
      );
      await request(`/admin/changes/${d.id}/approve`, {}, 1, 400);
      await request(`/admin/changes/${d.id}/reject`, {});
      await request(
        "/api/hrms/employees/4",
        { position: "Original title", effectiveDate: "2026-11-06" },
        2,
        200,
        "PATCH",
      );
      report = await request("/admin/matching/preview", { options: {} });
      for (const employeeIds of [[], [4, 4], [1]])
        await request(
          "/admin/matching/draft",
          {
            options: {},
            fingerprint: report.fingerprint,
            confirmed: true,
            employeeIds,
          },
          1,
          400,
        );
      const saved = await snapshot("employees");
      d = await request(
        "/admin/matching/draft",
        {
          options: {},
          fingerprint: report.fingerprint,
          confirmed: true,
          employeeIds: [4],
        },
        1,
        201,
      );
      check(
        (await request()).positions.find((n) => n.id === p.id).vacant,
        "confirmed draft is still not a live assignment until HR approval",
      );
      await request(`/admin/changes/${d.id}/approve`, {});
      check(
        (await request()).positions.find((n) => n.id === p.id).occupants[0]
          .id === 4,
        "HR-approved automatic batch displays the real Directory record",
      );
      assert.equal(await snapshot("employees"), saved);
      await apply([{ type: "unassign", employeeId: 4 }]);
    },
  );
  await group(
    "Directory subdepartment/code changes synchronize and invalid team placements require approval",
    async () => {
      const idsBefore = (
        await pool.query("SELECT id FROM employees ORDER BY id")
      ).rows;
      const team = {
        ...pos("Technical team position", manager.id, 1),
        subDepartmentId: 1,
      };
      await apply([{ type: "position", position: team }]);
      await draft(
        [assignment(6, team.id, 2)],
        "Reject missing Directory team",
        400,
      );
      await request(
        "/api/hrms/employees/6",
        {
          subDepartmentId: 1,
          empCode: "QA-6-UPDATED",
          effectiveDate: "2026-11-01",
        },
        2,
        200,
        "PATCH",
      );
      await apply([assignment(6, team.id, 2)]);
      let occupant = (await request()).positions.find((p) => p.id === team.id)
        .occupants[0];
      check(
        occupant.id === 6 &&
          occupant.empCode === "QA-6-UPDATED" &&
          occupant.subDepartmentName === "Technical",
        "code and saved subdepartment read through to the existing stable employee",
      );
      await request(
        "/api/hrms/employees/6",
        { subDepartmentId: null, effectiveDate: "2026-11-02" },
        2,
        200,
        "PATCH",
      );
      check(
        (await request()).positions.find((p) => p.id === team.id).vacant,
        "team transfer suppresses incompatible occupancy without deleting the assignment history",
      );
      check(
        (await request("/admin")).issues.some(
          (i) => i.employeeId === 6 && i.kind === "ineligible",
        ),
        "team mismatch explicitly requires HR review",
      );
      await request(
        "/api/hrms/employees/6",
        { subDepartmentId: 1, effectiveDate: "2026-11-03" },
        2,
        200,
        "PATCH",
      );
      await apply([assignment(6, engineers.id, 2)]);
      assert.deepEqual(
        (await pool.query("SELECT id FROM employees ORDER BY id")).rows,
        idsBefore,
      );
      check(
        (
          await pool.query(
            "SELECT count(*)::int n FROM (SELECT employee_id FROM hrms_org_assignments WHERE ended_at IS NULL GROUP BY employee_id HAVING count(*) > 1) t",
          )
        ).rows[0].n === 0,
        "no duplicate employee identity or conflicting current assignment created",
      );
    },
  );
  await group(
    "Reporting changes, new employee registration, resignation, vacancies and retained assignment history",
    async () => {
      const alternate = pos("Alternate reporting position", ceo.id, 1);
      await apply([{ type: "position", position: alternate }]);
      await apply([{ type: "unassign", employeeId: 6 }]);
      const registered = await request(
        "/api/hrms/employees",
        {
          empCode: "QA-NEW",
          fullName: "QA New Employee",
          employmentType: "FTE",
          departmentId: 1,
          position: "New starter",
          joinDate: "2026-11-01",
        },
        2,
        201,
      );
      check(
        (await request("/admin")).unassignedEmployees.some(
          (e) => e.id === registered.id,
        ),
        "new Directory registration is immediately available without assigning a PDF name",
      );
      const registeredIds = (
        await pool.query("SELECT id FROM employees ORDER BY id")
      ).rows;
      await apply([assignment(registered.id, engineers.id, 2)]);
      check(
        (await request()).positions.find((p) => p.id === engineers.id)
          .occupants[0].id === registered.id,
        "new registered identity retained",
      );
      await apply([
        {
          type: "position",
          position: { ...engineers, parentId: alternate.id },
        },
        assignment(registered.id, engineers.id),
      ]);
      check(
        (await request()).positions.find((p) => p.id === engineers.id)
          .parentId === alternate.id,
        "reporting change read",
      );
      await apply([
        assignment(2, alternate.id, 1),
        assignment(registered.id, engineers.id, 2),
      ]);
      check(
        (await request()).positions.find((p) => p.id === engineers.id)
          .occupants[0].managerEmployeeId === 2,
        "approved specific reporting-manager change is reflected from stable Directory identities",
      );
      assert.deepEqual(
        (await pool.query("SELECT id FROM employees ORDER BY id")).rows,
        registeredIds,
      );
      await request(
        `/api/hrms/employees/${registered.id}`,
        { exitDate: "2026-11-11", exitType: "resignation" },
        2,
        200,
        "DELETE",
      );
      check(
        (await request()).positions.find((p) => p.id === engineers.id).vacant,
        "resignation leaves position vacant",
      );
      const history = await pool.query(
        "SELECT count(*)::int n FROM employees WHERE id=$1",
        [registered.id],
      );
      check(history.rows[0].n === 1, "employee not deleted");
      check(
        (
          await pool.query(
            "SELECT count(*)::int n FROM hrms_org_assignments WHERE employee_id=$1",
            [registered.id],
          )
        ).rows[0].n === 3,
        "old assignment periods retained",
      );
      for (const table of [
        "users",
        "external_contracts",
        "freelance_payroll",
        "freelance_manpower",
      ])
        assert.equal(await snapshot(table), initial[table], table);
      check(
        (
          await pool.query(
            "SELECT position FROM employee_employment_history WHERE employee_id=1",
          )
        ).rows[0].position === "Historical title",
        "pre-existing history untouched",
      );
    },
  );
  await group(
    "Returning employees cannot silently overfill a position that was filled during their absence",
    async () => {
      const returning = await request(
        "/api/hrms/employees",
        {
          empCode: "QA-RETURN",
          fullName: "QA Returning Employee",
          employmentType: "FTE",
          departmentId: 1,
          joinDate: "2026-01-01",
        },
        2,
        201,
      );
      const cover = await request(
        "/api/hrms/employees",
        {
          empCode: "QA-COVER",
          fullName: "QA Cover Employee",
          employmentType: "FTE",
          departmentId: 1,
          joinDate: "2026-01-01",
        },
        2,
        201,
      );
      const role = pos("Capacity review role", ceo.id, 1);
      await apply([
        { type: "position", position: role },
        assignment(returning.id, role.id, 1),
      ]);
      await request(
        `/api/hrms/employees/${returning.id}`,
        { exitDate: "2026-11-04", exitType: "resignation" },
        2,
        200,
        "DELETE",
      );
      await apply([assignment(cover.id, role.id, 1)]);
      await request(
        `/api/hrms/employees/${returning.id}/reinstate`,
        {},
        2,
        200,
      );
      const conflict = (await request()).positions.find(
        (p) => p.id === role.id,
      );
      check(
        conflict.requiresReview &&
          !conflict.vacant &&
          conflict.occupants.length === 0,
        "ambiguous occupancy is flagged for review, not fabricated as a vacancy or silently overfilled",
      );
      check(
        m.layout
          .chartSvg(m.layout.layoutChart([conflict]))
          .includes("Placement review required"),
        "conflicting placement is labelled honestly in cards and exports",
      );
      const review = await request("/admin");
      check(
        review.issues.filter((i) =>
          [returning.id, cover.id].includes(i.employeeId),
        ).length === 2 &&
          review.issues
            .filter((i) => [returning.id, cover.id].includes(i.employeeId))
            .every((i) => i.kind === "ineligible" && /capacity/.test(i.reason)),
        "both retained identities are available to HR for capacity review",
      );
      check(
        review.unassignedEmployees.some((e) => e.id === returning.id) &&
          review.unassignedEmployees.some((e) => e.id === cover.id),
        "both employees remain available for explicit reviewed placement",
      );
      await apply([{ type: "unassign", employeeId: returning.id }]);
      const resolved = (await request()).positions.find(
        (p) => p.id === role.id,
      );
      check(
        !resolved.requiresReview && resolved.occupants[0].id === cover.id,
        "explicit reviewed removal resolves ambiguity without changing employee data",
      );
      check(
        (
          await pool.query(
            "SELECT count(*)::int n FROM employees WHERE id=ANY($1)",
            [[returning.id, cover.id]],
          )
        ).rows[0].n === 2,
        "returning and cover employee records retained",
      );
    },
  );
  await group(
    "Existing routes: employees, offers, external contracts, payroll, dashboard and LOS status guards",
    async () => {
      check(
        (await request("/api/hrms/employees", undefined, 4)).length >= 4,
        "employee directory still reads",
      );
      await request("/api/hrms/dashboard", undefined, 1);
      await request("/api/hrms/recruitment/applications", undefined, 1);
      await request("/api/hr-administration/external", undefined, 1);
      await request("/api/hr-administration/payroll", undefined, 1);
      await request("/api/lenog-integration/v1/status", undefined, 0, 503);
    },
  );
  await group(
    "Complete reference template, department mapping and growing-chart geometry",
    async () => {
      const ref = await request("/admin/reference");
      check(
        ref.nodes.length === 78 && ref.departments.length === 8,
        "full PDF structure available to HR",
      );
      const safeReference = m.orgApi.referenceStructurePreview(ref);
      check(
        safeReference.positions.length === 78 &&
          safeReference.positions.every((p) => p.occupants.length === 0),
        "HR reference preview has no inferred employee assignments",
      );
      check(
        !JSON.stringify(safeReference).includes("referenceOccupant"),
        "PDF occupant hints are excluded from the explore preview",
      );
      assert.deepEqual(
        safeReference.positions.map((p) => [p.id, p.parentId]),
        m.reference.referencePreview().positions.map((p) => [p.id, p.parentId]),
      );
      const ids = Object.fromEntries(
        ref.nodes.map((n) => [n.key, randomUUID()]),
      );
      const nodes = ref.nodes.map((n, displayOrder) => ({
        id: ids[n.key],
        title: n.title,
        parentId: n.parentKey ? ids[n.parentKey] : null,
        departmentId: n.department ? 1 : null,
        departmentName: n.department,
        subDepartmentId: null,
        subDepartmentName: null,
        displayOrder,
        capacity: 1,
        status: "active",
        occupants: [],
        vacant: true,
        openPlaces: 1,
      }));
      const preview = m.reference.referencePreview();
      const overview = m.layout.overviewNodes(preview.positions);
      check(
        overview.length === 14,
        "overview contains leadership and eight department entry points",
      );
      check(
        overview.filter((n) => n.parentId === "reference:ceo").length === 5,
        "five executive branches come from structure",
      );
      const engineering = m.layout.selectNodes(
        preview.positions,
        "",
        String(preview.departments.find((d) => d.name === "Engineering").id),
      );
      check(
        engineering.length === 9 &&
          engineering.some((n) => n.id === "reference:ceo") &&
          !engineering.some((n) => n.id === "reference:sales"),
        "department navigation preserves management chain and removes unrelated branches",
      );
      const technical = m.layout.branchNodes(
        preview.positions,
        "reference:cto",
      );
      check(
        technical.some((n) => n.id === "reference:rd") &&
          technical.some((n) => n.id === "reference:engineering") &&
          !technical.some((n) => n.id === "reference:coo"),
        "technical branch is derived from actual reporting links",
      );
      const layout = m.layout.layoutChart(nodes);
      check(
        layout.nodes.length === 78 && layout.edges.length === 77,
        "every reference position connected",
      );
      const compact = m.layout.layoutChart(nodes, new Set(), "compact");
      check(
        compact.width < layout.width * 0.6,
        "Adaptive Compact rows substantially reduce full-company width",
      );
      check(
        compact.width < 2920 && compact.height < 3125,
        "Adaptive reference layout reduces both dimensions versus the previous 2920x3125 Compact view",
      );
      check(
        compact.nodes.length === 78 && compact.edges.length === 77,
        "Compact preserves every position and reporting edge",
      );
      assert.deepEqual(
        compact.edges
          .map((e) => [e.parent.node.id, e.child.node.id].join(":"))
          .sort(),
        layout.edges
          .map((e) => [e.parent.node.id, e.child.node.id].join(":"))
          .sort(),
      );
      for (const a of compact.nodes)
        for (const b of compact.nodes)
          if (a !== b)
            check(
              a.x + compact.cardWidth <= b.x ||
                b.x + compact.cardWidth <= a.x ||
                a.y + a.height <= b.y ||
                b.y + b.height <= a.y,
              "Compact cards never overlap",
            );
      const compactTiles = m.pdfTiles(compact);
      check(
        new Set(compactTiles.flatMap((t) => t.nodes.map((n) => n.node.id)))
          .size === 78,
        "All adaptive Compact cards appear whole on PDF pages",
      );
      for (const tile of compactTiles)
        for (const n of tile.nodes)
          check(
            n.x >= tile.left &&
              n.x + compact.cardWidth <= tile.left + tile.width &&
              n.y >= tile.top &&
              n.y + n.height <= tile.top + tile.height,
            "Compact PDF cards are not clipped",
          );
      const tiles = m.pdfTiles(layout),
        covered = new Set(tiles.flatMap((t) => t.nodes.map((n) => n.node.id)));
      check(
        covered.size === 78,
        "every position appears whole on at least one PDF sheet",
      );
      for (const tile of tiles)
        for (const node of tile.nodes)
          check(
            node.x >= tile.left &&
              node.x + m.layout.CARD_WIDTH <= tile.left + tile.width &&
              node.y >= tile.top &&
              node.y + node.height <= tile.top + tile.height,
            "PDF sheets never cut through cards",
          );
      for (const a of layout.nodes)
        for (const b of layout.nodes)
          if (a !== b)
            check(
              a.x + m.layout.CARD_WIDTH <= b.x ||
                b.x + m.layout.CARD_WIDTH <= a.x ||
                a.y + a.height <= b.y ||
                b.y + b.height <= a.y,
              "no card overlap",
            );
      check(
        m.layout.selectNodes(nodes, "QAQC", "").length > 1,
        "title search retains ancestors",
      );
      const d = await draft(
        nodes.map(
          ({
            departmentName,
            subDepartmentName,
            occupants,
            vacant,
            openPlaces,
            ...position
          }) => ({ type: "position", position }),
        ),
        "Reference draft without assignments",
      );
      check(
        (await request()).positions.length < 78,
        "reference draft is not official",
      );
      await request(`/admin/changes/${d.id}/reject`, {});
    },
  );
  await group(
    "Successful HRMS mutations invalidate chart queries; reads and failed saves do not",
    async () => {
      const originalFetch = globalThis.fetch;
      globalThis.fetch = (path, init = {}) =>
        originalFetch(String(path).startsWith("/") ? host + path : path, {
          ...init,
          headers: { ...init.headers, cookie: "session=" + sessions[1] },
        });
      const key = ["hrms-organisation-chart", "official"];
      try {
        m.queryClient.setQueryData(key, { synthetic: true });
        await m.hrmsApi.listEmployees();
        check(
          !m.queryClient.getQueryState(key).isInvalidated,
          "read leaves chart valid",
        );
        await m.hrmsApi.updateEmployee(1, {
          position: "Wrapper updated title",
        });
        check(
          m.queryClient.getQueryState(key).isInvalidated,
          "employee save invalidates chart",
        );
        m.queryClient.setQueryData(key, { synthetic: true });
        await assert.rejects(() =>
          m.hrmsApi.updateEmployee(99999, { fullName: "Does not exist" }),
        );
        check(
          !m.queryClient.getQueryState(key).isInvalidated,
          "failed save does not invalidate",
        );
        await m.hrmsApi.updateDepartment(2, { name: "Finance" });
        check(
          m.queryClient.getQueryState(key).isInvalidated,
          "reference save invalidates",
        );
        for (const path of [
          "/api/hrms/employees",
          "/api/hrms/employees/1",
          "/api/hrms/employees/1/reinstate",
          "/api/hrms/sub-departments/1",
          "/api/hrms/recruitment/rrf-workflow/candidates/1/complete",
        ]) {
          m.queryClient.setQueryData(key, { synthetic: true });
          m.orgApi.refreshOrgChart(path, { method: "POST" });
          check(
            m.queryClient.getQueryState(key).isInvalidated,
            "source mutation invalidates: " + path,
          );
        }
      } finally {
        globalThis.fetch = originalFetch;
        m.queryClient.clear();
      }
    },
  );
  await group(
    "Current payroll API creates, signs and finalises a new synthetic batch without altering historical payroll",
    async () => {
      const old = (
        await pool.query(
          "SELECT row_to_json(p) data FROM freelance_payroll p WHERE id=1",
        )
      ).rows[0].data;
      const p = "/api/hr-administration/payroll";
      const record = await request(
        p + "/records",
        {
          manpowerId: 1,
          categoryId: 1,
          name: "QA Contractor",
          nric: "PRIVATE-NRIC",
          bankName: "PRIVATE-BANK",
          bankAccount: "PRIVATE-ACCOUNT",
          position: "QA",
          reference: "QA-ORG-REGRESSION",
          pic: "QA PIC",
          mode: "hourly",
          rate: 20,
          hours1: 8,
          hours15: 0,
          hours2: 0,
          lumpSum: 0,
          adjustment: 0,
          adjustment2: 0,
          remark: "Disposable regression fixture",
          year: 2026,
          month: 11,
        },
        1,
        201,
      );
      let batch = await request(
        p + "/batches",
        {
          name: "QA organisation regression",
          approverId: 1,
          reviewerId: null,
          entries: [{ id: record.id, version: record.version }],
        },
        1,
        201,
      );
      batch = await request(p + `/batches/${batch.id}/sign`, {
        version: batch.version,
        step: "prepared",
      });
      batch = await request(p + `/batches/${batch.id}/sign`, {
        version: batch.version,
        step: "approved",
      });
      batch = await request(p + `/batches/${batch.id}/finalise`, {
        version: batch.version,
        expectedPaymentDate: "2026-11-30",
      });
      check(
        batch.paymentStatus === "DONE",
        "current payroll lifecycle still functions",
      );
      assert.deepEqual(
        (
          await pool.query(
            "SELECT row_to_json(p) data FROM freelance_payroll p WHERE id=1",
          )
        ).rows[0].data,
        old,
      );
    },
  );
  if (process.argv.includes("--regression")) {
    for (const script of [
      "freelance-payroll.integration.mjs",
      "payroll-workflow.integration.mjs",
    ])
      await group("Isolated existing regression: " + script, async () => {
        // Each payroll script now proves ownership of its own fresh cluster.
        // Execute the actual file; no source rewriting or fixed test port.
        const child = spawnSync(
          process.execPath,
          [root + "/scripts/" + script],
          {
            cwd: root,
            encoding: "utf8",
            env: {
              ...process.env,
              PAYROLL_BROWSER: "0",
              PAYROLL_WORKFLOW_BROWSER: "0",
              PAYROLL_SOURCE_IMPORT: "0",
            },
            timeout: 60000,
            maxBuffer: 4_000_000,
          },
        );
        if (child.status !== 0) {
          results.push({
            name: "Existing regression failure: " + script,
            status: "FAILED",
            detail: (child.stdout + child.stderr).slice(-2500),
          });
          console.log(
            "FAILED: existing regression",
            script,
            (child.stdout + child.stderr).slice(-1200),
          );
          return false;
        }
        console.log(child.stdout.trim().split("\n").slice(-2).join("\n"));
      });
  }
  if (process.argv.includes("--browser")) {
    await cp(root + "/artifacts/data-app/dist/public", dir + "/web", {
      recursive: true,
    });
    m.app.use(require("express").static(dir + "/web"));
    m.app.get(/^(?!\/api).*/, (_req, res) =>
      res.sendFile(dir + "/web/index.html"),
    );
    const { orgChartBrowser } = await import("./org-chart.browser.mjs");
    await group(
      "Chromium UI, pan/zoom/search/filter/profile/administration and PDF/PNG downloads",
      () =>
        orgChartBrowser({
          host,
          dir,
          sessions,
          request,
          ids: {
            ceo: ceo.id,
            manager: manager.id,
            engineers: engineers.id,
            finance: finance.id,
          },
        }),
    );
  }
  await group(
    "Protected pre-migration backup restores into a second owned disposable database",
    async () => {
      await pool.query("CREATE DATABASE org_qa_restore");
      const restored = spawnSync(
        "pg_restore",
        [
          "-h",
          "127.0.0.1",
          "-p",
          String(port),
          "-U",
          "org_qa",
          "-d",
          "org_qa_restore",
          "--no-owner",
          "--no-privileges",
          dir + "/before-org.dump",
        ],
        { encoding: "utf8" },
      );
      assert.equal(restored.status, 0, restored.stderr);
      const recovery = new (dbRequire("pg").Pool)({
        connectionString: `postgresql://org_qa@127.0.0.1:${port}/org_qa_restore`,
      });
      try {
        for (const table of protectedTables) {
          const result = await recovery.query(
            `SELECT md5(coalesce(string_agg(row_to_json(t)::text,',' ORDER BY row_to_json(t)::text),'')) digest FROM ${quote(table)} t`,
          );
          assert.equal(
            result.rows[0].digest,
            initial[table],
            table + " restored exactly",
          );
          assertions++;
        }
      } finally {
        await recovery.end();
      }
    },
  );
  await group(
    "Initial reference matching bulk requires reviewed department mappings and preserves Directory data",
    async () => {
      const before = Object.fromEntries(
        await Promise.all(
          protectedTables.map(async (t) => [t, await snapshot(t)]),
        ),
      );
      await pool.query(
        "TRUNCATE hrms_org_audit_events,hrms_org_change_sets,hrms_org_assignments,hrms_org_positions",
      );
      const first = await request("/admin/matching/preview", { options: {} });
      check(
        first.initialStructure &&
          first.chart.positions.length === 78 &&
          first.blockers.length > 0,
        "empty configured structure offers a labelled preview, not seeded assignments",
      );
      const departmentMapping = Object.fromEntries(
        [...m.reference.orgReference.departments, "$leadership"].map((name) => [
          name,
          name === "Finance" ? 2 : 1,
        ]),
      );
      let options = { departmentMapping };
      const mapped = await request("/admin/matching/preview", { options });
      const target = mapped.positions.find(
        (p) => p.title === "Finance Head of Department",
      );
      options = {
        ...options,
        titleMappings: [
          {
            positionId: target.positionId,
            targetTitle: target.title,
            sourceTitle: "Original title",
            departmentId: 2,
            subDepartmentId: null,
          },
        ],
      };
      const reviewed = await request("/admin/matching/preview", { options });
      check(
        !reviewed.blockers.length &&
          reviewed.matches.some((m) => m.employee.id === 4),
        "explicit scope/title mapping produces a reviewable candidate, without name matching",
      );
      const d = await request(
        "/admin/matching/draft",
        { options, fingerprint: reviewed.fingerprint, confirmed: true },
        1,
        201,
      );
      check(
        (await request()).positions.length === 0,
        "initial bulk remains a draft pending HR approval",
      );
      await request(`/admin/changes/${d.id}/approve`, {});
      const current = await request();
      check(
        current.positions.length === 78 &&
          current.positions.some((p) => p.occupants.some((e) => e.id === 4)),
        "confirmed bulk installs positions and unique employee links together using existing additive storage",
      );
      for (const t of protectedTables)
        assert.equal(
          await snapshot(t),
          before[t],
          t + " preserved by initial bulk",
        );
    },
  );
  await group(
    "Development rollback removes only new tables; reinstall succeeds without changing legacy data",
    async () => {
      const before = Object.fromEntries(
        await Promise.all(
          protectedTables.map(async (t) => [t, await snapshot(t)]),
        ),
      );
      await pool.query(
        "BEGIN; DROP TABLE hrms_org_audit_events; DROP TABLE hrms_org_change_sets; DROP TABLE hrms_org_assignments; DROP TABLE hrms_org_positions; COMMIT;",
      );
      check(!(await request()).ready, "pending state after isolated rollback");
      for (const table of protectedTables)
        assert.equal(await snapshot(table), before[table], table);
      await pool.query(migration);
      check((await request()).ready, "clean reinstall");
    },
  );
  if (process.argv.includes("--browser")) {
    const { orgChartBrowser } = await import("./org-chart.browser.mjs");
    await group(
      "Initial reference wizard uses explicit drafts, rejection and approval without employee changes",
      async () => {
        const before = Object.fromEntries(
          await Promise.all(
            protectedTables.map(async (t) => [t, await snapshot(t)]),
          ),
        );
        await orgChartBrowser({
          host,
          dir,
          sessions,
          request,
          ids: {},
          initialOnly: true,
        });
        for (const table of protectedTables)
          assert.equal(
            await snapshot(table),
            before[table],
            table + " preserved by reference wizard",
          );
        const approved = await request();
        check(
          approved.positions.length === 78 &&
            approved.positions.reduce((n, p) => n + p.occupants.length, 0) ===
              0,
          "explicit structure approval installs only 78 vacant positions",
        );
        const refs = await request("/admin/reference");
        const byTitleOrder = [...approved.positions].sort(
          (a, b) => a.displayOrder - b.displayOrder,
        );
        for (const [i, node] of refs.nodes.entries()) {
          const position = byTitleOrder[i];
          check(position.title === node.title, "reference title retained");
          check(
            (approved.positions.find((p) => p.id === position.parentId)
              ?.displayOrder ?? null) ===
              (node.parentKey
                ? refs.nodes.findIndex((p) => p.key === node.parentKey)
                : null),
            "exact reference reporting relationship retained",
          );
        }
      },
    );
  }
  await mkdir(root + "/.local/org-chart-qa", { recursive: true });
  await writeFile(
    root + "/.local/org-chart-qa/results.json",
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        database: "self-created disposable localhost cluster",
        assertions,
        results,
      },
      null,
      2,
    ),
  );
  console.log(
    `Completed: ${results.filter((r) => r.status === "PASSED").length} PASSED, ${results.filter((r) => r.status === "FAILED").length} FAILED groups; ${assertions} HTTP and semantic assertions. No configured database contacted.`,
  );
  if (results.some((r) => r.status === "FAILED")) process.exitCode = 1;
} finally {
  if (server) await new Promise((r) => server.close(r));
  await pool?.end();
  if (clusterStarted)
    spawnSync("pg_ctl", ["-D", dir + "/pg", "-m", "fast", "stop"], {
      stdio: "ignore",
    });
  await rm(dir, { recursive: true, force: true });
  delete globalThis.__orgQaDb;
  delete globalThis.__orgQaPool;
}
