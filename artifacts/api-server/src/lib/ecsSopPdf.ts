import { jsPDF } from "jspdf";
import { autoTable } from "jspdf-autotable";
import {
  EMPLOYMENT_TYPE,
  formatRm,
  periodLabel,
  sopPhaseLabels,
  sopStatusLabels,
  type SopPhase,
  type SopStatus,
} from "@workspace/db/ecs-sop";
import logo from "../../../../attached_assets/logo_lenog_1783142058982.jpeg";

/* The one page ECS payroll summary from SOP page 3: payroll identification,
   employment details, the Infotech total, and the signatory panel at the
   bottom. No individual salaries (document rule 4). */

export interface SopSigner {
  role: "PREPARED BY" | "REVIEWED BY" | "APPROVED BY";
  title: string;
  name: string | null;
  at: Date | null;
  signature: string | null;
}

export interface SopPdfInput {
  reference: string;
  status: SopStatus;
  version: number;
  period: string;
  phase: SopPhase;
  contractCode: string;
  contractName: string;
  totalPax: number;
  totalNettSen: number;
  sourceFile: string;
  linkedFrom: string | null;
  signers: SopSigner[];
  generatedAt: Date;
}

const myt = (d: Date) =>
  `${d.toLocaleString("en-GB", {
    timeZone: "Asia/Kuala_Lumpur",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })} MYT`;

function payPeriod(period: string) {
  const [y, m] = period.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const name = new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-GB", {
    month: "short",
    timeZone: "UTC",
  });
  return `1 ${name} ${y} to ${last} ${name} ${y}`;
}

