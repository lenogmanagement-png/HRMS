import type {
  CategoryInput,
  ManpowerInput,
  PayrollData,
  PayrollInput,
  PayrollGroupInput,
  PayrollRecord,
  PayrollBatch,
  BatchPayment,
  PayrollAssignableUser,
  PayrollWorkbookPayment,
  PayrollBatchClosure,
  PayrollBatchClosureAction,
  PayrollDuplicateWarning,
  PayrollEntryDuplicateWarning,
} from "@workspace/db/freelance-payroll";
import type {
  IcpBatchMargins,
  IcpMatchSuggestion,
  IcpSrfRepeatWarning,
  OdosContractOption,
  OdosSrfOption,
} from "@workspace/db/icp-srf";
export type {
  CategoryInput,
  ManpowerInput,
  PayrollData,
  PayrollInput,
  PayrollRecord,
  PayrollBatch,
  BatchPayment,
  Manpower,
  PayrollCategory,
  PayrollAssignableUser,
} from "@workspace/db/freelance-payroll";
const base = "/api/hr-administration/payroll";
export class PayrollDuplicateError extends Error {
  constructor(public warning: PayrollDuplicateWarning) {
    super("Potential duplicate payroll detected.");
  }
}
export class PayrollEntryDuplicateError extends Error {
  constructor(public warning: PayrollEntryDuplicateWarning) {
    super("Potential duplicate payroll entry detected.");
  }
}
/** The SRF already has ICP payroll: HR must confirm this is another payment. */
export class PayrollSrfRepeatError extends Error {
  constructor(public warning: IcpSrfRepeatWarning) {
    super("This SRF already has independent contractor payroll.");
  }
}
async function request<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const response = await fetch(base + path, {
    method,
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (response.status === 204) return undefined as T;
  const result = await response.json().catch(() => null);
  if (response.status === 409 && result?.entryDuplicateWarning)
    throw new PayrollEntryDuplicateError(result.entryDuplicateWarning);
  if (response.status === 409 && result?.srfRepeatWarning)
    throw new PayrollSrfRepeatError(result.srfRepeatWarning);
  if (response.status === 409 && result?.duplicateWarning)
    throw new PayrollDuplicateError(result.duplicateWarning);
  if (!response.ok)
    throw new Error(
      result?.error || `Payroll request failed (${response.status}).`,
    );
  return result as T;
}
export const fetchPayroll = () => request<PayrollData>("");
export async function fetchPayrollPayslip(id: number, generate: boolean) {
  const response = await fetch(`${base}/records/${id}/payslip`, {
    method: generate ? "POST" : "GET",
    credentials: "include",
  });
  if (!response.ok) {
    const result = await response.json().catch(() => null);
    throw new Error(
      result?.error || `Payslip request failed (${response.status}).`,
    );
  }
  return {
    pdf: await response.blob(),
    fileName:
      response.headers
        .get("Content-Disposition")
        ?.match(/filename="([^"]+)"/)?.[1] ?? `Payslip-${id}.pdf`,
  };
}
export const fetchPayrollBatch = (id: number) =>
  request<PayrollBatch>(`/batches/${id}`);
export const fetchPayrollBatchHistory = () =>
  request<
    (Pick<PayrollBatch, "id" | "name" | "total"> & {
      closure: PayrollBatchClosure;
    })[]
  >("/batches/history");
export const closePayrollBatch = (
  batch: PayrollBatch,
  input: {
    action: PayrollBatchClosureAction;
    reason: string;
    financeReference?: string;
    financeConfirmed?: true;
  },
) =>
  request<PayrollBatch>(`/batches/${batch.id}/close`, "POST", {
    ...input,
    version: batch.version,
  });
export const rejectPayrollBatch = (
  batch: PayrollBatch,
  step: "prepared" | "reviewed" | "approved" | "finalisation",
  reason: string,
) =>
  request<PayrollBatch>(`/batches/${batch.id}/reject`, "POST", {
    version: batch.version,
    step,
    reason,
  });
export const signPayrollBatch = (
  batch: PayrollBatch,
  step: "prepared" | "reviewed" | "approved",
) =>
  request<PayrollBatch>(`/batches/${batch.id}/sign`, "POST", {
    version: batch.version,
    step,
  });
export const finalisePayrollBatch = (
  batch: PayrollBatch,
  expectedPaymentDate: string,
) =>
  request<PayrollBatch>(`/batches/${batch.id}/finalise`, "POST", {
    version: batch.version,
    expectedPaymentDate,
  });
