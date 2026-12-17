import type { Plugin } from "vite";
import { spawn, type ChildProcess } from "node:child_process";
import { homedir } from "node:os";
import path from "node:path";

// Only Vite development owns this synthetic cluster. The HRMS process never
// receives its client certificates, database credentials or Vault identity.
export function payrollLab(): Plugin {
  return {
    name: "isolated-fte-tests",
    apply: "serve",
    configureServer(server) {
      if (process.env.FTE_LAB_DISABLED === "true") return;
      let child: ChildProcess | undefined;
      let stopped = false;
      let starting = false;
      let retries = 0;
      let failure = "";
      let timer: NodeJS.Timeout | undefined;
      async function start() {
        if (child || stopped || starting) return;
        starting = true;
        failure = "";
        try {
          // A previous web process may still be releasing its ports.
          const existing = await fetch(
            "http://127.0.0.1:29446/fte-lab/healthz",
            { signal: AbortSignal.timeout(3000) },
          );
          if (existing.ok && (await existing.json()).status === "ready") {
            starting = false;
            return;
          }
        } catch {}
        if (stopped) return;
        console.info("Starting isolated FTE test services");
        child = spawn("bash", ["document-service/development.sh"], {
          cwd: path.resolve(server.config.root, "../api-server"),
          env: {
            HOME: homedir(),
            PATH: homedir() + "/.local/bin:" + process.env.PATH,
          },
          stdio: "inherit",
          detached: true,
        });
        starting = false;
        child.on("error", () =>
          console.error("Could not launch FTE test runner"),
        );
        child.once("close", (code) => {
          child = undefined;
          if (stopped) return;
          console.error("FTE test runner stopped", code);
          if (code && code >= 75 && code <= 86) {
            failure = "check_" + code;
          } else if (code === 72 || code === 73) {
            failure =
              code === 72 ? "missing_dependency" : "vault_install_failed";
          } else if (retries++ < 2) {
            timer = setTimeout(start, 2500);
          } else failure = "startup_failed";
        });
      }
      server.httpServer?.once("listening", () => void start());
      server.httpServer?.once("close", () => {
        stopped = true;
        clearTimeout(timer);
        if (child?.pid)
          try {
            process.kill(-child.pid, "SIGTERM");
          } catch {}
      });
      server.middlewares.use("/fte-lab/healthz", async (req, res, next) => {
        if (req.method !== "GET") return next();
        res.setHeader("Content-Type", "application/json");
        res.setHeader("Cache-Control", "no-store");
        if (req.headers["x-fte-retry"] === "1" && !child && !starting) {
          retries = 0;
          void start();
        }
        try {
          const response = await fetch(
            "http://127.0.0.1:29446/fte-lab/healthz",
            { signal: AbortSignal.timeout(7500) },
          );
          const data = await response.json();
          if (response.ok && data.status === "ready") retries = 0;
          res.statusCode = response.status;
          res.end(JSON.stringify({ status: data.status }));
        } catch {
          res.statusCode = 503;
          res.end(JSON.stringify({ status: failure || "starting" }));
        }
      });
    },
  };
}
