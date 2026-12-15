import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import {
  db,
  externalManpowerTable as manpower,
  odosSyncOutboxTable as outbox,
  projectLocationsTable as locations,
} from "@workspace/db";
import { manpowerAge } from "@workspace/db/external-manpower";
import { logger } from "./logger";
import { queueIcpSrfChanges, reconcileIcpSrfCosts } from "./icpSrfSync";

/* ── HRMS → ODOS external manpower sync ─────────────────────────────────
   HRMS is the only editor of the external manpower fields; ODOS receives
   them and keeps any fields of its own untouched.

   Push: every change writes an outbox row in the same transaction, then is
   POSTed to ODOS_SYNC_URL, signed with HMAC-SHA256 over
   `${timestamp}.${rawBody}` using ODOS_SYNC_SECRET. A send that fails is
   retried with backoff until ODOS answers 2xx. An outbox row superseded by a
   newer one for the same person is dropped instead of sent.

   Pull: ODOS can fetch the whole table at any time with
   `Authorization: Bearer <ODOS_SYNC_SECRET>` — for its first load, and to
   repair anything a push missed while this autoscaled server was asleep.

   Ordering: the outbox id is the record's `seq`. ODOS applies a change only
   when its seq is above the one it last applied for that person, so retries,
   out-of-order delivery and push/pull overlap are all harmless.

   The secret is never logged or sent to a browser. */

const REQUEST_TIMEOUT_MS = 10_000;
const BATCH_SIZE = 25;
const CLAIM_MS = 60_000;
const SWEEP_INTERVAL_MS = 30_000;
const MIN_SECRET_LENGTH = 32;
// After this many failures in a row the status reports the sync as failing.
export const FAILING_AFTER_ATTEMPTS = 3;

export interface OdosSyncSettings {
  url: string;
  secret: string;
}

/**
 * Why this secret can't be used, or null. A URL pasted in by mistake is long
 * enough to pass the length check but is public, and would let anyone who
 * knows it pull the whole table.
 */
function secretProblem(secret: string): string | null {
  if (secret.length < MIN_SECRET_LENGTH)
    return `ODOS_SYNC_SECRET must be at least ${MIN_SECRET_LENGTH} characters.`;
  const url = process.env.ODOS_SYNC_URL ?? "";
  let host = "";
  try {
    host = new URL(url).hostname;
  } catch {
    // An unusable URL is reported on its own by readOdosSyncSettings.
  }
  if (
    /:\/\/|^www\.|\s/i.test(secret) ||
    (url && url.includes(secret)) ||
    (host && secret.includes(host))
  )
    return "ODOS_SYNC_SECRET looks like a URL or contains spaces. Set it to a random value (e.g. openssl rand -hex 32).";
  return null;
}

/** ODOS_SYNC_URL and ODOS_SYNC_SECRET, or why they can't be used. */
export function readOdosSyncSettings():
  | { ok: true; settings: OdosSyncSettings }
  | { ok: false; reason: string } {
  const { ODOS_SYNC_URL: url, ODOS_SYNC_SECRET: secret } = process.env;
  if (!url || !secret)
    return { ok: false, reason: "ODOS_SYNC_URL and ODOS_SYNC_SECRET must both be set." };
  const problem = secretProblem(secret);
  if (problem) return { ok: false, reason: problem };
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, reason: "ODOS_SYNC_URL is not a valid URL." };
  }
  // Salaries and IC numbers travel in these calls: never in the clear, except
  // to a local test receiver.
  const local = ["localhost", "127.0.0.1"].includes(parsed.hostname);
  if (parsed.protocol !== "https:" && !local)
    return { ok: false, reason: "ODOS_SYNC_URL must use https." };
  return { ok: true, settings: { url, secret } };
}

