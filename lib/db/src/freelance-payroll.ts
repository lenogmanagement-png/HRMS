import { z } from "zod/v4";
import type { GroupOdosSrf } from "./icp-srf";
export { PAYROLL_COMPANY_CHOP } from "./payroll-company-chop";

export const PAYROLL_MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;
export const DEFAULT_PAYROLL_CATEGORIES = [
  ["C24-001 PCMSB MTCE Services", "Operation"],
  ["C24-006 PCFSSB Service Rotating", "Project"],
  ["C25-008 PCMSB TNTS", "Operation"],
  ["Project", "Project"],
  ["Miscellaneous", "NA"],
  ["C25-009 PCMSB Steam Trap Survey", "Project"],
  ["C25-011 PCSB Supply and Servicing of Lifting Gear", "Project"],
  ["C26-015 PCMSB Workshop Support Services", "Operation"],
  ["C26-016 PCMSB Plant Operation Support Services", "Operation"],
] as const;
const text = z.string().trim().max(250);
const money = z.number().finite().min(0).max(100_000_000);
const hours = z.number().finite().min(0).max(100_000);
export const manpowerInputSchema = z
  .object({
    name: text.min(1),
    nric: text,
    bankName: text,
    bankAccount: text,
    position: text,
    remark: z.string().trim().max(4000),
  })
  .strict();
export const projectCodeKey = (code: string) => code.trim().toLowerCase();
export const projectCodeSchema = text
  .min(1)
  .refine(
    (code) => !/^(?:n\/?a|\*?pending\*?|tba|tbc|none|nil)$/i.test(code),
    "Enter a Project Code instead of a placeholder.",
  );
export function uniqueProjectCodes(codes: string[]) {
  const unique = new Map<string, string>();
  for (const code of codes) {
    const key = projectCodeKey(code);
    if (key && !unique.has(key)) unique.set(key, code.trim());
  }
  return [...unique.values()];
}
export const categoryInputSchema = z
  .object({
    name: text.min(1),
    department: text.min(1),
    isProject: z.boolean().optional(),
    projectCodes: z.array(projectCodeSchema).optional(),
  })
  .strict();
export const isProjectCategory = (category: {
  name: string;
  isProject?: boolean;
}) => {
  const name = category.name.trim().toLowerCase();
  return (
    name !== "miscellaneous" &&
    (category.isProject === true || name === "project")
  );
};
export function readWorkbookProjectCode(
  value: string,
  isProjectCodeColumnOrKnownMapping: boolean,
) {
  if (!isProjectCodeColumnOrKnownMapping && !/^p\d{2}-\d+$/i.test(value))
    return undefined;
  const code = projectCodeSchema.safeParse(value);
  return code.success ? code.data : undefined;
}
const payrollInputFields = z
  .object({
    manpowerId: z.number().int().positive(),
    categoryId: z.number().int().positive(),
    reference: text.min(1),
    pic: text.min(1),
    name: text.min(1),
    nric: text.min(1),
    bankName: text.min(1),
    bankAccount: text.min(1),
    position: text.min(1),
    mode: z.enum(["hourly", "lump_sum"]),
    rate: money,
    hours1: hours,
    hours15: hours,
    hours2: hours,
    lumpSum: money,
    adjustment: z.number().finite().min(-100_000_000).max(100_000_000),
    adjustment2: z.number().finite().min(-100_000_000).max(100_000_000),
    adjustmentDescription: text.optional(),
    adjustment2Description: text.optional(),
    remark: z.string().trim().max(4000),
    year: z.number().int().min(2000).max(2100),
    month: z.number().int().min(1).max(12),
    payPeriodStart: z.iso.date().optional(),
    payPeriodEnd: z.iso.date().optional(),
    scheduledPaymentDate: z.iso.date().nullable().optional(),
  })
  .strict();
