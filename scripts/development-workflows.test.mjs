/** Real concurrent launcher tests on random ports. No configured database access. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { setTimeout as pause } from "node:timers/promises";
import test from "node:test";
import path from "node:path";

async function availablePort() {
  const server = createServer();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  await new Promise((r) => server.close(r));
  return port;
}
async function until(check, description, max = 30000) {
  const end = Date.now() + max;
  while (Date.now() < end) {
    if (await check()) return;
    await pause(100);
  }
  throw Error(`Timed out: ${description}`);
}
for (const [project, route, ready] of [
  ["api-server", "/api/healthz", "Server listening"],
  ["data-app", "/", "ready in"],
]) {
  test(
    `${project}: concurrent Run, stop duplicate and owner handover`,
    { timeout: 60000 },
    async () => {
      const port = await availablePort(),
        children = [];
      const env = {
        ...process.env,
        PORT: String(port),
        APP_DATABASE_URL:
          "postgresql://unused@127.0.0.1:1/workflow_startup_check",
        DATABASE_URL: "postgresql://unused@127.0.0.1:1/workflow_startup_check",
        ODOS_SYNC_URL: "",
        ODOS_SYNC_SECRET: "",
        SMTP_HOST: "",
        SMTP_USER: "",
        SMTP_PASS: "",
      };
      const start = () => {
        const child = spawn(process.execPath, ["./scripts/dev.mjs"], {
          cwd: path.resolve("artifacts", project),
          env,
          detached: true,
          stdio: ["ignore", "pipe", "pipe"],
        });
        const item = { child, output: "", exited: false };
        child.stdout.on("data", (b) => (item.output += b));
        child.stderr.on("data", (b) => (item.output += b));
        child.on("exit", () => (item.exited = true));
        children.push(item);
        return item;
      };
      const healthy = async () => {
        try {
          return (
            (
              await fetch(`http://127.0.0.1:${port}${route}`, {
                signal: AbortSignal.timeout(1000),
              })
            ).status === 200
          );
        } catch {
          return false;
        }
      };
      try {
        // A surviving process can have the PID recorded by a dead launcher.
        if (process.platform === "linux") {
          const appRoot = path.resolve("artifacts", project);
          const key = createHash("sha256")
            .update(`${appRoot}:${port}`)
            .digest("hex")
            .slice(0, 24);
          const lockRoot = path.resolve(".local/development-server-locks");
          await mkdir(lockRoot, { recursive: true, mode: 0o700 });
          await writeFile(
            path.join(lockRoot, `${key}.json`),
            JSON.stringify({ pid: process.pid, appRoot, port }),
            { flag: "wx", mode: 0o600 },
          );
        }
        const first = start(),
          second = start();
        await until(
          () =>
            children.some((p) => p.output.includes("Another workflow owns")),
          "duplicate workflow waits",
        );
        await until(healthy, "initial server readiness");
        assert.equal(first.exited, false, first.output);
        assert.equal(second.exited, false, second.output);
        const waiter = children.find((p) =>
            p.output.includes("Another workflow owns"),
          ),
          owner = children.find((p) => p !== waiter);
        // The health response can arrive before the child's stdout is delivered.
        await until(
          () => owner.output.includes(ready),
          "owner readiness log",
        );
        waiter.child.kill("SIGTERM");
        await until(() => waiter.exited, "waiter stops");
        assert.equal(owner.exited, false);
        assert.equal(await healthy(), true);
        const takeover = start();
        await until(
          () => takeover.output.includes("Another workflow owns"),
          "replacement waiter",
        );
        owner.child.kill("SIGTERM");
        await until(() => owner.exited, "owner shutdown");
        await until(
          () => takeover.output.includes(ready),
          "standby starts replacement",
        );
        await until(healthy, "replacement server readiness");
        assert.ok(
          !children.some((p) =>
            /EADDRINUSE|Port \d+ is already in use/.test(p.output),
          ),
          children.map((p) => p.output).join("\n"),
        );
        if (project === "data-app") {
          const res = await fetch(`http://127.0.0.1:${port}/src/App.tsx`);
          assert.equal(res.status, 200);
        }
      } finally {
        for (const p of children) if (!p.exited) p.child.kill("SIGTERM");
        await until(
          () => children.every((p) => p.exited),
          "test launchers stop",
          10000,
        ).catch(() => {
          for (const p of children) {
            try {
              process.kill(-p.child.pid, "SIGKILL");
            } catch {}
          }
        });
      }
    },
  );
}
