import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { workBaseCountsQuery } from "../artifacts/api-server/src/lib/work-base-counts.ts";

const apiRequire = createRequire(new URL("../artifacts/api-server/package.json", import.meta.url));
const dbRequire = createRequire(new URL("../lib/db/package.json", import.meta.url));
const { sql } = apiRequire("drizzle-orm");
const { PgDialect } = apiRequire("drizzle-orm/pg-core");
const { Client } = dbRequire("pg");
const connectionString = process.env.APP_DATABASE_URL || process.env.DATABASE_URL;

test("work base counts use employee work bases, preserve blanks, and honor workforce filters", { skip: !connectionString }, async () => {
  const client = new Client({ connectionString });
  await client.connect();
  await client.query("BEGIN READ ONLY");
  try {
    async function counts(extra = sql``, changedBase = "Bintulu") {
      // A CTE shadows the live table; nothing is inserted or changed.
      const query = new PgDialect().sqlToQuery(sql`
        WITH employees(department_id, grade_id, employment_type, exit_date, work_based, location) AS (VALUES
          (1, 1, 'FTE', NULL::date, ' Labuan ', 'Selangor'),
          (1, 2, 'ICS', NULL::date, ${changedBase}::text, 'Sabah'),
          (2, 1, 'FTE', NULL::date, 'Labuan', 'Selangor'),
          (2, 2, 'Intern', NULL::date, 'Johor', 'Johor'),
          (2, 1, 'FTE', '2020-01-01'::date, 'Kuala Lumpur', 'Selangor'),
          (1, 1, 'FTE', NULL::date, NULL, 'Sarawak'),
          (2, 2, 'ICS', NULL::date, '   ', 'Sabah'),
          (2, 2, 'Agency', NULL::date, 'Other workforce', 'Sabah')
        )
        ${workBaseCountsQuery(sql` AND e.employment_type <> 'Intern' ${extra}`)}
      `);
      return (await client.query(query.sql, query.params)).rows;
    }
    assert.deepEqual(await counts(), [
      { name: "Labuan", value: 2 }, { name: "Not Specified", value: 2 }, { name: "Bintulu", value: 1 },
    ]);
    assert.deepEqual(await counts(sql` AND e.department_id = 1 AND e.grade_id = 2 AND e.employment_type = 'ICS'`), [{ name: "Bintulu", value: 1 }]);
    assert.deepEqual(await counts(sql` AND e.employment_type = 'FTE'`), [{ name: "Labuan", value: 2 }, { name: "Not Specified", value: 1 }]);
    assert.deepEqual(await counts(sql` AND e.department_id = 999`), []);
    assert.deepEqual(await counts(sql``, "New arbitrary base"), [
      { name: "Labuan", value: 2 }, { name: "Not Specified", value: 2 }, { name: "New arbitrary base", value: 1 },
    ]);
  } finally {
    await client.query("ROLLBACK");
    await client.end();
  }
});
