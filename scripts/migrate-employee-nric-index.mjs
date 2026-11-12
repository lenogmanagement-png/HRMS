/** Default: read-only inspection. Write modes only allow the running workspace
 * development database, independently verified against the live candidate.
 * Production DDL and automatic deployment are intentionally unsupported. */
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
const req = createRequire(new URL("../lib/db/package.json", import.meta.url));
const root = path.resolve(import.meta.dirname, ".."),
  directory = path.join(root, ".local/nric-index-workaround");
const args = process.argv.slice(2);
if (
  args.some(
    (a) =>
      !["--check", "--backup-development", "--apply-development"].includes(a),
  ) ||
  args.filter((a) => a !== "--check").length > 1
)
  throw Error("Use --check, --backup-development or --apply-development only");
const mode = args.includes("--apply-development")
  ? "apply"
  : args.includes("--backup-development")
    ? "backup"
    : "check";
const target = process.env.APP_DATABASE_URL || process.env.DATABASE_URL,
  live = process.env.LIVE_DATABASE_URL;
if (!target || !live)
  throw Error(
    "Both development and distinct live-candidate identities are required",
  );
const hash = (v) => createHash("sha256").update(v).digest("hex");
const quote = (s) => '"' + s.replaceAll('"', '""') + '"';
const c = new (req("pg").Client)({
  connectionString: target,
  connectionTimeoutMillis: 10000,
});
const l = new (req("pg").Client)({
  connectionString: live,
  connectionTimeoutMillis: 10000,
});
const fingerprint = async (client) =>
  hash(
    (
      await client.query(
        "SELECT system_identifier::text id FROM pg_control_system()",
      )
    ).rows[0].id,
  ).slice(0, 16);
