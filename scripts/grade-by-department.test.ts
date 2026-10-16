import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { gradeByDepartmentQuery } from "../artifacts/api-server/src/lib/grade-by-department.ts";

const apiRequire = createRequire(new URL("../artifacts/api-server/package.json", import.meta.url));
const dbRequire = createRequire(new URL("../lib/db/package.json", import.meta.url));
const { sql } = apiRequire("drizzle-orm");
const { PgDialect } = apiRequire("drizzle-orm/pg-core");
const { Client } = dbRequire("pg");
const connectionString = process.env.APP_DATABASE_URL || process.env.DATABASE_URL;

type Filters = { departmentId?: number; gradeId?: number; employmentType?: string };
function employeeFilter(filters: Filters) {
  return (alias: string) => {
    const a = sql.raw(alias);
    return sql` AND ${a}.employment_type <> 'Intern'
      ${filters.departmentId ? sql` AND ${a}.department_id = ${filters.departmentId}` : sql``}
      ${filters.gradeId ? sql` AND ${a}.grade_id = ${filters.gradeId}` : sql``}
      ${filters.employmentType ? sql` AND ${a}.employment_type = ${filters.employmentType}` : sql``}`;
  };
}

// Read-only fixtures deliberately use unusual mappings and an unused grade.
const fixtures = sql.raw(`WITH
  hrms_departments(id, name, sort_order) AS (VALUES (1, 'Alpha', 1), (2, 'Beta', 2)),
  hrms_grades(id, code, level, sort_order) AS (VALUES
    (1, 'G42', 'Management', 1), (2, 'G2', 'Management', 2),
    (3, 'G9', 'Executive', 3), (4, 'G99', NULL, 4), (5, 'Unused', 'Executive', 5)),
  employees(id, department_id, grade_id, employment_type, exit_date) AS (VALUES
    (1, 1, 1, 'FTE', NULL::date), (2, 1, 1, 'ICS', NULL::date),
    (3, 1, 2, 'FTE', NULL::date), (4, 1, 3, 'FTE', NULL::date),
    (5, 2, 3, 'ICS', NULL::date), (6, 1, 1, 'Intern', NULL::date),
    (7, 1, 2, 'FTE', '2020-01-01'::date), (8, NULL, NULL, 'FTE', NULL::date),
    (9, 2, 4, 'FTE', NULL::date))
`);

test("department grade detail matches employee assignments and dashboard filters", { skip: !connectionString }, async (t) => {
  const client = new Client({ connectionString });
  await client.connect();
  await client.query("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
  const run = async (query: any) => {
    const compiled = new PgDialect().sqlToQuery(query);
    return (await client.query(compiled.sql, compiled.params)).rows;
  };
  try {
    await t.test("fixtures: actual grades, per-grade counts, unknown assignments and exclusions", async () => {
      const rows = await run(sql`${fixtures} ${gradeByDepartmentQuery(employeeFilter({}))}`);
      const management = rows.find((r: any) => r.department === "Alpha" && r.level === "Management");
      assert.equal(management.value, 3);
      assert.deepEqual(management.grades, [{ code: "G42", value: 2 }, { code: "G2", value: 1 }]);
      assert.equal(rows.reduce((sum: number, r: any) => sum + r.value, 0), 7);
      assert.deepEqual(rows.find((r: any) => r.department === "Unassigned").grades, [{ code: null, value: 1 }]);
      assert.deepEqual(rows.find((r: any) => r.department === "Beta" && r.level === "Unassigned").grades, [{ code: "G99", value: 1 }]);
      assert.ok(rows.every((r: any) => r.grades.every((g: any) => g.code !== "Unused")));
      const filtered = await run(sql`${fixtures} ${gradeByDepartmentQuery(employeeFilter({ departmentId: 1, gradeId: 1, employmentType: "ICS" }))}`);
      assert.deepEqual(filtered, [{ department: "Alpha", level: "Management", value: 1, grades: [{ code: "G42", value: 1 }] }]);
    });

    await t.test("live records: all department, grade and employment-type combinations reconcile", async () => {
      // Fetch only assignment fields, never employee names or other personal data.
      const employees = await run(sql`
        SELECT e.department_id, e.grade_id, e.employment_type,
               COALESCE(d.name,'Unassigned') AS department,
               COALESCE(g.level,'Unassigned') AS level, g.code
        FROM employees e
        LEFT JOIN hrms_departments d ON d.id = e.department_id
        LEFT JOIN hrms_grades g ON g.id = e.grade_id
        WHERE e.exit_date IS NULL AND e.employment_type <> 'Intern'
      `);
      const departments = [undefined, ...new Set<number>(employees.map((e: any) => e.department_id).filter(Boolean))];
      const grades = [undefined, ...new Set<number>(employees.map((e: any) => e.grade_id).filter(Boolean))];
      let checked = 0;
      for (const departmentId of departments) for (const gradeId of grades) for (const employmentType of [undefined, "FTE", "ICS"]) {
        const filters = { departmentId, gradeId, employmentType };
        const expected = employees.filter((e: any) =>
          (!departmentId || e.department_id === departmentId) &&
          (!gradeId || e.grade_id === gradeId) &&
          (!employmentType || e.employment_type === employmentType));
        const actual = await run(gradeByDepartmentQuery(employeeFilter(filters)));
        assert.equal(actual.reduce((sum: number, r: any) => sum + r.value, 0), expected.length);
        for (const row of actual) {
          const matching = expected.filter((e: any) => e.department === row.department && e.level === row.level);
          assert.equal(row.value, matching.length);
          assert.equal(row.grades.reduce((sum: number, g: any) => sum + g.value, 0), row.value);
          assert.equal(row.grades.length, new Set(matching.map((e: any) => e.code)).size);
          for (const grade of row.grades) {
            assert.equal(grade.value, matching.filter((e: any) => e.code === grade.code).length);
          }
        }
        checked++;
      }
      t.diagnostic(`Reconciled ${employees.length} active non-intern employees across ${checked} filter combinations.`);

      // Category order drives the existing palette, so check it against the original query.
      const original = await run(sql`
        SELECT COALESCE(d.name,'Unassigned') AS department,
               COALESCE(g.level,'Unassigned') AS level, count(*)::int AS value
        FROM employees e
        LEFT JOIN hrms_departments d ON d.id = e.department_id
        LEFT JOIN hrms_grades g ON g.id = e.grade_id
        WHERE e.exit_date IS NULL ${employeeFilter({})("e")}
        GROUP BY d.name, g.level, d.id ORDER BY MIN(d.sort_order) NULLS LAST
      `);
      const enhanced = await run(gradeByDepartmentQuery(employeeFilter({})));
      assert.deepEqual(enhanced.map(({ grades, ...row }: any) => row), original);
    });
  } finally {
    await client.query("ROLLBACK");
    await client.end();
  }
});
