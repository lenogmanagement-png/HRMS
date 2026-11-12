/** Reviewed recruitment installation. Default: read-only preflight.
 * --apply is restricted to known local/Replit development hosts. Never seeds,
 * resets or rewrites HRMS data; preserves a private backup before DDL. */
import { createRequire } from "node:module";
import { readFile, mkdir, chmod, open } from "node:fs/promises";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
const require = createRequire(
  new URL("../lib/db/package.json", import.meta.url),
);
const root = fileURLToPath(new URL("../", import.meta.url));
const apply = process.argv.includes("--apply");
if (process.argv.slice(2).some((v) => !["--apply", "--check"].includes(v)))
  throw Error("Use --check (read-only default) or --apply.");
const url = process.env.APP_DATABASE_URL || process.env.DATABASE_URL;
if (!url) throw Error("No configured application database.");
const connection = new URL(url);
const endpoint = (u) =>
  `${u.hostname.toLowerCase()}:${u.port || 5432}${decodeURIComponent(u.pathname)}`;
if (apply) {
  if (
    process.env.NODE_ENV === "production" ||
    !["helium", "localhost", "127.0.0.1", "::1", "[::1]"].includes(
      connection.hostname,
    )
  )
    throw Error(
      "Automatic installation is restricted to the workspace development database. Review the SQL separately for production.",
    );
  if (
    process.env.LIVE_DATABASE_URL &&
    endpoint(connection) === endpoint(new URL(process.env.LIVE_DATABASE_URL))
  )
    throw Error(
      "Application target matches the live endpoint; installation refused.",
    );
}
const client = new (require("pg").Client)({
  connectionString: url,
  connectionTimeoutMillis: 10000,
});
const files = [
  "20261104_recruitment_workflow.sql",
  "20261104_recruitment_qa_hardening.sql",
  "20261104_rrf_seven_stage_workflow.sql",
  "20261112_employee_nric_generated_index.sql",
];
const migrations = await Promise.all(
  files.map((name) =>
    readFile(path.join(root, "lib/db/migrations", name), "utf8"),
  ),
);
const newTables = [
  ...migrations[0].matchAll(/CREATE TABLE IF NOT EXISTS "([a-z_]+)"/g),
].map((m) => m[1]);
const sevenTables = [
  "hrms_rrf_flows",
  "hrms_rrf_candidate_flows",
  "hrms_rrf_recommendations",
  "hrms_rrf_signatures",
  "hrms_rrf_checklists",
  "hrms_rrf_events",
  "hrms_rrf_reports",
  "hrms_rrf_notifications",
];
const quote = (s) => '"' + s.replaceAll('"', '""') + '"';
function digestQuery(table, columns) {
  return `SELECT count(*)::text AS count,md5(coalesce(string_agg(row_hash,',' ORDER BY row_hash),'')) AS digest FROM (SELECT md5(row_to_json(t)::text) AS row_hash FROM (SELECT ${columns.map(quote).join(",")} FROM public.${quote(table)}) t) hashes`;
}
async function preflight() {
  const { rows } = await client.query(
    "SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename",
  );
  const names = rows.map((r) => r.tablename),
    present = newTables.filter((n) => names.includes(n));
  const sevenPresent = sevenTables.filter((n) => names.includes(n)).length;
  if (sevenPresent !== 0 && sevenPresent !== sevenTables.length)
    throw Error(
      "Partial seven-stage installation; review before applying SQL.",
    );
  const {
    rows: [conflicts],
  } = await client.query(
    "SELECT count(*)::integer AS groups FROM (SELECT upper(regexp_replace(nric,'[[:space:]-]','','g')) FROM public.employees WHERE nric IS NOT NULL AND upper(regexp_replace(nric,'[[:space:]-]','','g'))<>'' GROUP BY 1 HAVING count(*)>1) conflicts",
  );
  const {
    rows: [admin],
  } = await client.query(
    "SELECT count(*)::integer AS count FROM public.users WHERE role='super_admin' AND status='approved'",
  );
  if (present.length !== 0 && present.length !== newTables.length)
    throw Error(
      "Partial recruitment installation detected; review it before applying any SQL.",
    );
  return {
    tables: names,
    present: present.length,
    sevenPresent,
    conflicts: conflicts.groups,
    administrators: admin.count,
  };
}
async function backup() {
  process.umask(0o077);
  const dir = path.join(root, ".local/database-backups");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const file = path.join(
    dir,
    `before-recruitment-${new Date().toISOString().replaceAll(":", "-")}-${randomUUID()}.dump`,
  );
  const handle = await open(file, "wx", 0o600);
  await handle.close();
  const env = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !key.startsWith("PG")),
    ),
    PGHOST: connection.hostname,
    PGPORT: connection.port || "5432",
    PGDATABASE: decodeURIComponent(connection.pathname.slice(1)),
    PGUSER: decodeURIComponent(connection.username),
    PGPASSWORD: decodeURIComponent(connection.password),
    PGCONNECT_TIMEOUT: "10",
  };
  if (connection.searchParams.has("sslmode"))
    env.PGSSLMODE = connection.searchParams.get("sslmode");
  await new Promise((resolve, reject) => {
    const child = spawn(
      "pg_dump",
      ["--format=custom", "--no-owner", "--no-privileges", "--file", file],
      { env, stdio: ["ignore", "ignore", "pipe"] },
    );
    child.stderr.resume();
    child.once("error", () =>
      reject(Error("Private backup could not start; no migration applied.")),
    );
    child.once("exit", (code) =>
      code === 0
        ? resolve()
        : reject(Error("Private backup failed; no migration applied.")),
    );
  });
  await chmod(file, 0o600);
  return path.relative(root, file);
}
let transaction = false;
try {
  await client.connect();
  await client.query("BEGIN READ ONLY");
  transaction = true;
  const check = await preflight();
  await client.query("ROLLBACK");
  transaction = false;
  console.log(
    JSON.stringify({
      mode: apply ? "apply" : "read-only preflight",
      recruitmentTablesPresent: check.present,
      expectedRecruitmentTables: newTables.length,
      sevenStageTablesPresent: check.sevenPresent,
      expectedSevenStageTables: sevenTables.length,
      identityConflictGroups: check.conflicts,
      approvedSuperAdministrators: check.administrators,
    }),
  );
  if (!apply) process.exitCode = 0;
  else {
    if (check.conflicts)
      throw Error(
        "Normalised identity conflicts require approved HR reconciliation; no migration applied.",
      );
    if (!check.administrators)
      throw Error(
        "No approved super administrator is available to configure workflow responsibilities.",
      );
    const backupFile = await backup();
    console.log("Private backup saved: " + backupFile);
    await client.query("BEGIN");
    transaction = true;
    await client.query(
      "SET LOCAL search_path=public; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='120s'",
    );
    const {
      rows: [locked],
    } = await client.query(
      "SELECT pg_try_advisory_xact_lock(hashtext('lenog_recruitment_installation')) AS acquired",
    );
    if (!locked.acquired)
      throw Error("Another recruitment installation is in progress.");
    const now = await preflight();
    if (now.conflicts || now.present !== check.present)
      throw Error("Preflight state changed; retry after review.");
    // Keep existing rows stable while verifying the additive installation.
    await client.query(
      `LOCK TABLE ${now.tables.map((n) => "public." + quote(n)).join(",")} IN SHARE MODE`,
    );
    const before = new Map();
    for (const name of now.tables) {
      const { rows: fields } = await client.query(
        "SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 ORDER BY ordinal_position",
        [name],
      );
      const columns = fields.map((f) => f.column_name);
      before.set(name, {
        columns,
        state: (await client.query(digestQuery(name, columns))).rows[0],
      });
    }
    for (let i = 0; i < migrations.length; i++) {
      if (i === 0 && now.present === newTables.length) {
        console.log("Base recruitment tables already exist; preserving them.");
        continue;
      }
      const sql = migrations[i]
        .replace(/^BEGIN;\s*$/gm, "")
        .replace(/^COMMIT;\s*$/gm, "");
      await client.query(sql);
      console.log("Applied inside transaction: " + files[i]);
    }
    for (const [name, expected] of before) {
      const actual = (await client.query(digestQuery(name, expected.columns)))
        .rows[0];
      if (
        actual.count !== expected.state.count ||
        actual.digest !== expected.state.digest
      )
        throw Error(
          "Existing table content changed; installation rolled back.",
        );
    }
    const {
      rows: [ready],
    } = await client.query(
      "SELECT to_regclass('public.hrms_recruitment_applications') IS NOT NULL AS applications,to_regclass('public.employees_nric_normalized_unique') IS NOT NULL AS identity_index,exists(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='hrms_recruitment_documents' AND column_name='offer_id') AS offer_version",
    );
    const installed = await preflight();
    if (
      installed.present !== newTables.length ||
      !ready.applications ||
      !ready.identity_index ||
      !ready.offer_version ||
      installed.sevenPresent !== sevenTables.length
    )
      throw Error("Installation verification failed.");
    await client.query("COMMIT");
    transaction = false;
    console.log(
      JSON.stringify({
        installed: true,
        newRecruitmentTables: newTables.length,
        sevenStageTables: sevenTables.length,
        existingTablesVerifiedUnchanged: before.size,
        backupFile,
        businessRolesAssigned: false,
        outboundMessagesSent: 0,
      }),
    );
  }
} catch (error) {
  if (transaction) await client.query("ROLLBACK").catch(() => {});
  console.error(
    error.code || error.cause?.code
      ? `Installation failed (${error.code || error.cause?.code}); no migration committed.`
      : error.message,
  );
  process.exitCode = 1;
} finally {
  await client.end();
}
