import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { recruitmentReferenceOrder } from "../artifacts/api-server/src/lib/recruitment-order";

const apiRequire = createRequire(new URL("../artifacts/api-server/package.json", import.meta.url));
const dbRequire = createRequire(new URL("../lib/db/package.json", import.meta.url));
const { sql } = apiRequire("drizzle-orm");
const { PgDialect } = apiRequire("drizzle-orm/pg-core");
const { Client } = dbRequire("pg");
const connectionString = process.env.APP_DATABASE_URL || process.env.DATABASE_URL;

test("recruitment reference ordering in PostgreSQL", { skip: !connectionString }, async (t) => {
  const client = new Client({ connectionString });
  await client.connect();
  try {
    // VALUES exercises the production SQL without inserting or updating records.
    async function sorted(references: string[]) {
      const values = references.map((reference, id) => sql`(${id}::integer, ${reference}::text)`);
      const query = new PgDialect().sqlToQuery(sql`
        SELECT id, reference FROM (VALUES ${sql.join(values, sql`, `)}) AS requests(id, reference)
        ORDER BY ${sql.join(recruitmentReferenceOrder(sql`reference`, sql`id`), sql`, `)}
      `);
      return (await client.query(query.sql, query.params)).rows;
    }

    await t.test("006 stays between 005 and 007 despite invisible edge characters", async () => {
      for (const edge of ["", " ", "\t", "\n", "\r\n", "\u00a0", "\u200b", "\ufeff", "\t\u00a0\n"]) {
        const reference = `${edge}HR-RRF-006${edge}`;
        const rows = await sorted(["HR-RRF-007", reference, "HR-RRF-005"]);
        assert.deepEqual(rows.map((r: { reference: string }) => r.reference), ["HR-RRF-005", reference, "HR-RRF-007"]);
      }
    });

    await t.test("existing groups, numeric paths, duplicate references and fallback order survive", async () => {
      const references = [
        "HR-RRF-RET-002", "HR-RRF-RET-010", "HR-RRF-001", "HR-RRF-001",
        "HR-RRF-005", "HR-RRF-006", "HR-RRF-007", "HR-RRF-011",
        "HR-RRF-011-1", "HR-RRF-011-2", "HR-RRF-012",
        "HR-RRF-999999999999999999999999999999", "HR-RRF-pending",
        "RRF-2022-006", "RRF-2022-010", "legacy",
      ];
      const rows = await sorted([...references].reverse());
      assert.deepEqual(rows.map((r: { reference: string }) => r.reference), references);
      const duplicates = rows.filter((r: { reference: string }) => r.reference === "HR-RRF-001");
      assert.ok(duplicates[0].id < duplicates[1].id);
    });
  } finally {
    await client.end();
  }
});
