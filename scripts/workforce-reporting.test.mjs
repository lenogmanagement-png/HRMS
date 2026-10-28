// Bundle isolated TypeScript cases using the application's existing compiler.
import { createRequire } from "node:module";
const require = createRequire(
  new URL("../artifacts/api-server/package.json", import.meta.url),
);
const { build } = require("esbuild");
const result = await build({
  entryPoints: [
    new URL("./workforce-reporting.test.ts", import.meta.url).pathname,
  ],
  bundle: true,
  write: false,
  platform: "node",
  format: "cjs",
});
const mod = { exports: {} };
new Function("require", "module", "exports", result.outputFiles[0].text)(
  require,
  mod,
  mod.exports,
);
