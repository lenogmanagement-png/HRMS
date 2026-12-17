// Read-only release check. Use the same database connection as the HRMS API.
import { createRequire } from "node:module";

const require = createRequire(
  new URL("../lib/db/package.json", import.meta.url),
);
const connectionString =
  process.env.APP_DATABASE_URL || process.env.DATABASE_URL;
if (!connectionString) throw new Error("Set APP_DATABASE_URL or DATABASE_URL.");
const db = new (require("pg").Client)({
  connectionString,
  connectionTimeoutMillis: 10000,
});
try {
  await db.connect();
  await db.query("BEGIN READ ONLY");
  await db.query("SET LOCAL statement_timeout = '5s'");
  // Check the schema without returning user, department or grant data.
  await db.query(`
    SELECT u.id, d.id, d.name, d.active, p.user_id, p.access_mode, p.initiator,
           p.hod, p.ceo, p.department_id, p.revision
    FROM users u
    LEFT JOIN fte_ics_permissions p ON p.user_id = u.id
    LEFT JOIN fte_ics_hod_departments h ON h.user_id = p.user_id
    LEFT JOIN hrms_departments d ON d.id = p.department_id
    LIMIT 0
  `);
  const {
    rows: [rights],
  } = await db.query(`
    SELECT has_table_privilege('fte_ics_hod_departments','INSERT') AND
           has_table_privilege('fte_ics_hod_departments','DELETE') AND
           has_table_privilege('fte_ics_permissions','INSERT') AND
           has_table_privilege('fte_ics_permissions','UPDATE') AND
           has_table_privilege('fte_ics_audit','INSERT') AND
           has_sequence_privilege(pg_get_serial_sequence('fte_ics_audit','id'),'USAGE') AS ready
  `);
  if (!rights.ready) throw new Error("insufficient privileges");
  await db.query("COMMIT");
  console.log("FTE & ICS permissions schema and write privileges verified.");
} catch (error) {
  console.error(
    error.code === "42P01" || error.code === "42703"
      ? "FTE & ICS schema incomplete. Check both FTE migrations in lib/db/migrations on the API database."
      : "FTE & ICS preflight failed. Check database connectivity and permissions.",
  );
  process.exitCode = 1;
} finally {
  await db.end();
}