let transaction = false;
try {
  process.umask(0o077);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await c.connect();
  await l.connect();
  await c.query("BEGIN READ ONLY");
  transaction = true;
  await l.query("BEGIN READ ONLY");
  const development = await fingerprint(c),
    candidate = await fingerprint(l);
  await l.query("ROLLBACK");
  const known = JSON.parse(
    await readFile(
      path.join(root, ".local/org-chart-release/database-preflight.json"),
      "utf8",
    ),
  );
  if (
    development === candidate ||
    development !== known.development.clusterFingerprint ||
    candidate !== known.liveCandidate.clusterFingerprint
  )
    throw Error("Database identity check failed");
  const version = +(await c.query("SHOW server_version_num")).rows[0]
    .server_version_num;
  if (version < 120000)
    throw Error(
      "Stored generated columns unsupported by this database version",
    );
  const indexes = (
    await c.query(
      "SELECT indexname,indexdef FROM pg_indexes WHERE schemaname='public' AND tablename='employees' ORDER BY indexname",
    )
  ).rows;
  const conflicts = (
    await c.query(
      "SELECT count(*)::int n FROM (SELECT upper(regexp_replace(nric,'[[:space:]-]','','g')) FROM employees WHERE nric IS NOT NULL AND upper(regexp_replace(nric,'[[:space:]-]','','g'))<>'' GROUP BY 1 HAVING count(*)>1) t",
    )
  ).rows[0].n;
  await c.query("ROLLBACK");
  transaction = false;
  if (mode === "check") {
    console.log(
      JSON.stringify(
        {
          mode,
          developmentClusterVerified: true,
          distinctClusters: true,
          version,
          normalizedConflictGroups: conflicts,
          indexes,
        },
        null,
        2,
      ),
    );
  } else {
    if (
      process.env.NODE_ENV === "production" ||
      !["helium", "localhost", "127.0.0.1", "[::1]"].includes(
        new URL(target).hostname,
      )
    )
      throw Error("Only local development DDL is supported");
    let running = false;
    for (const pid of await readdir("/proc"))
      try {
        if (
          !/^\d+$/.test(pid) ||
          (await readlink("/proc/" + pid + "/cwd")) !==
            path.join(root, "artifacts/api-server")
        )
          continue;
        const env = Object.fromEntries(
          (await readFile("/proc/" + pid + "/environ", "utf8"))
            .split("\0")
            .filter((s) => s.includes("="))
            .map((s) => [
              s.slice(0, s.indexOf("=")),
              s.slice(s.indexOf("=") + 1),
            ]),
        );
        if (
          env.NODE_ENV === "development" &&
          env.PORT === "8080" &&
          (env.APP_DATABASE_URL || env.DATABASE_URL) === target
        )
          running = true;
      } catch {}
    if (!running)
      throw Error("Running development API database binding was not verified");
    if (conflicts)
      throw Error(
        "Existing normalized identity conflicts; no migration permitted",
      );
    if (
      !indexes.some((i) => i.indexname === "employees_nric_unique") ||
      !indexes.some((i) => i.indexname === "employees_nric_normalized_unique")
    )
      throw Error("Expected current uniqueness protection is missing");
    if (mode === "backup") {
      const file = path.join(directory, "before-nric-" + Date.now() + ".dump"),
        url = new URL(target);
      const env = {
        ...Object.fromEntries(
          Object.entries(process.env).filter(([k]) => !k.startsWith("PG")),
        ),
        PGHOST: url.hostname,
        PGPORT: url.port || "5432",
        PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
        PGUSER: decodeURIComponent(url.username),
        PGPASSWORD: decodeURIComponent(url.password),
        PGCONNECT_TIMEOUT: "10",
      };
      if (url.searchParams.has("sslmode"))
        env.PGSSLMODE = url.searchParams.get("sslmode");
      await new Promise((resolve, reject) => {
        const child = spawn(
          "pg_dump",
          ["--format=custom", "--no-owner", "--no-privileges", "--file", file],
          { env, stdio: ["ignore", "ignore", "pipe"] },
        );
        child.stderr.resume();
        child.on("error", () => reject(Error("Backup could not start")));
        child.on("exit", (code) =>
          code === 0
            ? resolve()
            : reject(Error("Backup failed; no DDL applied")),
        );
      });
      await chmod(file, 0o600);
      const receipt = {
        createdAt: new Date().toISOString(),
        developmentCluster: development,
        distinctCandidateCluster: candidate,
        backup: file,
        sha256: hash(await readFile(file)),
      };
      await writeFile(
        path.join(directory, "backup-receipt.json"),
        JSON.stringify(receipt, null, 2),
        { mode: 0o600 },
      );
      console.log(
        JSON.stringify({
          mode,
          backup: file,
          developmentClusterVerified: true,
          backupSha256: receipt.sha256,
        }),
      );
    } else {
      const receipt = JSON.parse(
        await readFile(path.join(directory, "backup-receipt.json"), "utf8"),
      );
      if (
        receipt.developmentCluster !== development ||
        receipt.sha256 !== hash(await readFile(receipt.backup))
      )
        throw Error("Verified backup receipt is missing or altered");
      const test = JSON.parse(
        await readFile(
          path.join(directory, "restore-test-receipt.json"),
          "utf8",
        ),
      );
      const migrationSource = await readFile(
        path.join(
          root,
          "lib/db/migrations/20261112_employee_nric_generated_index.sql",
        ),
        "utf8",
      );
      if (
        !test.passed ||
        test.backupSha256 !== receipt.sha256 ||
        test.migrationSha256 !== hash(migrationSource)
      )
        throw Error(
          "This exact backup has not passed isolated restore/migration/rollback tests",
        );
      await c.query("BEGIN");
      transaction = true;
      await c.query(
        "SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='120s'",
      );
      const tables = (
        await c.query(
          "SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename NOT IN ('sessions','login_logs','odos_sync_outbox') ORDER BY tablename",
        )
      ).rows.map((r) => r.tablename);
      await c.query(
        "LOCK TABLE " +
          tables.map((t) => "public." + quote(t)).join(",") +
          " IN SHARE MODE",
      );
      const snapshots = {};
      for (const t of tables) {
        const columns = (
          await c.query(
            "SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 AND column_name<>'nric_normalized' ORDER BY ordinal_position",
            [t],
          )
        ).rows.map((r) => r.column_name);
        const sql = `SELECT count(*)::text n,md5(coalesce(string_agg(md5(row_to_json(t)::text),',' ORDER BY md5(row_to_json(t)::text)),'')) digest FROM (SELECT ${columns.map(quote).join(",")} FROM public.${quote(t)}) t`;
        snapshots[t] = { sql, before: (await c.query(sql)).rows[0] };
      }
      const restoredBackup = JSON.parse(
        await readFile(
          path.join(directory, "backup-original-data-manifest.json"),
          "utf8",
        ),
      );
      if (
        restoredBackup.backupSha256 !== receipt.sha256 ||
        Object.keys(restoredBackup.tables).length !== tables.length
      )
        throw Error(
          "Backup inventory differs from the current database; capture and test a fresh backup",
        );
      for (const [table, snapshot] of Object.entries(snapshots)) {
        const expected = restoredBackup.tables[table];
        if (
          !expected ||
          expected.n !== snapshot.before.n ||
          expected.digest !== snapshot.before.digest
        )
          throw Error(
            "Protected data changed since backup; capture and test a fresh backup before DDL",
          );
      }
      const forward = migrationSource
        .replace(/^BEGIN;$/m, "")
        .replace(/^COMMIT;$/m, "");
      await c.query(forward);
      const changed = [];
      for (const [t, s] of Object.entries(snapshots))
        if (
          JSON.stringify((await c.query(s.sql)).rows[0]) !==
          JSON.stringify(s.before)
        )
          changed.push(t);
      if (changed.length)
        throw Error(
          "Protected original data changed; rolling back all development DDL",
        );
      await c.query("COMMIT");
      transaction = false;
      const result = {
        appliedAt: new Date().toISOString(),
        developmentClusterVerified: true,
        productionModified: false,
        protectedTablesCompared: tables.length,
        changedProtectedTables: changed,
        employeeRecordsModified: 0,
        backup: receipt.backup,
        backupSha256: receipt.sha256,
      };
      await writeFile(
        path.join(directory, "development-application.json"),
        JSON.stringify(result, null, 2),
        { mode: 0o600 },
      );
      console.log(JSON.stringify(result, null, 2));
    }
  }
} finally {
  if (transaction) await c.query("ROLLBACK").catch(() => {});
  await c.end();
  await l.end();
}
