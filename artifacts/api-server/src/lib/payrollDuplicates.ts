import {
  type PayrollBatch,
  type PayrollDuplicateEntry,
  type PayrollDuplicateMatch,
  type PayrollRecord,
} from "@workspace/db/freelance-payroll";

type ComparisonBatch = Pick<
  PayrollBatch,
  "id" | "records" | "paymentStatus" | "paymentDate" | "workflow" | "approvedBy"
>;
type ComparisonRecord = Pick<
  PayrollRecord,
  "id" | "details" | "categoryName" | "grandTotal" | "workbookPayment"
>;
const normalized = (value: string) => value.trim().toLowerCase();
const identity = (nric: string) =>
  normalized(nric).replace(/[^\p{L}\p{N}]/gu, "");

function summarize(
  record: ComparisonRecord,
  batch?: ComparisonBatch,
): PayrollDuplicateEntry {
  const details = record.details as ComparisonRecord["details"] & {
    paymentDate?: string | null;
    workbookPayment?: PayrollRecord["workbookPayment"];
  };
  return {
    entryId: record.id,
    manpowerId: details.manpowerId,
    name: details.name,
    nric: details.nric,
    amount: Number(record.grandTotal).toFixed(2),
    targetDate:
      batch?.workflow.finalised?.expectedPaymentDate ??
      details.scheduledPaymentDate ??
      (record.workbookPayment ?? details.workbookPayment)?.paymentDate ??
      details.paymentDate ??
      batch?.paymentDate ??
      null,
    category: record.categoryName,
    reference: details.reference,
    projectCode: details.projectCode ?? "",
    period: `${details.year}-${String(details.month).padStart(2, "0")}`,
  };
}

function status(batch: ComparisonBatch) {
  switch (batch.workflow.closure?.action) {
    case "deleted":
      return "Deleted";
    case "cancelled":
      return "Cancelled";
    case "reversed":
      return "Reversed";
  }
  if (batch.paymentStatus === "DONE" || batch.workflow.paymentConfirmed)
    return "Paid";
  if (batch.workflow.rejected) return "Rejected";
  if (batch.workflow.finalised) return "Sent for payment";
  if (batch.workflow.approved || batch.approvedBy) return "Approved";
  return "Pending";
}

export function findPayrollDuplicates(
  records: (ComparisonRecord & { batchId: number | null })[],
  batches: ComparisonBatch[],
  sourceBatchId: number | null,
): PayrollDuplicateMatch[] {
  const selected = records.map((record) => ({
    entry: summarize(record),
    owner: record.batchId,
  }));
  const byManpower = new Map<number, typeof selected>();
  const byNric = new Map<string, typeof selected>();
  const byEntry = new Map(selected.map((row) => [row.entry.entryId, row]));
  for (const row of selected) {
    const nric = identity(row.entry.nric);
    const people = byManpower.get(row.entry.manpowerId) ?? [];
    people.push(row);
    byManpower.set(row.entry.manpowerId, people);
    if (nric) {
      const identities = byNric.get(nric) ?? [];
      identities.push(row);
      byNric.set(nric, identities);
    }
  }
  return batches.flatMap((batch) => {
    const batchStatus = status(batch);
    const inFlight = ["Pending", "Approved", "Sent for payment"].includes(
      batchStatus,
    );
    return batch.records.flatMap((record) => {
      const existing = summarize(record, batch);
      const sameRow = byEntry.get(existing.entryId);
      const candidates = new Set([
        ...(sameRow ? [sameRow] : []),
        ...(byManpower.get(existing.manpowerId) ?? []),
        ...(byNric.get(identity(existing.nric)) ?? []),
      ]);
      return [...candidates].flatMap(({ entry, owner }) => {
        const sameEntry = record.id === entry.entryId;
        const samePeriod = existing.period === entry.period;
        const sameDate =
          entry.targetDate !== null && existing.targetDate === entry.targetDate;
        if (
          !sameEntry &&
          !inFlight &&
          !batch.workflow.closure &&
          !samePeriod &&
          !sameDate
        )
          return [];
        const differences = [
          [entry.amount, existing.amount, "Payroll amount"],
          [entry.targetDate, existing.targetDate, "Target payment date"],
          [
            normalized(entry.category),
            normalized(existing.category),
            "Contract / project",
          ],
          [
            normalized(entry.reference),
            normalized(existing.reference),
            "Reference",
          ],
          [
            normalized(entry.projectCode),
            normalized(existing.projectCode),
            "Project code",
          ],
          [entry.period, existing.period, "Payroll period"],
        ].flatMap(([left, right, label]) =>
          left === right || label === null ? [] : [label],
        );
        return [
          {
            selected: entry,
            existing,
            batchId: batch.id,
            status: batchStatus,
            allocated:
              sameEntry && owner === batch.id && owner !== sourceBatchId,
            differences,
          },
        ];
      });
    });
  });
}
