import { createHash } from "node:crypto";
import { jsPDF } from "jspdf";
import { autoTable, type Table } from "jspdf-autotable";
import {
  formatPayPeriod,
  formatPayrollDate,
  getBatchPayrollStatus,
  type PayrollBatch,
  type PayrollRecord,
  type PayrollStoredDetails,
} from "@workspace/db/freelance-payroll";
import logo from "../../../../attached_assets/logo_lenog_1783142058982.jpeg";

type PayslipRecord = Pick<
  PayrollRecord,
  "id" | "batchId" | "subtotal" | "grandTotal"
> & {
  details: PayrollStoredDetails;
};
type PaymentBatch = Pick<
  PayrollBatch,
  "id" | "paymentDate" | "paymentStatus" | "workflow"
>;

export function payslipData(record: PayslipRecord, batch?: PaymentBatch) {
  const details = record.details;
  const confirmedBatch =
    batch &&
    record.batchId === batch.id &&
    !batch.workflow.closure &&
    getBatchPayrollStatus(batch) === "DONE"
      ? batch
      : undefined;
  if (!confirmedBatch && details.workbookPayment?.status !== "DONE")
    return undefined;

  return {
    batchId: confirmedBatch?.id ?? null,
    name: details.name,
    nric: details.nric,
    position: details.position,
    bankName: details.bankName,
    bankAccount: details.bankAccount,
    payPeriodStart: details.payPeriodStart ?? null,
    payPeriodEnd: details.payPeriodEnd ?? null,
    paymentDate:
      confirmedBatch?.paymentDate ??
      details.workbookPayment?.paymentDate ??
      null,
    reference: details.reference || details.projectCode || "",
    mode: details.mode,
    rate: details.mode === "hourly" ? details.rate : details.lumpSum,
    hours:
      details.mode === "hourly"
        ? [details.hours1, details.hours15, details.hours2]
        : [],
    adjustments: [
      {
        amount: details.adjustment ?? 0,
        description: details.adjustmentDescription ?? "",
      },
      {
        amount: details.adjustment2 ?? 0,
        description: details.adjustment2Description ?? "",
      },
    ],
    subtotal: record.subtotal,
    grandTotal: record.grandTotal,
  };
}

type PayslipData = NonNullable<ReturnType<typeof payslipData>>;

export function payslipFingerprint(data: PayslipData) {
  return createHash("sha256").update(JSON.stringify(data)).digest("hex");
}

const address =
  "Lot 4, Pejabat Tapak Lot 205221521, Kg. Batu Arang 1, Jln Batu Arang, 87000 Labuan, Wilayah Persekutuan (Labuan)";
const money = new Intl.NumberFormat("en-MY", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const rate = new Intl.NumberFormat("en-MY", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 8,
});
const ink: [number, number, number] = [19, 37, 54];
const margin = { left: 15, right: 15, top: 16, bottom: 16 };

