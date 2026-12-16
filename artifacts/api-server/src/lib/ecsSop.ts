import { createHash } from "node:crypto";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import {
  db,
  ecsSopContractLinks,
  ecsSopPeople,
  ecsSopSignatories,
  ecsSopSubmissions,
  ecsSopVersions,
  ecsSopWorkerMonths,
  externalManpowerTable,
  odosSyncOutboxTable,
  usersTable,
  type PublicUser,
} from "@workspace/db";
import {
  cmStatusOf,
  contractCodeOf,
  forwardedSopStatuses,
  fromSen,
  pickContract,
  sumFigures,
  type Figures,
  type LinkedContract,
  type SignatoryRole,
  type SopLine,
  type SopStatus,
} from "@workspace/db/ecs-sop";
import { hasModuleAccess, isModuleViewOnly } from "../middlewares/auth";
import { logger } from "./logger";
import { PayrollError, type Transaction } from "./ecsPayrollStore";

/* Server side of the ECS payroll SOP: who may see and act on a submission,
   reference numbers, and the per worker month record sent to Contract
   Management (ODOS). Rules shared with the web app are in
   @workspace/db/ecs-sop. */

export const SOP_TABLES = [
  "ecs_sop_signatories",
  "ecs_sop_people",
  "ecs_sop_uploads",
  "ecs_sop_submissions",
  "ecs_sop_versions",
  "ecs_sop_events",
  "ecs_sop_access_log",
  "ecs_sop_final_pdfs",
  "ecs_sop_counters",
  "ecs_sop_worker_months",
  "ecs_sop_contract_links",
];

/** Columns added after the tables (20261216_ecs_sop_multi_contract.sql). */
export const SOP_COLUMNS: [string, string][] = [
  ["ecs_sop_contract_links", "others"],
  ["ecs_sop_worker_months", "odos_contract_id"],
];

export type Submission = typeof ecsSopSubmissions.$inferSelect;
export type Version = typeof ecsSopVersions.$inferSelect;
export type Party = "initiator" | "reviewer" | "approver";

export function partiesOf(sub: Submission, userId: number): Party[] {
  const out: Party[] = [];
  if (sub.initiatorId === userId) out.push("initiator");
  if (sub.reviewerId === userId) out.push("reviewer");
  if (sub.approverId === userId) out.push("approver");
  return out;
}

/** The SOP: only the Initiator, assigned Reviewer and assigned Approver may open it. */
export function requireParty(sub: Submission, user: PublicUser) {
  if (!partiesOf(sub, user.id).length)
    throw new PayrollError(
      404,
      "ECS payroll submission not found, or it is not assigned to you.",
    );
}

export const displayName = (u: {
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
}) => [u.firstName, u.lastName].filter(Boolean).join(" ") || u.email || "";

export async function usersById(ids: (number | null | undefined)[]) {
  const wanted = [...new Set(ids.filter((id): id is number => !!id))];
  if (!wanted.length) return new Map<number, typeof usersTable.$inferSelect>();
  const rows = await db.select().from(usersTable).where(inArray(usersTable.id, wanted));
  return new Map(rows.map((u) => [u.id, u]));
}

/** May this user sign as `role`: on HR's list, approved, and able to act in HR Administration. */
export async function eligibleSignatory(
  tx: Transaction | typeof db,
  userId: number,
  role: SignatoryRole,
): Promise<boolean> {
  const [row] = await tx
    .select({ user: usersTable })
    .from(ecsSopSignatories)
    .innerJoin(usersTable, eq(usersTable.id, ecsSopSignatories.userId))
    .where(and(eq(ecsSopSignatories.userId, userId), eq(ecsSopSignatories.role, role)));
  if (!row || row.user.status !== "approved") return false;
  const user = row.user as PublicUser;
  return (
    hasModuleAccess(user, "hr-administration") &&
    !isModuleViewOnly(user, "hr-administration")
  );
}

export async function nextReference(tx: Transaction, year: number) {
  const result = await tx.execute<{ seq: number }>(sql`
    INSERT INTO ecs_sop_counters (year, seq) VALUES (${year}, 1)
    ON CONFLICT (year) DO UPDATE SET seq = ecs_sop_counters.seq + 1
    RETURNING seq`);
  return Number(result.rows[0].seq);
}

