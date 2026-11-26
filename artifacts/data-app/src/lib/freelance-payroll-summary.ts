import {
  PAYROLL_MONTHS,
  payrollHours,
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

export function payrollBatchContext(rows: PayrollRecord[]) {
  const periods = [...new Set(rows.map(payrollPeriod))];
  const contracts = [
    ...new Set(
      rows.map((row) => `${row.categoryName} / ${row.details.reference}`),
    ),
  ];
  return {
    period:
      periods.length === 1
        ? periods[0]
        : periods.length > 1
          ? "Multiple periods (see entries)"
          : "-",
    contract:
      contracts.length === 1
        ? contracts[0]
        : contracts.length > 1
          ? "Multiple contracts / references (see entries)"
          : "-",
    entryContext(record: PayrollRecord) {
      return [
        ...(contracts.length > 1
          ? [record.categoryName, record.details.reference]
          : []),
        ...(periods.length > 1 ? [payrollPeriod(record)] : []),
      ];
    },
  };
}

export function payrollSummaryCells(
  record: PayrollRecord,
  number: number,
  context: string[] = [],
) {
  const { details } = record;
  const money = (value: number | string) => Number(value ?? 0).toFixed(2);
  const remark = [details.remark, ...context].filter(Boolean).join("\n") || "-";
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
