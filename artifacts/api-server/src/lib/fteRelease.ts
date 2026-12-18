import { pool } from "@workspace/db";

export function validPayrollOrigins(workspace?: string, module?: string) {
  const valid = (value?: string) => {
    if (!value || !URL.canParse(value)) return false;
    const url = new URL(value);
    return url.origin === value && url.protocol === "https:" &&
      /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(url.hostname) &&
      !/(^|\.)(localhost|local|internal|replit\.dev)$/.test(url.hostname);
  };
  return valid(workspace) && valid(module) &&
    new URL(workspace!).hostname !== new URL(module!).hostname;
}

export async function releaseApproved() {
  const { FTE_WORKSPACE_ORIGIN: workspace, FTE_MODULE_ORIGIN: module,
    FTE_RELEASE_SHA256: digest, FTE_SECURITY_VERIFIED: verified } = process.env;
  if (verified !== "true" || !digest || !/^[a-f0-9]{64}$/.test(digest) ||
      !validPayrollOrigins(workspace, module)) return false;
  try {
    const result = await pool.query(
      `SELECT 1 FROM public.fte_ics_active_reviews
       WHERE release_sha256=$1 AND workspace_origin=$2 AND module_origin=$3
       LIMIT 1`, [digest, workspace, module]);
    return result.rowCount === 1;
  } catch {
    return false;
  }
}