/** For the inbound pull: does this Authorization header carry the secret? */
export function isOdosBearer(header: string | undefined): boolean {
  const secret = process.env.ODOS_SYNC_SECRET;
  if (!secret || secretProblem(secret) || !header) return false;
  const match = /^Bearer (.+)$/.exec(header);
  if (!match) return false;
  const given = Buffer.from(match[1]);
  const expected = Buffer.from(secret);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function signOdosBody(secret: string, timestamp: number, rawBody: string) {
  return `sha256=${createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex")}`;
}

/* ─── Record shape (the contract with ODOS) ────────────────────────────── */

type ManpowerRow = typeof manpower.$inferSelect;

export function toOdosRecord(row: ManpowerRow, locationName: string | null) {
  return {
    hrmsId: row.id,
    name: row.name,
    attachedTo:
      row.projectLocationId == null
        ? null
        : { hrmsId: row.projectLocationId, name: locationName ?? "" },
    contractPic: row.contractPic,
    contractTerm: row.contractTerm,
    icNumber: row.icNumber,
    age: ageFor(row),
    phone: row.phone,
    position: row.position,
    level: row.level,
    basicSalary: row.basicSalary,
    basicEpf: row.basicEpf,
    basicSocso: row.basicSocso,
    basicEis: row.basicEis,
    otherAllowances: row.otherAllowances,
    contractStartDate: row.contractStartDate,
    contractEndDate: row.contractEndDate,
    remark: row.remark,
    // ODOS placements this person came from in the one-time import; ODOS
    // links by these when present, otherwise by IC number.
    odosManpowerIds: row.odosManpowerIds,
    updatedAt: row.updatedAt.toISOString(),
    // Added 2026-12-14. ODOS keeps the person on every contract for every
    // month up to the last working day and drops them from the month after.
    // An ODOS that predates it ignores both fields.
    termination: row.lastWorkingDay
      ? { lastWorkingDay: row.lastWorkingDay, reason: row.terminationReason }
      : null,
    // Placements that ended on or before this date belong to an earlier
    // engagement: ODOS leaves them Inactive when the person is rehired.
    rehiredOn: row.rehiredOn,
  };
}

// From the NRIC when there is one, as on screen.
function ageFor(row: ManpowerRow) {
  return manpowerAge({ icNumber: row.icNumber, age: row.age });
}

/* ─── Enqueue (inside the caller's transaction) ────────────────────────── */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Queue the current state of these people for ODOS. */
export async function enqueueManpowerUpserts(tx: Tx, ids: number[]) {
  if (!ids.length) return;
  const rows = await tx
    .select({ person: manpower, locationName: locations.name })
    .from(manpower)
    .leftJoin(locations, eq(locations.id, manpower.projectLocationId))
    .where(inArray(manpower.id, ids));
  if (!rows.length) return;
  await tx.insert(outbox).values(
    rows.map(({ person, locationName }) => ({
      event: "external_manpower.upserted" as const,
      hrmsId: person.id,
      payload: toOdosRecord(person, locationName),
    })),
  );
}

export async function enqueueManpowerDelete(tx: Tx, id: number) {
  await tx.insert(outbox).values({
    event: "external_manpower.deleted",
    hrmsId: id,
    payload: {},
  });
}

/* ─── Delivery ──────────────────────────────────────────────────────────── */

type OutboxRow = typeof outbox.$inferSelect;

function bodyFor(row: OutboxRow) {
  const common = {
    event: row.event,
    eventId: row.eventId,
    occurredAt: row.createdAt.toISOString(),
  };
  return row.event === "external_manpower.deleted"
    ? { ...common, hrmsId: row.hrmsId, seq: row.id }
    : { ...common, record: { ...row.payload, seq: row.id } };
}

/** POST one signed event to ODOS. Resolves to an error message, or null on 2xx. */
async function post(
  settings: OdosSyncSettings,
  eventId: string,
  body: unknown,
): Promise<string | null> {
  const rawBody = JSON.stringify(body);
  const timestamp = Math.floor(Date.now() / 1000);
  try {
    const res = await fetch(settings.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-HRMS-Event-Id": eventId,
        "X-HRMS-Timestamp": String(timestamp),
        "X-HRMS-Signature": signOdosBody(settings.secret, timestamp, rawBody),
      },
      body: rawBody,
      redirect: "error",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (res.ok) return null;
    const text = (await res.text().catch(() => "")).slice(0, 300);
    return `ODOS answered ${res.status}${text ? `: ${text}` : ""}`;
  } catch (err) {
    return `Could not reach ODOS: ${(err as Error).message}`;
  }
}

/** Connection test: a ping ODOS should simply acknowledge. */
export async function pingOdos(): Promise<{ ok: boolean; message: string }> {
  const config = readOdosSyncSettings();
  if (!config.ok) return { ok: false, message: config.reason };
  const eventId = randomUUID();
  const error = await post(config.settings, eventId, {
    event: "ping",
    eventId,
    occurredAt: new Date().toISOString(),
  });
  return error ? { ok: false, message: error } : { ok: true, message: "ODOS acknowledged the test." };
}

function backoffMs(attempts: number) {
  return Math.min(30_000 * 2 ** Math.max(attempts - 1, 0), 60 * 60_000);
}

let running: Promise<void> | null = null;
let again = false;

/**
 * Send everything that is due. Safe to call often: one run at a time per
 * process, and rows are claimed so other instances skip them.
 */
export function deliverOdosOutbox(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    try {
      do {
        again = false;
        await deliverBatches();
      } while (again);
    } catch (err) {
      logger.error({ err }, "ODOS sync run failed");
    } finally {
      running = null;
    }
  })();
  return running;
}

