import { z } from "zod/v4";

/* ── Independent Contractor Payroll (ICP) to ODOS SRF link ────────────────
   Shared by the API and the web app. Rules agreed with Jason on
   15 Dec 2026 (project file hrms/icp_cm_srf_link):

   - A contract category can be mapped to an ODOS (Contract Management)
     master contract. For a mapped category HR may pick one of that
     contract's Daily Manpower SRFs for a payroll group, or choose No SRF
     and type a reference as before.
   - An SRF that already has ICP payroll can be picked again, for a top up
     or a later month, but HR must confirm it is an additional payment.
   - HRMS sends ODOS the SRF's whole ICP total every time it changes:
     preparing (not yet approved), approved, and paid, as grand totals.
     ODOS puts the 10% Misc Cost on top, next to its own MCS cost.
   - Reviewer, Approver and HR see a margin panel on the batch. It needs
     the SRF claim (invoice, else MCS claim); without one it reads "Not yet
     prepared". Margin below 5% is flagged.
*/

export const ICP_MARGIN_FLOOR = 0.05;
export const ICP_DEFAULT_MISC = 0.1;

/** A CM master contract, as offered when mapping a category. */
export interface OdosContractOption {
  id: number;
  label: string;
  ctrNumber: string | null;
  client: string | null;
  description: string | null;
  dailyManpowerSrfs: number;
}

export type OdosSrfStatus = "Ongoing" | "Closed" | "Cancelled";

/** A Daily Manpower SRF, as offered in HR's picker. */
export interface OdosSrfOption {
  id: number;
  contractId: number;
  contractLabel: string | null;
  srfReference: string | null;
  runningNumber: string | null;
  description: string | null;
  dateStart: string | null;
  dateEnd: string | null;
  type: string | null;
  status: OdosSrfStatus;
  cmPath: string;
  /** HRMS's own ICP totals on this SRF, newest. */
  icp?: IcpSrfTotals;
}

/** What a payroll group remembers about the SRF it was linked to. */
export interface GroupOdosSrf {
  id: number;
  contractId: number;
  reference: string;
  contractLabel: string | null;
  runningNumber: string | null;
  linkedBy: string;
  linkedAt: string;
  /** HR confirmed the SRF already had ICP payroll and this is another payment. */
  additional: {
    confirmedBy: string;
    confirmedAt: string;
    previousTotal: string;
  } | null;
}

export interface IcpSrfTotals {
  preparing: string;
  approved: string;
  paid: string;
}

export const icpSrfPickSchema = z
  .object({
    id: z.number().int().positive().max(2147483647),
  })
  .strict();

/** HR's answer to "this SRF already has payroll": the token it was shown. */
export const icpRepeatToken = z
  .string()
  .regex(/^[a-f0-9]{64}$/)
  .optional();

/** An earlier payroll group on the same SRF, shown before HR confirms. */
export interface IcpSrfRepeatMatch {
  groupId: number;
  reference: string;
  category: string;
  year: number;
  month: number;
  workers: number;
  total: string;
  stage: IcpEntryStage;
}
export interface IcpSrfRepeatWarning {
  token: string;
  srf: { id: number; reference: string };
  previousTotal: string;
  matches: IcpSrfRepeatMatch[];
}

/* ── Stage of a payroll entry, for cost ──────────────────────────────── */

export type IcpEntryStage = "preparing" | "approved" | "paid";

interface StageBatch {
  paymentStatus: "PENDING" | "DONE";
  paymentDate: string | null;
  workflow: {
    closure?: unknown;
    rejected?: unknown;
    approved?: unknown;
    finalised?: unknown;
    paymentConfirmed?: unknown;
  };
}

/**
 * Where an entry stands for costing. Only approved and paid count as cost.
 * A closed batch has already released its entries (batch_id null), so an
 * entry still pointing at one is treated as not in a batch.
 */
