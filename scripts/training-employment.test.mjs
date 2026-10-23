import { createRequire } from "node:module";
const req = createRequire(
  new URL("../artifacts/api-server/package.json", import.meta.url),
);
const result = await req("esbuild").build({
  entryPoints: [
    new URL("./training-employment.test.ts", import.meta.url).pathname,
  ],
  bundle: true,
  write: false,
  platform: "node",
  format: "cjs",
});
const mod = { exports: {} };
new Function("require", "module", "exports", result.outputFiles[0].text)(
  req,
  mod,
  mod.exports,
);
