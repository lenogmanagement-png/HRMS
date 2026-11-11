/** A PostgreSQL cluster owned by this test process. No configured app/live
 * database URL is accepted. Also disable external mail/sync in the test process.
 */
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
const require = createRequire(
  new URL("../lib/db/package.json", import.meta.url),
);
export async function createPayrollTestDatabase() {
  for (const key of Object.keys(process.env))
    if (
      /^(APP_DATABASE_URL|DATABASE_URL|LIVE_DATABASE_URL|SSO_|SMTP_|ODOS_|PREVIEW_OPEN_ACCESS|DEV_LOGIN)/.test(
        key,
      )
    )
      delete process.env[key];
  process.env.NODE_ENV = "production";
  process.env.LOG_LEVEL = "silent";
  const dir = await mkdtemp(tmpdir() + "/lenog-payroll-qa-");
  const probe = createServer();
  await new Promise((r) => probe.listen(0, "127.0.0.1", r));
  const port = probe.address().port;
  await new Promise((r) => probe.close(r));
  let started = false;
  async function close() {
    if (started) {
      const result = spawnSync(
        "pg_ctl",
        ["-D", dir + "/pg", "-m", "fast", "stop"],
        { encoding: "utf8" },
      );
      if (result.status !== 0)
        throw Error("Test cluster could not stop; temporary files retained");
      started = false;
    }
    await rm(dir, { recursive: true, force: true });
  }
  try {
    const init = spawnSync(
      "initdb",
      [
        "-D",
        dir + "/pg",
        "-A",
        "trust",
        "--no-locale",
        "--encoding=UTF8",
        "-U",
        "payroll_qa",
      ],
      { encoding: "utf8" },
    );
    if (init.status !== 0)
      throw Error("Disposable payroll PostgreSQL initialisation failed");
    const launch = spawnSync(
      "pg_ctl",
      [
        "-D",
        dir + "/pg",
        "-l",
        dir + "/postgres.log",
        "-o",
        `-h 127.0.0.1 -p ${port} -k ${dir}`,
        "start",
      ],
      { encoding: "utf8" },
    );
    if (launch.status !== 0)
      throw Error("Disposable payroll PostgreSQL startup failed");
    started = true;
    const url = `postgresql://payroll_qa@127.0.0.1:${port}/postgres`;
    const client = new (require("pg").Client)({ connectionString: url });
    try {
      await client.connect();
      const row = (await client.query("SHOW data_directory")).rows[0];
      if (
        (await realpath(row.data_directory)) !== (await realpath(dir + "/pg"))
      )
        throw Error("Test database ownership verification failed");
    } finally {
      await client.end();
    }
    console.log(
      "PASS: payroll test database is a new owned local cluster; configured databases and external delivery are disabled",
    );
    return { url, close };
  } catch (error) {
    await close();
    throw error;
  }
}