export function icpEntryStage(
  entry: { workbookPaid: boolean },
  batch: StageBatch | null | undefined,
): IcpEntryStage {
  if (entry.workbookPaid) return "paid";
  if (!batch || batch.workflow.closure) return "preparing";
  const paid =
    batch.paymentStatus === "DONE" &&
    !batch.workflow.rejected &&
    (!batch.workflow.finalised || Boolean(batch.workflow.paymentConfirmed));
  if (paid || batch.workflow.paymentConfirmed) return "paid";
  if (batch.workflow.approved && !batch.workflow.rejected) return "approved";
  return "preparing";
}

/* ── Margin panel ────────────────────────────────────────────────────── */

export type IcpRevenueSource = "approved_invoice" | "invoice" | "mcs_claim";

export const ICP_REVENUE_LABELS: Record<IcpRevenueSource, string> = {
  approved_invoice: "approved invoice",
  invoice: "invoice",
  mcs_claim: "MCS final claim",
};

/** One SRF on a batch, as the margin panel shows it. */
export interface IcpSrfMargin {
  srfId: number;
  reference: string;
  contractLabel: string | null;
  runningNumber: string | null;
  status: OdosSrfStatus | null;
  /** Full link to the SRF in ODOS, or null when ODOS's address is unknown. */
  cmUrl: string | null;
  /** HRMS payroll group ids in this batch that point at the SRF. */
  groupIds: number[];
  /** Grand totals in this batch. */
  thisBatch: number;
  /** Approved and paid in other batches. */
  otherCounted: number;
  /** thisBatch + otherCounted. */
  payrollCost: number;
  miscRate: number;
  /** payrollCost with Misc on top. */
  totalCost: number;
  revenue: number | null;
  revenueSource: IcpRevenueSource | null;
  profit: number | null;
  margin: number | null;
  belowFloor: boolean;
  /** MCS cost estimate in ODOS, with Misc, for comparison. */
  estimatedTotalCost: number | null;
  /** Any group on this SRF in this batch is a confirmed additional payment. */
  additional: boolean;
}

export interface IcpBatchMargins {
  /** False when the viewer is not Reviewer, Approver or HR. */
  allowed: boolean;
  /** Set when ODOS could not be reached; HRMS figures are still shown. */
  odosError: string | null;
  srfs: IcpSrfMargin[];
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function icpMargin(input: {
  thisBatch: number;
  otherCounted: number;
  miscRate: number | null | undefined;
  revenue: number | null | undefined;
}) {
  const payrollCost = round2(input.thisBatch + input.otherCounted);
  const miscRate =
    input.miscRate == null || !Number.isFinite(input.miscRate) || input.miscRate < 0
      ? ICP_DEFAULT_MISC
      : input.miscRate;
  const totalCost = round2(payrollCost * (1 + miscRate));
  const revenue = input.revenue != null && input.revenue > 0 ? input.revenue : null;
  const profit = revenue != null ? round2(revenue - totalCost) : null;
  const margin = revenue != null && profit != null ? +(profit / revenue).toFixed(6) : null;
  return {
    payrollCost,
    miscRate,
    totalCost,
    revenue,
    profit,
    margin,
    belowFloor: margin != null && margin < ICP_MARGIN_FLOOR,
  };
}

/** Plain-text label HR sees for an SRF in the picker and on the group. */
export function odosSrfLabel(srf: Pick<OdosSrfOption, "srfReference" | "runningNumber" | "id">) {
  const ref = srf.srfReference?.trim() || `SRF #${srf.id}`;
  return srf.runningNumber ? `${ref} (No. ${srf.runningNumber})` : ref;
}

/** What a new group's reference text is when an SRF is picked. */
export function odosSrfReference(srf: Pick<OdosSrfOption, "srfReference" | "id">) {
  return srf.srfReference?.trim() || `SRF #${srf.id}`;
}

/** Older free-text references matched to SRFs: letters and digits only. */
export function icpMatchKey(text: string | null | undefined) {
  return (text ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

export interface IcpMatchSuggestion {
  groupId: number;
  category: string;
  reference: string;
  year: number;
  month: number;
  workers: number;
  total: string;
  /** SRFs of the mapped contract whose reference matches; HR picks one. */
  candidates: OdosSrfOption[];
}
