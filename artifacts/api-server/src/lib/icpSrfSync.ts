import { createHash } from "node:crypto";
import { and, asc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import {
  db,
  freelancePayrollTable as payroll,
  freelancePayrollGroupsTable as groups,
  freelancePayrollBatchesTable as batches,
  freelanceCategoriesTable as categories,
  icpSrfSyncStateTable as syncState,
  odosSyncOutboxTable as outbox,
} from "@workspace/db";
import { icpEntryStage, type IcpEntryStage } from "@workspace/db/icp-srf";

/* ── ICP payroll cost per ODOS SRF ────────────────────────────────────────
   The payroll groups HR links to an ODOS Daily Manpower SRF add up, per SRF,
   to what ODOS shows as ICP Cost. This file works those totals out from the
   live payroll rows and queues them for ODOS on the existing signed outbox
   (lib/odosSync.ts), as event "icp_srf_cost.upserted" with the SRF id in
   `hrms_id`.

   Always the whole total for the SRF, never a change: the outbox orders by
   its own id, so retries, replays and the pull cannot double count.

   `queueIcpSrfChanges` runs inside every payroll write transaction (see
   payrollTransaction in routes/freelancePayroll.ts), so a change and the
   cost that follows from it commit together. It recomputes every linked
   SRF and queues only those whose totals moved since the last time
   (`icp_srf_sync_state`). The ODOS sync worker also runs it on a timer,
   which catches anything written outside those routes.
*/

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Exec = Tx | typeof db;

const cents = (v: string | number | null | undefined) => Math.round(Number(v ?? 0) * 100);
const money = (c: number) => (c / 100).toFixed(2);

export interface IcpSrfGroupTotal {
  groupId: number;
  reference: string;
  category: string;
  year: number;
  month: number;
  workers: number;
  preparing: string;
  approved: string;
  paid: string;
  additional: boolean;
}

export interface IcpSrfRecord {
  srfId: number;
  preparing: string;
  approved: string;
  paid: string;
  workers: number;
  groups: IcpSrfGroupTotal[];
}

export interface IcpEntryRow {
  entryId: number;
  manpowerId: number;
  grandTotal: string;
  batchId: number | null;
  groupId: number;
  reference: string;
  year: number;
  month: number;
  srfId: number;
  additional: boolean;
  category: string;
  stage: IcpEntryStage;
}

/** Every payroll entry in a group linked to an SRF, with its costing stage. */
export async function icpEntryRows(tx: Exec, srfIds?: number[]): Promise<IcpEntryRow[]> {
  if (srfIds && !srfIds.length) return [];
  const rows = await tx
    .select({
      entryId: payroll.id,
      manpowerId: payroll.manpowerId,
      grandTotal: payroll.grandTotal,
      batchId: payroll.batchId,
      workbookPaid: sql<boolean>`coalesce(${payroll.details}->'workbookPayment'->>'status' = 'DONE', false)`,
      groupId: groups.id,
      reference: groups.reference,
      year: groups.year,
      month: groups.month,
      srfId: groups.odosSrfId,
      odosSrf: groups.odosSrf,
      category: categories.name,
      batch: {
        id: batches.id,
        paymentStatus: batches.paymentStatus,
        paymentDate: batches.paymentDate,
        workflow: batches.workflow,
      },
    })
    .from(payroll)
    .innerJoin(groups, eq(groups.id, payroll.groupId))
    .innerJoin(categories, eq(categories.id, groups.categoryId))
    .leftJoin(batches, eq(batches.id, payroll.batchId))
    .where(
      and(
        isNotNull(groups.odosSrfId),
        srfIds ? inArray(groups.odosSrfId, srfIds) : undefined,
      ),
    )
    .orderBy(asc(payroll.id));
  return rows.map((r) => ({
    entryId: r.entryId,
    manpowerId: r.manpowerId,
    grandTotal: r.grandTotal,
    batchId: r.batchId,
    groupId: r.groupId,
    reference: r.reference,
    year: r.year,
    month: r.month,
    srfId: r.srfId!,
    additional: Boolean(r.odosSrf?.additional),
    category: r.category,
    stage: icpEntryStage(
      { workbookPaid: Boolean(r.workbookPaid) },
      r.batch?.id == null ? null : r.batch,
    ),
  }));
}

/** Per SRF totals from entry rows. */
export function icpSrfRecords(rows: IcpEntryRow[]): Map<number, IcpSrfRecord> {
  const bySrf = new Map<
    number,
    {
      totals: Record<IcpEntryStage, number>;
      workers: Set<number>;
      groups: Map<number, { g: IcpSrfGroupTotal; totals: Record<IcpEntryStage, number>; workers: Set<number> }>;
    }
  >();
  for (const r of rows) {
    let s = bySrf.get(r.srfId);
    if (!s) {
      s = { totals: { preparing: 0, approved: 0, paid: 0 }, workers: new Set(), groups: new Map() };
      bySrf.set(r.srfId, s);
    }
    s.totals[r.stage] += cents(r.grandTotal);
    s.workers.add(r.manpowerId);
    let g = s.groups.get(r.groupId);
    if (!g) {
      g = {
        g: {
          groupId: r.groupId,
          reference: r.reference,
          category: r.category,
          year: r.year,
          month: r.month,
          workers: 0,
          preparing: "0.00",
          approved: "0.00",
          paid: "0.00",
          additional: r.additional,
        },
        totals: { preparing: 0, approved: 0, paid: 0 },
        workers: new Set(),
      };
      s.groups.set(r.groupId, g);
    }
    g.totals[r.stage] += cents(r.grandTotal);
    g.workers.add(r.manpowerId);
  }
  const out = new Map<number, IcpSrfRecord>();
  for (const [srfId, s] of bySrf)
    out.set(srfId, {
      srfId,
      preparing: money(s.totals.preparing),
      approved: money(s.totals.approved),
      paid: money(s.totals.paid),
      workers: s.workers.size,
      groups: [...s.groups.values()]
        .map(({ g, totals, workers }) => ({
          ...g,
          workers: workers.size,
          preparing: money(totals.preparing),
          approved: money(totals.approved),
          paid: money(totals.paid),
        }))
        .sort((a, b) => a.year - b.year || a.month - b.month || a.groupId - b.groupId),
    });
  return out;
}

const emptyRecord = (srfId: number): IcpSrfRecord => ({
  srfId,
  preparing: "0.00",
  approved: "0.00",
  paid: "0.00",
  workers: 0,
  groups: [],
});

const hashOf = (payload: unknown) =>
  createHash("sha256").update(JSON.stringify(payload)).digest("hex");

// One costing pass at a time, so two transactions never queue out of order.
const lockIcpQueue = sql`SELECT pg_advisory_xact_lock(20261215, 1)`;

/**
 * Recompute every linked SRF and queue the ones whose totals moved. An SRF
 * that no longer has any linked entry is sent once more with zero totals.
 * Returns how many SRFs were queued.
 */
export async function queueIcpSrfChanges(tx: Tx, options: { all?: boolean } = {}): Promise<number> {
  await tx.execute(lockIcpQueue);
  const [current, state] = await Promise.all([
    icpEntryRows(tx).then(icpSrfRecords),
    tx.select().from(syncState),
  ]);
  const known = new Map(state.map((s) => [s.srfId, s]));
  const srfIds = new Set([...current.keys(), ...known.keys()]);
  let queued = 0;
  for (const srfId of [...srfIds].sort((a, b) => a - b)) {
    const record = current.get(srfId) ?? emptyRecord(srfId);
    const payloadHash = hashOf(record);
    if (!options.all && known.get(srfId)?.payloadHash === payloadHash) continue;
    const payload = record as unknown as Record<string, unknown>;
    await tx.insert(outbox).values({
      event: "icp_srf_cost.upserted",
      hrmsId: srfId,
      payload,
    });
    await tx
      .insert(syncState)
      .values({ srfId, payload, payloadHash, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: syncState.srfId,
        set: { payload, payloadHash, updatedAt: new Date() },
      });
    queued++;
  }
  return queued;
}

/** Same as above in a transaction of its own, for the worker's timer. */
export async function reconcileIcpSrfCosts(): Promise<number> {
  return db.transaction((tx) => queueIcpSrfChanges(tx));
}

/**
 * Every SRF's current totals with the outbox seq they are current to, for
 * ODOS's pull. Anything not yet queued is queued first, then the outbox is
 * locked so the seq covers exactly what is returned.
 */
export async function icpSrfSnapshot() {
  return db.transaction(async (tx) => {
    await queueIcpSrfChanges(tx);
    await tx.execute(sql`LOCK TABLE odos_sync_outbox IN SHARE MODE`);
    const seqRow = await tx.execute<{ seq: string }>(
      sql`SELECT CASE WHEN is_called THEN last_value ELSE last_value - 1 END AS seq FROM odos_sync_outbox_id_seq`,
    );
    const seq = Number(seqRow.rows[0]?.seq ?? 0);
    const rows = await tx.select().from(syncState).orderBy(asc(syncState.srfId));
    return {
      seq,
      records: rows.map((r) => ({ ...r.payload, srfId: r.srfId, seq })),
    };
  });
}
