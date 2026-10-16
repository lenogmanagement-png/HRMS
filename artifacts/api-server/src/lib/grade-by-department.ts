import { sql, type SQL } from "drizzle-orm";

/** Keep the category totals and their employee-linked grade breakdown together. */
export function gradeByDepartmentQuery(employeeFilter: (alias: string) => SQL) {
  return sql`
    SELECT COALESCE(d.name,'Unassigned') AS department,
           COALESCE(g.level,'Unassigned') AS level,
           count(*)::int AS value,
           (
             SELECT jsonb_agg(
               jsonb_build_object('code', detail.code, 'value', detail.value)
               ORDER BY detail.sort_order NULLS LAST, detail.code
             )
             FROM (
               SELECT g2.code, MIN(g2.sort_order) AS sort_order, count(*)::int AS value
               FROM employees e2
               LEFT JOIN hrms_grades g2 ON g2.id = e2.grade_id
               WHERE e2.exit_date IS NULL ${employeeFilter("e2")}
                 AND e2.department_id IS NOT DISTINCT FROM d.id
                 AND g2.level IS NOT DISTINCT FROM g.level
               GROUP BY g2.id, g2.code
             ) detail
           ) AS grades
    FROM employees e
    LEFT JOIN hrms_departments d ON d.id = e.department_id
    LEFT JOIN hrms_grades g      ON g.id = e.grade_id
    WHERE e.exit_date IS NULL ${employeeFilter("e")}
    GROUP BY d.name, g.level, d.id
    ORDER BY MIN(d.sort_order) NULLS LAST
  `;
}