/** Lock one submission row for a state change, checking the caller saw the latest. */
export async function lockSubmission(tx: Transaction, id: number, lockVersion?: number) {
  const result = await tx.execute<{ id: number }>(
    sql`SELECT id FROM ecs_sop_submissions WHERE id = ${id} FOR UPDATE`,
  );
  if (!result.rows.length) throw new PayrollError(404, "ECS payroll submission not found.");
  const [sub] = await tx.select().from(ecsSopSubmissions).where(eq(ecsSopSubmissions.id, id));
  if (lockVersion != null && sub.lockVersion !== lockVersion)
    throw new PayrollError(
      409,
      "Someone else changed this submission. Reload it and try again.",
    );
  return sub;
}

export async function currentVersion(tx: Transaction | typeof db, sub: Submission) {
  const [v] = await tx
    .select()
    .from(ecsSopVersions)
    .where(
      and(
        eq(ecsSopVersions.submissionId, sub.id),
        eq(ecsSopVersions.version, sub.currentVersion),
      ),
    );
  if (!v) throw new PayrollError(500, "The submission has no current version.");
  return v;
}

/** Serializes everything that decides which workers a live submission covers. */
export async function lockSop(tx: Transaction) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(1702421, 7)`);
}

/**
 * Worker codes already in a live submission for this month and phase,
 * other than `exceptId`. Rejected submissions no longer count.
 */
export async function codesInLiveSubmissions(
  tx: Transaction | typeof db,
  period: string,
  phase: string,
  exceptId?: number,
) {
  const rows = await tx.execute<{ code: string; reference: string }>(sql`
    SELECT DISTINCT line->>'code' AS code, s.reference
    FROM ecs_sop_submissions s
    JOIN ecs_sop_versions v ON v.submission_id = s.id AND v.version = s.current_version
    CROSS JOIN LATERAL jsonb_array_elements(v.lines) AS line
    WHERE s.period = ${period} AND s.phase = ${phase} AND s.status <> 'rejected'
      ${exceptId ? sql`AND s.id <> ${exceptId}` : sql``}`);
  return new Map(rows.rows.map((r) => [r.code, r.reference]));
}

/**
 * Earlier Contract Management contract picks, to prefill a worker's pick at
 * import: the other phase of the same month (a live submission), then the
 * worker's most recent earlier month sent to Contract Management.
 */
export async function earlierContractPicks(
  tx: Transaction | typeof db,
  period: string,
  phase: string,
  codes: string[],
  exceptId?: number,
) {
  const otherPhase = new Map<string, number>();
  const lastMonth = new Map<string, number>();
  if (!codes.length) return { otherPhase, lastMonth };
  const other = await tx.execute<{ code: string; pick: number }>(sql`
    SELECT line->>'code' AS code, (line->>'odosContractId')::int AS pick
    FROM ecs_sop_submissions s
    JOIN ecs_sop_versions v ON v.submission_id = s.id AND v.version = s.current_version
    CROSS JOIN LATERAL jsonb_array_elements(v.lines) AS line
    WHERE s.period = ${period} AND s.phase <> ${phase} AND s.status <> 'rejected'
      AND jsonb_typeof(line->'odosContractId') = 'number'
      ${exceptId ? sql`AND s.id <> ${exceptId}` : sql``}
    ORDER BY s.id`);
  for (const r of other.rows) if (codes.includes(r.code)) otherPhase.set(r.code, Number(r.pick));
  const months = await tx
    .select({ code: ecsSopWorkerMonths.code, pick: ecsSopWorkerMonths.odosContractId })
    .from(ecsSopWorkerMonths)
    .where(
      and(
        inArray(ecsSopWorkerMonths.code, codes),
        sql`${ecsSopWorkerMonths.period} < ${period}`,
        sql`${ecsSopWorkerMonths.odosContractId} IS NOT NULL`,
      ),
    )
    .orderBy(desc(ecsSopWorkerMonths.period));
  for (const m of months) if (m.pick && !lastMonth.has(m.code)) lastMonth.set(m.code, m.pick);
  return { otherPhase, lastMonth };
}

/* ─── Contract Management feed ─────────────────────────────────────────── */

const moneyText = (sen: number) => fromSen(sen).toFixed(2);

/** The ODOS contracts each ECS contract code is linked to, main one first. */
export async function contractLinks(tx: Transaction | typeof db, codes?: string[]) {
  const rows = await tx
    .select()
    .from(ecsSopContractLinks)
    .where(codes ? inArray(ecsSopContractLinks.contractCode, codes.length ? codes : [""]) : undefined);
  return new Map(rows.map((r) => [r.contractCode, { ...r, contracts: linkedContractsOf(r) }]));
}

export function linkedContractsOf(row: {
  odosContractId: number;
  odosLabel: string;
  odosCtrNumber: string | null;
  others: LinkedContract[] | null;
}): LinkedContract[] {
  const main = { odosContractId: row.odosContractId, odosLabel: row.odosLabel, odosCtrNumber: row.odosCtrNumber };
  return [main, ...(row.others ?? []).filter((o) => o.odosContractId !== main.odosContractId)];
}

/** The ODOS contract a worker's month goes to, from the code's links and the worker's own pick. */
const linkFields = (link: { contracts: LinkedContract[] } | undefined, pick: number | null | undefined) => {
  const c = pickContract(link?.contracts ?? [], pick);
  return { odosContractId: c?.odosContractId ?? null, odosCtrNumber: c?.odosCtrNumber ?? null };
};

/**
 * Rebuild the Contract Management record of each worker in `codes` for this
 * month, from the latest Basic and OT submissions that have passed the
 * Reviewer. Only a worker with both is sent; a changed record is queued for
 * ODOS in this transaction. Returns how many were queued.
 */
export async function refreshWorkerMonths(
  tx: Transaction,
  period: string,
  codes: string[],
): Promise<number> {
  if (!codes.length) return 0;
  const subs = await tx
    .select({ sub: ecsSopSubmissions, version: ecsSopVersions })
    .from(ecsSopSubmissions)
    .innerJoin(
      ecsSopVersions,
      and(
        eq(ecsSopVersions.submissionId, ecsSopSubmissions.id),
        eq(ecsSopVersions.version, ecsSopSubmissions.currentVersion),
      ),
    )
    .where(
      and(
        eq(ecsSopSubmissions.period, period),
        inArray(ecsSopSubmissions.status, forwardedSopStatuses),
      ),
    );
  const latest = (phase: string, code: string) => {
    let best: { sub: Submission; line: SopLine } | null = null;
    for (const { sub, version } of subs) {
      if (sub.phase !== phase) continue;
      const line = version.lines.find((l) => l.code === code);
      if (line && (!best || sub.id > best.sub.id)) best = { sub, line };
    }
    return best;
  };
  const people = await tx
    .select({ code: ecsSopPeople.code, manpowerId: ecsSopPeople.manpowerId, name: externalManpowerTable.name })
    .from(ecsSopPeople)
    .innerJoin(externalManpowerTable, eq(externalManpowerTable.id, ecsSopPeople.manpowerId))
    .where(inArray(ecsSopPeople.code, codes));
  const [year, month] = period.split("-").map(Number);
  const links = await contractLinks(tx);
  let queued = 0;
  for (const person of people) {
    const basic = latest("basic", person.code);
    const ot = latest("ot", person.code);
    if (!basic || !ot) continue;
    const figures: Figures = sumFigures([basic.line.figures, ot.line.figures]);
    const status = cmStatusOf([basic.sub.status as SopStatus, ot.sub.status as SopStatus]);
    const newest = ot.sub.id > basic.sub.id ? ot : basic;
    const latestSub = newest.sub;
    const earlier = newest === ot ? basic : ot;
    const pick = newest.line.odosContractId ?? earlier.line.odosContractId ?? null;
    const record = {
      code: person.code,
      name: basic.line.name,
      period,
      year,
      month,
      contractCode: latestSub.contractCode,
      contractName: latestSub.contractName,
      ...linkFields(links.get(latestSub.contractCode), pick),
      status,
      basic: { reference: basic.sub.reference, status: basic.sub.status },
      ot: { reference: ot.sub.reference, status: ot.sub.status },
      figures: Object.fromEntries(
        Object.entries(figures).map(([k, v]) => [k, moneyText(v)]),
      ),
    };
    const hash = createHash("sha256").update(JSON.stringify(record)).digest("hex");
    const [row] = await tx
      .insert(ecsSopWorkerMonths)
      .values({
        manpowerId: person.manpowerId,
        period,
        code: person.code,
        contractCode: latestSub.contractCode,
        status,
        basicSubmissionId: basic.sub.id,
        otSubmissionId: ot.sub.id,
        figures,
        odosContractId: pick,
        hash,
      })
      .onConflictDoUpdate({
        target: [ecsSopWorkerMonths.manpowerId, ecsSopWorkerMonths.period],
        set: {
          code: person.code,
          contractCode: latestSub.contractCode,
          status,
          basicSubmissionId: basic.sub.id,
          otSubmissionId: ot.sub.id,
          figures,
          odosContractId: pick,
          hash,
          updatedAt: new Date(),
        },
        setWhere: sql`${ecsSopWorkerMonths.hash} <> ${hash}`,
      })
      .returning({ id: ecsSopWorkerMonths.id, updatedAt: ecsSopWorkerMonths.updatedAt });
    if (!row) continue;
    await tx.insert(odosSyncOutboxTable).values({
      event: "ecs_payroll_month.upserted",
      hrmsId: row.id,
      payload: workerMonthPayload(row.id, person.manpowerId, record, row.updatedAt),
    });
    queued++;
  }
  return queued;
}

function workerMonthPayload(
  id: number,
  manpowerId: number,
  record: Record<string, unknown>,
  updatedAt: Date,
) {
  return {
    workerMonthId: id,
    hrmsManpowerId: manpowerId,
    employmentType: "External Contract Staff",
    ...record,
    updatedAt: updatedAt.toISOString(),
  };
}

/** Every worker month, for ODOS's repair pull. */
export async function workerMonthSnapshot() {
  return db.transaction(async (tx) => {
    await tx.execute(sql`LOCK TABLE odos_sync_outbox IN SHARE MODE`);
    const seqRow = await tx.execute<{ seq: string }>(
      sql`SELECT CASE WHEN is_called THEN last_value ELSE last_value - 1 END AS seq FROM odos_sync_outbox_id_seq`,
    );
    const seq = Number(seqRow.rows[0]?.seq ?? 0);
    const rows = await tx
      .select({ month: ecsSopWorkerMonths, name: externalManpowerTable.name })
      .from(ecsSopWorkerMonths)
      .innerJoin(externalManpowerTable, eq(externalManpowerTable.id, ecsSopWorkerMonths.manpowerId));
    const subIds = rows.flatMap((r) => [r.month.basicSubmissionId, r.month.otSubmissionId]);
    const subs = subIds.length
      ? await tx.select().from(ecsSopSubmissions).where(inArray(ecsSopSubmissions.id, subIds))
      : [];
    const byId = new Map(subs.map((s) => [s.id, s]));
    const links = await contractLinks(tx);
    return {
      seq,
      records: rows.map(({ month: m, name }) => {
        const basic = byId.get(m.basicSubmissionId);
        const ot = byId.get(m.otSubmissionId);
        const latestSub = (ot && basic && ot.id > basic.id ? ot : basic) ?? ot;
        const [year, mm] = m.period.split("-").map(Number);
        return {
          ...workerMonthPayload(
            m.id,
            m.manpowerId,
            {
              code: m.code,
              name,
              period: m.period,
              year,
              month: mm,
              contractCode: m.contractCode,
              contractName: latestSub?.contractName ?? m.contractCode,
              ...linkFields(links.get(m.contractCode), m.odosContractId),
              status: m.status,
              basic: { reference: basic?.reference ?? "", status: basic?.status ?? "" },
              ot: { reference: ot?.reference ?? "", status: ot?.status ?? "" },
              figures: Object.fromEntries(
                Object.entries(m.figures).map(([k, v]) => [k, moneyText(v)]),
              ),
            },
            m.updatedAt,
          ),
          seq,
        };
      }),
    };
  });
}

/* ─── Guards ───────────────────────────────────────────────────────────── */

const GUARD_SQL = `
CREATE OR REPLACE FUNCTION ecs_sop_append_only() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'ECS payroll approval records cannot be changed (%).', TG_TABLE_NAME;
END $$;
CREATE OR REPLACE FUNCTION ecs_sop_version_frozen() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.submitted_at IS NOT NULL THEN
    RAISE EXCEPTION 'A submitted ECS payroll version cannot be changed.';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION ecs_sop_submission_kept() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'draft' OR EXISTS (
    SELECT 1 FROM ecs_sop_versions v
    WHERE v.submission_id = OLD.id AND v.submitted_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Only an unsubmitted ECS payroll draft can be deleted.';
  END IF;
  RETURN OLD;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ecs_sop_versions_frozen') THEN
    CREATE TRIGGER ecs_sop_versions_frozen BEFORE UPDATE OR DELETE ON ecs_sop_versions
      FOR EACH ROW EXECUTE FUNCTION ecs_sop_version_frozen();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ecs_sop_events_append_only') THEN
    CREATE TRIGGER ecs_sop_events_append_only BEFORE UPDATE OR DELETE ON ecs_sop_events
      FOR EACH ROW EXECUTE FUNCTION ecs_sop_append_only();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ecs_sop_access_append_only') THEN
    CREATE TRIGGER ecs_sop_access_append_only BEFORE UPDATE OR DELETE ON ecs_sop_access_log
      FOR EACH ROW EXECUTE FUNCTION ecs_sop_append_only();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ecs_sop_final_pdfs_append_only') THEN
    CREATE TRIGGER ecs_sop_final_pdfs_append_only BEFORE UPDATE OR DELETE ON ecs_sop_final_pdfs
      FOR EACH ROW EXECUTE FUNCTION ecs_sop_append_only();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ecs_sop_submissions_kept') THEN
    CREATE TRIGGER ecs_sop_submissions_kept BEFORE DELETE ON ecs_sop_submissions
      FOR EACH ROW EXECUTE FUNCTION ecs_sop_submission_kept();
  END IF;
END $$;`;

let guarded: Promise<boolean> | null = null;
/**
 * Installs the triggers that keep approval records unchangeable, in case the
 * tables came from drizzle-kit push (which creates none) rather than the
 * migration. Once per process; the routes refuse to work until it succeeds.
 */
export function ensureSopGuards(): Promise<boolean> {
  guarded ??= (async () => {
    try {
      const present = await db.execute<{ n: number }>(
        sql`SELECT count(*)::int AS n FROM pg_class WHERE relname IN ('ecs_sop_versions','ecs_sop_events','ecs_sop_access_log','ecs_sop_final_pdfs','ecs_sop_submissions') AND relkind = 'r'`,
      );
      if (Number(present.rows[0]?.n) !== 5) return false;
      await db.execute(sql.raw(GUARD_SQL));
      return true;
    } catch (err) {
      logger.error({ err }, "Could not install the ECS payroll SOP guards");
      return false;
    }
  })().then((ok) => {
    if (!ok) guarded = null;
    return ok;
  });
  return guarded;
}

/* ─── Tracker gate ─────────────────────────────────────────────────────── */

/**
 * The payroll task tracker's "Payroll Summary Reviewed" and "Approved" ticks
 * follow the SOP: Reviewed needs a submission for this contract, month and
 * phase that the Reviewer has forwarded; Approved needs one the Approver has
 * approved. A database without the SOP tables keeps the old manual ticks.
 */
export async function requireSopEvidence(
  tx: Transaction,
  contractCode: string,
  period: string,
  phase: "basic" | "ot",
  key: "summaryReview" | "summaryApproval",
) {
  const ready = await tx.execute<{ ok: boolean }>(
    sql`SELECT to_regclass('ecs_sop_submissions') IS NOT NULL AS ok`,
  );
  if (ready.rows[0]?.ok !== true) return;
  const rows = await tx
    .select({ status: ecsSopSubmissions.status, reference: ecsSopSubmissions.reference })
    .from(ecsSopSubmissions)
    .where(
      and(
        // A cycle holds the ECS contract's full name ("C26-015 PCMSB ..."); submissions hold its code.
        eq(ecsSopSubmissions.contractCode, contractCodeOf(contractCode)),
        eq(ecsSopSubmissions.period, period),
        eq(ecsSopSubmissions.phase, phase),
      ),
    );
  const ok =
    key === "summaryReview"
      ? rows.some((r) => r.status === "pending_approval" || r.status === "approved")
      : rows.some((r) => r.status === "approved");
  if (!ok)
    throw new PayrollError(
      409,
      key === "summaryReview"
        ? "The payroll summary is reviewed in ECS Payroll Review & Approval. It needs a submission for this contract, month and phase that the Reviewer has forwarded."
        : "The payroll summary is approved in ECS Payroll Review & Approval. It needs a submission for this contract, month and phase that the Approver has approved.",
    );
}
