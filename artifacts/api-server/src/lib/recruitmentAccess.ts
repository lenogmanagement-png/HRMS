import { and, eq, or, sql, type SQL } from "drizzle-orm";
import { db, recruitmentAssignments, type PublicUser } from "@workspace/db";
/** Before workflow rollout, retain the original RRF register. After migration, fail closed by company/department. */
export async function recruitmentRequestScope(
  user: PublicUser,
  write = false,
  alias = "hrms_recruitment_requests",
): Promise<SQL> {
  if (user.role === "super_admin" || (!write && user.role === "hr_super_admin"))
    return sql`true`;
  const ready = await db.execute(
    sql`select to_regclass('hrms_recruitment_role_assignments') is not null as ready`,
  );
  if (!ready.rows[0]?.ready) return sql`true`;
  const grants = await db
    .select()
    .from(recruitmentAssignments)
    .where(
      and(
        eq(recruitmentAssignments.userId, user.id),
        eq(recruitmentAssignments.active, true),
      ),
    );
  // Identifier aliases are internal constants, never request parameters.
  const company = sql.raw(alias + ".company_id"),
    department = sql.raw(alias + ".department_id");
  const allowed = grants.filter((g) =>
    (write
      ? ["hr", "administrator"]
      : ["hr", "administrator", "hod", "requester", "c_level"]
    ).includes(g.responsibility),
  );
  const sevenReady = await db.execute(
    sql`select to_regclass('hrms_rrf_flows') is not null as ready`,
  );
  const delegated =
    !write && sevenReady.rows[0]?.ready
      ? sql`(exists(select 1 from hrms_rrf_flows f join hrms_rrf_candidate_flows c on c.flow_id=f.id join hrms_rrf_recommendations v on v.candidate_flow_id=c.id where f.rrf_id=${sql.raw(alias + ".id")} and v.reviewer_id=${user.id}) OR exists(select 1 from hrms_rrf_flows f where f.rrf_id=${sql.raw(alias + ".id")} and f.approver_id=${user.id}))`
      : sql`false`;
  return (
    or(
      delegated,
      ...allowed.map((g) =>
        g.departmentId === null
          ? sql`${company} = ${g.companyId}`
          : sql`${company} = ${g.companyId} AND ${department} = ${g.departmentId}`,
      ),
    ) ?? sql`false`
  );
}
export async function recruitmentRequestTargetAllowed(
  user: PublicUser,
  companyId: number | null | undefined,
  departmentId: number | null | undefined,
) {
  if (user.role === "super_admin") return true;
  const ready = await db.execute(
    sql`select to_regclass('hrms_recruitment_role_assignments') is not null as ready`,
  );
  if (!ready.rows[0]?.ready) return true;
  const grants = await db
    .select()
    .from(recruitmentAssignments)
    .where(
      and(
        eq(recruitmentAssignments.userId, user.id),
        eq(recruitmentAssignments.active, true),
      ),
    );
  return grants.some(
    (g) =>
      g.companyId === companyId &&
      (g.departmentId === null || g.departmentId === departmentId) &&
      ["hr", "administrator"].includes(g.responsibility),
  );
}
