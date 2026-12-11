/** Additive migration for the contractor payroll tracker. */
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { MISSING_DATABASE_URL, resolveDatabaseUrl } from "../lib/db/src/env.ts";
import { payrollStorageCheckSql } from "../lib/db/src/payroll-storage.ts";

const args = process.argv.slice(2);
const checkOnly = args[0] === "--check";
if (args.length > Number(checkOnly)) {
  throw new Error(
    "Usage: node scripts/migrate-freelance-payroll.mjs [--check]",
  );
}
const require = createRequire(
  new URL("../lib/db/package.json", import.meta.url),
);
const url = resolveDatabaseUrl();
if (!url) throw new Error(MISSING_DATABASE_URL);
const client = new (require("pg").Client)({
  connectionString: url,
  connectionTimeoutMillis: 10000,
});
await client.connect();
try {
  await client.query(checkOnly ? "BEGIN READ ONLY" : "BEGIN");
  if (!checkOnly) {
    await client.query("SET LOCAL lock_timeout = '10s'");
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext('hrms:payroll:migrations'), hashtext(current_schema()))",
    );
    for (const migration of [
      "20261029_freelance_payroll.sql",
      "20261030_freelance_payroll_batches.sql",
      "20261030_freelance_payroll_batch_payment.sql",
      "20261030_freelance_payroll_batch_approval.sql",
      "20261030_payroll_signing_workflow.sql",
      "20261030_payroll_signature_positions.sql",
      "20261124_freelance_payroll_batch_recovery.sql",
      "20261125_freelance_payroll_project_codes.sql",
      "20261126_freelance_payroll_groups.sql",
      "20261211_freelance_payroll_payslips.sql",
    ]) {
      await client.query(
        await readFile(
          new URL(`../lib/db/migrations/${migration}`, import.meta.url),
          "utf8",
        ),
      );
    }
  }
  const {
    rows: [{ missing }],
  } = await client.query(payrollStorageCheckSql);
  if (missing.length) {
    throw new Error(`Payroll storage is missing ${missing.join(", ")}.`);
  }
  await client.query("COMMIT");
  console.log(
    "Freelance payroll, batch reports and workbook reference categories are ready.",
  );
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  await client.end();
}
