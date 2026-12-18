import { pool } from "@workspace/db";
import { releaseApproved, validPayrollOrigins } from "./fteRelease";

// Operator log only. No request headers, environment values, database names,
// connection errors, account details or document content leave this function.
export async function ftePreflight() {
  const env = process.env;
  const checks: Record<string, boolean | string> = {
    source: env.APP_DATABASE_URL ? "APP_DATABASE_URL" : "DATABASE_URL",
    moduleOriginConfigured: !!env.FTE_MODULE_ORIGIN,
    workspaceOriginConfigured: !!env.FTE_WORKSPACE_ORIGIN,
    originsValid: validPayrollOrigins(env.FTE_WORKSPACE_ORIGIN, env.FTE_MODULE_ORIGIN),
    digestConfigured: /^[a-f0-9]{64}$/.test(env.FTE_RELEASE_SHA256 ?? ""),
    approvalActive: await releaseApproved(),
    fingerprint: "unavailable",
    catalogRead: false,
  };
  try {
    const db = await pool.connect();
    try {
      await db.query("BEGIN READ ONLY");
      await db.query("SET LOCAL statement_timeout='4s'");
      const { rows: [row] } = await db.query(`
        SELECT to_regnamespace('fte_private') IS NOT NULL AS storage,
          to_regclass('public.fte_ics_launch') IS NOT NULL AS launch,
          to_regclass('public.fte_ics_active_reviews') IS NOT NULL AS reviews,
          to_regclass('public.fte_ics_permissions') IS NOT NULL AS permissions,
          to_regclass('public.fte_ics_hod_departments') IS NOT NULL AS assignments,
          to_regclass('public.fte_ics_audit') IS NOT NULL AS audit,
          to_regclass('public.fte_disposable_test') IS NOT NULL AS synthetic,
          has_schema_privilege(to_regnamespace('fte_private')::oid,'USAGE') IS TRUE AS exposed,
          has_column_privilege(to_regclass('public.fte_ics_launch')::oid,'digest','INSERT') IS TRUE AS insert_digest,
          has_table_privilege(to_regclass('public.fte_ics_launch')::oid,'SELECT') IS TRUE AS reads_launch`);
      Object.assign(checks, row, {catalogRead:true});
      const { rows: [identity] } = await db.query(`
        SELECT left(encode(sha256(convert_to(json_build_array(system_identifier::text,
          current_database(),to_regclass('public.fte_ics_launch')::oid)::text,'UTF8')),'hex'),24)
          AS fingerprint FROM pg_control_system()`);
      checks.fingerprint = identity.fingerprint;
    } finally {
      await db.query("ROLLBACK").catch(() => {});
      db.release(true);
    }
  } catch {
    // Restricted roles may lack pg_control_system. Never elevate for diagnostics.
  }
  return checks;
}
