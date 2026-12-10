import { jsPDF } from "jspdf";
import { autoTable, type Table } from "jspdf-autotable";
import {
  PAYROLL_COMPANY_CHOP,
  payrollReviewRequired,
  type PayrollWorkflow,
} from "@workspace/db/freelance-payroll";
import {
  payrollPeriod,
  payrollReferenceDetails,
  payrollReferenceHeading,
  payrollSummaryCells,
  payrollSummaryColumnStyles,
  payrollSummaryHeaders,
  summarizePayrollBatch,
} from "./freelance-payroll-summary";
import type { PayrollRecord, BatchPayment } from "./freelance-payroll-api";

const ink: [number, number, number] = [15, 36, 60];
const shading: [number, number, number] = [235, 243, 250];
const margin = { top: 14, right: 10, bottom: 14, left: 10 };
const money = (cents: number) => (cents / 100).toFixed(2);

/** Build a searchable, paginated table from exactly the report's selected rows. */
export function createPayrollPdf(
  rows: PayrollRecord[],
  preparedBy: string,
  title: string,
  preparedOn?: string,
  payment?: BatchPayment,
  workflow: PayrollWorkflow = {},
  { logo, payrollReference }: { logo?: string; payrollReference?: string } = {},
) {
  const doc = new jsPDF({
    orientation: "landscape",
    format: "a3",
    compress: true,
  });
  const right = doc.internal.pageSize.getWidth() - margin.right;
  const width = right - margin.left;
  const pageBottom = doc.internal.pageSize.getHeight() - margin.bottom;
  const date = new Date(preparedOn ?? Date.now()).toLocaleDateString("en-GB");
  const { groups, totalCents, years, period, multiplePeriods } =
    summarizePayrollBatch(rows);
  const total = money(totalCents);
  const approval = workflow.rejected
    ? "Rejected"
    : workflow.approved
      ? `Approved by ${workflow.approved.name}`
      : "Awaiting approval";
  const endY = () =>
    (doc as jsPDF & { lastAutoTable: Table }).lastAutoTable.finalY ??
    margin.top;
  doc.setProperties({
    title: `IC Payroll Report - ${[payrollReference, title].filter(Boolean).join(" · ")}`,
    author: preparedBy,
  });

  if (logo) {
    const image = doc.getImageProperties(logo);
    const scale = 18 / Math.max(image.width, image.height);
    doc.addImage(
      logo,
      margin.left,
      8,
      image.width * scale,
      image.height * scale,
    );
  }
  const brandX = margin.left + (logo ? 22 : 0);
  doc
    .setTextColor(...ink)
    .setFont("helvetica", "bold")
    .setFontSize(11);
  doc.text("LENOG SDN BHD", brandX, 14);
  doc.setFontSize(17).text("INDEPENDENT CONTRACTOR PAYROLL REPORT", brandX, 23);
  doc
    .setDrawColor(...ink)
    .setLineWidth(0.5)
    .line(margin.left, 29, right, 29);

  autoTable(doc, {
    startY: 33,
    margin,
    theme: "plain",
    styles: { fontSize: 9, cellPadding: 1, textColor: [15, 23, 42] },
    body: [
      [
        {
          content: title,
          styles: { fontSize: 11, fontStyle: "bold", textColor: ink },
        },
      ],
      ...(payrollReference ? [[`Payroll reference: ${payrollReference}`]] : []),
      [`Payroll year: ${years}`],
      [`Payroll period: ${period}`],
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
          content: `Payment status: ${payment?.paymentStatus === "DONE" ? "Done" : "Pending"} | Payment date: ${payment?.paymentDate ?? "Not set"}`,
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
      [`Approval: ${approval}`],
      [`Prepared on ${date} | Currency: MYR (RM)`],
    ],
  });

  autoTable(doc, {
    startY: endY() + 3,
    margin,
    theme: "plain",
    pageBreak: "avoid",
    styles: {
      fontSize: 10,
      cellPadding: 2.5,
      fillColor: shading,
      textColor: ink,
      cellWidth: width / 3,
    },
    body: [
      [
        "Contract / reference groups",
        "Payroll entries",
        "Overall payroll total",
      ],
      [groups.length, rows.length, `RM ${total}`],
    ],
    didParseCell({ row, cell }) {
      if (row.index === 1) cell.styles.fontStyle = "bold";
    },
  });

  let entryNumber = 0;
  for (const group of groups) {
    const referenceDetails = payrollReferenceDetails(group);
    const startY = endY() + 5;
    autoTable(doc, {
      startY,
      margin,
      theme: "grid",
      showHead: "everyPage",
      showFoot: "lastPage",
      rowPageBreak: "avoid",
      styles: {
        fontSize: 9,
        valign: "top",
        cellPadding: 2,
        overflow: "linebreak",
        textColor: ink,
        lineColor: [194, 205, 216],
        lineWidth: 0.15,
      },
      headStyles: { fillColor: shading, textColor: ink, fontStyle: "bold" },
      footStyles: { fillColor: shading, textColor: ink, fontStyle: "bold" },
      columnStyles: payrollSummaryColumnStyles(width),
      head: [
        [
          {
            content: payrollReferenceHeading(group),
            colSpan: payrollSummaryHeaders.length,
            styles: { fillColor: ink, textColor: 255, fontSize: 11 },
          },
        ],
        ...(referenceDetails.length
          ? [
              [
                {
                  content: referenceDetails.join("\n"),
                  colSpan: payrollSummaryHeaders.length,
                  styles: { fillColor: 255, fontStyle: "normal" as const },
                },
              ],
            ]
          : []),
        payrollSummaryHeaders,
      ],
      body: group.records.map((record) =>
        payrollSummaryCells(
          record,
          ++entryNumber,
          multiplePeriods ? [payrollPeriod(record)] : [],
        ),
      ),
      foot: [
        [
          { content: `Manpower entries: ${group.records.length}`, colSpan: 4 },
          {
            content: "Contract subtotal (RM)",
            colSpan: 7,
            styles: { halign: "right" },
          },
          { content: money(group.totalCents), styles: { halign: "right" } },
          "",
        ],
      ],
      willDrawPage({ table, cursor, pageNumber }) {
        if (pageNumber !== 1 || !cursor || cursor.y <= margin.top) return;
        // Check the wrapped row before drawing the section and column headings.
        const head = table.getHeadHeight(table.columns);
        const foot =
          table.body.length === 1 ? table.getFootHeight(table.columns) : 0;
        const firstRow = Math.min(
          table.body[0].height,
          pageBottom - margin.top - head - foot,
        );
        if (cursor.y + head + firstRow + foot > pageBottom) {
          doc.addPage();
          cursor.y = margin.top;
        }
      },
    });
  }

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
    margin,
    theme: "plain",
    pageBreak: "avoid",
    styles: { fontSize: 9, cellPadding: 2, cellWidth: width / steps.length },
    body: [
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
      ...(workflow.finalised
        ? [
            [
              {
                content: `Finalised by ${workflow.finalised.name} on ${new Date(workflow.finalised.signedAt).toLocaleString("en-GB")} | Sent for Payment | Expected payment date: ${workflow.finalised.expectedPaymentDate}`,
                colSpan: steps.length,
              },
            ],
          ]
        : []),
      [
        {
          content: `GRAND TOTAL: RM ${total}`,
          colSpan: steps.length,
          styles: {
            halign: "right",
            fontStyle: "bold",
            fontSize: 12,
            fillColor: ink,
            textColor: 255,
            cellPadding: 3,
          },
        },
      ],
    ],
    didDrawCell(data) {
      if (data.section !== "body" || data.row.index !== 0) return;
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
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(100);
    doc.text(
      `IC Payroll Report | Page ${page} of ${pages}`,
      margin.left,
      doc.internal.pageSize.getHeight() - 6,
    );
  }
  return doc;
}

export function payrollPdfFileName(title: string) {
  return `IC Payroll ${title.replace(/[^\p{L}\p{N} ._-]/gu, "-").slice(0, 140)}.pdf`;
}
