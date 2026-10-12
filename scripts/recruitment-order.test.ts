import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { recruitmentReferenceOrder } from "../artifacts/api-server/src/lib/recruitment-order";
import { compareRecruitmentReferences } from "../artifacts/data-app/src/lib/recruitment-order";

const apiRequire = createRequire(new URL("../artifacts/api-server/package.json", import.meta.url));
const dbRequire = createRequire(new URL("../lib/db/package.json", import.meta.url));
const { sql } = apiRequire("drizzle-orm");
const { PgDialect } = apiRequire("drizzle-orm/pg-core");
const { Client } = dbRequire("pg");
const connectionString = process.env.APP_DATABASE_URL || process.env.DATABASE_URL;

const referenceVariants = [
  "HR-RRF-006", " HR-RRF-006 ", "HR-RRF-006\n", "HR-RRF-\u200b006",
  "HR - RRF - 006", "HR\u00a0-RRF-006", "HR\u2011RRF\u2011006",
  "HR\u2013RRF\u2013006", "HR-RRF-00\u20606", "hr-rrf-006",
  "\u200eHR-RRF-006\u200f", "HR-RRF-006\u202f",
];

test("listing sorts repeated fetches and filtered results without changing records", () => {
  for (const reference of referenceVariants) {
    const input = [
      { id: 7, rrfNo: "HR-RRF-007", status: "open" },
      { id: 6, rrfNo: reference, status: "completed" },
      { id: 5, rrfNo: "HR-RRF-005", status: "completed" },
      { id: 1, rrfNo: "HR-RRF-RET-010", status: "open" },
    ];
    const snapshot = JSON.stringify(input);
    for (const fetched of [input, [...input].reverse(), JSON.parse(snapshot)]) {
      assert.deepEqual([...fetched].sort(compareRecruitmentReferences).map((r) => r.id), [1, 5, 6, 7]);
      assert.deepEqual(fetched.filter((r: { status: string }) => r.status === "completed")
        .sort(compareRecruitmentReferences).map((r: { id: number }) => r.id), [5, 6]);
    }
    assert.equal(JSON.stringify(input), snapshot);
  }
});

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

    await t.test("SQL and listing agree on internal whitespace and Unicode hyphens", async () => {
      for (const reference of referenceVariants) {
        const references = ["HR-RRF-007", reference, "HR-RRF-005", "HR\u2011RRF\u2011RET\u2011001"];
        const rows = await sorted(references);
        assert.deepEqual(rows.map((r: { reference: string }) => r.reference), [references[3], "HR-RRF-005", reference, "HR-RRF-007"]);
        const frontend = references.map((rrfNo, id) => ({ rrfNo, id })).sort(compareRecruitmentReferences);
        assert.deepEqual(rows.map((r: { id: number }) => r.id), frontend.map((r) => r.id));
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
      const frontend = [...references].reverse().map((rrfNo, id) => ({ rrfNo, id })).sort(compareRecruitmentReferences);
      assert.deepEqual(rows.map((r: { id: number }) => r.id), frontend.map((r) => r.id));
      const duplicates = rows.filter((r: { reference: string }) => r.reference === "HR-RRF-001");
      assert.ok(duplicates[0].id < duplicates[1].id);
    });
  } finally {
    await client.end();
  }
});
