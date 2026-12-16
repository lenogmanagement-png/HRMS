import { sql } from "drizzle-orm";
import { db } from "@workspace/db";

/**
 * "Has this additive migration been applied?" checks, remembered.
 *
 * Several routers ask Postgres whether a table exists before every request
 * (to_regclass), so a database that has not had a migration yet gets a clear
 * 503 instead of a crash. The answer almost never changes, but asking cost an
 * extra round trip on every request.
 *
 * Only a "yes" is remembered, and only for READY_TTL_MS: a migration applied
 * while the server runs is picked up on the very next request, and a rollback
 * is picked up within a few minutes.
 */
const READY_TTL_MS = 5 * 60 * 1000;
const readyUntil = new Map<string, number>();

export async function cachedReady(
  key: string,
  check: () => Promise<boolean>,
): Promise<boolean> {
  const until = readyUntil.get(key);
  if (until !== undefined && until > Date.now()) return true;
  const ready = await check();
  if (ready) readyUntil.set(key, Date.now() + READY_TTL_MS);
  else readyUntil.delete(key);
  return ready;
}

/** Do all of these tables exist? Cached as described above. */
export function tablesReady(...tables: string[]): Promise<boolean> {
  return cachedReady(`tables:${tables.join(",")}`, async () => {
    const checks = sql.join(
      tables.map((t) => sql`to_regclass(${t}) IS NOT NULL`),
      sql` AND `,
    );
    const result = await db.execute(sql`SELECT ${checks} AS ready`);
    return (result.rows[0] as { ready?: boolean } | undefined)?.ready === true;
  });
}

/** For tests: forget everything remembered. */
export function resetSchemaReadyCache(): void {
  readyUntil.clear();
}

/** Do all of these table.column pairs exist? Cached as described above. */
export function columnsReady(...columns: [table: string, column: string][]): Promise<boolean> {
  return cachedReady(`columns:${columns.map((c) => c.join(".")).join(",")}`, async () => {
    const checks = sql.join(
      columns.map(
        ([t, c]) =>
          sql`EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ${t} AND column_name = ${c})`,
      ),
      sql` AND `,
    );
    const result = await db.execute(sql`SELECT ${checks} AS ready`);
    return (result.rows[0] as { ready?: boolean } | undefined)?.ready === true;
  });
}
