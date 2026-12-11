import {
  PAYROLL_MONTHS,
  formatPayPeriod,
  payrollHours,
  projectCodeKey,
  type PayrollRecord,
} from "@workspace/db/freelance-payroll";

export const payrollSummaryHeaders = [
  "No.",
  "Name",
  "NRIC",
  "Bank Details (Bank Name / Account No.)",
  "Rate (RM)",
  "1.0x Hours",
  "1.5x Hours",
  "2.0x Hours",
  "Subtotal (RM)",
  "Adjustment 1 (RM)",
  "Adjustment 2 (RM)",
  "Grand Total (RM)",
  "Remark",
];

export const payrollSummaryColumnPercents = [
  3, 12, 8, 12, 5.75, 5, 5, 5, 6.75, 8.75, 8.75, 7.5, 12.5,
];
export function payrollSummaryColumnStyles(width: number) {
  return Object.fromEntries(
    payrollSummaryColumnPercents.map((percent, index) => [
      index,
      {
        cellWidth: (width * percent) / 100,
        ...(index === 0 || (index >= 4 && index <= 11)
          ? { halign: "right" as const }
          : {}),
        ...(index === 11 ? { fontStyle: "bold" as const } : {}),
      },
    ]),
  );
}

export function payrollPeriod(record: PayrollRecord) {
  return `${PAYROLL_MONTHS[record.details.month - 1]} ${record.details.year}`;
}

interface PayrollReferenceGroup {
  key: string;
  reference: string;
  projects: Set<string>;
  projectCodes: Set<string>;
  records: PayrollRecord[];
  totalCents: number;
}

const referenceOrder = new Intl.Collator("en", { numeric: true });

export function summarizePayrollBatch(rows: PayrollRecord[]) {
  const byReference = new Map<string, PayrollReferenceGroup>();
  const yearMonths = new Set<number>();
  for (const row of rows) {
    const { details } = row;
    const projectCode = details.projectCode?.trim();
    const reference = details.reference?.trim() || projectCode || "";
    // A reference can recur under different contract categories.
    const key = reference
      ? JSON.stringify([details.categoryId, projectCodeKey(reference)])
      : "";
    let group = byReference.get(key);
    if (!group) {
      group = {
        key,
        reference,
        projects: new Set(),
        projectCodes: new Set(),
        records: [],
        totalCents: 0,
      };
      byReference.set(key, group);
    }
    if (row.categoryName?.trim()) group.projects.add(row.categoryName.trim());
    if (
      projectCode &&
      projectCodeKey(projectCode) !== projectCodeKey(reference)
    )
      group.projectCodes.add(projectCode);
    group.records.push(row);
    group.totalCents += Math.round(Number(row.grandTotal) * 100);
    yearMonths.add(details.year * 100 + details.month);
  }
  const groups = [...byReference.values()].sort(
    (a, b) =>
      Number(!a.reference) - Number(!b.reference) ||
      referenceOrder.compare(a.reference, b.reference) ||
      referenceOrder.compare(
        [...a.projects][0] ?? "",
        [...b.projects][0] ?? "",
      ) ||
      referenceOrder.compare(a.key, b.key),
  );
  const sortedMonths = [...yearMonths].sort((a, b) => a - b);
  const years = new Set(
    sortedMonths.map((yearMonth) => Math.floor(yearMonth / 100)),
  );
  return {
    groups,
    totalCents: groups.reduce((total, group) => total + group.totalCents, 0),
    years: [...years].join(", ") || "-",
    period:
      sortedMonths
        .map(
          (yearMonth) =>
            `${PAYROLL_MONTHS[(yearMonth % 100) - 1]} ${Math.floor(yearMonth / 100)}`,
        )
        .join(", ") || "-",
    multiplePeriods: sortedMonths.length > 1,
  };
}

export function payrollReferenceHeading(group: PayrollReferenceGroup) {
  return group.reference
    ? `Contract / Reference: ${group.reference}`
    : "Unassigned / No Reference";
}

export function payrollReferenceDetails(group: PayrollReferenceGroup) {
  return [
    group.projects.size
      ? `Contract / Project: ${[...group.projects].join(", ")}`
      : "",
    group.projectCodes.size
      ? `Project code: ${[...group.projectCodes].join(", ")}`
      : "",
  ].filter(Boolean);
}

export function payrollSummaryCells(
  record: PayrollRecord,
  number: number,
  context: string[] = [],
) {
  const { details } = record;
  const money = (value: number | string) => Number(value ?? 0).toFixed(2);
  const remark =
    [
      details.remark,
      ...context,
      details.payPeriodStart && details.payPeriodEnd
        ? `Pay Period ${formatPayPeriod(details)}`
        : "",
    ]
      .filter(Boolean)
      .join("\n") || "-";
  return [
    String(number),
    details.name,
    details.nric,
    `${details.bankName}\n${details.bankAccount}`,
    details.mode === "hourly" ? money(details.rate) : "Lump sum",
    ...payrollHours(details),
    money(record.subtotal),
    money(details.adjustment),
    money(details.adjustment2),
    money(record.grandTotal),
    remark,
  ];
}
