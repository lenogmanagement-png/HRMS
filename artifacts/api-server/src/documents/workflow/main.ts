import { releaseApproved } from "../../lib/fteRelease";
import { readFileSync } from "node:fs";
import { pool } from "@workspace/db";
import { workspaceServer } from "./server";
import { open, seal, transit } from "../envelope";

function required(name: string) {
  const value = process.env[name];
  if (!value) throw Error("Missing " + name);
  return value;
}
const read = (name: string) => readFileSync(required(name));
async function start() {
  const {
    rows: [row],
  } = await pool.query(`SELECT rolname AS role FROM pg_roles
    WHERE rolname = current_user AND NOT rolsuper AND NOT rolcreaterole
      AND NOT has_table_privilege('fte_private.renditions','UPDATE')
      AND NOT has_table_privilege('fte_private.packages','UPDATE,DELETE')
      AND NOT has_table_privilege('fte_private.stamp_versions','UPDATE,DELETE')
      AND NOT has_table_privilege('fte_private.objects','UPDATE')
      AND NOT has_table_privilege('public.fte_ics_permissions','UPDATE')
      AND NOT has_table_privilege('fte_private.audit','DELETE')`);
  if (row?.role !== "fte_workflow")
    throw Error("Dedicated database role required");
  const keys = transit(
    required("FTE_VAULT_ORIGIN"),
    read("FTE_VAULT_CA"),
    required("FTE_VAULT_TOKEN_FILE"),
  );
  const disposable =
    process.env.FTE_TEST_CLUSTER === "disposable" &&
    process.env.FTE_WORKSPACE_ORIGIN ===
      "https://127.0.0.1:" + process.env.FTE_PORT &&
    !process.env.FTE_BIND;
  if (!disposable && !(await releaseApproved()))
    throw Error("Security verification required");
  if (!disposable) {
    const {
      rows: [db],
    } = await pool.query(
      "SELECT to_regclass('public.fte_disposable_test') IS NOT NULL AS synthetic",
    );
    if (
      db.synthetic ||
      new URL(required("FTE_WORKSPACE_ORIGIN")).hostname.endsWith(".replit.dev")
    )
      throw Error("Production cannot operate on a test workspace");
  }
  if (disposable) {
    const {
      rows: [check],
    } = await pool.query(
      "SELECT inet_server_addr() IS NULL AND to_regclass('public.fte_disposable_test') IS NOT NULL AS isolated",
    );
    if (!check?.isolated) throw Error("Test cluster required");
  }
  const probe = Buffer.from("FTE startup check");
  const binding = Buffer.from("workflow/preflight");
  if (
    !(await open(keys, await seal(keys, probe, binding), binding)).equals(probe)
  )
    throw Error("Encryption preflight failed");
  const { rows: [mail] } = await pool.query(
    `SELECT EXISTS (SELECT 1 FROM pg_trigger
      WHERE tgrelid='fte_private.notices'::regclass
      AND tgname='queue_notice' AND tgenabled <> 'D') AS enabled`,
  );
  if (mail.enabled) throw Error("Apply pause-email.sql before starting payroll");
  const server = workspaceServer(
    {
      cert: read("FTE_TLS_CERT"),
      key: read("FTE_TLS_KEY"),
      ca: read("FTE_CLIENT_CA"),
    },
    required("FTE_ENROLLMENTS"),
    keys,
    required("FTE_WORKSPACE_ORIGIN"),
    disposable,
  );
  server.listen(
    Number(process.env.FTE_PORT ?? 9444),
    process.env.FTE_BIND ?? "127.0.0.1",
  );
}
pool.on("error", () => console.error("FTE database connection unavailable"));
start().catch(() => {
  console.error("FTE processor could not start");
  process.exit(1);
});