export function createFreelancePayslip(data: PayslipData, version: number) {
  const doc = new jsPDF({
    format: "a4",
    compress: true,
    putOnlyUsedFonts: true,
  });
  doc.setProperties({
    title: "Independent Contractor Payslip",
    author: "Lenog Sdn Bhd",
  });
  const { width, height } = doc.getImageProperties(logo);
  const scale = 15 / Math.max(width, height);
  doc.addImage(logo, "JPEG", 15, 15, width * scale, height * scale);
  doc
    .setTextColor(...ink)
    .setFont("helvetica", "bold")
    .setFontSize(13);
  doc.text("Lenog Sdn Bhd", 34, 19);
  doc.setFont("helvetica", "normal").setFontSize(9);
  doc.text(doc.splitTextToSize(address, 156), 34, 24);
  doc.setFont("helvetica", "bold").setFontSize(16);
  doc.text("Independent Contractor Payslip", 15, 40);

  const endY = () =>
    (doc as jsPDF & { lastAutoTable: Table }).lastAutoTable.finalY!;
  const table = {
    margin,
    theme: "grid" as const,
    rowPageBreak: "avoid" as const,
    styles: { fontSize: 10, cellPadding: 2.5, textColor: ink },
    headStyles: { fillColor: ink },
  };
  autoTable(doc, {
    ...table,
    startY: 46,
    columnStyles: { 0: { cellWidth: 44, fontStyle: "bold" } },
    body: [
      ["Employee Name", data.name],
      ["NRIC", data.nric],
      ["Designation", data.position],
      [
        "Pay Period",
        formatPayPeriod({
          payPeriodStart: data.payPeriodStart ?? undefined,
          payPeriodEnd: data.payPeriodEnd ?? undefined,
        }),
      ],
      [
        "Payment Date",
        data.paymentDate ? formatPayrollDate(data.paymentDate) : "Not recorded",
      ],
    ],
  });
  autoTable(doc, {
    ...table,
    startY: endY() + 7,
    columnStyles: { 0: { cellWidth: 52, fontStyle: "bold" } },
    body: [
      ["Contract / SRF Reference", data.reference],
      ["Pay Basis", data.mode === "hourly" ? "Hourly" : "Lump Sum"],
    ],
  });

  const hourly = data.mode === "hourly";
  const earnings = hourly
    ? [1, 1.5, 2].map((multiplier, index) => {
        const hours = data.hours[index] ?? 0;
        const effectiveRate = data.rate * multiplier;
        return [
          `Hourly (${multiplier.toFixed(1)}x)`,
          rate.format(effectiveRate),
          String(hours),
          money.format(effectiveRate * hours),
        ];
      })
    : [
        [
          "Lump Sum",
          rate.format(data.rate),
          money.format(Number(data.subtotal)),
        ],
      ];
  const adjustments = data.adjustments.flatMap(
    ({ amount, description }, index) => {
      if (!amount && !description) return [];
      return [
        [
          [`Adjustment ${index + 1}`, description].filter(Boolean).join("\n"),
          "",
          ...(hourly ? [""] : []),
          money.format(amount),
        ],
      ];
    },
  );
  const columnCount = hourly ? 4 : 3;
  const summaryRow = (label: string, amount: string) => [
    { content: label, colSpan: columnCount - 1 },
    amount,
  ];
  const lastColumn = columnCount - 1;
  autoTable(doc, {
    ...table,
    startY: endY() + 7,
    head: [
      [
        "Earnings / Payment Details",
        hourly ? "Rate (RM/hr)" : "Rate (RM)",
        ...(hourly ? ["Working Hours"] : []),
        "Amount (RM)",
      ],
    ],
    body: [...earnings, ...adjustments],
    showFoot: "lastPage",
    foot: [
      summaryRow("Total Earnings", money.format(Number(data.subtotal))),
      ...(adjustments.length
        ? [
            summaryRow(
              "Total Adjustments",
              money.format(
                data.adjustments.reduce(
                  (total, { amount }) => total + amount,
                  0,
                ),
              ),
            ),
          ]
        : []),
      summaryRow("Final Amount Paid", money.format(Number(data.grandTotal))),
    ],
    footStyles: { fillColor: [225, 233, 241], textColor: ink },
    columnStyles: {
      1: { halign: "right" },
      ...(hourly ? { 2: { halign: "right" as const } } : {}),
      [lastColumn]: { halign: "right" },
    },
  });
  autoTable(doc, {
    ...table,
    startY: endY() + 7,
    columnStyles: { 0: { cellWidth: 44, fontStyle: "bold" } },
    body: [
      ["Bank Name", data.bankName],
      ["Bank Account Number", data.bankAccount],
    ],
  });
  for (let page = 1; page <= doc.getNumberOfPages(); page++) {
    doc.setPage(page).setFontSize(8).setTextColor(90);
    doc.text(`Version ${version}`, 195, 286, { align: "right" });
  }
  return Buffer.from(doc.output("arraybuffer"));
}
