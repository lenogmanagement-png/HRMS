import {
  getPayrollStatus,
  roundMoney,
  type PayrollBatch,
  type PayrollRecord,
  type PayrollStatus,
} from "@workspace/db/freelance-payroll";

export const PAYROLL_STATUS_LABELS: Record<PayrollStatus, string> = {
  UNREPORTED: "Unreported",
  REPORTED: "Reported",
  APPROVED: "Approved",
  PAID: "Paid",
  REJECTED: "Rejected",
};

export interface PayrollRegisterFilters {
  year: number;
  month: string;
  category: string;
  approval: PayrollStatus | "all";
  search: string;
}

export function filterPayrollRecords(
  records: PayrollRecord[],
  batchById: ReadonlyMap<number, PayrollBatch>,
  { year, month, category, approval, search }: PayrollRegisterFilters,
) {
  const searchTerm = search.trim().toLowerCase();
  return records.filter((record) => {
    const details = record.details;
    return (
      details.year === year &&
      (month === "all" || details.month === Number(month)) &&
      (category === "all" || details.categoryId === Number(category)) &&
      (approval === "all" ||
        getPayrollStatus(
          record,
          record.batchId ? batchById.get(record.batchId) : undefined,
        ) === approval) &&
      `${details.name} ${details.nric} ${details.reference} ${details.pic} ${record.categoryName}`
        .toLowerCase()
        .includes(searchTerm)
    );
  });
}

export function totalPayroll(records: PayrollRecord[]) {
  return roundMoney(
    records.reduce((sum, record) => sum + Number(record.grandTotal), 0),
  );
}

export function summarizePayroll(records: PayrollRecord[]) {
  const reported = records.filter((record) => record.batchId);
  const unreported = records.filter((record) => !record.batchId);
  return {
    amount: totalPayroll(records),
    entries: records.length,
    manpower: new Set(records.map((record) => record.details.manpowerId)).size,
    reportedAmount: totalPayroll(reported),
    reportedEntries: reported.length,
    unreportedAmount: totalPayroll(unreported),
    unreportedEntries: unreported.length,
  };
}
