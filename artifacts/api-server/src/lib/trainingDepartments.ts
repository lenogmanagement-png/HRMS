import { sql, type SQL } from "drizzle-orm";

type Department = { id: number; name: string };
const key = (name: string) => name.trim().toLowerCase();
const isCLevel = (name: string) => ["c-level", "c level"].includes(key(name));

/** Training reporting only. Never changes employee, department or target rows. */
export function trainingDepartments(departments: readonly Department[]) {
  const candidates = departments.filter((d) => isCLevel(d.name));
  const canonical = candidates.length === 1 ? candidates[0] : null;
  const ceoIds = new Set(
    departments.filter((d) => key(d.name) === "ceo").map((d) => d.id),
  );
  const id = (source: number | null) =>
    canonical && source !== null && ceoIds.has(source) ? canonical.id : source;
  return {
    id,
    departments: departments.filter((d) => id(d.id) === d.id),
  };
}

/** Same classification for SQL-based training readers. Ambiguous/missing C-Level
 * departments leave source IDs intact rather than guessing or multiplying joins. */
export function trainingDepartmentId(column: SQL) {
  return sql`coalesce((
    SELECT min(c.id) FROM hrms_departments original
    JOIN hrms_departments c ON lower(btrim(c.name)) IN ('c-level','c level')
    WHERE original.id = ${column} AND lower(btrim(original.name)) = 'ceo'
    HAVING count(*) = 1
  ), ${column})`;
}
