import { readFileSync } from "node:fs";
import { pool } from "@workspace/db";
import { workspaceServer } from "./server";
import { transit } from "../envelope";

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
  const server = workspaceServer(
    {
      cert: read("FTE_TLS_CERT"),
      key: read("FTE_TLS_KEY"),
      ca: read("FTE_CLIENT_CA"),
    },
    required("FTE_ENROLLMENTS"),
    keys,
    required("FTE_WORKSPACE_ORIGIN"),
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