export const payrollInputSchema = payrollInputFields.superRefine(
  (input, ctx) => {
    if (
      Boolean(input.payPeriodStart) !== Boolean(input.payPeriodEnd) ||
      (input.payPeriodStart &&
        input.payPeriodEnd &&
        input.payPeriodEnd < input.payPeriodStart)
    )
      ctx.addIssue({
        code: "custom",
        path: ["payPeriodEnd"],
        message:
          "Enter both pay period dates. The end date must be on or after the start date.",
      });
    if (input.mode === "hourly" && input.rate <= 0)
      ctx.addIssue({
        code: "custom",
        path: ["rate"],
        message: "Hourly rate must be greater than zero.",
      });
    const total = calculatePayroll(input).grandTotal;
    if (Math.abs(total) > 100_000_000)
      ctx.addIssue({
        code: "custom",
        path: ["adjustment"],
        message:
          "Grand total must be between RM -100,000,000 and RM 100,000,000.",
      });
  },
);
export type ManpowerInput = z.infer<typeof manpowerInputSchema>;
export type CategoryInput = z.infer<typeof categoryInputSchema>;
export type PayrollInput = z.infer<typeof payrollInputSchema>;
export const newPayrollInputSchema = payrollInputSchema.refine(
  ({ payPeriodStart, payPeriodEnd }) => Boolean(payPeriodStart && payPeriodEnd),
  {
    path: ["payPeriodStart"],
    message: "Pay Period Start Date and End Date are required.",
  },
);
export type PayPeriod = Pick<PayrollInput, "payPeriodStart" | "payPeriodEnd">;
export const formatPayrollDate = (date: string) =>
  date.split("-").reverse().join("/");
export function formatPayPeriod({ payPeriodStart, payPeriodEnd }: PayPeriod) {
  return payPeriodStart && payPeriodEnd
    ? `${formatPayrollDate(payPeriodStart)} – ${formatPayrollDate(payPeriodEnd)}`
    : "Not recorded";
}
export const payrollGroupScopeSchema = payrollInputFields.pick({
  categoryId: true,
  reference: true,
  year: true,
  month: true,
});
export type PayrollGroupScope = z.infer<typeof payrollGroupScopeSchema>;
export interface PayrollGroup extends PayrollGroupScope {
  id: number;
  odosSrfId?: number | null;
  odosSrf?: GroupOdosSrf | null;
}
export interface PayrollGroupInput {
  scope: PayrollGroupScope;
  entries: { id?: number; input: PayrollInput }[];
  base?: { id: number; version: number }[];
  /** New groups only: the ODOS SRF picked, or omitted for No SRF. */
  srf?: { id: number } | null;
  /** The token from an "SRF already has payroll" warning HR confirmed. */
  srfRepeatConfirmation?: string;
}

export const payrollHourFields = ["hours1", "hours15", "hours2"] as const;
export function payrollHours(details: PayrollInput) {
  return payrollHourFields.map((key) =>
    details.mode === "hourly" ? String(details[key] ?? 0) : "-",
  );
}

export const roundMoney = (n: number) =>
  Math.round((n + Number.EPSILON) * 100) / 100;
export function calculatePayroll(
  p: Pick<
    PayrollInput,
    | "mode"
    | "rate"
    | "hours1"
    | "hours15"
    | "hours2"
    | "lumpSum"
    | "adjustment"
    | "adjustment2"
  >,
) {
  const base =
    p.mode === "hourly"
      ? p.rate * (p.hours1 + 1.5 * p.hours15 + 2 * p.hours2)
      : p.lumpSum;
  return {
    subtotal: roundMoney(base),
    grandTotal: roundMoney(base + p.adjustment + p.adjustment2),
  };
}
export interface Manpower extends ManpowerInput {
  id: number;
  version: number;
}
export interface PayrollCategory extends CategoryInput {
  id: number;
  version: number;
  /** The ODOS master contract this category is mapped to, if any. */
  odosContractId?: number | null;
  odosContractLabel?: string | null;
}
export interface PayrollRecord {
  id: number;
  batchId?: number | null;
  groupId?: number | null;
  recoverable?: boolean;
  payslip?:
    | { status: "missing" }
    | { status: "current" | "outdated"; version: number };
  workbookPayment?: PayrollWorkbookPayment;
  details: PayrollInput & { projectCode?: string };
  categoryName: string;
  subtotal: string;
  grandTotal: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  createdBy: number | null;
  updatedBy: number | null;
  approvedBy: number | null;
  approvedByName: string | null;
  approvedAt: string | null;
}
export interface PayrollBatch {
  id: number;
  closureAction?: PayrollBatchClosureAction | null;
  sourceBatchId?: number | null;
  recovery?: {
    entries: PayrollRecord[];
    replacementBatchIds: number[];
  };
  name: string;
  records: PayrollRecord[];
  total: string;
  createdBy: number | null;
  preparedBy: string;
  createdAt: string;
  paymentStatus: "PENDING" | "DONE";
  paymentDate: string | null;
  version: number;
  approvedBy: number | null;
  approvedByName: string | null;
  approvedAt: string | null;
  workflow: PayrollWorkflow;
}
export interface PayrollSignature {
  userId: number;
  name: string;
  position?: string;
  signedAt: string;
  image: string | null;
  chopImage?: string;
}
/** Someone named on a batch to sign one step. */
export interface PayrollAssignee {
  userId: number;
  name: string;
  position?: string;
}
export interface PayrollWorkflow {
  closure?: PayrollBatchClosure;
  duplicateOverride?: PayrollDuplicateOverride;
  /**
   * Chosen when the batch is created. Only the assigned reviewer may sign or
   * reject Reviewed by, only the assigned approver Approved by. No reviewer
   * means the review step is skipped. Batches from before assignment have no
   * `assigned` and keep the old rules: anyone reviews, any Management user
   * approves.
   */
  assigned?: {
    reviewer: PayrollAssignee | null;
    approver: PayrollAssignee;
  };
  prepared?: PayrollSignature;
  reviewed?: PayrollSignature;
  approved?: PayrollSignature;
  rejected?: PayrollRejection;
  finalised?: {
    userId: number;
    name: string;
    signedAt: string;
    expectedPaymentDate: string;
  };
  paymentConfirmed?: {
    userId: number;
    name: string;
    confirmedAt: string;
    previousPaymentDate?: string;
  };
}
export type PayrollBatchClosureAction = "deleted" | "cancelled" | "reversed";
export interface PayrollBatchClosure {
  action: PayrollBatchClosureAction;
  userId: number;
  name: string;
  at: string;
  reason: string;
  financeReference?: string;
}

