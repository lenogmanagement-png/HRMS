import { spawn } from "node:child_process";
import { acquireDevelopmentServerLock } from "../../../scripts/development-server-lock.mjs";
import { readdir, readFile, readlink } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const appRoot = fileURLToPath(new URL("../", import.meta.url)).replace(
  /\/$/,
  "",
);
const require = createRequire(import.meta.url);
const port = Number(process.env.PORT || 24452);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be an integer between 1 and 65535.");
}
const env = {
  ...process.env,
  PORT: String(port),
  BASE_PATH: process.env.BASE_PATH || "/",
};

async function portAvailable() {
  const server = createServer();
  return new Promise((resolve, reject) => {
    server.once("error", (error) =>
      error.code === "EADDRINUSE" ? resolve(false) : reject(error),
    );
    server.listen(port, "0.0.0.0", () => server.close(() => resolve(true)));
  });
}

const releaseLock = await acquireDevelopmentServerLock(appRoot, port);

if (!(await portAvailable())) {
  // Replit can leave a previous workflow's Vite child running. Replace only
  // this project's Vite on this port, leaving other applications alone.
  const entries = await readdir("/proc").catch(() => []);
  for (const entry of entries.filter((name) => /^\d+$/.test(name))) {
    try {
      const cwd = await readlink(`/proc/${entry}/cwd`);
      if (cwd !== appRoot) continue;
      const args = (await readFile(`/proc/${entry}/cmdline`, "utf8")).split(
        "\0",
      );
      if (!args.some((arg) => /[/\\]vite[/\\]bin[/\\]vite\.js$/.test(arg)))
        continue;
      const vars = (await readFile(`/proc/${entry}/environ`, "utf8")).split(
        "\0",
      );
      const previousPort = vars
        .find((value) => value.startsWith("PORT="))
        ?.slice(5);
      const portArg = args.indexOf("--port");
      const actualPort =
        portArg >= 0 ? args[portArg + 1] : previousPort || "24452";
      if (Number(actualPort) !== port) continue;
      console.log(`Stopping the previous data-app web server on port ${port}.`);
      process.kill(Number(entry), "SIGTERM");
    } catch (error) {
      if (!["ENOENT", "ESRCH", "EACCES"].includes(error.code)) throw error;
    }
  }
  for (let attempt = 0; attempt < 50 && !(await portAvailable()); attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (!(await portAvailable()))
    throw new Error(
      `Port ${port} is occupied by another process. Stop that process or set a different PORT.`,
    );
}

const vite = path.join(
  path.dirname(require.resolve("vite/package.json")),
  "bin/vite.js",
);
const child = spawn(
  process.execPath,
  [
    vite,
    "--config",
    "vite.config.ts",
    "--host",
    "0.0.0.0",
    ...process.argv.slice(2),
  ],
  {
    cwd: appRoot,
    env,
    stdio: "inherit",
  },
);
// Forward workflow stop signals so the server releases its port on shutdown.
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => child.kill(signal));
child.once("error", (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
child.once("exit", (code, signal) => {
  releaseLock();
  process.exitCode =
    code ?? (signal === "SIGINT" || signal === "SIGTERM" ? 0 : 1);
});