export const confirmPayrollBatchPayment = (
  batch: PayrollBatch,
  paymentDate: string,
) =>
  request<PayrollBatch>(`/batches/${batch.id}/confirm-payment`, "POST", {
    version: batch.version,
    paymentDate,
  });
export const createPayrollBatch = (
  name: string,
  rows: PayrollRecord[],
  assignment: { approverId: number; reviewerId: number | null },
  sourceBatchId?: number,
  duplicateOverride?: { token: string; reason: string },
) =>
  request<PayrollBatch>("/batches", "POST", {
    name,
    entries: rows.map(({ id, version }) => ({ id, version })),
    ...assignment,
    sourceBatchId,
    duplicateOverride,
  });
export const fetchPayrollAssignableUsers = () =>
  request<PayrollAssignableUser[]>("/assignable-users");
export const saveManpower = (
  input: ManpowerInput,
  id?: number,
  version?: number,
) =>
  request(
    "/manpower" + (id ? `/${id}` : ""),
    id ? "PUT" : "POST",
    id ? { input, version } : input,
  );
export const saveCategory = (
  input: CategoryInput,
  id?: number,
  version?: number,
) =>
  request(
    "/categories" + (id ? `/${id}` : ""),
    id ? "PUT" : "POST",
    id ? { input, version } : input,
  );
export const savePayroll = (
  input: PayrollInput,
  record?: PayrollRecord,
  duplicateConfirmation?: string,
) =>
  request<PayrollRecord>(
    "/records" + (record ? `/${record.id}` : ""),
    record ? "PUT" : "POST",
    record
      ? { input, version: record.version, duplicateConfirmation }
      : { ...input, duplicateConfirmation },
  );
export const savePayrollGroup = (
  input: PayrollGroupInput,
  id?: number,
  duplicateConfirmation?: string,
) =>
  request<{ id: number }>(
    id ? `/groups/${id}` : "/groups",
    id ? "PUT" : "POST",
    { ...input, duplicateConfirmation },
  );

/* ── ICP to Contract Management SRF link ─────────────────────────────── */
export const fetchOdosContracts = () =>
  request<{ contracts: OdosContractOption[] }>("/odos/contracts");
export const setCategoryOdosContract = (
  categoryId: number,
  version: number,
  contractId: number | null,
) =>
  request(`/categories/${categoryId}/odos-contract`, "PUT", {
    version,
    contractId,
  });
export interface OdosSrfList {
  mapped: boolean;
  contractLabel?: string | null;
  cmOrigin?: string | null;
  srfs: OdosSrfOption[];
}
export const fetchOdosSrfs = (categoryId: number) =>
  request<OdosSrfList>(`/odos/srfs?categoryId=${categoryId}`);
export const linkGroupSrf = (
  groupId: number,
  srfId: number | null,
  srfRepeatConfirmation?: string,
) =>
  request(`/groups/${groupId}/odos-srf`, "POST", {
    srf: srfId === null ? null : { id: srfId },
    srfRepeatConfirmation,
  });
export const fetchBatchSrfMargins = (batchId: number) =>
  request<IcpBatchMargins>(`/batches/${batchId}/srf-margins`);
export const fetchSrfMatchSuggestions = () =>
  request<{
    suggestions: IcpMatchSuggestion[];
    unlinkedInMappedCategories: number;
  }>("/odos/match-suggestions");
export const deletePayroll = (record: PayrollRecord) =>
  request(`/records/${record.id}?version=${record.version}`, "DELETE");
export interface PayrollImport {
  manpower: ManpowerInput[];
  categories: Pick<CategoryInput, "name" | "department">[];
  records: {
    sourceKey: string;
    legacySourceKey?: string;
    workbookPayment?: PayrollWorkbookPayment;
    categoryName: string;
    projectCode?: string;
    details: Omit<PayrollInput, "manpowerId" | "categoryId">;
  }[];
  paymentUpdates?: {
    sourceKey: string;
    legacySourceKey: string;
    workbookPayment: PayrollWorkbookPayment;
    categoryName: string;
    projectCode?: string;
    name: string;
    nric: string;
    reference: string;
    year: number;
    month: number;
  }[];
}
export const importPayroll = (
  data: PayrollImport,
  duplicateConfirmation?: string,
) =>
  request<{
    added: number;
    skipped: number;
    paymentsUpdated: number;
    needsReview: number;
    peopleAdded: number;
    categoriesAdded: number;
  }>("/import", "POST", { ...data, duplicateConfirmation });
export const fetchPayrollEmailStatus = () =>
  request<{ configured: boolean }>("/email-status");
export const sendPayrollTestEmail = () =>
  request<{ ok: boolean; message: string }>("/email-test", "POST", {});
