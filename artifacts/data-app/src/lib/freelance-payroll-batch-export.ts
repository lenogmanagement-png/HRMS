import { jsPDF } from "jspdf";
import { autoTable, type Table } from "jspdf-autotable";
import {
  formatPayPeriod,
  type PayrollBatchReport,
} from "@workspace/db/freelance-payroll";

const title = "INDEPENDENT CONTRACTOR PAYROLL BATCH REPORT";
const currency = new Intl.NumberFormat("en-MY", {
  style: "currency",
  currency: "MYR",
});
const money = (amount: number | string) =>
  currency.format(Number(amount)).replace(/\s/g, " ");
const ink: [number, number, number] = [15, 36, 60];
const line: [number, number, number] = [180, 190, 200];
const margin = { left: 12, right: 12, top: 14, bottom: 16 };

export function createPayrollBatchReportPdf(
  report: PayrollBatchReport,
  logo?: string,
) {
  const doc = new jsPDF({
    orientation: "landscape",
    format: "a4",
    compress: true,
  });
  const pageWidth = doc.internal.pageSize.getWidth();
  const right = pageWidth - margin.right;
  const width = right - margin.left;
  const date = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kuala_Lumpur",
    dateStyle: "medium",
  }).format(new Date(report.generatedAt));
  const { department, paymentDate, status } = report.filters;
  doc.setProperties({ title });
  if (logo) doc.addImage(logo, "JPEG", margin.left, 9, 15, 15);
  const brandX = margin.left + (logo ? 18 : 0);
  doc
    .setTextColor(...ink)
    .setFont("helvetica", "bold")
    .setFontSize(10);
  doc.text("LENOG SDN BHD  |  LENOG HRMS", brandX, 13);
  doc.setFontSize(17).text(title, brandX, 22);
  doc
    .setDrawColor(...ink)
    .setLineWidth(0.5)
    .line(margin.left, 27, right, 27);
  doc.setFont("helvetica", "normal").setFontSize(10);
  doc.text(
    `Payment date: ${paymentDate}    |    Department: ${department}    |    Payroll status: ${status === "all" ? "All" : status === "DONE" ? "Done" : "Pending"}`,
    margin.left,
    34,
  );
  doc.text(`Report generation date: ${date}`, right, 34, { align: "right" });

  autoTable(doc, {
    startY: 40,
    margin,
    theme: "grid",
    showHead: "everyPage",
    showFoot: "lastPage",
    rowPageBreak: "avoid",
    styles: {
      fontSize: 9,
      overflow: "linebreak",
      cellPadding: 2,
      lineColor: line,
      lineWidth: 0.15,
    },
    headStyles: { fillColor: ink, textColor: 255 },
    footStyles: { fillColor: [235, 243, 250], textColor: ink },
    columnStyles: {
      0: { cellWidth: 12, halign: "right" },
      1: { cellWidth: 52 },
      2: { cellWidth: 40 },
      3: { cellWidth: 47 },
      4: { cellWidth: width - 185 },
      5: { cellWidth: 34, halign: "right" },
    },
    head: [
      [
        "No.",
        "Contractor name",
        "Identification number",
        "Job position / description",
        "Project / contract reference",
        { content: "Payment amount", styles: { halign: "right" } },
      ],
    ],
    body: report.rows.map((row, i) => [
      i + 1,
      row.name,
      row.nric,
      row.position,
      [
        row.contract,
        row.reference,
        row.payPeriodStart && row.payPeriodEnd
          ? `Pay Period ${formatPayPeriod(row)}`
          : "",
      ]
        .filter(Boolean)
        .join("\n"),
      money(row.amount),
    ]),
    foot: [
      [
        { content: `Total contractors: ${report.contractorCount}`, colSpan: 3 },
        {
          content: "Total payment amount",
          colSpan: 2,
          styles: { halign: "right" },
        },
        { content: money(report.total), styles: { halign: "right" } },
      ],
    ],
  });
  const approval = [
    "Prepared by: HR",
    `Reviewed by: ${department} PIC`,
    "Approved by: Authorised Approver",
  ];
  autoTable(doc, {
    startY: (doc as jsPDF & { lastAutoTable: Table }).lastAutoTable.finalY! + 8,
    margin,
    theme: "grid",
    pageBreak: "avoid",
    styles: {
      fontSize: 9,
      cellPadding: 3,
      lineColor: line,
      lineWidth: 0.15,
      cellWidth: width / 3,
    },
    headStyles: { fillColor: ink, textColor: 255 },
    head: [[{ content: "Review and approval", colSpan: 3 }], approval],
    body: [
      approval.map(() => "Signature: __________________________"),
      approval.map(() => "Date: ______________________________"),
    ],
  });

  const pages = doc.getNumberOfPages();
  const footerY = doc.internal.pageSize.getHeight() - 7;
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc
      .setFont("helvetica", "normal")
      .setFontSize(8)
      .setTextColor(...ink);
    doc.text("Internal Use Only", margin.left, footerY);
    doc.text(`Page ${i} of ${pages}`, right, footerY, { align: "right" });
  }
  return doc;
}
