/** Additive migration for the contractor payroll tracker. */
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
const require = createRequire(
  new URL("../lib/db/package.json", import.meta.url),
);
const url = process.env.APP_DATABASE_URL || process.env.DATABASE_URL;
if (!url) throw new Error("Set APP_DATABASE_URL or DATABASE_URL.");
const client = new (require("pg").Client)({
  connectionString: url,
  connectionTimeoutMillis: 10000,
});
await client.connect();
try {
  await client.query("BEGIN");
  for (const migration of [
    "20261029_freelance_payroll.sql",
    "20261030_freelance_payroll_batches.sql",
    "20261030_freelance_payroll_batch_payment.sql",
    "20261030_freelance_payroll_batch_approval.sql",
    "20261030_payroll_signing_workflow.sql",
    "20261030_payroll_signature_positions.sql",
    "20261124_freelance_payroll_batch_recovery.sql",
    "20261125_freelance_payroll_project_codes.sql",
  ]) {
    await client.query(
      await readFile(
        new URL(`../lib/db/migrations/${migration}`, import.meta.url),
        "utf8",
      ),
    );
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
