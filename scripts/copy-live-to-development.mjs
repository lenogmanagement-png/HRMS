/** Copy a consistent live snapshot into the existing development schema. */
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import {
  mkdir,
  readFile,
  readdir,
  readlink,
  unlink,
  chmod,
} from "node:fs/promises";
import { spawn } from "node:child_process";
import path from "node:path";

const require = createRequire(
  new URL("../lib/db/package.json", import.meta.url),
);
const { Client } = require("pg");
const root = path.resolve(import.meta.dirname, "..");
const privateConnection = path.join(
  root,
  ".local/database-import/live-database-url",
);
const sourceUrl =
  process.env.LIVE_DATABASE_URL?.trim() ||
  (await readFile(privateConnection, "utf8").catch(() => "")).trim();
const targetUrl = process.env.APP_DATABASE_URL || process.env.DATABASE_URL;
if (!sourceUrl || !targetUrl)
  throw new Error(
    "Live and development database connections are both required.",
  );
const targetHost = new URL(targetUrl).hostname;
if (
  process.env.NODE_ENV === "production" ||
  !["helium", "localhost", "127.0.0.1", "::1", "[::1]"].includes(targetHost)
) {
  throw new Error("This importer only writes to a local development database.");
}
if (sourceUrl === targetUrl)
  throw new Error("Source and destination must differ.");
const quote = (value) => '"' + value.replaceAll('"', '""') + '"';
const tableName = (name) => `public.${quote(name)}`;
// Live sign-in tokens would open the live site for anyone who reads this copy.
const notCopied = new Set(["sessions"]);
const clients = [];
const snapshots = new Map();
const digest = (rows) =>
  createHash("sha256")
    .update(
      rows
        .map((row) => row.data)
        .sort()
        .join("\n"),
    )
    .digest("hex");