export function payrollBatchClosureAction(
  batch: Pick<PayrollBatch, "paymentStatus" | "workflow" | "approvedBy"> & {
    approvedAt: string | Date | null;
  },
  hasPaidEntries: boolean,
): PayrollBatchClosureAction | null {
  if (batch.workflow.closure) return null;
  if (
    hasPaidEntries ||
    batch.paymentStatus === "DONE" ||
    batch.workflow.paymentConfirmed
  )
    return "reversed";
  if (
    batch.workflow.finalised ||
    batch.workflow.approved ||
    batch.approvedBy ||
    batch.approvedAt
  )
    return "cancelled";
  return "deleted";
}

export interface PayrollEntryDuplicateWarning {
  token: string;
  matches: {
    entryId: number | null;
    name: string;
    code: string;
    scheduledPaymentDate?: string;
    overlap?: Required<PayPeriod> & {
      year: number;
      month: number;
      status: PayrollStatus;
    };
    grandTotal: string;
  }[];
}

export interface PayrollDuplicateEntry {
  entryId: number;
  manpowerId: number;
  name: string;
  nric: string;
  amount: string;
  targetDate: string | null;
  category: string;
  reference: string;
  projectCode: string;
  period: string;
}

export interface PayrollDuplicateMatch {
  selected: PayrollDuplicateEntry;
  existing: PayrollDuplicateEntry;
  batchId: number;
  status: string;
  allocated: boolean;
  differences: string[];
}

export interface PayrollDuplicateWarning {
  token: string;
  canProceed: boolean;
  matches: PayrollDuplicateMatch[];
}

export interface PayrollDuplicateOverride {
  userId: number;
  name: string;
  at: string;
  reason: string;
  matches: PayrollDuplicateMatch[];
}
export interface PayrollRejection {
  userId: number;
  name: string;
  position: string;
  rejectedAt: string;
  step: "prepared" | "reviewed" | "approved" | "finalisation";
  reason: string;
}
export const PAYROLL_SIGNING_STEPS = [
  "prepared",
  "reviewed",
  "approved",
] as const;
/** False when the batch was created with no reviewer: that step is skipped. */
export function payrollReviewRequired(workflow: PayrollWorkflow = {}) {
  return !workflow.assigned || workflow.assigned.reviewer !== null;
}
/** Who was named for this step, or null when anyone with the role may sign. */
export function payrollStepAssignee(
  workflow: PayrollWorkflow = {},
  step: (typeof PAYROLL_SIGNING_STEPS)[number],
): PayrollAssignee | null {
  if (step === "reviewed") return workflow.assigned?.reviewer ?? null;
  if (step === "approved") return workflow.assigned?.approver ?? null;
  return null;
}
export function payrollWorkflowStep(workflow: PayrollWorkflow = {}) {
  if (!workflow.prepared) return 0;
  if (!workflow.reviewed && payrollReviewRequired(workflow)) return 1;
  if (!workflow.approved) return 2;
  return 3;
}
export type PayrollStatus = "PENDING" | "DONE";
export const payrollWorkbookPaymentSchema = z
  .object({
    status: z.enum(["PENDING", "DONE"]).nullable(),
    paymentDate: z.iso.date().nullable(),
  })
  .strict();