export function ecsSopPdf(input: SopPdfInput): Buffer {
  const doc = new jsPDF({ unit: "mm", format: "a4", compress: true });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 15;

  const { width, height } = doc.getImageProperties(logo);
  const logoH = 14;
  doc.addImage(logo, "JPEG", margin, 12, (width / height) * logoH, logoH);
  doc.setFont("helvetica", "bold").setFontSize(12).setTextColor(17, 24, 39);
  doc.text("LENOG SDN BHD", pageW - margin, 16, { align: "right" });
  doc.setFont("helvetica", "normal").setFontSize(9).setTextColor(75, 85, 99);
  doc.text("External Contract Staff Payroll Summary", pageW - margin, 21, { align: "right" });
  doc.text(`Reference ${input.reference} · Version ${input.version}`, pageW - margin, 26, {
    align: "right",
  });

  doc.setDrawColor(15, 118, 110).setLineWidth(0.6);
  doc.line(margin, 31, pageW - margin, 31);

  doc.setFont("helvetica", "bold").setFontSize(14).setTextColor(17, 24, 39);
  doc.text("LENOG SDN BHD | EXTERNAL CONTRACT STAFF PAYROLL SUMMARY", margin, 41);

  const approved = input.status === "approved";
  doc.setFontSize(10);
  if (approved) doc.setTextColor(4, 120, 87);
  else doc.setTextColor(180, 83, 9);
  doc.text(
    approved
      ? "APPROVED · signed, locked and archived"
      : `${sopStatusLabels[input.status].toUpperCase()} · not approved, not for costing`,
    margin,
    48,
  );

  const rows: [string, string][] = [
    ["Payroll Month", periodLabel(input.period)],
    ["Pay Period", payPeriod(input.period)],
    ["Payroll Phase", sopPhaseLabels[input.phase]],
    ["Contract Code / Number", input.contractCode],
    ["Contract", input.contractName],
    ["Type of Employment", EMPLOYMENT_TYPE],
    ["Total Pax", String(input.totalPax)],
    ["Total Nett Wages (RM)", formatRm(input.totalNettSen)],
    ["Source File", input.sourceFile],
  ];
  if (input.linkedFrom) rows.push(["Resubmission of", input.linkedFrom]);
  autoTable(doc, {
    startY: 54,
    margin: { left: margin, right: margin },
    theme: "grid",
    body: rows,
    styles: { fontSize: 10, cellPadding: 3, textColor: [17, 24, 39], lineColor: [209, 213, 219] },
    columnStyles: {
      0: { cellWidth: 62, fontStyle: "bold", fillColor: [240, 253, 250] },
      1: { cellWidth: "auto" },
    },
  });

  doc.setFont("helvetica", "normal").setFontSize(8.5).setTextColor(75, 85, 99);
  const notes = [
    "Total Nett Wages is taken from the Infotech payroll summary attached as the source file; this workflow does not recalculate payroll.",
    "Individual employee salary details are not shown on this summary.",
    "Only an APPROVED summary is eligible for costing. Pending, returned and rejected summaries are excluded.",
  ];
  let y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;
  for (const n of notes) {
    const lines = doc.splitTextToSize(`• ${n}`, pageW - margin * 2);
    doc.text(lines, margin, y);
    y += lines.length * 4.2;
  }

  // Signatory panel at the bottom of the page.
  const panelTop = pageH - 78;
  const gap = 5;
  const boxW = (pageW - margin * 2 - gap * 2) / 3;
  const boxH = 56;
  input.signers.forEach((s, i) => {
    const x = margin + i * (boxW + gap);
    doc.setDrawColor(156, 163, 175).setLineWidth(0.3);
    doc.rect(x, panelTop, boxW, boxH);
    doc.setFillColor(15, 118, 110);
    doc.rect(x, panelTop, boxW, 8, "F");
    doc.setFont("helvetica", "bold").setFontSize(9).setTextColor(255, 255, 255);
    doc.text(s.role, x + boxW / 2, panelTop + 5.5, { align: "center" });
    doc.setFont("helvetica", "normal").setFontSize(7.5).setTextColor(107, 114, 128);
    doc.text(s.title, x + boxW / 2, panelTop + 12.5, { align: "center" });
    const sigTop = panelTop + 15;
    if (s.at && s.signature) {
      try {
        const type = s.signature.startsWith("data:image/png") ? "PNG" : "JPEG";
        const p = doc.getImageProperties(s.signature);
        const maxW = boxW - 10;
        const maxH = 18;
        const scale = Math.min(maxW / p.width, maxH / p.height);
        const w = p.width * scale;
        const h = p.height * scale;
        doc.addImage(s.signature, type, x + (boxW - w) / 2, sigTop + (maxH - h) / 2, w, h);
      } catch {
        // A signature jsPDF cannot read falls back to the e-sign line below.
      }
    }
    doc.setDrawColor(209, 213, 219);
    doc.line(x + 5, sigTop + 20, x + boxW - 5, sigTop + 20);
    doc.setTextColor(17, 24, 39).setFontSize(9);
    if (s.at) {
      doc.setFont("helvetica", "bold");
      doc.text(doc.splitTextToSize(s.name ?? "", boxW - 8), x + boxW / 2, sigTop + 25, {
        align: "center",
      });
      doc.setFont("helvetica", "normal").setFontSize(7.5).setTextColor(75, 85, 99);
      if (!s.signature)
        doc.text("Confirmed electronically in HRMS", x + boxW / 2, sigTop + 33, { align: "center" });
      doc.text(myt(s.at), x + boxW / 2, sigTop + 37, { align: "center" });
    } else {
      doc.setFont("helvetica", "italic").setFontSize(8).setTextColor(156, 163, 175);
      doc.text(s.name ? `Pending: ${s.name}` : "Pending", x + boxW / 2, sigTop + 27, {
        align: "center",
      });
    }
  });

  doc.setFont("helvetica", "normal").setFontSize(7.5).setTextColor(107, 114, 128);
  doc.text(
    `Internal use · Lenog HRMS · ECS Payroll Review & Approval · generated ${myt(input.generatedAt)}`,
    pageW / 2,
    pageH - 10,
    { align: "center" },
  );
  return Buffer.from(doc.output("arraybuffer"));
}
