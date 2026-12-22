import { GState, jsPDF } from "jspdf";
import { autoTable, type RowInput } from "jspdf-autotable";
import {
  FTE_COMPANIES,
  FTE_FIGURE_KEYS,
  fteDepartmentName,
  fteFigureLabels,
  fteLinesOf,
  formatFteRm,
  ftePeriodLabel,
  type FteCompany,
  type FteFigureSet,
  type FteLine,
  type FteRoundRow,
  type FteSummary,
} from "@workspace/db/fte-ics";
import logo from "../../../../attached_assets/logo_lenog_1783142058982.jpeg";

/* FTE & ICS payroll reports, A4 landscape.
   Page 1 is the summary sheet: each department's total and the grand total,
   and the signatures. The pages after it list every employee line with every
   column of the Infotech report, by department.
   kind "company": what the CEO signs. kind "department": what a reviewer signs. */

export interface FteSigner {
  heading: string;
  title: string;
  name: string | null;
  /** Their position (job title), printed under the name. */
  position?: string | null;
  at: Date | null;
  signature: string | null;
  /** The company chop, stamped once this box is signed. */
  chop?: string | null;
}

export interface FtePdfInput {
  kind: "company" | "department";
  reference: string;
  company: FteCompany;
  period: string;
  /** Company report number, or the department version. */
  number: number;
  approved: boolean;
  rows: FteRoundRow[];
  totals: FteSummary;
  signers: FteSigner[];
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

const rm = formatFteRm;
const empStatutory = (f: FteFigureSet) =>
  f.empEpf + f.empSocso + f.empEis + f.empPcb + f.cp38 + f.zakat + f.skbbk;
const emplyrStatutory = (f: FteFigureSet) => f.emplyrEpf + f.emplyrSocso + f.emplyrEis + f.emplyrPcb;

const summaryCells = (s: FteSummary) => [
  String(s.pax),
  rm(s.figures.totSal),
  rm(s.figures.additions),
  rm(s.figures.deductions),
  rm(empStatutory(s.figures)),
  rm(s.figures.nett),
  rm(emplyrStatutory(s.figures)),
  rm(s.figures.hrdf),
  rm(s.figures.totalCost),
  rm(s.costWithHrdf),
];

const teal: [number, number, number] = [15, 118, 110];
const mint: [number, number, number] = [240, 253, 250];
const grey: [number, number, number] = [107, 114, 128];

function header(doc: jsPDF, input: FtePdfInput, subtitle: string) {
  const pageW = doc.internal.pageSize.getWidth();
  const margin = 12;
  const company = FTE_COMPANIES[input.company].toUpperCase();
  const { width, height } = doc.getImageProperties(logo);
  const logoH = 12;
  doc.addImage(logo, "JPEG", margin, 9, (width / height) * logoH, logoH);
  doc.setFont("helvetica", "bold").setFontSize(12).setTextColor(17, 24, 39);
  doc.text(company, pageW - margin, 13, { align: "right" });
  doc.setFont("helvetica", "normal").setFontSize(9).setTextColor(75, 85, 99);
  doc.text(subtitle, pageW - margin, 18, { align: "right" });
  doc.text(
    `Reference ${input.reference} · ${input.kind === "company" ? "Report" : "Version"} ${input.number}`,
    pageW - margin,
    23,
    { align: "right" },
  );
  doc.setDrawColor(...teal).setLineWidth(0.6);
  doc.line(margin, 26, pageW - margin, 26);
}

export function fteIcsPdf(input: FtePdfInput): Buffer {
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "landscape", compress: true });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 12;
  const company = FTE_COMPANIES[input.company].toUpperCase();
  const deptOnly = input.kind === "department";
  const subtitle = deptOnly
    ? `FTE & ICS Payroll · ${fteDepartmentName(input.rows[0]?.department ?? "")}`
    : "FTE & ICS Payroll Report";

  header(doc, input, subtitle);
  doc.setFont("helvetica", "bold").setFontSize(12.5).setTextColor(17, 24, 39);
  doc.text(
    `${company} | ${deptOnly ? fteDepartmentName(input.rows[0]?.department ?? "").toUpperCase() : "FTE & ICS PAYROLL REPORT"} | ${ftePeriodLabel(input.period).toUpperCase()}`,
    margin,
    34,
  );
  doc.setFontSize(9.5);
  if (input.approved) doc.setTextColor(4, 120, 87);
  else doc.setTextColor(180, 83, 9);
  doc.text(
    deptOnly
      ? input.approved
        ? "REVIEWED · signed by the department reviewer"
        : "AWAITING REVIEW · not reviewed"
      : input.approved
        ? "APPROVED · signed by the CEO, locked and archived"
        : "AWAITING CEO APPROVAL · not approved, not for payment",
    margin,
    40,
  );

  // Summary sheet.
  const body: RowInput[] = [];
  for (const r of input.rows) {
    const name = fteDepartmentName(r.department);
    if (!r.parts.applicable) {
      body.push([
        { content: name, styles: { fontStyle: "bold" } },
        {
          content: `Not applicable this month: ${r.parts.reason}`,
          colSpan: 11,
          styles: { fontStyle: "italic", textColor: grey },
        },
      ]);
      continue;
    }
    const reviewed =
      r.reviewerName && r.reviewedAt
        ? `${r.reviewerName}\n${myt(new Date(r.reviewedAt))}`
        : r.reviewerName
          ? `Pending: ${r.reviewerName}`
          : "";
    body.push([{ content: name, styles: { fontStyle: "bold" } }, ...summaryCells(r.totals), reviewed]);
  }
  const t = input.totals;
  autoTable(doc, {
    startY: 44,
    margin: { left: margin, right: margin },
    theme: "grid",
    head: [
      [
        "Department",
        "Pax",
        "Tot Sal",
        "Additions",
        "Deductions",
        "Employee EPF, SOCSO, EIS, PCB, CP38, Zakat, SKBBK",
        "Nett Wages",
        "Employer EPF, SOCSO, EIS, PCB",
        "HRDF",
        "Total Cost",
        "Total Cost + HRDF",
        "Reviewed by",
      ],
    ],
    body,
    foot: deptOnly ? undefined : [["GRAND TOTAL", ...summaryCells(t), ""]],
    styles: { fontSize: 7.5, cellPadding: 1.6, textColor: [17, 24, 39], lineColor: [209, 213, 219], valign: "middle" },
    headStyles: { fillColor: teal, textColor: 255, halign: "center", fontSize: 6.8 },
    footStyles: { fillColor: mint, textColor: [17, 24, 39], fontStyle: "bold" },
    columnStyles: {
      0: { cellWidth: 46 },
      1: { halign: "right", cellWidth: 11 },
      ...Object.fromEntries(Array.from({ length: 9 }, (_, i) => [i + 2, { halign: "right" as const }])),
      11: { cellWidth: 36, fontSize: 6.8 },
    },
    didParseCell: (data) => {
      if (data.section === "foot" && data.column.index > 0 && data.column.index < 11) data.cell.styles.halign = "right";
    },
  });

  let y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 5;
  doc.setFont("helvetica", "bold").setFontSize(9).setTextColor(17, 24, 39);
  doc.text(
    deptOnly
      ? `Department Nett Wages RM ${rm(t.figures.nett)} (${t.pax} pax)   ·   Total Cost + HRDF RM ${rm(t.costWithHrdf)}`
      : `Grand total Nett Wages RM ${rm(t.figures.nett)} (${t.pax} pax)   ·   Total Cost + HRDF RM ${rm(t.costWithHrdf)}`,
    margin,
    y,
  );
  y += 4.5;
  doc.setFont("helvetica", "normal").setFontSize(7).setTextColor(75, 85, 99);
  doc.text(
    "Figures are read from the Infotech Monthly PayRoll Summary (Format 2) Excel kept in HRMS. Every employee line follows on the next pages. This report does not recalculate payroll.",
    margin,
    y,
  );

  // HR's remarks (free text, e.g. prorated salaries) under the summary, in red as on
  // the paper report. The company report lists each department's remark under its name.
  const remarks = input.rows
    .filter((r) => r.parts.applicable && r.parts.remark?.trim())
    .map((r) => ({ title: deptOnly ? null : fteDepartmentName(r.department), text: (r.parts as { remark?: string }).remark!.trim() }));
  if (remarks.length) {
    const red: [number, number, number] = [192, 0, 0];
    const width = pageW - margin * 2;
    const lineH = 3.6;
    const room = (need: number) => {
      if (y + need > pageH - 14) {
        doc.addPage();
        header(doc, input, subtitle);
        y = 34;
      }
    };
    y += 6;
    room(lineH * 2);
    doc.setFont("helvetica", "bold").setFontSize(8.5).setTextColor(...red);
    doc.text("*REMARK:", margin, y);
    for (const r of remarks) {
      if (r.title) {
        y += lineH + 0.6;
        room(lineH);
        doc.setFont("helvetica", "bold").setFontSize(8).setTextColor(...red);
        doc.text(r.title, margin + 3, y);
      }
      doc.setFont("helvetica", "normal").setFontSize(8).setTextColor(...red);
      for (const para of r.text.split("\n")) {
        const lines: string[] = para.trim() ? doc.splitTextToSize(para, width - 6) : [""];
        for (const line of lines) {
          y += lineH;
          room(lineH);
          doc.text(line, margin + 3, y);
        }
      }
    }
  }

  // Signatures at the bottom of the summary sheet.
  const signers = input.signers;
  const gap = 4;
  const boxW = Math.min(52, (pageW - margin * 2 - gap * (signers.length - 1)) / Math.max(1, signers.length));
  const boxH = 41;
  let panelTop = pageH - 14 - boxH;
  if (y + 4 > panelTop) {
    doc.addPage();
    header(doc, input, subtitle);
    panelTop = 34;
  }
  const startX = pageW - margin - signers.length * boxW - (signers.length - 1) * gap;
  signers.forEach((s, i) => {
    const x = startX + i * (boxW + gap);
    doc.setDrawColor(156, 163, 175).setLineWidth(0.3);
    doc.rect(x, panelTop, boxW, boxH);
    doc.setFillColor(...teal);
    doc.rect(x, panelTop, boxW, 7, "F");
    doc.setFont("helvetica", "bold").setFontSize(7.5).setTextColor(255, 255, 255);
    doc.text(s.heading, x + boxW / 2, panelTop + 4.8, { align: "center" });
    doc.setFont("helvetica", "normal").setFontSize(6.5).setTextColor(...grey);
    doc.text(doc.splitTextToSize(s.title, boxW - 4)[0] ?? "", x + boxW / 2, panelTop + 10.5, { align: "center" });
    const sigTop = panelTop + 12;
    // A signed box with a chop: the signature sits in the middle and the chop is
    // stamped over it, a little to the right, as on paper. The chop goes on top,
    // slightly see through, so a signature saved with a white background never
    // hides it. Both stay above the line so the name stays clear.
    let chop: { w: number; h: number } | null = null;
    if (s.at && s.chop) {
      try {
        const p = doc.getImageProperties(s.chop);
        const scale = Math.min(20 / p.width, 13.5 / p.height);
        chop = { w: p.width * scale, h: p.height * scale };
      } catch {
        chop = null;
      }
    }
    if (s.at && s.signature) {
      try {
        const type = s.signature.startsWith("data:image/png") ? "PNG" : "JPEG";
        const p = doc.getImageProperties(s.signature);
        const areaW = boxW - 8;
        const maxH = 11;
        const scale = Math.min(areaW / p.width, maxH / p.height);
        const w = p.width * scale;
        const h = p.height * scale;
        doc.addImage(s.signature, type, x + 4 + (areaW - w) / 2, sigTop + (maxH - h) / 2, w, h);
      } catch {
        // A signature jsPDF cannot read falls back to the e-sign line below.
      }
    }
    if (chop && s.chop) {
      try {
        const cx = x + boxW / 2 + Math.min(7, boxW / 2 - chop.w / 2 - 2);
        doc.saveGraphicsState();
        doc.setGState(new GState({ opacity: 0.85 }));
        doc.addImage(s.chop, "PNG", cx - chop.w / 2, sigTop - 1 + (13.5 - chop.h) / 2, chop.w, chop.h);
        doc.restoreGraphicsState();
      } catch {
        // A chop jsPDF cannot read is left out; the box still shows who signed.
      }
    }
    doc.setDrawColor(209, 213, 219);
    doc.line(x + 3, sigTop + 13, x + boxW - 3, sigTop + 13);
    // Name, then position under it, then the e-sign note and the time.
    const position = s.position?.trim() ?? "";
    let lineY = sigTop + 17;
    if (s.at) {
      doc.setFont("helvetica", "bold").setFontSize(7.5).setTextColor(17, 24, 39);
      doc.text(doc.splitTextToSize(s.name ?? "", boxW - 4)[0] ?? "", x + boxW / 2, lineY, { align: "center" });
      doc.setFont("helvetica", "normal").setFontSize(6.5).setTextColor(75, 85, 99);
      if (position) {
        lineY += 3.4;
        doc.text(doc.splitTextToSize(position, boxW - 4)[0] ?? "", x + boxW / 2, lineY, { align: "center" });
      }
      if (!s.signature) {
        lineY += 3.4;
        doc.text("Confirmed electronically in HRMS", x + boxW / 2, lineY, { align: "center" });
      }
      doc.text(myt(s.at), x + boxW / 2, lineY + 3.6, { align: "center" });
    } else {
      doc.setFont("helvetica", "italic").setFontSize(7).setTextColor(156, 163, 175);
      doc.text(doc.splitTextToSize(s.name ? `Pending: ${s.name}` : "Pending", boxW - 4)[0] ?? "", x + boxW / 2, sigTop + 19, {
        align: "center",
      });
      if (position) {
        doc.setFont("helvetica", "normal").setFontSize(6.5);
        doc.text(doc.splitTextToSize(position, boxW - 4)[0] ?? "", x + boxW / 2, sigTop + 22.4, { align: "center" });
      }
    }
  });

  // Every employee line.
  const lineCells = (l: FteLine) => [
    l.no == null ? "" : String(l.no),
    l.code,
    l.name,
    ...FTE_FIGURE_KEYS.map((k) => rm(l.figures[k])),
    rm(l.figures.totalCost + l.figures.hrdf),
  ];
  const sumCells = (label: string, s: FteSummary) => [
    { content: label, colSpan: 3, styles: { fontStyle: "bold" as const } },
    ...FTE_FIGURE_KEYS.map((k) => ({ content: rm(s.figures[k]), styles: { fontStyle: "bold" as const } })),
    { content: rm(s.costWithHrdf), styles: { fontStyle: "bold" as const } },
  ];
  const detailHead = [["No", "Code", "Emp. Name", ...FTE_FIGURE_KEYS.map((k) => fteFigureLabels[k]), "Total Cost + HRDF"]];
  for (const r of input.rows) {
    if (!r.parts.applicable) continue;
    doc.addPage();
    header(doc, input, subtitle);
    doc.setFont("helvetica", "bold").setFontSize(11).setTextColor(17, 24, 39);
    doc.text(`${fteDepartmentName(r.department)} · every employee line`, margin, 33);
    const details: RowInput[] = [];
    for (const l of fteLinesOf(r.parts)) {
      details.push(lineCells(l));
      const items = [
        l.additionItems.length > 1 || l.additionItems.some((x) => x.label !== "(no description)")
          ? `Additions: ${l.additionItems.map((x) => `${x.label} ${rm(x.sen)}`).join("; ")}`
          : "",
        l.deductionItems.length > 1 || l.deductionItems.some((x) => x.label !== "(no description)")
          ? `Deductions: ${l.deductionItems.map((x) => `${x.label} ${rm(x.sen)}`).join("; ")}`
          : "",
      ].filter(Boolean);
      if (items.length)
        details.push([
          "",
          { content: items.join("   ·   "), colSpan: 20, styles: { fontStyle: "italic", textColor: grey } },
        ]);
    }
    details.push(sumCells("DEPARTMENT TOTAL", r.totals));
    autoTable(doc, {
      startY: 36,
      margin: { left: 6, right: 6, top: 30 },
      theme: "grid",
      head: detailHead,
      body: details,
      styles: { fontSize: 5.6, cellPadding: 0.8, textColor: [17, 24, 39], lineColor: [209, 213, 219], valign: "middle" },
      headStyles: { fillColor: teal, textColor: 255, halign: "center", fontSize: 5.4 },
      columnStyles: {
        0: { cellWidth: 6 },
        1: { cellWidth: 14 },
        2: { cellWidth: 30 },
        ...Object.fromEntries(Array.from({ length: 18 }, (_, i) => [i + 3, { halign: "right" as const }])),
      },
      didDrawPage: () => {
        doc.setFont("helvetica", "normal").setFontSize(7).setTextColor(...grey);
      },
    });
  }

  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setFont("helvetica", "normal").setFontSize(7).setTextColor(...grey);
    doc.text(
      `Confidential · Lenog HRMS · FTE & ICS Payroll · ${input.reference} · generated ${myt(input.generatedAt)} · page ${p} of ${pages}`,
      pageW / 2,
      pageH - 5,
      { align: "center" },
    );
  }
  return Buffer.from(doc.output("arraybuffer"));
}
