// Bundles each src/**/*.test.ts (as build.mjs bundles the server) and runs
// them with Node's built-in test runner.
import { build } from "esbuild";
import { glob, rm } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.dirname(fileURLToPath(import.meta.url));
const outdir = path.join(dir, ".test-dist");
await rm(outdir, { recursive: true, force: true });

const entryPoints = [];
for await (const file of glob("src/**/*.test.ts", { cwd: dir })) entryPoints.push(path.join(dir, file));

await build({
  entryPoints,
  outdir,
  outbase: path.join(dir, "src"),
  bundle: true,
  platform: "node",
  format: "esm",
  outExtension: { ".js": ".mjs" },
  // pino resolves its transport workers by file path at runtime.
  external: ["pino", "pino-pretty", "thread-stream"],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: "warning",
});

const { status } = spawnSync(process.execPath, ["--test", "--test-reporter=spec", ...entryPoints.map((f) => path.join(outdir, path.relative(path.join(dir, "src"), f).replace(/\.ts$/, ".mjs")))], {
  stdio: "inherit",
  env: { ...process.env, LOG_LEVEL: process.env.LOG_LEVEL ?? "silent", DATABASE_URL: process.env.DATABASE_URL || "postgres://unused" },
});
process.exit(status ?? 1);
