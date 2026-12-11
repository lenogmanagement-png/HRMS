import {
  projectCodeKey,
  type PayrollBatch,
  type PayrollStoredDetails,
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
export function payrollNric(nric: string) {
  const key = normalized(nric).replace(/[^\p{L}\p{N}]/gu, "");
  return /^(na|none|nil|pending|tba|tbc)$/.test(key) ? "" : key;
}

export function scheduledEntryDate(details: PayrollStoredDetails) {
  return details.scheduledPaymentDate === undefined
    ? (details.workbookPayment?.paymentDate ?? null)
    : details.scheduledPaymentDate;
}

export function matchingPayrollCode(
  a: { reference: string; projectCode?: string },
  b: { reference: string; projectCode?: string },
) {
  const codes = [
    projectCodeKey(a.reference),
    projectCodeKey(a.projectCode ?? ""),
  ];
  return [b.projectCode, b.reference].find(
    (code) => code && codes.includes(projectCodeKey(code)),
  );
}

function comparisonDate(record: ComparisonRecord) {
  return scheduledEntryDate({
    ...record.details,
    workbookPayment:
      record.workbookPayment ??
      (record.details as PayrollStoredDetails).workbookPayment,
  });
}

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
    date: comparisonDate(record),
    details: record.details,
  }));
  const byManpower = new Map<number, typeof selected>();
  const byNric = new Map<string, typeof selected>();
  const byEntry = new Map(selected.map((row) => [row.entry.entryId, row]));
  for (const row of selected) {
    const nric = payrollNric(row.entry.nric);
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
    return batch.records.flatMap((record) => {
      const existing = summarize(record, batch);
      const sameRow = byEntry.get(existing.entryId);
      const candidates = new Set([
        ...(sameRow ? [sameRow] : []),
        ...(byManpower.get(existing.manpowerId) ?? []),
        ...(byNric.get(payrollNric(existing.nric)) ?? []),
      ]);
      const existingDate = comparisonDate(record);
      return [...candidates].flatMap(({ entry, owner, date, details }) => {
        const sameEntry = record.id === entry.entryId;
        const other = record.details;
        const matchesPayment =
          details.payPeriodStart &&
          details.payPeriodEnd &&
          other.payPeriodStart &&
          other.payPeriodEnd
            ? details.categoryId === other.categoryId &&
              projectCodeKey(details.reference) ===
                projectCodeKey(other.reference) &&
              details.payPeriodStart <= other.payPeriodEnd &&
              other.payPeriodStart <= details.payPeriodEnd
            : date &&
              date === existingDate &&
              entry.amount === existing.amount &&
              matchingPayrollCode(entry, existing);
        if (!sameEntry && !matchesPayment) return [];
        const differences = [
          [entry.amount, existing.amount, "Payroll amount"],
          [
            entry.targetDate,
            sameEntry ? existing.targetDate : existingDate,
            "Target payment date",
          ],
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
            existing: sameEntry
              ? existing
              : { ...existing, targetDate: existingDate },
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
