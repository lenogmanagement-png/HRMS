// Compatibility entry point: current browser checks use the four-flow workflow.
import { spawn } from "node:child_process";
const child = spawn(
  process.execPath,
  ["scripts/payroll-workflow.integration.mjs"],
  {
    stdio: "inherit",
    env: { ...process.env, PAYROLL_WORKFLOW_BROWSER: "1" },
  },
);
child.once("error", (error) => {
  console.error(error);
  process.exitCode = 1;
});
child.once("exit", (code) => {
  process.exitCode = code ?? 1;
});
