import { jsPDF } from "jspdf";
import { autoTable, type Table } from "jspdf-autotable";
import {
  PAYROLL_MONTHS,
  roundMoney,
  PAYROLL_COMPANY_CHOP,
  payrollReviewRequired,
  type PayrollWorkflow,
} from "@workspace/db/freelance-payroll";
import type { PayrollRecord, BatchPayment } from "./freelance-payroll-api";

/** Build a searchable, paginated table from exactly the report's selected rows. */
export function createPayrollPdf(
  rows: PayrollRecord[],
  preparedBy: string,
  title: string,
  preparedOn?: string,
  payment?: BatchPayment,
  workflow: PayrollWorkflow = {},
) {
  const doc = new jsPDF({ orientation: "landscape", format: "a4" });
  const margin = 10;
  const width = doc.internal.pageSize.getWidth() - margin * 2;
  const money = (value: number | string) => Number(value).toFixed(2);
  const total = money(
    roundMoney(rows.reduce((sum, r) => sum + Number(r.grandTotal), 0)),
  );
  const date = new Date(preparedOn ?? Date.now()).toLocaleDateString("en-GB");
  const endY = () =>
    (doc as jsPDF & { lastAutoTable: Table }).lastAutoTable.finalY ?? margin;
  doc.setProperties({
    title: `IC Payroll Report - ${title}`,
    author: preparedBy,
  });

  autoTable(doc, {
    startY: margin,
    margin,
    theme: "plain",
    styles: { fontSize: 9, cellPadding: 1, textColor: [15, 23, 42] },
    body: [
      [
        {
          content: "LENOG SDN BHD",
          styles: { fontSize: 15, fontStyle: "bold" },
        },
      ],
      [
        {
          content: "INDEPENDENT CONTRACTOR PAYROLL REPORT",
          styles: { fontSize: 12, fontStyle: "bold" },
        },
      ],
      [title],
      ...(workflow.rejected
        ? [
            [
              {
                content: `REJECTED | ${workflow.rejected.step} | ${workflow.rejected.name} | ${new Date(workflow.rejected.rejectedAt).toLocaleString("en-GB")}\nReason: ${workflow.rejected.reason}`,
                styles: {
                  fillColor: [254, 242, 242] as [number, number, number],
                  textColor: [153, 27, 27] as [number, number, number],
                  fontStyle: "bold" as const,
                },
              },
            ],
          ]
        : []),
      [
        {
          content: `Payment status: ${payment ? (payment.paymentStatus === "DONE" ? "Paid" : "Pending") : "Not set"} | Payment date: ${payment?.paymentDate ?? "Not set"}`,
          styles: {
            fontStyle: "bold",
            textColor:
              payment?.paymentStatus === "DONE"
                ? [4, 120, 87]
                : payment
                  ? [180, 83, 9]
                  : [100, 116, 139],
          },
        },
      ],
      [
        `Prepared on ${date} | ${rows.length} payroll entries | Currency: MYR (RM)`,
      ],
      [`Grand total: RM ${total}`],
    ],
  });

  autoTable(doc, {
    startY: endY() + 5,
    margin: { top: 14, right: margin, bottom: 14, left: margin },
    theme: "grid",
    showHead: "everyPage",
    showFoot: "lastPage",
    rowPageBreak: "avoid",
    styles: {
      fontSize: 8,
      cellPadding: 1.8,
      overflow: "linebreak",
      textColor: [15, 23, 42],
      lineColor: [180, 190, 200],
      lineWidth: 0.15,
    },
    headStyles: {
      fillColor: [224, 242, 254],
      textColor: [15, 23, 42],
      fontStyle: "bold",
    },
    footStyles: {
      fillColor: [241, 245, 249],
      textColor: [15, 23, 42],
      fontStyle: "bold",
    },
    columnStyles: {
      0: { cellWidth: width * 0.03 },
      1: { cellWidth: width * 0.12 },
      2: { cellWidth: width * 0.14 },
      3: { cellWidth: width * 0.105 },
      4: { cellWidth: width * 0.075 },
      5: { cellWidth: width * 0.075 },
      6: { cellWidth: width * 0.09 },
      7: { cellWidth: width * 0.065, halign: "right" },
      8: { cellWidth: width * 0.075, halign: "right" },
      9: { cellWidth: width * 0.08, halign: "right", fontStyle: "bold" },
      10: { cellWidth: width * 0.145 },
    },
    head: [
      [
        "No.",
        "Name / NRIC",
        "Contract / Reference / Period",
        "Bank / Account No.",
        "Position",
        "PIC",
        "Rate (RM) / Hours\n1x / 1.5x / 2x",
        "Subtotal (RM)",
        "Adjustments\n(RM)\n1 / 2",
        "Grand Total (RM)",
        "Remark / Approval",
      ],
    ],
    body: rows.map((r, i) => [
      String(i + 1),
      `${r.details.name}\n${r.details.nric}`,
      `${r.categoryName}\n${r.details.reference}\n${PAYROLL_MONTHS[r.details.month - 1]} ${r.details.year}`,
      `${r.details.bankName}\n${r.details.bankAccount}`,
      r.details.position,
      r.details.pic,
      r.details.mode === "hourly"
        ? `${money(r.details.rate)}\n${r.details.hours1} / ${r.details.hours15} / ${r.details.hours2}`
        : "Lump sum",
      money(r.subtotal),
      `${money(r.details.adjustment)}\n${money(r.details.adjustment2)}`,
      money(r.grandTotal),
      `${r.details.remark || "-"}\n${r.approvedAt ? `Approved: ${r.approvedByName}, ${r.approvedAt.slice(0, 10)}` : "Awaiting approval"}`,
    ]),
    foot: [
      [
        {
          content: "Batch total (RM)",
          colSpan: 9,
          styles: { halign: "right" },
        },
        { content: total, styles: { halign: "right" } },
        { content: "", colSpan: 1 },
      ],
    ],
  });

  // Snapshot signatures are preserved even if the user's depository image changes.
  // No reviewer assigned: the batch has no review step, so no column for it.
  const review = payrollReviewRequired(workflow);
  const steps = [
    { label: "Prepared by", signature: workflow.prepared, expected: null },
    ...(review
      ? [
          {
            label: "Reviewed by",
            signature: workflow.reviewed,
            expected: workflow.assigned?.reviewer ?? null,
          },
        ]
      : []),
    {
      label: "Approved by",
      signature: workflow.approved,
      expected: workflow.assigned?.approver ?? null,
    },
  ];
  const signatures = steps.map((s) => s.signature);
  autoTable(doc, {
    startY: endY() + 8,
    margin: { top: 14, right: margin, bottom: 14, left: margin },
    theme: "plain",
    pageBreak: "avoid",
    styles: { fontSize: 9, cellPadding: 2, cellWidth: width / steps.length },
    body: [
      [
        {
          content: `GRAND TOTAL: RM ${total}`,
          colSpan: steps.length,
          styles: { halign: "right", fontStyle: "bold" },
        },
      ],
      signatures.map((signature) => ({
        content: signature
          ? signature.image
            ? ""
            : "Signed"
          : "________________________",
        styles: {
          minCellHeight: 31,
          valign: "middle",
          halign: "center",
          fontSize: 13,
          fontStyle: "bold",
          textColor: [30, 64, 175],
        },
      })),
      steps.map((s) => s.label),
      steps.map(
        (s, index) =>
          s.signature?.name ??
          (index === 0
            ? preparedBy
            : s.expected
              ? `Name: ${s.expected.name}`
              : "Name: __________________"),
      ),
      steps.map((s) =>
        s.signature
          ? s.signature.position?.trim() || "Position not registered"
          : s.expected?.position?.trim()
            ? `Position: ${s.expected.position.trim()}`
            : "Position: __________________",
      ),
      signatures.map((signature, index) =>
        signature
          ? new Date(signature.signedAt).toLocaleString("en-GB")
          : index === 0
            ? `Date: ${date}`
            : "Date: __________________",
      ),
    ],
    didDrawCell(data) {
      if (data.section !== "body" || data.row.index !== 1) return;
      const signature = signatures[data.column.index];
      if (!signature) return;
      const availableWidth = data.cell.width - 4;
      if (signature.image) {
        const props = doc.getImageProperties(signature.image);
        const scale = Math.min(
          (availableWidth * 0.8) / props.width,
          20 / props.height,
        );
        doc.addImage(
          signature.image,
          data.cell.x + (data.cell.width - props.width * scale) / 2,
          data.cell.y + (data.cell.height - props.height * scale) / 2,
          props.width * scale,
          props.height * scale,
        );
      }
      const chop = signature.chopImage ?? PAYROLL_COMPANY_CHOP;
      const props = doc.getImageProperties(chop);
      const scale = Math.min(availableWidth / props.width, 26 / props.height);
      doc.addImage(
        chop,
        data.cell.x + (data.cell.width - props.width * scale) / 2,
        data.cell.y + (data.cell.height - props.height * scale) / 2,
        props.width * scale,
        props.height * scale,
      );
    },
  });
  if (workflow.finalised) {
    autoTable(doc, {
      startY: endY() + 3,
      margin: { top: 14, right: margin, bottom: 14, left: margin },
      theme: "plain",
      styles: { fontSize: 8, cellPadding: 1 },
      body: [
        [
          `Finalised by ${workflow.finalised.name} on ${new Date(workflow.finalised.signedAt).toLocaleString("en-GB")} | Sent for Payment | Expected payment date: ${workflow.finalised.expectedPaymentDate}`,
        ],
      ],
    });
  }
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(100);
    doc.text(
      `IC Payroll Report | Page ${page} of ${pages}`,
      margin,
      doc.internal.pageSize.getHeight() - 6,
    );
  }
  return doc;
}

export function payrollPdfFileName(title: string) {
  return `IC Payroll ${title.replace(/[^\p{L}\p{N} ._-]/gu, "-").slice(0, 140)}.pdf`;
}
