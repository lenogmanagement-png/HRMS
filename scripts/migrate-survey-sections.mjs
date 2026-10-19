/** Apply only the additive Satisfaction change; does not run a general schema push. */
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
const requireDb = createRequire(
  new URL("../lib/db/package.json", import.meta.url),
);
const { Client } = requireDb("pg");
const client = new Client({
  connectionString: process.env.APP_DATABASE_URL || process.env.DATABASE_URL,
});
await client.connect();
try {
  await client.query("BEGIN");
  const fingerprint = async () =>
    (
      await client.query(
        `SELECT count(*)::int AS count, md5(string_agg((to_jsonb(r) - 'section_answers')::text, '' ORDER BY id)) AS hash FROM hrms_survey_responses r`,
      )
    ).rows[0];
  const before = await fingerprint();
  await client.query(
    await readFile(
      new URL(
        "../lib/db/migrations/20261019_survey_sections.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const after = await fingerprint();
  if (JSON.stringify(before) !== JSON.stringify(after))
    throw new Error("Response preservation check failed");
  await client.query("COMMIT");
  console.log(
    `Added optional section_answers storage; ${before.count} existing responses preserved unchanged.`,
  );
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  await client.end();
}
