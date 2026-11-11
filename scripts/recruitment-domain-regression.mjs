/** Existing domain tests, executed against the recruitment suite's own synthetic cluster. */
import { createRequire } from "node:module";
import { readdir, readFile, mkdtemp, rm } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
export async function recruitmentDomainRegression(connectionString) {
  const target = new URL(connectionString);
  if (target.hostname !== "127.0.0.1" || target.username !== "recruitment_qa")
    throw Error(
      "Domain regressions require the self-created recruitment QA database",
    );
  const root = process.cwd(),
    require = createRequire(root + "/artifacts/api-server/package.json"),
    files = (await readdir(root + "/scripts")).filter((f) =>
      f.endsWith(".test.ts"),
    ),
    dir = await mkdtemp(tmpdir() + "/lenog-domain-");
  try {
    await require("esbuild").build({
      entryPoints: files.map((f) => root + "/scripts/" + f),
      outdir: dir,
      bundle: true,
      platform: "node",
      format: "cjs",
      logLevel: "warning",
      plugins: [
        {
          name: "preserve-test-file-url",
          setup(b) {
            b.onLoad({ filter: /\.test\.ts$/ }, async (a) => ({
              contents: (await readFile(a.path, "utf8")).replaceAll(
                "import.meta.url",
                JSON.stringify(pathToFileURL(a.path).href),
              ),
              loader: "ts",
            }));
          },
        },
      ],
    });
    const env = {
      ...process.env,
      APP_DATABASE_URL: connectionString,
      DATABASE_URL: connectionString,
    };
    delete env.LIVE_DATABASE_URL;
    for (const key of Object.keys(env))
      if (/^(SMTP_|ODOS_SYNC_|SSO_)/.test(key)) delete env[key];
    const result = spawnSync(
      process.execPath,
      ["--test", ...files.map((f) => dir + "/" + f.replace(/\.ts$/, ".js"))],
      { env, encoding: "utf8", maxBuffer: 4 * 1024 * 1024 },
    );
    process.stdout.write(result.stdout);
    process.stderr.write(result.stderr);
    if (result.status !== 0)
      throw Error("Existing domain regression suite failed");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