async function deliverBatches() {
  const config = readOdosSyncSettings();
  if (!config.ok) return;
  await db.execute(
    sql`DELETE FROM odos_sync_outbox WHERE delivered_at < now() - interval '30 days'`,
  );
  for (;;) {
    // A newer queued change for the same person (or, for ICP costs, the same
    // SRF) carries the full record, so older ones need not be sent at all.
    // Compared within one kind of record: a person and an SRF can share an id.
    await db.execute(sql`
      UPDATE odos_sync_outbox o SET delivered_at = now(), last_error = 'superseded'
      WHERE o.delivered_at IS NULL AND EXISTS (
        SELECT 1 FROM odos_sync_outbox n WHERE n.hrms_id = o.hrms_id AND n.id > o.id
          AND split_part(n.event, '.', 1) = split_part(o.event, '.', 1))`);
    const claimed = await db.execute<{ id: number }>(sql`
      UPDATE odos_sync_outbox SET locked_until = now() + ${`${CLAIM_MS} milliseconds`}::interval
      WHERE id IN (
        SELECT id FROM odos_sync_outbox
        WHERE delivered_at IS NULL AND next_attempt_at <= now()
          AND (locked_until IS NULL OR locked_until < now())
        ORDER BY id LIMIT ${BATCH_SIZE} FOR UPDATE SKIP LOCKED)
      RETURNING id`);
    const ids = claimed.rows.map((r) => Number(r.id));
    if (!ids.length) return;
    const rows = await db
      .select()
      .from(outbox)
      .where(inArray(outbox.id, ids))
      .orderBy(asc(outbox.id));
    for (const row of rows) {
      const error = await post(config.settings, row.eventId, bodyFor(row));
      if (!error) {
        await db
          .update(outbox)
          .set({ deliveredAt: new Date(), lockedUntil: null, lastError: null, attempts: row.attempts + 1 })
          .where(eq(outbox.id, row.id));
      } else {
        const attempts = row.attempts + 1;
        logger.warn({ outboxId: row.id, attempts, error }, "ODOS sync send failed");
        await db
          .update(outbox)
          .set({
            attempts,
            lastError: error,
            lockedUntil: null,
            nextAttemptAt: new Date(Date.now() + backoffMs(attempts)),
          })
          .where(eq(outbox.id, row.id));
      }
    }
  }
}

let lastKick = 0;
/** Fire-and-forget delivery, at most every few seconds unless forced. */
export function kickOdosSync(force = false) {
  const now = Date.now();
  if (!force && now - lastKick < 5_000) return;
  lastKick = now;
  void deliverOdosOutbox();
}

