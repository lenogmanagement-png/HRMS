/** Read-only release preflight by default. The only write mode is a guarded,
 * backed-up four-table migration to the running local DEVELOPMENT API target.
 * The live connection is ALWAYS read-only. Never seeds employees or structure.
 */
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import {
  readFile,
  readdir,
  readlink,
  mkdir,
  writeFile,
  chmod,
} from "node:fs/promises";
import { spawn } from "node:child_process";
import path from "node:path";
const require = createRequire(
  new URL("../lib/db/package.json", import.meta.url),
);
const root = path.resolve(import.meta.dirname, "..");
const { Client } = require("pg");
const args = process.argv.slice(2);
if (args.some((a) => !["--check", "--apply-development"].includes(a)))
  throw Error(
    "Use --check or --apply-development only. Production migration is not supported.",
  );
const apply = args.includes("--apply-development");
const target = process.env.APP_DATABASE_URL || process.env.DATABASE_URL;
const live = process.env.LIVE_DATABASE_URL;
const directory = path.join(root, ".local/org-chart-release");
const orgTables = [
  "hrms_org_positions",
  "hrms_org_assignments",
  "hrms_org_change_sets",
  "hrms_org_audit_events",
];
const migrationName = "20261111_company_organisation_chart.sql";
const hash = (v) => createHash("sha256").update(String(v)).digest("hex");
const quote = (v) => '"' + v.replaceAll('"', '""') + '"';
const normalize = (v) =>
  String(v ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
const requiredColumns = {
  employees: [
    "id",
    "full_name",
    "position",
    "department_id",
    "photo",
    "exit_date",
  ],
  users: ["id"],
  hrms_departments: ["id", "name"],
  hrms_sub_departments: ["id", "department_id", "name"],
};
function endpoint(value) {
  const u = new URL(value);
  if (!["postgres:", "postgresql:"].includes(u.protocol))
    throw Error("Invalid database URL protocol");
  return {
    host: u.hostname,
    port: Number(u.port || 5432),
    database: decodeURIComponent(u.pathname.slice(1)),
    sslmode: u.searchParams.get("sslmode") ?? "unspecified",
  };
}
async function save(name, value) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o700);
  const file = path.join(directory, name);
  await writeFile(file, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
  await chmod(file, 0o600);
}
async function readOnly(url, fn) {
  const client = new Client({
    connectionString: url,
    connectionTimeoutMillis: 10000,
  });
  try {
    await client.connect();
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await client.query("SET LOCAL statement_timeout='15s'");
    const result = await fn(client);
    await client.query("ROLLBACK");
    return result;
  } finally {
    await client.end().catch(() => {});
  }
}
async function metadata(url, isDevelopment = false) {
  return readOnly(url, async (c) => {
    const identity = (
      await c.query(
        "SELECT current_database() database, inet_server_addr()::text server_address, current_setting('server_version') version, current_setting('transaction_read_only') read_only, (SELECT system_identifier::text FROM pg_control_system()) cluster_id",
      )
    ).rows[0];
    const columns = (
      await c.query(
        "SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_schema='public' ORDER BY table_name,ordinal_position",
      )
    ).rows;
    const missing = Object.entries(requiredColumns).flatMap(([table, names]) =>
      names
        .filter(
          (name) =>
            !columns.some(
              (c) => c.table_name === table && c.column_name === name,
            ),
        )
        .map((name) => table + "." + name),
    );
    const types = Object.keys(requiredColumns).filter(
      (table) =>
        columns.find((c) => c.table_name === table && c.column_name === "id")
          ?.data_type !== "integer",
    );
    const result = {
      endpoint: endpoint(url),
      clusterFingerprint: hash(identity.cluster_id).slice(0, 16),
      serverVersion: identity.version,
      serverAddressFingerprint: identity.server_address
        ? hash(identity.server_address).slice(0, 16)
        : null,
      unixSocketServer: identity.server_address === null,
      readOnly: identity.read_only === "on",
      tables: [...new Set(columns.map((c) => c.table_name))],
      columns,
      missingRequiredColumns: missing,
      nonIntegerReferenceIds: types,
      orgTablesPresent: orgTables.filter((t) =>
        columns.some((c) => c.table_name === t),
      ),
    };
    result.departments = (
      await c.query(
        "SELECT id,name,active FROM hrms_departments ORDER BY sort_order,id",
      )
    ).rows;
    if (isDevelopment) {
      // Authorised reconciliation uses only organisation fields, never NRIC/payroll/contact data.
      result.employees = (
        await c.query(
          "SELECT id,full_name,position,department_id,exit_date FROM employees ORDER BY id",
        )
      ).rows;
      result.positions =
        result.orgTablesPresent.length === 4
          ? (
              await c.query(
                "SELECT id,title,parent_id,department_id,status,capacity FROM hrms_org_positions ORDER BY display_order,id",
              )
            ).rows
          : [];
      result.assignments =
        result.orgTablesPresent.length === 4
          ? (
              await c.query(
                "SELECT id,position_id,employee_id,manager_employee_id FROM hrms_org_assignments WHERE ended_at IS NULL",
              )
            ).rows
          : [];
    }
    return result;
  });
}
async function runningDevelopmentApi() {
  const pids = [];
  for (const pid of (await readdir("/proc")).filter((v) => /^\d+$/.test(v))) {
    try {
      if (
        (await readlink(`/proc/${pid}/cwd`)) !==
        path.join(root, "artifacts/api-server")
      )
        continue;
      const command = (await readFile(`/proc/${pid}/cmdline`, "utf8")).split(
        "\0",
      );
      if (
        !command.some(
          (s) => s.endsWith("dist/index.mjs") || s.endsWith("scripts/dev.mjs"),
        )
      )
        continue;
      const environment = Object.fromEntries(
        (await readFile(`/proc/${pid}/environ`, "utf8"))
          .split("\0")
          .filter((s) => s.includes("="))
          .map((s) => [
            s.slice(0, s.indexOf("=")),
            s.slice(s.indexOf("=") + 1),
          ]),
      );
      if (
        environment.NODE_ENV === "development" &&
        (environment.APP_DATABASE_URL || environment.DATABASE_URL) === target
      )
        pids.push(Number(pid));
    } catch {
      /* Other processes may exit during inspection. */
    }
  }
  return pids;
}
function publicMetadata(m) {
  const { employees, positions, assignments, departments, columns, ...safe } =
    m;
  return safe;
}
async function sourceCompatibility(metadata) {
  const appRequire = createRequire(
    path.join(root, "artifacts/api-server/package.json"),
  );
  const built = await appRequire("esbuild").build({
    entryPoints: [path.join(root, "lib/db/src/schema/index.ts")],
    bundle: true,
    write: false,
    platform: "node",
    format: "cjs",
    external: ["drizzle-orm", "drizzle-orm/pg-core"],
  });
  const mod = { exports: {} };
  new Function("require", "module", "exports", built.outputFiles[0].text)(
    require,
    mod,
    mod.exports,
  );
  const { getTableConfig } = require("drizzle-orm/pg-core"),
    expected = new Map();
  for (const value of Object.values(mod.exports)) {
    try {
      const table = getTableConfig(value);
      if (table?.name)
        expected.set(
          table.name,
          table.columns.map((c) => c.name),
        );
    } catch {}
  }
  const missingTables = [...expected.keys()]
    .filter((t) => !metadata.tables.includes(t))
    .sort();
  const missingColumns = [...expected.entries()].flatMap(([table, names]) =>
    !metadata.tables.includes(table)
      ? []
      : names
          .filter(
            (name) =>
              !metadata.columns.some(
                (c) => c.table_name === table && c.column_name === name,
              ),
          )
          .map((column) => ({ table, column })),
  );
  return {
    missingOrganisationTables: missingTables.filter((t) =>
      orgTables.includes(t),
    ),
    missingOtherTables: missingTables.filter((t) => !orgTables.includes(t)),
    missingColumns,
  };
}
async function runPgDump(url, file) {
  const u = new URL(url);
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith("PG")),
  );
  Object.assign(env, {
    PGHOST: u.hostname,
    PGPORT: u.port || "5432",
    PGDATABASE: decodeURIComponent(u.pathname.slice(1)),
    PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password),
    PGCONNECT_TIMEOUT: "10",
  });
  for (const [parameter, variable] of [
    ["sslmode", "PGSSLMODE"],
    ["host", "PGHOST"],
    ["port", "PGPORT"],
  ])
    if (u.searchParams.has(parameter))
      env[variable] = u.searchParams.get(parameter);
  await new Promise((resolve, reject) => {
    const child = spawn(
      "pg_dump",
      ["--format=custom", "--no-owner", "--no-privileges", "--file", file],
      { env, stdio: ["ignore", "ignore", "pipe"] },
    );
    child.stderr.resume();
    child.on("error", () => reject(Error("Private backup could not start")));
    child.on("exit", (code) =>
      code === 0
        ? resolve()
        : reject(Error("Private backup failed; migration refused")),
    );
  });
  await chmod(file, 0o600);
}
async function migrate(development, production, pids) {
  if (
    process.env.NODE_ENV === "production" ||
    !pids.length ||
    !["helium", "localhost", "127.0.0.1", "::1", "[::1]"].includes(
      development.endpoint.host,
    ) ||
    !development.unixSocketServer ||
    development.clusterFingerprint === production.clusterFingerprint
  )
    throw Error("Development isolation guard failed; no migration executed");
  if (
    development.missingRequiredColumns.length ||
    development.nonIntegerReferenceIds.length
  )
    throw Error("Development base schema incompatible; no migration executed");
  if (development.orgTablesPresent.length === 4)
    return { status: "ALREADY INSTALLED", writes: false };
  if (development.orgTablesPresent.length)
    throw Error("Partial organisation installation; manual review required");
  const migration = await readFile(
    path.join(root, "lib/db/migrations", migrationName),
    "utf8",
  );
  const statements = migration
    .replace(/--[^\n]*/g, "")
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);
  if (
    statements.length !== 7 ||
    statements.some(
      (s) => !/^CREATE (TABLE|(?:UNIQUE )?INDEX)\s+\w+/i.test(s),
    ) ||
    /\b(DROP|ALTER|DELETE|UPDATE|INSERT|TRUNCATE)\b/i.test(
      statements.join("\n"),
    )
  )
    throw Error("Migration is not the reviewed additive DDL");
  // Make the backup with credentials only in the child environment, never argv/logs.
  const backup = path.join(directory, `before-organisation-${Date.now()}.dump`);
  await runPgDump(target, backup);
  const c = new Client({
    connectionString: target,
    connectionTimeoutMillis: 10000,
  });
  let transaction = false;
  try {
    await c.connect();
    await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
    transaction = true;
    await c.query(
      "SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s'",
    );
    const identity = (
      await c.query("SELECT system_identifier::text FROM pg_control_system()")
    ).rows[0];
    if (
      hash(identity.system_identifier).slice(0, 16) !==
      development.clusterFingerprint
    )
      throw Error("Target identity changed; migration refused");
    const tables = (
      await c.query(
        "SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename NOT LIKE 'hrms_org_%' AND tablename NOT IN ('sessions','login_logs','odos_sync_outbox') ORDER BY tablename",
      )
    ).rows.map((r) => r.tablename);
    const fingerprints = async () => {
      const result = {};
      for (const table of tables)
        result[table] = (
          await c.query(
            `SELECT count(*)::text count,md5(coalesce(string_agg(h,',' ORDER BY h),'')) digest FROM (SELECT md5(row_to_json(t)::text) h FROM public.${quote(table)} t) s`,
          )
        ).rows[0];
      return result;
    };
    const before = await fingerprints();
    await c.query(migration);
    const after = await fingerprints();
    if (JSON.stringify(before) !== JSON.stringify(after))
      throw Error("Legacy data integrity check failed; migration rolled back");
    await c.query("COMMIT");
    transaction = false;
    return {
      status: "PASSED",
      writes: "four new organisation tables and three indexes only",
      migration: migrationName,
      migrationSha256: hash(migration),
      backup: path.relative(root, backup),
      unchangedLegacyTables: tables.length,
      before,
      after,
    };
  } finally {
    if (transaction) await c.query("ROLLBACK").catch(() => {});
    await c.end();
  }
}
async function reconciliation(development) {
  const build = await createRequire(
    path.join(root, "artifacts/api-server/package.json"),
  )("esbuild").build({
    entryPoints: [
      path.join(root, "artifacts/api-server/src/lib/orgChartReference.ts"),
    ],
    bundle: true,
    write: false,
    platform: "node",
    format: "cjs",
  });
  const mod = { exports: {} };
  new Function("module", "exports", build.outputFiles[0].text)(
    mod,
    mod.exports,
  );
  const reference = mod.exports.orgReference;
  const departments = reference.departments.map((name) => {
    const matches = development.departments.filter(
      (d) => d.active && normalize(d.name) === normalize(name),
    );
    return {
      reference: name,
      existingDepartmentId: matches.length === 1 ? matches[0].id : null,
      status:
        matches.length === 1
          ? "EXACT NAME MATCH — HR REVIEW"
          : "UNMAPPED — HR DECISION REQUIRED",
    };
  });
  const positions = reference.nodes.map((n) => {
    const placeholder = ["name", "tbf", "unassigned"].includes(
      normalize(n.referenceOccupant),
    );
    const matches = placeholder
      ? []
      : development.employees.filter(
          (e) => normalize(e.full_name) === normalize(n.referenceOccupant),
        );
    return {
      ...n,
      departmentMapping:
        departments.find((d) => d.reference === n.department) ?? null,
      verifiedEmployeeAssignment: null,
      status: placeholder
        ? "REFERENCE PLACEHOLDER — VACANT UNTIL HR CONFIRMS"
        : matches.length === 1
          ? "NAME CANDIDATE ONLY — VERIFY EMPLOYMENT, TITLE AND DEPARTMENT"
          : matches.length > 1
            ? "AMBIGUOUS NAME — HR REVIEW"
            : "NO NAME MATCH — HR REVIEW",
      candidatesForHrReview: matches.map((e) => ({
        employeeId: e.id,
        fullName: e.full_name,
        currentJobTitle: e.position,
        currentDepartmentId: e.department_id,
        currentDepartment:
          development.departments.find((d) => d.id === e.department_id)?.name ??
          null,
        active: !e.exit_date,
      })),
    };
  });
  const review = {
    generatedAt: new Date().toISOString(),
    source: reference.source,
    warning: reference.warning,
    employeeSource: "development only; live employee records not queried",
    departments,
    positions,
    approvedPositionCount: development.positions.length,
    currentAssignmentCount: development.assignments.length,
  };
  await save("mapping-review.json", review);
  return {
    referencePositions: positions.length,
    exactDepartmentMatches: departments.filter((d) => d.existingDepartmentId)
      .length,
    unmappedDepartments: departments
      .filter((d) => !d.existingDepartmentId)
      .map((d) => d.reference),
    referencePlaceholders: positions.filter(
      (p) => !p.candidatesForHrReview.length && /PLACEHOLDER/.test(p.status),
    ).length,
    nameCandidatesForReview: positions.filter(
      (p) => p.candidatesForHrReview.length === 1,
    ).length,
    noNameMatch: positions.filter((p) => /NO NAME MATCH/.test(p.status)).length,
    approvedPositions: development.positions.length,
    currentAssignments: development.assignments.length,
    realEmployeeAssignmentsWritten: 0,
  };
}
try {
  if (!target || !live)
    throw Error(
      "Both development and LIVE_DATABASE_URL metadata connections are needed to prove separation; no writes permitted",
    );
  const development = await metadata(target, true),
    production = await metadata(live),
    pids = await runningDevelopmentApi();
  const separate =
    development.clusterFingerprint !== production.clusterFingerprint;
  const report = {
    generatedAt: new Date().toISOString(),
    mode: apply ? "guarded development installation" : "read-only preflight",
    development: publicMetadata(development),
    liveCandidate: publicMetadata(production),
    developmentApiPids: pids,
    distinctClustersVerified: separate,
    runningDevelopmentApiTargetVerified: pids.length > 0,
    productionRuntimeTargetVerified: false,
  };
  await save("database-preflight.json", report);
  if (apply) {
    report.migration = await migrate(development, production, pids);
    if (report.migration.status === "PASSED")
      await save("development-installation.json", {
        installedAt: report.generatedAt,
        development: publicMetadata(development),
        receipt: report.migration,
      });
  }
  const current = apply ? await metadata(target, true) : development;
  report.developmentSourceCompatibility = await sourceCompatibility(current);
  report.liveCandidateSourceCompatibility =
    await sourceCompatibility(production);
  report.mapping = await reconciliation(current);
  report.departmentReferenceComparison = current.departments.map((d) => ({
    name: d.name,
    developmentId: d.id,
    liveCandidateId:
      production.departments.find(
        (p) => normalize(p.name) === normalize(d.name),
      )?.id ?? null,
  }));
  report.development = publicMetadata(current);
  await save("database-preflight.json", report);
  console.log(
    JSON.stringify(
      {
        development: {
          endpoint: report.development.endpoint,
          clusterFingerprint: report.development.clusterFingerprint,
          organisationTables: report.development.orgTablesPresent,
        },
        liveCandidate: {
          endpoint: report.liveCandidate.endpoint,
          clusterFingerprint: report.liveCandidate.clusterFingerprint,
          organisationTables: report.liveCandidate.orgTablesPresent,
        },
        distinctClustersVerified: separate,
        runningDevelopmentApiTargetVerified: pids.length > 0,
        productionRuntimeTargetVerified: false,
        migration: report.migration
          ? {
              status: report.migration.status,
              unchangedLegacyTables: report.migration.unchangedLegacyTables,
              backup: report.migration.backup,
            }
          : "NOT RUN",
        mapping: report.mapping,
        privateEvidence: ".local/org-chart-release/database-preflight.json",
      },
      null,
      2,
    ),
  );
} catch (error) {
  // Error messages originate here; driver errors are identified by code only.
  console.error(
    JSON.stringify({
      status: "BLOCKED",
      reason: error.code
        ? `Database operation failed (${error.code})`
        : error.message,
    }),
  );
  process.exitCode = 1;
}
