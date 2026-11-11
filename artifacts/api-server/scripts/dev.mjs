import { spawn } from "node:child_process";
import { acquireDevelopmentServerLock } from "../../../scripts/development-server-lock.mjs";
import { readdir, readFile, readlink } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const appRoot = fileURLToPath(new URL("../", import.meta.url)).replace(
  /\/$/,
  "",
);
const entryPoint = path.join(appRoot, "dist/index.mjs");
const port = Number(process.env.PORT || 8080);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be an integer between 1 and 65535.");
}
// Development can hold a production data copy. Keep its test actions local.
const env = {
  ...process.env,
  NODE_ENV: "development",
  PORT: String(port),
  ODOS_SYNC_URL: "",
  ODOS_SYNC_SECRET: "",
  SMTP_HOST: "",
  SMTP_USER: "",
  SMTP_PASS: "",
};

let child;
let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    stopping = true;
    child?.kill(signal);
  });
}

function run(args) {
  return new Promise((resolve, reject) => {
    child = spawn(process.execPath, args, {
      cwd: appRoot,
      env,
      stdio: "inherit",
    });
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      child = undefined;
      resolve(code ?? (signal === "SIGINT" || signal === "SIGTERM" ? 0 : 1));
    });
  });
}

async function portAvailable() {
  const server = createServer();
  return new Promise((resolve, reject) => {
    server.once("error", (error) =>
      error.code === "EADDRINUSE" ? resolve(false) : reject(error),
    );
    server.listen(port, "0.0.0.0", () => server.close(() => resolve(true)));
  });
}

async function releasePreviousServer() {
  if (await portAvailable()) return;
  // Only replace this project's API entry point on the requested port.
  // Never kill an unrelated application just because it occupies our port.
  const entries = await readdir("/proc").catch(() => []);
  for (const entry of entries.filter((name) => /^\d+$/.test(name))) {
    try {
      const cwd = await readlink(`/proc/${entry}/cwd`);
      if (cwd !== appRoot) continue;
      const args = (await readFile(`/proc/${entry}/cmdline`, "utf8")).split(
        "\0",
      );
      if (
        !args
          .slice(1)
          .some(
            (arg) =>
              !arg.startsWith("-") && path.resolve(cwd, arg) === entryPoint,
          )
      )
        continue;
      const vars = (await readFile(`/proc/${entry}/environ`, "utf8")).split(
        "\0",
      );
      const previousPort = vars
        .find((value) => value.startsWith("PORT="))
        ?.slice(5);
      if (Number(previousPort) !== port) continue;
      console.log(`Stopping the previous API server on port ${port}.`);
      process.kill(Number(entry), "SIGTERM");
    } catch (error) {
      if (!["ENOENT", "ESRCH", "EACCES"].includes(error.code)) throw error;
    }
  }
  for (let attempt = 0; attempt < 50 && !(await portAvailable()); attempt++) {
    if (stopping) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (!(await portAvailable())) {
    throw new Error(
      `Port ${port} is occupied by another process. Stop that process or set a different PORT.`,
    );
  }
}

// Acquire before building: concurrent builds also remove the same dist files.
const releaseLock = await acquireDevelopmentServerLock(appRoot, port);
const buildCode = await run(["./build.mjs"]);
if (buildCode !== 0 || stopping) {
  process.exitCode = buildCode;
} else {
  await releasePreviousServer();
  if (!stopping)
    process.exitCode = await run(["--enable-source-maps", entryPoint]);
}

releaseLock();
