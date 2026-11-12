/** Exercises the installation runner only against a self-created local cluster. */
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, rm, readFile, stat, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createServer } from "node:net";
const root = process.cwd(),
  dbRequire = createRequire(root + "/lib/db/package.json"),
  apiRequire = createRequire(root + "/artifacts/api-server/package.json");
test(
  "Recruitment installation preflight, rollback guards, backup and idempotent additive install",
  { timeout: 60000 },
  async () => {
    const dir = await mkdtemp(tmpdir() + "/lenog-recruitment-install-"),
      probe = createServer();
    await new Promise((r) => probe.listen(0, "127.0.0.1", r));
    const port = probe.address().port;
    await new Promise((r) => probe.close(r));
    const backups = [];
    let client;
    const localUrl = (name) =>
      `postgresql://recruitment_install_qa@127.0.0.1:${port}/${name}`;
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
            "recruitment_install_qa",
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
        const p = spawnSync(cmd, args, { encoding: "utf8" });
        assert.equal(p.status, 0, cmd + ": " + p.stderr);
      }
      const built = await apiRequire("esbuild").build({
        stdin: {
          contents: "export * from './lib/db/src/schema';",
          resolveDir: root,
          loader: "ts",
        },
        bundle: true,
        write: false,
        platform: "node",
        format: "cjs",
        external: ["drizzle-orm", "drizzle-orm/pg-core"],
      });
      const mod = { exports: {} };
      new Function("require", "module", "exports", built.outputFiles[0].text)(
        dbRequire,
        mod,
        mod.exports,
      );
      const { getTableConfig, PgDialect } = dbRequire("drizzle-orm/pg-core"),
        dialect = new PgDialect();
      async function setup(url, conflict = false) {
        const c = new (dbRequire("pg").Client)({ connectionString: url });
        await c.connect();
        for (const key of [
          "usersTable",
          "companiesTable",
          "hrmsDepartmentsTable",
          "employeesTable",
          "hrmsRecruitmentRequestsTable",
        ]) {
          const t = getTableConfig(mod.exports[key]);
          const columns = t.columns.map(
            (v) =>
              `"${v.name}" ${v.getSQLType()}${v.generated ? " GENERATED ALWAYS AS (" + dialect.sqlToQuery(typeof v.generated.as === "function" ? v.generated.as() : v.generated.as).sql + ") STORED" : ""}${v.primary ? " PRIMARY KEY" : ""}${v.notNull ? " NOT NULL" : ""}${v.isUnique ? " UNIQUE" : ""}${v.default !== undefined ? " DEFAULT " + (typeof v.default === "object" ? (typeof v.default.toQuery === "function" ? dialect.sqlToQuery(v.default).sql : Array.isArray(v.default) ? "'{}'" : "'" + JSON.stringify(v.default) + "'") : typeof v.default === "string" ? "'" + v.default + "'" : v.default) : ""}`,
          );
          await c.query(`CREATE TABLE "${t.name}" (${columns.join(",")})`);
        }
        await c.query(
          "INSERT INTO users(first_name,last_name,company_type,email,phone,password_hash,role,status) VALUES('Synthetic','Admin','lenog','admin@example.test','000','disabled','super_admin','approved')",
        );
        await c.query(
          "INSERT INTO companies(name) VALUES('Synthetic Company')",
        );
        await c.query(
          "INSERT INTO hrms_departments(name) VALUES('Synthetic Department')",
        );
        await c.query(
          "INSERT INTO employees(emp_code,full_name,nric) VALUES('QA-1','Synthetic Employee','QA-001')",
        );
        if (conflict)
          await c.query(
            "INSERT INTO employees(emp_code,full_name,nric) VALUES('QA-2','Synthetic Other','qa 001')",
          );
        await c.query(
          "INSERT INTO hrms_recruitment_requests(rrf_no,position,company_id,department_id) VALUES('QA-RRF','QA Position',1,1)",
        );
        return c;
      }
      const run = (url, args, envExtra = {}) =>
        new Promise((resolve, reject) => {
          const p = spawn(
            process.execPath,
            ["scripts/migrate-recruitment.mjs", ...args],
            {
              cwd: root,
              env: {
                ...process.env,
                APP_DATABASE_URL: url,
                DATABASE_URL: url,
                LIVE_DATABASE_URL: "postgresql://never-connected.invalid/live",
                NODE_ENV: "development",
                ...envExtra,
              },
              stdio: ["ignore", "pipe", "pipe"],
            },
          );
          let out = "",
            err = "";
          p.stdout.on("data", (b) => (out += b));
          p.stderr.on("data", (b) => (err += b));
          p.once("error", reject);
          p.once("exit", (code) => resolve({ code, out, err }));
        });
      client = await setup(localUrl("postgres"));
      const before = (
        await client.query(
          "SELECT row_to_json(e)::text AS row FROM employees e",
        )
      ).rows;
      const check = await run(localUrl("postgres"), ["--check"]);
      assert.equal(check.code, 0, check.err);
      assert.match(check.out, /"recruitmentTablesPresent":0/);
      assert.equal(
        (
          await client.query(
            "SELECT to_regclass('hrms_recruitment_applications') AS table",
          )
        ).rows[0].table,
        null,
      );
      const production = await run(localUrl("postgres"), ["--apply"], {
        NODE_ENV: "production",
      });
      assert.equal(production.code, 1);
      for (let i = 0; i < 2; i++) {
        const applied = await run(localUrl("postgres"), ["--apply"]);
        assert.equal(applied.code, 0, applied.err);
        const result = applied.out
          .trim()
          .split("\n")
          .map((l) => {
            try {
              return JSON.parse(l);
            } catch {
              return null;
            }
          })
          .find((v) => v?.installed);
        assert.ok(result, applied.out);
        assert.equal(result.businessRolesAssigned, false);
        backups.push(root + "/" + result.backupFile);
        assert.equal((await stat(backups.at(-1))).mode & 0o777, 0o600);
        const archive = await readFile(backups.at(-1));
        assert.equal(archive.subarray(0, 5).toString(), "PGDMP");
        assert.deepEqual(
          (
            await client.query(
              "SELECT row_to_json(e)::text AS row FROM employees e",
            )
          ).rows,
          before,
        );
      }
      assert.equal(
        (
          await client.query(
            "SELECT count(*)::integer AS count FROM hrms_recruitment_role_assignments",
          )
        ).rows[0].count,
        0,
      );
      await client.query("CREATE DATABASE base_upgrade_qa");
      const legacy = await setup(localUrl("base_upgrade_qa"));
      try {
        await legacy.query(
          await readFile(
            root + "/lib/db/migrations/20261104_recruitment_workflow.sql",
            "utf8",
          ),
        );
        await legacy.query(
          "INSERT INTO hrms_recruitment_candidates(full_name,email,phone,created_by) VALUES('Synthetic legacy candidate','legacy@example.test','000',1)",
        );
        await legacy.query(
          "INSERT INTO hrms_recruitment_applications(candidate_id,rrf_id,company_id,department_id,position,source,assigned_user_id,created_by) VALUES(1,1,1,1,'QA position','QA',1,1)",
        );
        await legacy.query(
          "INSERT INTO hrms_recruitment_documents(application_id,kind,version,file_name,mime_type,size,data,sha256,uploaded_by) VALUES(1,'cv',1,'legacy.pdf','application/pdf',5,'aGVsbG8=','synthetic',1)",
        );
        const result = await run(localUrl("base_upgrade_qa"), ["--apply"]);
        assert.equal(result.code, 0, result.err);
        const installed = result.out
          .trim()
          .split("\n")
          .map((l) => {
            try {
              return JSON.parse(l);
            } catch {
              return null;
            }
          })
          .find((v) => v?.installed);
        assert.ok(installed);
        backups.push(root + "/" + installed.backupFile);
        const {
          rows: [document],
        } = await legacy.query(
          "SELECT data,offer_id FROM hrms_recruitment_documents WHERE id=1",
        );
        assert.equal(document.data, "aGVsbG8=");
        assert.equal(document.offer_id, null);
      } finally {
        await legacy.end();
      }
      await client.query("CREATE DATABASE conflict_qa");
      const conflicts = await setup(localUrl("conflict_qa"), true);
      try {
        const result = await run(localUrl("conflict_qa"), ["--apply"]);
        assert.equal(result.code, 1);
        assert.match(result.err, /identity conflicts/);
        assert.equal(
          (
            await conflicts.query(
              "SELECT count(*)::integer AS count FROM employees",
            )
          ).rows[0].count,
          2,
        );
        assert.equal(
          (
            await conflicts.query(
              "SELECT to_regclass('hrms_recruitment_applications') AS table",
            )
          ).rows[0].table,
          null,
        );
      } finally {
        await conflicts.end();
      }
    } finally {
      await client?.end();
      spawnSync("pg_ctl", ["-D", dir + "/pg", "-m", "fast", "stop"], {
        stdio: "ignore",
      });
      await rm(dir, { recursive: true, force: true });
      for (const file of backups) await unlink(file).catch(() => {});
    }
  },
);
