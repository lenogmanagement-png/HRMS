import { sql } from "drizzle-orm";
import { db, externalManpowerEventsTable as events } from "@workspace/db";
import type { ManpowerEventAction } from "@workspace/db/external-manpower";
import { logger } from "./logger";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** The fields a termination changes, as the history panel shows them. */
export function terminationSnapshot(p: {
  lastWorkingDay: string | null;
  terminationReason: string | null;
  terminationNote: string;
  contractStartDate: string | null;
  contractEndDate: string | null;
  rehiredOn: string | null;
}) {
  return {
    lastWorkingDay: p.lastWorkingDay,
    terminationReason: p.terminationReason,
    terminationNote: p.terminationNote,
    contractStartDate: p.contractStartDate,
    contractEndDate: p.contractEndDate,
    rehiredOn: p.rehiredOn,
  };
}

export function actorName(user: { firstName?: string | null; lastName?: string | null; email?: string | null }) {
  return [user.firstName, user.lastName].filter(Boolean).join(" ") || user.email || "";
}

/** Appends one history line, inside the caller's transaction. */
export async function recordManpowerEvent(
  tx: Tx,
  e: {
    manpowerId: number;
    personName: string;
    action: ManpowerEventAction;
    reason?: string;
    note?: string;
    before?: Record<string, unknown> | null;
    after?: Record<string, unknown> | null;
    actor: { id: number; firstName?: string | null; lastName?: string | null; email?: string | null };
  },
) {
  await tx.insert(events).values({
    manpowerId: e.manpowerId,
    personName: e.personName,
    action: e.action,
    reason: e.reason ?? "",
    note: e.note ?? "",
    before: e.before ?? null,
    after: e.after ?? null,
    actorId: e.actor.id,
    actorName: actorName(e.actor),
  });
}

/**
 * Makes the history append only, in case the table was created by
 * `drizzle-kit push` (which creates no triggers) rather than by the
 * migration. Idempotent; a database without the table is left alone.
 */
export async function ensureManpowerEventsGuard(): Promise<void> {
  try {
    const r = await db.execute(
      sql`SELECT to_regclass('external_manpower_events') IS NOT NULL AS present`,
    );
    if ((r.rows[0] as { present?: boolean } | undefined)?.present !== true) return;
    await db.execute(sql`
      CREATE OR REPLACE FUNCTION external_manpower_events_append_only() RETURNS trigger
        LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'External manpower history is append only';
      END $$`);
    await db.execute(sql`
      DO $$ BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_trigger WHERE tgname = 'external_manpower_events_append_only'
        ) THEN
          CREATE TRIGGER external_manpower_events_append_only
            BEFORE UPDATE OR DELETE ON external_manpower_events
            FOR EACH ROW EXECUTE FUNCTION external_manpower_events_append_only();
        END IF;
      END $$`);
  } catch (err) {
    logger.error({ err }, "Could not install the external manpower history guard");
  }
}
