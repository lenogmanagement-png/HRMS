/** Migration equivalence and rollback tests use a new harness-owned local
 * cluster only. No configured database URL is read by this test process. */
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { createPayrollTestDatabase } from "./payroll-test-database.mjs";
const req = createRequire(new URL("../lib/db/package.json", import.meta.url));
const backupArg = process.argv.indexOf("--backup");
const backup = backupArg < 0 ? null : process.argv[backupArg + 1];
const owned = await createPayrollTestDatabase();
const c = new (req("pg").Client)({ connectionString: owned.url });
const forward = await readFile(
  "lib/db/migrations/20261112_employee_nric_generated_index.sql",
  "utf8",
);
const rollback = await readFile(
  "lib/db/migrations/rollback/20261112_employee_nric_generated_index.sql",
  "utf8",
);
const oldIndex =
  "CREATE UNIQUE INDEX employees_nric_normalized_unique ON public.employees(upper(regexp_replace(nric,'[[:space:]-]','','g'))) WHERE nric IS NOT NULL AND upper(regexp_replace(nric,'[[:space:]-]','','g'))<>''";
let checks = 0;
const check = (value, message) => {
  assert.ok(value, message);
  checks++;
};
const samples = [
  [null, null],
  ["", ""],
  ["", " "],
  ["-", "\t"],
  ["--", "- -"],
  ["-", "-"],
  ["Ab - 12", "ab12"],
  ["AB\t12", "ab-12"],
  ["a.b", "ab"],
  ["a/b", "ab"],
  ["é-12", "É12"],
  ["a\u00a0b", "AB"],
  ["a\nb", "ab"],
  ["a\r\nb", "a b"],
  ["ß-1", "SS1"],
  ["\u2003", "--"],
];
async function pair(a, b, update = false) {
  await c.query("BEGIN");
  try {
    await c.query(
      "INSERT INTO employees(full_name,nric) VALUES('Synthetic pair A',$1)",
      [a],
    );
    const r = await c.query(
      "INSERT INTO employees(full_name,nric) VALUES('Synthetic pair B',$1) RETURNING id",
      [update ? "DISTINCT-SECOND" : b],
    );
    if (update)
      await c.query("UPDATE employees SET nric=$1 WHERE id=$2", [
        b,
        r.rows[0].id,
      ]);
    await c.query("ROLLBACK");
    return "accepted";
  } catch (e) {
    await c.query("ROLLBACK");
    if (e.code !== "23505") throw e;
    return "23505";
  }
}
async function digest() {
  return (
    await c.query(
      "SELECT md5(coalesce(string_agg((to_jsonb(e)-'nric_normalized')::text,',' ORDER BY id),'')) digest FROM employees e",
    )
  ).rows[0].digest;
}
try {
  await c.connect();
  await c.query(
    "CREATE TABLE employees(id serial PRIMARY KEY,full_name text NOT NULL,nric text UNIQUE)",
  );
  await c.query(oldIndex);
  await c.query(
    "INSERT INTO employees(full_name,nric) VALUES('Synthetic seed','SEED-ONLY')",
  );
  const before = await digest();
  const outcomes = [];
  for (const update of [false, true])
    for (const [a, b] of samples) outcomes.push(await pair(a, b, update));
  check(outcomes[0] === "accepted", "multiple NULL identities remain allowed");
  check(
    outcomes[1] === "23505",
    "raw uniqueness still rejects repeated exact blanks",
  );
  check(
    outcomes[2] === "accepted" && outcomes[3] === "accepted",
    "distinct normalized blank forms remain allowed",
  );
  check(
    outcomes[6] === "23505",
    "case, space and hyphen identity duplicates are rejected",
  );
  await c.query(forward);
  check(
    (await digest()) === before,
    "migration preserves every original employee field",
  );
  const generated = (
    await c.query(
      "SELECT attgenerated FROM pg_attribute WHERE attrelid='employees'::regclass AND attname='nric_normalized'",
    )
  ).rows[0];
  check(
    generated.attgenerated === "s",
    "actual engine accepts stored generated expression",
  );
  const idx = (
    await c.query(
      "SELECT indexprs IS NULL column_based,indpred IS NULL non_partial,indisvalid,indisunique FROM pg_index WHERE indexrelid='employees_nric_normalized_unique'::regclass",
    )
  ).rows[0];
  check(
    idx.column_based && idx.non_partial && idx.indisvalid && idx.indisunique,
    "replacement is a valid unique ordinary column index",
  );
  let i = 0;
  for (const update of [false, true])
    for (const [a, b] of samples)
      check(
        (await pair(a, b, update)) === outcomes[i++],
        "legacy and replacement INSERT/UPDATE behavior are identical",
      );
  await c.query("BEGIN");
  await c.query(
    "INSERT INTO employees(full_name,nric) VALUES('Synthetic generated','GENERATED-TEST')",
  );
  await assert.rejects(
    c.query(
      "UPDATE employees SET nric_normalized='FORGED' WHERE nric='GENERATED-TEST'",
    ),
    (e) => e.code === "428C9",
  );
  checks++;
  await c.query("ROLLBACK");
  await c.query(forward);
  check(
    (await digest()) === before,
    "forward migration is repeatable without changing source data",
  );
  await c.query(rollback);
  check((await digest()) === before, "rollback preserves source fields");
  check(
    (
      await c.query(
        "SELECT indexprs IS NOT NULL expression_based FROM pg_index WHERE indexrelid='employees_nric_normalized_unique'::regclass",
      )
    ).rows[0].expression_based,
    "rollback restores expression protection before dropping the column",
  );
  i = 0;
  for (const update of [false, true])
    for (const [a, b] of samples)
      check(
        (await pair(a, b, update)) === outcomes[i++],
        "rollback restores every legacy uniqueness outcome",
      );
  await c.query(forward);
  // A separate newly created local fixture models a legacy installation with
  // normalized duplicates and proves migration failure is atomic and non-destructive.
  await c.query("CREATE DATABASE nric_conflict_fixture");
  const conflict = new (req("pg").Client)({
    connectionString: owned.url.replace("/postgres", "/nric_conflict_fixture"),
  });
  try {
    await conflict.connect();
    await conflict.query(
      "CREATE TABLE employees(id serial PRIMARY KEY,nric text UNIQUE)",
    );
    await conflict.query(
      "INSERT INTO employees(nric) VALUES('qa-001'),('QA 001')",
    );
    await assert.rejects(conflict.query(forward), (e) => e.code === "23505");
    await conflict.query("ROLLBACK");
    check(
      (await conflict.query("SELECT count(*)::int n FROM employees")).rows[0]
        .n === 2,
      "conflicting source rows are never reconciled or removed by migration",
    );
    check(
      (
        await conflict.query(
          "SELECT count(*)::int n FROM information_schema.columns WHERE table_name='employees' AND column_name='nric_normalized'",
        )
      ).rows[0].n === 0,
      "failed migration rolls back generated-column DDL",
    );
  } finally {
    await conflict.end();
  }
  if (backup) {
    await c.query("CREATE DATABASE nric_backup_restore");
    const result = spawnSync(
      "pg_restore",
      [
        "--dbname",
        owned.url.replace("/postgres", "/nric_backup_restore"),
        "--no-owner",
        "--no-privileges",
        "--exit-on-error",
        backup,
      ],
      { encoding: "utf8", maxBuffer: 1000000 },
    );
    assert.equal(
      result.status,
      0,
      "private backup must restore successfully into the owned isolated database",
    );
    checks++;
    const restored = new (req("pg").Client)({
      connectionString: owned.url.replace("/postgres", "/nric_backup_restore"),
    });
    try {
      await restored.connect();
      const protectedTables = (
        await restored.query(
          "SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename NOT IN ('sessions','login_logs','odos_sync_outbox') ORDER BY tablename",
        )
      ).rows.map((r) => r.tablename);
      const originals = {};
      const quote = (s) => '"' + s.replaceAll('"', '""') + '"';
      for (const table of protectedTables) {
        const columns = (
          await restored.query(
            "SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 ORDER BY ordinal_position",
            [table],
          )
        ).rows.map((r) => r.column_name);
        const sql = `SELECT count(*)::text n,md5(coalesce(string_agg(md5(row_to_json(t)::text),',' ORDER BY md5(row_to_json(t)::text)),'')) digest FROM (SELECT ${columns.map(quote).join(",")} FROM public.${quote(table)}) t`;
        originals[table] = { columns, ...(await restored.query(sql)).rows[0] };
      }
      await writeFile(
        ".local/nric-index-workaround/backup-original-data-manifest.json",
        JSON.stringify({
          backupSha256: createHash("sha256")
            .update(await readFile(backup))
            .digest("hex"),
          tables: originals,
        }),
        { mode: 0o600 },
      );
      const pre = (
        await restored.query(
          "SELECT md5(string_agg(to_jsonb(e)::text,',' ORDER BY id)) digest FROM employees e",
        )
      ).rows[0].digest;
      await restored.query(forward);
      check(
        (
          await restored.query(
            "SELECT md5(string_agg((to_jsonb(e)-'nric_normalized')::text,',' ORDER BY id)) digest FROM employees e",
          )
        ).rows[0].digest === pre,
        "restored real development records migrate without changing original values",
      );
      await restored.query(rollback);
      check(
        (
          await restored.query(
            "SELECT md5(string_agg(to_jsonb(e)::text,',' ORDER BY id)) digest FROM employees e",
          )
        ).rows[0].digest === pre,
        "restored development data survives rollback exactly",
      );
    } finally {
      await restored.end();
    }
  }
  const planArg = process.argv.indexOf("--diff-plan");
  if (planArg >= 0) {
    const plan = JSON.parse(await readFile(process.argv[planArg + 1], "utf8"));
    const schemaArg = process.argv.indexOf("--candidate-schema");
    assert.ok(
      schemaArg >= 0,
      "An explicit candidate schema-only snapshot is required",
    );
    assert.deepEqual(
      plan.drops,
      [],
      "Do not test an unreviewed destructive plan as additive",
    );
    await c.query("CREATE DATABASE nric_candidate_plan_fixture");
    const fixture = new (req("pg").Client)({
      connectionString: owned.url.replace(
        "/postgres",
        "/nric_candidate_plan_fixture",
      ),
    });
    try {
      await fixture.connect();
      const schemaSQL = await readFile(process.argv[schemaArg + 1], "utf8");
      // Drizzle pull wraps its schema-only DDL in one outer comment by default.
      const executableSchema = schemaSQL.startsWith(
        "-- Current sql file was generated after introspecting",
      )
        ? schemaSQL.slice(
            schemaSQL.indexOf("/*") + 2,
            schemaSQL.lastIndexOf("*/"),
          )
        : schemaSQL;
      if (
        schemaSQL.startsWith(
          "-- Current sql file was generated after introspecting",
        )
      )
        await fixture.query(executableSchema);
      else {
        const loaded = spawnSync(
          "psql",
          [
            "--dbname",
            owned.url.replace("/postgres", "/nric_candidate_plan_fixture"),
            "--no-psqlrc",
            "--single-transaction",
            "--set",
            "ON_ERROR_STOP=1",
            "--file",
            process.argv[schemaArg + 1],
          ],
          { encoding: "utf8", maxBuffer: 1000000 },
        );
        assert.equal(
          loaded.status,
          0,
          "native schema-only snapshot must load into the owned local fixture",
        );
        checks++;
      }
      const beforeCount = (
        await fixture.query(
          "SELECT count(*)::int n FROM pg_tables WHERE schemaname='public'",
        )
      ).rows[0].n;
      check(
        beforeCount === plan.candidateTables,
        "isolated fixture matches the full candidate schema inventory",
      );
      const nricOnly = process.argv.includes("--nric-only");
      const statements = nricOnly ? plan.nricStatements : plan.statements;
      await fixture.query("BEGIN");
      for (const [index, statement] of statements.entries()) {
        try {
          await fixture.query(statement);
        } catch (error) {
          await writeFile(
            ".local/nric-index-workaround/full-plan-validation.json",
            JSON.stringify(
              {
                passed: false,
                actualReplitPublishDiff: false,
                productionModified: false,
                statementNumber: index + 1,
                statement,
                sqlstate: error.code,
                message: error.message,
              },
              null,
              2,
            ),
            { mode: 0o600 },
          );
          throw error;
        }
      }
      await fixture.query("COMMIT");
      check(
        (
          await fixture.query(
            "SELECT count(*)::int n FROM pg_tables WHERE schemaname='public'",
          )
        ).rows[0].n ===
          (nricOnly ? plan.candidateTables : plan.developmentTables),
        "recomputed diff statements execute successfully on the corresponding schema inventory",
      );
      check(
        (
          await fixture.query(
            "SELECT indexprs IS NULL plain_column,indisvalid FROM pg_index WHERE indexrelid='employees_nric_normalized_unique'::regclass",
          )
        ).rows[0].plain_column,
        "recomputed diff creates the ordinary column NRIC index",
      );
      await fixture.query(
        "INSERT INTO employees(emp_code,full_name,nric) VALUES('DIFF-1','Synthetic diff A','diff-123')",
      );
      await assert.rejects(
        fixture.query(
          "INSERT INTO employees(emp_code,full_name,nric) VALUES('DIFF-2','Synthetic diff B','DIFF 123')",
        ),
        (e) => e.code === "23505",
      );
      checks++;
      console.log(
        "PASS: recomputed " +
          (nricOnly ? "NRIC-only" : "full") +
          " candidate-to-development diff: " +
          statements.length +
          " SQL statements executed on an owned empty-schema clone; no production data migration claimed",
      );
    } finally {
      await fixture.end();
    }
  }
  if (backup)
    await writeFile(
      ".local/nric-index-workaround/restore-test-receipt.json",
      JSON.stringify({
        passed: true,
        checks,
        migrationSha256: createHash("sha256").update(forward).digest("hex"),
        rollbackSha256: createHash("sha256").update(rollback).digest("hex"),
        backupSha256: createHash("sha256")
          .update(await readFile(backup))
          .digest("hex"),
        testedAt: new Date().toISOString(),
      }),
      { mode: 0o600 },
    );
  console.log(
    JSON.stringify({
      passed: true,
      checks,
      scenarios: samples.length * 2,
      backupRestoreVerified: !!backup,
      configuredDatabaseContacted: false,
    }),
  );
} finally {
  await c.end();
  await owned.close();
}
