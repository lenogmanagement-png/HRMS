import { spawn } from "node:child_process";
import { jsPDF } from "jspdf";
import type { Summary } from "../../lib/fteIcsPolicy";

export class Invalid extends Error {}
export type Details = {
  department: string;
  initiator: string;
  reviewer: string;
  approver: string;
  cents: number | null;
  suggestion: number | null;
  uploaded: boolean;
  comment?: string;
  submittedAt?: string;
  updatedAt?: string;
  extractedDepartment?: string | null;
  extractedMonth?: string | null;
  warnings?: string[];
};

// Poppler reads from stdin. Neither the source nor extracted text goes to disk.
// Only unambiguous labelled totals are suggestions. Scans require manual entry.
export async function capture(pdf: Buffer) {
  if (
    !pdf.subarray(0, 5).equals(Buffer.from("%PDF-")) ||
    !pdf.subarray(-2048).includes("%%EOF")
  )
    throw new Invalid("Select a complete PDF.");
  const text = await new Promise<string>((resolve, reject) => {
    const child = spawn("pdftotext", ["-layout", "-", "-"], {
      stdio: ["pipe", "pipe", "ignore"],
      timeout: 8000,
      killSignal: "SIGKILL",
      env: { PATH: process.env.PATH, LANG: "C.UTF-8" },
    });
    let output = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      output += chunk;
      if (output.length > 2_000_000) child.kill("SIGKILL");
    });
    child.on("error", () => reject(new Error("PDF reader unavailable")));
    child.stdin.on("error", () => {});
    child.on("close", (code) =>
      code === 0
        ? resolve(output)
        : reject(new Invalid("The PDF is unreadable, encrypted or too large.")),
    );
    child.stdin.end(pdf);
  });
  if (!text.trim())
    throw new Invalid("No readable text. Export a searchable Infotech PDF.");
  // Only retain labelled header values. Never store arbitrary lines or the extracted report.
  const departments = [
    ...text.matchAll(
      /^[ \t]*(?:department|dept)[ \t]*[:=-][ \t]*([^\r\n\f]{1,100})$/gim,
    ),
  ];
  const months = [
    ...text.matchAll(
      /^[ \t]*(?:payroll month|pay month|payroll period)[ \t]*[:=-][ \t]*([^\r\n\f]{1,30})$/gim,
    ),
  ];
  const department = departments.length === 1 ? departments[0][1].trim() : null;
  const raw = months.length === 1 ? months[0][1].trim().toLowerCase() : "";
  const match =
    /^(?:(20\d{2})[-/](0?[1-9]|1[012])|([a-z]+|0?[1-9]|1[012])[-/ ]+(20\d{2}))$/.exec(
      raw,
    );
  const names =
    "january february march april may june july august september october november december".split(
      " ",
    );
  const m =
    match &&
    (Number(match[2] || match[3]) ||
      names.findIndex((x) => x === match[3] || x.slice(0, 3) === match[3]) + 1);
  const month =
    m && match
      ? (match[1] || match[4]) + "-" + String(m).padStart(2, "0")
      : null;
  const hits = [
    ...text.matchAll(
      /total[ \t]+net[t]?[ \t]+wages[ \t:()RM]*([\d,]+\.\d{2})(?!\d)/gi,
    ),
  ];
  if (hits.length !== 1) return { department, month, cents: null };
  const amount = hits[0][1];
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)\.\d{2}$/.test(amount))
    return { department, month, cents: null };
  const cents = Number(amount.replace(/[,.]/g, ""));
  return {
    department,
    month,
    cents: Number.isSafeInteger(cents) && cents <= 999999999999 ? cents : null,
  };
}

export function payrollPdf(s: Summary, d: Details) {
  const pdf = new jsPDF({ unit: "mm", format: "a4" });
  const money = new Intl.NumberFormat("en-MY", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  pdf.setFillColor(17, 51, 68).rect(0, 0, 210, 44, "F");
  pdf
    .setTextColor(255)
    .setFontSize(10)
    .text("LENOG SDN BHD    /    CONFIDENTIAL", 16, 15);
  pdf.setFontSize(19).text("FTE & ICS Payroll Summary", 16, 32);
  pdf
    .setTextColor(40, 56, 70)
    .setFontSize(10)
    .text("Reference   " + s.id + "   /   Version " + s.version, 16, 56);
  pdf.setFontSize(11).text("Payroll Month", 16, 79).text("Department", 16, 100);
  pdf
    .setFont("helvetica", "bold")
    .setFontSize(14)
    .text(s.month, 80, 79)
    .text(d.department, 80, 100, { maxWidth: 112 });
  pdf.setFillColor(232, 244, 241).roundedRect(16, 132, 178, 30, 2, 2, "F");
  pdf.setFontSize(12).text("Total Nett Wages (RM)", 22, 150);
  pdf
    .setFontSize(18)
    .text(
      d.cents === null ? "Unconfirmed" : money.format(d.cents / 100),
      188,
      151,
      { align: "right" },
    );
  const label =
    s.status === "rejected"
      ? "REJECTED / CLOSED"
      : s.status === "approved"
        ? "APPROVED"
        : s.signed
          ? "SIGNED / BATCH DECISION PENDING"
          : s.status === "draft"
            ? "DRAFT"
            : "AWAITING APPROVAL";
  pdf.setFontSize(11).text(label, 16, 184);
  if (s.archivedAt)
    pdf.setFontSize(9).text("Archived " + s.archivedAt.toISOString(), 16, 193);
  const panels = [
    ["PREPARED BY", "Payroll Initiator", s.prepared, d.initiator],
    ["REVIEWED BY", "Department HOD", s.reviewed, d.reviewer],
    ["APPROVED BY", "CEO", s.signed, d.approver],
  ] as const;
  panels.forEach(([title, role, mark, name], i) => {
    const x = 16 + i * 59;
    pdf.setDrawColor(176, 192, 200).rect(x, 217, 59, 62);
    pdf
      .setFont("helvetica", "bold")
      .setFontSize(10)
      .text(title, x + 4, 226);
    pdf
      .setFont("helvetica", "normal")
      .setFontSize(9)
      .text(role, x + 4, 233);
    if (mark) {
      pdf.setFontSize(9).text(name, x + 4, 243, { maxWidth: 51 });
      pdf
        .setFontSize(8)
        .text("E-confirmed  /  User " + mark.userId, x + 4, 264);
      pdf.text(
        mark.at.toISOString().slice(0, 19).replace("T", " ") + " UTC",
        x + 4,
        272,
      );
    }
  });
  return Buffer.from(pdf.output("arraybuffer"));
}