export type PayrollWorkbookPayment = z.infer<
  typeof payrollWorkbookPaymentSchema
>;
export type PayrollStoredDetails = PayrollInput & {
  projectCode?: string;
  workbookPayment?: PayrollWorkbookPayment & { sourceKey?: string };
};
type PaymentBatch = Pick<PayrollBatch, "id" | "paymentStatus" | "paymentDate"> &
  Partial<Pick<PayrollBatch, "workflow">>;

export function getBatchPayrollStatus(batch?: PaymentBatch): PayrollStatus {
  // Older finalisation wrote DONE with only an expected date. The older
  // manual payment flow could also record DONE independently of finalisation.
  return batch?.paymentStatus === "DONE" &&
    batch.paymentDate &&
    !batch.workflow?.rejected &&
    (!batch.workflow?.finalised || batch.workflow.paymentConfirmed)
    ? "DONE"
    : "PENDING";
}

export function getPayrollPaymentDate(batch?: PaymentBatch): string | null {
  return (
    (getBatchPayrollStatus(batch) === "DONE"
      ? batch?.paymentDate
      : (batch?.workflow?.finalised?.expectedPaymentDate ??
        batch?.paymentDate)) ?? null
  );
}

export function getPayrollStatus(
  record: Pick<PayrollRecord, "batchId" | "workbookPayment">,
  batch?: PaymentBatch,
): PayrollStatus {
  return record.workbookPayment?.status === "DONE" ||
    getBatchPayrollStatus(record.batchId === batch?.id ? batch : undefined) ===
      "DONE"
    ? "DONE"
    : "PENDING";
}

export function getRecordPaymentDate(
  record: Pick<PayrollRecord, "batchId" | "workbookPayment"> & {
    scheduledPaymentDate?: string | null;
    legacyPaymentDate?: string | null;
  },
  batch?: PaymentBatch,
): string | null {
  const assigned = record.batchId === batch?.id ? batch : undefined;
  if (getBatchPayrollStatus(assigned) === "DONE")
    return assigned?.paymentDate ?? null;
  if (record.workbookPayment?.status === "DONE")
    return record.workbookPayment.paymentDate;
  return (
    getPayrollPaymentDate(assigned) ??
    (record.scheduledPaymentDate === undefined
      ? (record.workbookPayment?.paymentDate ??
        record.legacyPaymentDate ??
        null)
      : record.scheduledPaymentDate)
  );
}
export const PAYROLL_REPORT_DEPARTMENTS = ["Operation", "Project"] as const;
export const payrollBatchReportFiltersSchema = z
  .object({
    paymentDate: z.iso.date(),
    department: z.enum(PAYROLL_REPORT_DEPARTMENTS),
    status: z.enum(["all", "PENDING", "DONE"]),
  })
  .strict();
export type PayrollBatchReportFilters = z.infer<
  typeof payrollBatchReportFiltersSchema
>;
export interface PayrollBatchReportRow extends PayPeriod {
  id: number;
  manpowerId: number;
  name: string;
  nric: string;
  position: string;
  department: PayrollBatchReportFilters["department"];
  contract: string;
  reference: string;
  paymentDate: string;
  amount: string;
  status: PayrollStatus;
}
export interface PayrollBatchReport {
  filters: PayrollBatchReportFilters;
  rows: PayrollBatchReportRow[];
  unmapped: Pick<PayrollBatchReportRow, "id" | "contract" | "reference">[];
  contractorCount: number;
  total: number;
  generatedAt: string;
}
export const batchPaymentSchema = z
  .object({
    paymentStatus: z.enum(["PENDING", "DONE"]),
    paymentDate: z.iso.date().nullable(),
  })
  .strict()
  .refine(
    (payment) =>
      payment.paymentStatus !== "DONE" || payment.paymentDate !== null,
    {
      path: ["paymentDate"],
      message: "Enter the payment date when marking a batch as done.",
    },
  );
export type BatchPayment = z.infer<typeof batchPaymentSchema>;
/** A user offered in the batch Reviewer and Approver pickers. */
export interface PayrollAssignableUser {
  id: number;
  name: string;
  position: string;
  isManagement: boolean;
  /** Why this person can't sign payroll steps, or null when they can. */
  blockedReason: string | null;
}
export interface PayrollData {
  manpower: Manpower[];
  categories: PayrollCategory[];
  records: PayrollRecord[];
  batches: PayrollBatch[];
  groups: PayrollGroup[];
  projectCodes: string[];
}
