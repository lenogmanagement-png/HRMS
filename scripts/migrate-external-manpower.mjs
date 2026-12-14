/** Additive migration for External Administration (manpower database). */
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
    "20261030_external_manpower.sql",
    "20261030_odos_sync_outbox.sql",
    "20261030_external_manpower_odos_ids.sql",
    "20261103_document_submissions.sql",
    "20261103_document_submission_status.sql",
    "20261103_external_contracts.sql",
    "20261214_external_manpower_termination.sql",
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
    "Project locations, the external manpower table, the ODOS sync outbox and document submission tracker are ready.",
  );
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  await client.end();
}
