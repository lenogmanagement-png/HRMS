import {
  getPayrollStatus,
  isProjectCategory,
  projectCodeKey,
  roundMoney,
  uniqueProjectCodes,
  type PayrollBatch,
  type PayrollCategory,
  type PayrollRecord,
  type PayrollStatus,
} from "@workspace/db/freelance-payroll";

export const PAYROLL_STATUS_LABELS: Record<PayrollStatus, string> = {
  PENDING: "Pending",
  DONE: "Done",
};

export interface PayrollRegisterFilters {
  year: number;
  month: string;
  category: string;
  approval: PayrollStatus | "all";
  search: string;
}

export function overviewProjectCodes(
  records: PayrollRecord[],
  categories: PayrollCategory[],
  category: string,
  detectedCodes: string[],
) {
  const projects = new Map(
    categories.filter(isProjectCategory).map((ref) => [ref.id, ref]),
  );
  if (category !== "all")
    return projects.get(Number(category))?.projectCodes ?? [];
  const recorded = records.flatMap(({ details }) =>
    details.projectCode && projects.has(details.categoryId)
      ? [details.projectCode]
      : [],
  );
  const recordedKeys = new Set(recorded.map(projectCodeKey));
  return uniqueProjectCodes([
    ...detectedCodes.filter((code) => recordedKeys.has(projectCodeKey(code))),
    ...recorded,
    ...[...projects.values()].flatMap((ref) => ref.projectCodes ?? []),
  ]).sort((a, b) => a.localeCompare(b));
}

export function filterPayrollRecords(
  records: PayrollRecord[],
  batchById: ReadonlyMap<number, PayrollBatch>,
  { year, month, category, approval, search }: PayrollRegisterFilters,
  projectFilter?: { categories: PayrollCategory[]; code: string },
) {
  const searchTerm = search.trim().toLowerCase();
  const projects = new Map(
    projectFilter?.categories
      .filter(isProjectCategory)
      .map((ref) => [ref.id, new Set(ref.projectCodes?.map(projectCodeKey))]),
  );
  const mappedCodes = projects.get(Number(category));
  const allMappedCodes = new Set(
    [...projects.values()].flatMap((codes) => [...codes]),
  );
  return records.filter((record) => {
    const details = record.details;
    const assignedCodes = projects.get(details.categoryId);
    // Workbooks can use the generic Project category even for a named project.
    const genericProject =
      assignedCodes !== undefined &&
      record.categoryName.trim().toLowerCase() === "project";
    let code: string | undefined;
    if (assignedCodes) {
      if (details.projectCode) {
        code = projectCodeKey(details.projectCode);
      } else {
        // Older imports can have an exact assigned code in the shared reference column.
        const reference = projectCodeKey(details.reference);
        if ((genericProject ? allMappedCodes : assignedCodes).has(reference))
          code = reference;
      }
    }
    const mappedProjectRecord =
      code !== undefined && genericProject && mappedCodes?.has(code);
    return (
      details.year === year &&
      (month === "all" || details.month === Number(month)) &&
      (category === "all" ||
        details.categoryId === Number(category) ||
        mappedProjectRecord) &&
      (!projectFilter?.code || code === projectFilter.code) &&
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

export function summarizePayroll(
  records: PayrollRecord[],
  batchById: ReadonlyMap<number, PayrollBatch>,
) {
  const done = records.filter(
    (record) =>
      getPayrollStatus(
        record,
        record.batchId ? batchById.get(record.batchId) : undefined,
      ) === "DONE",
  );
  const completedAmount = totalPayroll(done);
  const amount = totalPayroll(records);
  return {
    amount,
    entries: records.length,
    manpower: new Set(records.map((record) => record.details.manpowerId)).size,
    doneAmount: completedAmount,
    doneEntries: done.length,
    pendingAmount: roundMoney(amount - completedAmount),
    pendingEntries: records.length - done.length,
  };
}
