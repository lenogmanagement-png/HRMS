import { test } from "node:test";
import assert from "node:assert/strict";
import { pool } from "@workspace/db";
import { releaseApproved, validPayrollOrigins } from "./fteRelease";

const hr = "https://hr.example.com";
const payroll = "https://pay.example.org";
test("production payroll origins must be distinct canonical HTTPS sites", () => {
  assert.ok(validPayrollOrigins(payroll, hr));
  for (const invalid of [undefined, hr, hr + ":9444", payroll + "/", "http://pay.example.org",
    "https://demo.replit.dev", "https://localhost", "https://127.0.0.1", "https://user@pay.example.org"]) {
    assert.equal(validPayrollOrigins(invalid, hr), false);
    assert.equal(validPayrollOrigins(hr, invalid), false);
  }
});
test("release requires both security flag and current database approval", async (t) => {
  const digest = "a".repeat(64);
  Object.assign(process.env, { FTE_WORKSPACE_ORIGIN: payroll, FTE_MODULE_ORIGIN: hr,
    FTE_RELEASE_SHA256: digest, FTE_SECURITY_VERIFIED: "false" });
  let count = 0;
  const query = t.mock.method(pool, "query", async () => {
    if (count < 0) throw Error("offline");
    return { rowCount: count };
  });
  assert.equal(await releaseApproved(), false);
  assert.equal(query.mock.callCount(), 0);
  process.env.FTE_SECURITY_VERIFIED = "true";
  assert.equal(await releaseApproved(), false);
  assert.deepEqual(query.mock.calls[0].arguments[1], [digest, payroll, hr]);
  count = 1;
  assert.equal(await releaseApproved(), true);
  count = -1;
  assert.equal(await releaseApproved(), false);
});