async function tables(client) {
  return (
    await client.query(
      "SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p') AND NOT c.relispartition ORDER BY c.relname",
    )
  ).rows.map((r) => r.name);
}
async function columns(client, name) {
  return (
    await client.query(
      "SELECT a.attname AS name, format_type(a.atttypid,a.atttypmod) AS type, a.attnotnull AS required, a.attgenerated AS generated, a.attidentity AS identity, pg_get_expr(d.adbin,d.adrelid) AS default_value FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE n.nspname='public' AND c.relname=$1 AND a.attnum>0 AND NOT a.attisdropped ORDER BY a.attnum",
      [name],
    )
  ).rows;
}
async function identity(client) {
  return (
    await client.query(
      "SELECT current_database() AS database, inet_server_addr()::text AS address, inet_server_port() AS port",
    )
  ).rows[0];
}
async function stopDevelopmentApi() {
  const appRoot = path.join(root, "artifacts/api-server");
  const entry = path.join(appRoot, "dist/index.mjs");
  for (const pid of (await readdir("/proc")).filter((p) => /^\d+$/.test(p))) {
    try {
      const cwd = await readlink(`/proc/${pid}/cwd`);
      if (cwd !== appRoot) continue;
      const args = (await readFile(`/proc/${pid}/cmdline`, "utf8")).split("\0");
      if (!args[0]?.includes("node")) continue;
      if (
        !args
          .slice(1)
          .some(
            (arg) =>
              !arg.startsWith("-") &&
              [entry, path.join(appRoot, "scripts/dev.mjs")].includes(
                path.resolve(cwd, arg),
              ),
          )
      )
        continue;
      process.kill(Number(pid), "SIGTERM");
    } catch (error) {
      if (!["ENOENT", "ESRCH", "EACCES"].includes(error.code)) throw error;
    }
  }
}
async function backupDevelopment(filename) {
  const connection = new URL(targetUrl);
  await new Promise((resolve, reject) => {
    const child = spawn(
      "pg_dump",
      ["--format=custom", "--no-owner", "--no-privileges", "--file", filename],
      {
        env: {
          ...process.env,
          PGHOST: connection.hostname,
          PGPORT: connection.port || "5432",
          PGDATABASE: decodeURIComponent(connection.pathname.slice(1)),
          PGUSER: decodeURIComponent(connection.username),
          PGPASSWORD: decodeURIComponent(connection.password),
          ...(connection.searchParams.has("sslmode")
            ? { PGSSLMODE: connection.searchParams.get("sslmode") }
            : {}),
        },
        stdio: ["ignore", "ignore", "pipe"],
      },
    );
    let errorText = "";
    child.stderr.on("data", (chunk) => {
      errorText += chunk;
    });
    child.once("error", reject);
    child.once("exit", (code) =>
      code === 0
        ? resolve()
        : reject(
            new Error(
              errorText.split(targetUrl).join("[development connection]"),
            ),
          ),
    );
  });
  await chmod(filename, 0o600);
}
let committed = false;
try {
  const source = new Client({
    connectionString: sourceUrl,
    connectionTimeoutMillis: 15000,
  });
  const target = new Client({
    connectionString: targetUrl,
    connectionTimeoutMillis: 15000,
  });
  clients.push(source, target);
  await source.connect();
  await target.connect();
  await source.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  await source.query("SET LOCAL TIME ZONE 'UTC'");
  const sourceIdentity = await identity(source),
    targetIdentity = await identity(target);
  if (JSON.stringify(sourceIdentity) === JSON.stringify(targetIdentity))
    throw new Error("Source and destination resolve to the same database.");
  const sourceTables = await tables(source),
    targetTables = await tables(target);
  const skippedTables = new Set();
  for (const name of sourceTables) {
    if (notCopied.has(name)) {
      console.log(`Not copied: ${name} (left empty in development).`);
      continue;
    }
    if (!targetTables.includes(name)) {
      // Live keeps empty tables of retired features; only data needs a home.
      const used = await source.query(
        `SELECT 1 FROM ${tableName(name)} LIMIT 1`,
      );
      if (used.rowCount)
        throw new Error(
          `Development is missing table ${name}. Update its schema first.`,
        );
      skippedTables.add(name);
      console.log(`Skipped ${name}: empty in live, absent in development.`);
      continue;
    }
    const sourceColumns = await columns(source, name),
      targetColumns = await columns(target, name);
    for (const column of sourceColumns) {
      const targetColumn = targetColumns.find((c) => c.name === column.name);
      if (!targetColumn || targetColumn.type !== column.type)
        throw new Error(
          `Schema mismatch for ${name}.${column.name}. Update development first.`,
        );
    }
    for (const column of targetColumns) {
      if (
        !sourceColumns.some((c) => c.name === column.name) &&
        column.required &&
        !column.default_value &&
        !column.generated &&
        !column.identity
      )
        throw new Error(
          `Development column ${name}.${column.name} needs a default before copying.`,
        );
    }
    const fields = sourceColumns
      .filter((c) => !c.generated)
      .map((c) => quote(c.name))
      .join(",");
    const rows = (
      await source.query(
        `SELECT row_to_json(t)::text AS data FROM (SELECT ${fields} FROM ${tableName(name)}) t`,
      )
    ).rows;
    snapshots.set(name, { fields, rows, checksum: digest(rows) });
  }
  const sourceSequences = [];
  for (const { name, owner } of (
    await source.query(
      "SELECT s.relname AS name, t.relname AS owner FROM pg_class s LEFT JOIN pg_depend d ON d.classid='pg_class'::regclass AND d.objid=s.oid AND d.refclassid='pg_class'::regclass AND d.deptype IN ('a','i') LEFT JOIN pg_class t ON t.oid=d.refobjid WHERE s.relnamespace='public'::regnamespace AND s.relkind='S' ORDER BY s.relname",
    )
  ).rows) {
    if (skippedTables.has(owner)) continue;
    const state = (
      await source.query(
        `SELECT last_value::text, is_called FROM ${tableName(name)}`,
      )
    ).rows[0];
    sourceSequences.push({ name, ...state });
  }
  // Save the current development DB before stopping its API and replacing data.
  const directory = path.join(root, ".local/database-backups");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const filename = path.join(
    directory,
    `development-before-live-copy-${new Date().toISOString().replaceAll(":", "-")}.dump`,
  );
  await backupDevelopment(filename);
  console.log(`Development backup saved: ${path.relative(root, filename)}`);
  await stopDevelopmentApi();
  await target.query("BEGIN");
  await target.query("SET LOCAL TIME ZONE 'UTC'");
  await target.query("SET LOCAL lock_timeout = '15s'");
  await target.query("SET LOCAL session_replication_role = replica");
  await target.query(
    `TRUNCATE ${targetTables.map(tableName).join(",")} RESTART IDENTITY`,
  );
  for (const [name, snapshot] of snapshots) {
    if (snapshot.rows.length) {
      const json = "[" + snapshot.rows.map((r) => r.data).join(",") + "]";
      await target.query(
        `INSERT INTO ${tableName(name)} (${snapshot.fields}) OVERRIDING SYSTEM VALUE SELECT ${snapshot.fields} FROM json_populate_recordset(NULL::${tableName(name)}, $1::json)`,
        [json],
      );
    }
    const actual = (
      await target.query(
        `SELECT row_to_json(t)::text AS data FROM (SELECT ${snapshot.fields} FROM ${tableName(name)}) t`,
      )
    ).rows;
    if (
      actual.length !== snapshot.rows.length ||
      digest(actual) !== snapshot.checksum
    )
      throw new Error(
        `Verification failed for ${name}; the data transaction will roll back.`,
      );
    console.log(`Verified ${name}: ${actual.length} rows`);
  }
  for (const sequence of sourceSequences)
    await target.query("SELECT setval($1::regclass,$2::bigint,$3)", [
      `public.${quote(sequence.name)}`,
      sequence.last_value,
      sequence.is_called,
    ]);
  // Validate every FK explicitly while triggers are suspended for insertion.
  const foreignKeys = (
    await target.query(
      "SELECT c.conname AS name, c.conrelid::regclass::text AS child, c.confrelid::regclass::text AS parent, c.confmatchtype AS match, array_agg(a.attname::text ORDER BY keys.ordinality) AS child_columns, array_agg(b.attname::text ORDER BY keys.ordinality) AS parent_columns FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace CROSS JOIN LATERAL unnest(c.conkey,c.confkey) WITH ORDINALITY AS keys(child_att,parent_att,ordinality) JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=keys.child_att JOIN pg_attribute b ON b.attrelid=c.confrelid AND b.attnum=keys.parent_att WHERE n.nspname='public' AND c.contype='f' GROUP BY c.oid,c.conname,c.conrelid,c.confrelid,c.confmatchtype",
    )
  ).rows;
  for (const fk of foreignKeys) {
    const present = fk.child_columns.map(
      (col) => `c.${quote(col)} IS NOT NULL`,
    );
    const join = fk.child_columns
      .map((col, i) => `p.${quote(fk.parent_columns[i])}=c.${quote(col)}`)
      .join(" AND ");
    const check = await target.query(
      `SELECT 1 FROM ${fk.child} c WHERE (${present.join(" AND ")}) AND NOT EXISTS (SELECT 1 FROM ${fk.parent} p WHERE ${join}) LIMIT 1`,
    );
    if (check.rowCount)
      throw new Error(`Foreign key validation failed: ${fk.name}.`);
    if (fk.match === "f" && fk.child_columns.length > 1) {
      const partial = await target.query(
        `SELECT 1 FROM ${fk.child} c WHERE (${present.join(" OR ")}) AND NOT (${present.join(" AND ")}) LIMIT 1`,
      );
      if (partial.rowCount)
        throw new Error(`Composite foreign key validation failed: ${fk.name}.`);
    }
  }
  await target.query("COMMIT");
  committed = true;
  await source.query("COMMIT");
  await unlink(privateConnection).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
  console.log(
    `Copy complete: ${snapshots.size} live tables, ${[...snapshots.values()].reduce((n, s) => n + s.rows.length, 0)} rows. Counts, row checksums, and foreign keys verified. Live was read-only.`,
  );
} catch (error) {
  for (const client of clients) await client.query("ROLLBACK").catch(() => {});
  // Database errors may echo row values, so do not print query/error details.
  console.error(
    committed
      ? "Copy committed, but cleanup failed. Inspect the private backup before retrying."
      : "Copy failed; no data transaction was committed. The development backup is preserved if created.",
  );
  console.error(
    error.code ? `Database error code: ${error.code}` : error.message,
  );
  process.exitCode = 1;
} finally {
  for (const client of clients) await client.end().catch(() => {});
}
