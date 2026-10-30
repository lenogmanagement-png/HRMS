import { z } from "zod/v4";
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
export const categoryInputSchema = z
  .object({ name: text.min(1), department: text.min(1) })
  .strict();
export const payrollInputSchema = z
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
    remark: z.string().trim().max(4000),
    year: z.number().int().min(2000).max(2100),
    month: z.number().int().min(1).max(12),
  })
  .strict()
  .superRefine((input, ctx) => {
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
  });
export type ManpowerInput = z.infer<typeof manpowerInputSchema>;
export type CategoryInput = z.infer<typeof categoryInputSchema>;
export type PayrollInput = z.infer<typeof payrollInputSchema>;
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
}
export interface PayrollRecord {
  id: number;
  batchId?: number | null;
  details: PayrollInput;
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
export type PayrollStatus =
  "UNREPORTED" | "REPORTED" | "APPROVED" | "PAID" | "REJECTED";
export function getPayrollStatus(
  record: Pick<PayrollRecord, "batchId">,
  batch?: Pick<PayrollBatch, "id" | "paymentStatus" | "approvedAt"> & {
    workflow?: PayrollWorkflow;
  },
): PayrollStatus {
  if (!record.batchId) return "UNREPORTED";
  if (!batch || batch.id !== record.batchId) return "REPORTED";
  if (batch.workflow?.rejected) return "REJECTED";
  if (batch.paymentStatus === "DONE") return "PAID";
  if (batch.approvedAt) return "APPROVED";
  return "REPORTED";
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
}
