import { sql, type SQL } from "drizzle-orm";

/** Current work bases, without inferring them from registered states. */
export function workBaseCountsQuery(employeeFilter: SQL) {
  return sql`
    SELECT COALESCE(NULLIF(BTRIM(e.work_based), ''), 'Not Specified') AS name,
           count(*)::int AS value
    FROM employees e WHERE e.exit_date IS NULL ${employeeFilter}
      AND e.employment_type IN ('FTE', 'ICS')
    GROUP BY 1 ORDER BY count(*) DESC, name
  `;
}