const ICP_RECONCILE_MS = 10 * 60_000;

export function startOdosSyncWorker() {
  const timer = setInterval(() => kickOdosSync(true), SWEEP_INTERVAL_MS);
  timer.unref();
  kickOdosSync(true);
  // Payroll routes queue ICP costs in their own transactions; this catches
  // anything written another way (an import, a script) within minutes.
  const icp = setInterval(() => {
    reconcileIcpSrfCosts()
      .then((queued) => queued && kickOdosSync(true))
      .catch((err) => logger.error({ err }, "ICP SRF cost reconcile failed"));
  }, ICP_RECONCILE_MS);
  icp.unref();
}

/* ─── Snapshot (pull) and status ───────────────────────────────────────── */

export async function odosSnapshot() {
  return db.transaction(async (tx) => {
    // Waits for any transaction still writing to the outbox and holds new
    // ones off, so `seq` covers exactly the changes this snapshot contains.
    await tx.execute(sql`LOCK TABLE odos_sync_outbox IN SHARE MODE`);
    // From the id sequence rather than the highest surviving row, so pruning
    // delivered rows can never make a snapshot look older than a push.
    const seqRow = await tx.execute<{ seq: string }>(
      sql`SELECT CASE WHEN is_called THEN last_value ELSE last_value - 1 END AS seq FROM odos_sync_outbox_id_seq`,
    );
    const seq = Number(seqRow.rows[0]?.seq ?? 0);
    const [people, places] = await Promise.all([
      tx
        .select({ person: manpower, locationName: locations.name })
        .from(manpower)
        .leftJoin(locations, eq(locations.id, manpower.projectLocationId))
        .orderBy(asc(manpower.id)),
      tx.select().from(locations).orderBy(asc(locations.id)),
    ]);
    return {
      seq,
      records: people.map(({ person, locationName }) => ({
        ...toOdosRecord(person, locationName),
        seq,
      })),
      locations: places.map((l) => ({ hrmsId: l.id, name: l.name })),
    };
  });
}

export async function odosSyncStatus() {
  const config = readOdosSyncSettings();
  const [[pending], [failing], [lastDelivered], [lastFailure]] = await Promise.all([
    db.select({ n: count() }).from(outbox).where(isNull(outbox.deliveredAt)),
    db
      .select({ n: count() })
      .from(outbox)
      .where(and(isNull(outbox.deliveredAt), sql`${outbox.attempts} >= ${FAILING_AFTER_ATTEMPTS}`)),
    db
      .select({ at: outbox.deliveredAt })
      .from(outbox)
      .where(and(isNotNull(outbox.deliveredAt), isNull(outbox.lastError)))
      .orderBy(desc(outbox.deliveredAt))
      .limit(1),
    db
      .select({ error: outbox.lastError, at: outbox.nextAttemptAt })
      .from(outbox)
      .where(and(isNull(outbox.deliveredAt), isNotNull(outbox.lastError)))
      .orderBy(desc(outbox.id))
      .limit(1),
  ]);
  return {
    configured: config.ok,
    configError: config.ok ? null : config.reason,
    pending: pending?.n ?? 0,
    failing: failing?.n ?? 0,
    lastDeliveredAt: lastDelivered?.at?.toISOString() ?? null,
    lastError: lastFailure?.error ?? null,
    nextRetryAt: lastFailure?.at?.toISOString() ?? null,
  };
}

/** Queue every current record again, e.g. after ODOS was reset. */
export async function resendAllToOdos() {
  const queued = await db.transaction(async (tx) => {
    const ids = (await tx.select({ id: manpower.id }).from(manpower)).map((r) => r.id);
    await enqueueManpowerUpserts(tx, ids);
    // ICP costs per SRF too (lib/icpSrfSync.ts).
    const srfs = await queueIcpSrfChanges(tx, { all: true });
    return ids.length + srfs;
  });
  kickOdosSync(true);
  return queued;
}
