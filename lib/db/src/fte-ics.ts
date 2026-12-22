/* FTE & ICS payroll review and approval. Shared by the API and the web app.

   Flow (Jason, 18 Dec 2026):
   1. HR opens one cycle per company (LSB, LPS) and month. Each cycle has the
      five payroll departments below.
   2. For each department HR uploads one Infotech Monthly PayRoll Summary
      (Format 2) Excel covering its FTE and ICS staff, or marks the department
      Not applicable with a reason. Every line and column is kept.
   3. HR sends the department to its one reviewer, who signs the review or
      returns it to HR with a reason.
   4. When every department is reviewed (or not applicable), the reviews merge
      into one company report for the CEO: a summary sheet with each
      department's total and the grand total, then every employee line.
   5. The CEO signs it once, or rejects it with a reason and names the
      departments at fault. Only those go back to HR; the rest keep their
      sign off, and a new company report is built once they are reviewed again.
   LSB and LPS move independently. After approval every employee line is
   listed in the Approved payroll table. */

export const FTE_COMPANIES = {
  LSB: "Lenog Sdn Bhd",
  LPS: "Lenog Plant Services",
} as const;
export type FteCompany = keyof typeof FTE_COMPANIES;
export const FTE_COMPANY_KEYS = Object.keys(FTE_COMPANIES) as FteCompany[];

export const FTE_DEPARTMENTS = [
  { key: "operation", name: "Operation Department" },
  { key: "hr", name: "Human Resource Department" },
  { key: "finance", name: "Finance Department" },
  { key: "project", name: "Project Department" },
  { key: "smt", name: "Sales, Marketing & Tendering Department" },
] as const;
export type FteDepartment = (typeof FTE_DEPARTMENTS)[number]["key"];
export const FTE_DEPARTMENT_KEYS = FTE_DEPARTMENTS.map((d) => d.key) as FteDepartment[];
export const fteDepartmentName = (key: string) =>
  FTE_DEPARTMENTS.find((d) => d.key === key)?.name ?? key;
export const isFteDepartment = (v: unknown): v is FteDepartment =>
  typeof v === "string" && (FTE_DEPARTMENT_KEYS as string[]).includes(v);


/* ─── The Infotech Excel: Monthly PayRoll Summary (Format 2) (By Individual) ─── */

/** The money columns, in the order the report prints them. Sen. */
export const FTE_FIGURE_KEYS = [
  "totSal",
  "additions",
  "deductions",
  "empEpf",
  "empSocso",
  "empEis",
  "empPcb",
  "cp38",
  "zakat",
  "nett",
  "emplyrEpf",
  "emplyrSocso",
  "emplyrEis",
  "emplyrPcb",
  "skbbk",
  "hrdf",
  "totalCost",
] as const;
export type FteFigureKey = (typeof FTE_FIGURE_KEYS)[number];
export type FteFigureSet = Record<FteFigureKey, number>;

export const fteFigureLabels: Record<FteFigureKey, string> = {
  totSal: "Tot Sal",
  additions: "Additions",
  deductions: "Deductions",
  empEpf: "Emp EPF",
  empSocso: "Emp SOCSO",
  empEis: "Emp EIS",
  empPcb: "Emp PCB",
  cp38: "CP38",
  zakat: "Zakat",
  nett: "Nett Wages",
  emplyrEpf: "Emplyr EPF",
  emplyrSocso: "Emplyr SOCSO",
  emplyrEis: "Emplyr EIS",
  emplyrPcb: "Emplyr PCB",
  skbbk: "SKBBK",
  hrdf: "HRDF",
  totalCost: "Total Cost",
};

/** Header text in the file (letters and digits only, lower case) for each column. */
const headerOf: Record<FteFigureKey | "no" | "code" | "name" | "additionItem" | "deductionItem", (h: string) => boolean> = {
  no: (h) => h === "no",
  code: (h) => h === "code" || h === "empcode",
  name: (h) => h === "empname" || h === "name",
  totSal: (h) => h === "totsal",
  additionItem: (h) => h === "additions" || h === "addition",
  additions: () => false, // the Amount right of Additions
  deductionItem: (h) => h === "deductions" || h === "deduction",
  deductions: () => false, // the Amount right of Deductions
  empEpf: (h) => h === "empepf",
  empSocso: (h) => h === "empsocso",
  empEis: (h) => h === "empeis",
  empPcb: (h) => h === "emppcb",
  cp38: (h) => h.startsWith("cp38"),
  zakat: (h) => h === "zakat",
  nett: (h) => h.startsWith("nett"),
  emplyrEpf: (h) => h === "emplyrepf" || h === "employerepf",
  emplyrSocso: (h) => h === "emplyrsocso" || h === "employersocso",
  emplyrEis: (h) => h === "emplyreis" || h === "employereis",
  emplyrPcb: (h) => h === "emplyrpcb" || h === "employerpcb",
  skbbk: (h) => h === "skbbk",
  hrdf: (h) => h === "hrdf",
  totalCost: (h) => h === "totalcost",
};

export interface FteItem {
  label: string;
  sen: number;
}

/** One employee as the file lists them. */
export interface FteLine {
  /** Row in the sheet, 1 based. */
  row: number;
  no: number | null;
  code: string;
  name: string;
  figures: FteFigureSet;
  additionItems: FteItem[];
  deductionItems: FteItem[];
}

export interface FteImportProblem {
  level: "error" | "warning";
  message: string;
}

/** Everything read from one Infotech Excel file. */
export interface FteImport {
  fileId: number;
  fileName: string;
  title: string;
  /** Company name printed at the top. */
  company: string | null;
  /** YYYY-MM from "MONTH [December- 2026]". */
  period: string | null;
  /** YYYY-MM-DD printed beside "Date:". */
  reportDate: string | null;
  lines: FteLine[];
  /** The sum of the lines. */
  totals: FteFigureSet;
  /** The file's own Total row. */
  fileTotals: FteFigureSet | null;
  /** "Total Cost + HRDF Amount" printed at the end, in sen. */
  totalCostWithHrdf: number | null;
  problems: FteImportProblem[];
}

export function emptyFteFigures(): FteFigureSet {
  return Object.fromEntries(FTE_FIGURE_KEYS.map((k) => [k, 0])) as FteFigureSet;
}
export function sumFteFigures(list: FteFigureSet[]): FteFigureSet {
  const out = emptyFteFigures();
  for (const f of list) for (const k of FTE_FIGURE_KEYS) out[k] += f[k] ?? 0;
  return out;
}

const norm = (v: unknown) =>
  String(v ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
const text = (v: unknown) => (v == null ? "" : String(v).trim());

/** A money cell to sen; NaN when it is not a number. */
export function fteCellSen(v: unknown): number {
  if (v == null) return 0;
  if (typeof v === "number") return Number.isFinite(v) ? Math.round(v * 100) : NaN;
  const s = String(v).trim();
  if (s === "" || s === "-") return 0;
  const negative = /^\(.*\)$/.test(s) || /^-/.test(s);
  const n = Number(s.replace(/[(),\s-]|RM/gi, ""));
  if (!Number.isFinite(n)) return NaN;
  return Math.round((negative ? -Math.abs(n) : n) * 100);
}

const monthNames = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Nett Wages as the sample works out: pay less every employee deduction. */
export const fteNettOf = (f: FteFigureSet) =>
  f.totSal + f.additions - f.deductions - f.empEpf - f.empSocso - f.empEis - f.empPcb - f.cp38 - f.zakat - f.skbbk;
/** Total Cost as the sample works out: pay plus the employer EPF, SOCSO, EIS and PCB. */
export const fteCostOf = (f: FteFigureSet) =>
  f.totSal + f.additions - f.deductions + f.emplyrEpf + f.emplyrSocso + f.emplyrEis + f.emplyrPcb;

const near = (a: number, b: number) => Math.abs(a - b) <= 1;
const rm = (sen: number) => formatFteRm(sen);

/**
 * Reads the sheet as rows of cells (SheetJS sheet_to_json with header: 1 and
 * blank rows kept). Never throws: what it cannot read becomes a problem.
 */
export function parseFteExcel(
  cells: unknown[][],
  file: { fileId: number; fileName: string },
): FteImport {
  const problems: FteImportProblem[] = [];
  const out: FteImport = {
    ...file,
    title: "",
    company: null,
    period: null,
    reportDate: null,
    lines: [],
    totals: emptyFteFigures(),
    fileTotals: null,
    totalCostWithHrdf: null,
    problems,
  };
  const rows = cells.map((r) => (Array.isArray(r) ? r : []));
  const headerAt = rows.findIndex((r) => {
    const h = r.map(norm);
    return h.includes("code") && (h.includes("empname") || h.includes("name")) && h.some((x) => x.startsWith("nett"));
  });
  for (const r of rows.slice(0, headerAt < 0 ? 15 : headerAt)) {
    const line = r.map(text).filter(Boolean).join(" ");
    if (!line) continue;
    if (!out.company && !/payroll|date\s*:/i.test(line)) out.company = line;
    if (/payroll/i.test(line) && !out.title) out.title = line.replace(/'+$/, "");
    const month = /MONTH\s*\[\s*([A-Za-z]+)\s*[-/]?\s*(\d{4})\s*\]/i.exec(line);
    if (month && !out.period) {
      const m = monthNames.indexOf(month[1].slice(0, 3).toLowerCase());
      if (m >= 0) out.period = `${month[2]}-${String(m + 1).padStart(2, "0")}`;
    }
    const date = /\bDate\s*:\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/i.exec(line);
    if (date && !out.reportDate)
      out.reportDate = `${date[3]}-${date[2].padStart(2, "0")}-${date[1].padStart(2, "0")}`;
  }
  if (headerAt < 0) {
    problems.push({
      level: "error",
      message:
        "This is not the Infotech Monthly PayRoll Summary (Format 2) report: no header row with Code, Emp. Name and Nett Wages.",
    });
    return out;
  }
  if (!/format\s*2/i.test(out.title))
    problems.push({
      level: "warning",
      message: "The title does not say Monthly PayRoll Summary (Format 2). Check this is the usual report.",
    });
  if (!out.period)
    problems.push({ level: "error", message: "The payroll month could not be read from the report title." });

  const header = rows[headerAt].map(norm);
  const col = {} as Record<keyof typeof headerOf, number>;
  for (const key of Object.keys(headerOf) as (keyof typeof headerOf)[]) col[key] = header.findIndex(headerOf[key]);
  // Each Amount column sits right of its Additions or Deductions column.
  col.additions = col.additionItem >= 0 && header[col.additionItem + 1] === "amount" ? col.additionItem + 1 : -1;
  col.deductions = col.deductionItem >= 0 && header[col.deductionItem + 1] === "amount" ? col.deductionItem + 1 : -1;
  const missing = (Object.keys(headerOf) as (keyof typeof headerOf)[]).filter((k) => k !== "no" && col[k] < 0);
  if (missing.length) {
    problems.push({
      level: "error",
      message: `These columns were not found in the header row: ${missing
        .map((k) => (k in fteFigureLabels ? fteFigureLabels[k as FteFigureKey] : k === "additionItem" ? "Additions" : k === "deductionItem" ? "Deductions" : k))
        .join(", ")}.`,
    });
    return out;
  }

  const figuresOf = (r: unknown[], rowNo: number, where: string) => {
    const f = emptyFteFigures();
    for (const k of FTE_FIGURE_KEYS) {
      const sen = fteCellSen(r[col[k]]);
      if (Number.isNaN(sen)) {
        problems.push({ level: "error", message: `${where}: ${fteFigureLabels[k]} on row ${rowNo} is not a number.` });
      } else f[k] = sen;
    }
    return f;
  };
  const item = (r: unknown[], at: number, rowNo: number): FteItem | null => {
    const label = text(r[at]);
    const sen = fteCellSen(r[at + 1]);
    if (Number.isNaN(sen)) {
      problems.push({ level: "error", message: `Row ${rowNo}: the amount beside "${label}" is not a number.` });
      return null;
    }
    return label || sen ? { label: label || "(no description)", sen } : null;
  };

  let current: FteLine | null = null;
  const codes = new Set<string>();
  for (let i = headerAt + 1; i < rows.length; i++) {
    const r = rows[i];
    const rowNo = i + 1;
    const joined = r.map(text).filter(Boolean).join(" ");
    if (!joined) continue;
    if (/total\s*cost\s*\+\s*hrdf/i.test(joined)) {
      const amounts = r.filter((c) => typeof c === "number" || (typeof c === "string" && /^[\d,.()-]+$/.test(c.trim())));
      const sen = amounts.length ? fteCellSen(amounts[amounts.length - 1]) : NaN;
      if (Number.isNaN(sen))
        problems.push({ level: "error", message: `Row ${rowNo}: Total Cost + HRDF Amount is not a number.` });
      else out.totalCostWithHrdf = sen;
      continue;
    }
    if (/company\s*name\s*:/i.test(joined)) {
      const name = joined.replace(/.*company\s*name\s*:\s*/i, "").trim();
      if (name) out.company = name;
      continue;
    }
    if (/sub\s*total\s*:?/i.test(joined)) continue; // per employee: checked below from the items
    if (/^\s*(grand\s*)?total\s*:?/i.test(text(r[col.code]) + text(r[col.name]) + text(r[col.no]))) {
      if (out.fileTotals) problems.push({ level: "warning", message: `Row ${rowNo}: a second Total row was ignored.` });
      else out.fileTotals = figuresOf(r, rowNo, "Total");
      current = null;
      continue;
    }
    const code = text(r[col.code]);
    const name = text(r[col.name]);
    if (code || name) {
      if (!code || !name) {
        problems.push({ level: "error", message: `Row ${rowNo} has ${code ? "a code but no name" : "a name but no code"}.` });
        current = null;
        continue;
      }
      const key = code.toUpperCase();
      if (codes.has(key)) problems.push({ level: "error", message: `${code} appears twice (row ${rowNo}).` });
      codes.add(key);
      const no = typeof r[col.no] === "number" ? (r[col.no] as number) : Number(text(r[col.no])) || null;
      current = {
        row: rowNo,
        no,
        code: key,
        name,
        figures: figuresOf(r, rowNo, `${code} ${name}`),
        additionItems: [],
        deductionItems: [],
      };
      const add = item(r, col.additionItem, rowNo);
      const ded = item(r, col.deductionItem, rowNo);
      if (add) current.additionItems.push(add);
      if (ded) current.deductionItems.push(ded);
      out.lines.push(current);
      continue;
    }
    // A continuation row: more Additions or Deductions for the employee above.
    if (current) {
      const add = item(r, col.additionItem, rowNo);
      const ded = item(r, col.deductionItem, rowNo);
      if (add) current.additionItems.push(add);
      if (ded) current.deductionItems.push(ded);
      if (add || ded) continue;
    }
    problems.push({ level: "warning", message: `Row ${rowNo} was not recognised and was skipped: "${joined.slice(0, 80)}".` });
  }

  // With items on continuation rows, the employee row's Amount is the first
  // item only; the employee's Additions and Deductions are the items' sum.
  for (const l of out.lines) {
    if (l.additionItems.length > 1) l.figures.additions = l.additionItems.reduce((a, x) => a + x.sen, 0);
    if (l.deductionItems.length > 1) l.figures.deductions = l.deductionItems.reduce((a, x) => a + x.sen, 0);
  }
  out.totals = sumFteFigures(out.lines.map((l) => l.figures));
  validateFteImport(out);
  return out;
}

function validateFteImport(out: FteImport) {
  const { problems } = out;
  if (!out.lines.length) problems.push({ level: "error", message: "No employees were found in the file." });
  for (const l of out.lines) {
    const at = `${l.code} ${l.name} (row ${l.row})`;
    if (!near(fteNettOf(l.figures), l.figures.nett))
      problems.push({
        level: "warning",
        message: `${at}: Nett Wages ${rm(l.figures.nett)} is not Tot Sal plus Additions less Deductions and the employee's EPF, SOCSO, EIS, PCB, CP38, Zakat and SKBBK (${rm(fteNettOf(l.figures))}).`,
      });
    if (!near(fteCostOf(l.figures), l.figures.totalCost))
      problems.push({
        level: "warning",
        message: `${at}: Total Cost ${rm(l.figures.totalCost)} is not Tot Sal plus Additions less Deductions and the employer's EPF, SOCSO, EIS and PCB (${rm(fteCostOf(l.figures))}).`,
      });
    if (FTE_FIGURE_KEYS.some((k) => l.figures[k] < 0))
      problems.push({ level: "warning", message: `${at} has a negative amount.` });
  }
  if (!out.fileTotals) {
    if (out.lines.length)
      problems.push({ level: "error", message: "The file has no Total row to check the employees against." });
  } else {
    const off = FTE_FIGURE_KEYS.filter((k) => Math.abs(out.totals[k] - out.fileTotals![k]) > Math.max(1, out.lines.length));
    if (off.length)
      problems.push({
        level: "error",
        message: `The employees do not add up to the Total row (${off.map((k) => fteFigureLabels[k]).join(", ")}).`,
      });
  }
  if (out.totalCostWithHrdf === null) {
    if (out.lines.length)
      problems.push({ level: "warning", message: "The file has no Total Cost + HRDF Amount line." });
  } else if (!near(out.totals.totalCost + out.totals.hrdf, out.totalCostWithHrdf) && Math.abs(out.totals.totalCost + out.totals.hrdf - out.totalCostWithHrdf) > out.lines.length)
    problems.push({
      level: "error",
      message: `Total Cost + HRDF Amount ${rm(out.totalCostWithHrdf)} is not the Total Cost plus HRDF of the employees (${rm(out.totals.totalCost + out.totals.hrdf)}).`,
    });
}

/** The company in the file names the cycle's company. */
export function fteCompanyMatches(fileCompany: string | null, company: FteCompany): boolean {
  if (!fileCompany) return false;
  const n = norm(fileCompany);
  return company === "LPS" ? n.includes("lenogplant") : n.includes("lenog") && !n.includes("plant");
}

/** Problems that come from the cycle: the wrong company or month. */
export function fteCycleProblems(imp: FteImport, company: FteCompany, period: string): FteImportProblem[] {
  const out: FteImportProblem[] = [];
  if (!fteCompanyMatches(imp.company, company))
    out.push({
      level: "error",
      message: `The file is for "${imp.company ?? "an unknown company"}", not ${FTE_COMPANIES[company]}.`,
    });
  if (imp.period && imp.period !== period)
    out.push({
      level: "error",
      message: `The file is for ${ftePeriodLabel(imp.period)}, not ${ftePeriodLabel(period)}.`,
    });
  return out;
}

export const fteImportBlocked = (imp: FteImport) => imp.problems.some((p) => p.level === "error");
export const fteImportWarnings = (imp: FteImport) => imp.problems.filter((p) => p.level === "warning");

/* ─── Department reports ─── */

/* One Excel per department covers its FTE and ICS staff together; the report
   does not split them (Jason, 18 Dec 2026): department totals and one grand
   total. */

/** A department as it was sent for review. */
export type FteParts =
  | {
      applicable: true;
      import: FteImport;
      warningsAccepted: boolean;
      /** HR's free text remark, printed under the summary (e.g. prorated salaries). Older versions have none. */
      remark?: string;
    }
  | { applicable: false; reason: string };

/** A department as HR is filling it in; it may be unfinished. */
export interface FteDraft {
  /** False: this department has no staff in this company this month. */
  applicable: boolean;
  reason: string;
  import: FteImport | null;
  /** HR read the warnings and confirmed the file is right. */
  warningsAccepted: boolean;
  /** Free text printed on the reports under the summary. Older drafts have none. */
  remark?: string;
}
export const emptyFteDraft = (): FteDraft => ({
  applicable: true,
  reason: "",
  import: null,
  warningsAccepted: false,
});

export const FTE_DEPT_STATUSES = [
  "draft",
  "with_reviewer",
  "returned",
  "reviewed",
  "not_applicable",
] as const;
export type FteDeptStatus = (typeof FTE_DEPT_STATUSES)[number];
export const fteDeptStatusLabels: Record<FteDeptStatus, string> = {
  draft: "With HR",
  with_reviewer: "With reviewer",
  returned: "Returned to HR",
  reviewed: "Reviewed",
  not_applicable: "Not applicable",
};

export const FTE_CYCLE_STATUSES = ["preparing", "with_ceo", "approved"] as const;
export type FteCycleStatus = (typeof FTE_CYCLE_STATUSES)[number];
export const fteCycleStatusLabels: Record<FteCycleStatus, string> = {
  preparing: "Department reviews",
  with_ceo: "With CEO",
  approved: "Approved",
};

export const MAX_FTE_FILE_BYTES = 10 * 1024 * 1024;
export const MIN_REASON = 3;
/** Longest remark HR may print on a department report. */
export const FTE_REMARK_MAX = 2000;

export const ftePeriodPattern = /^(20\d{2})-(0[1-9]|1[0-2])$/;

/** HR may open the current month, any earlier month from 2024, or next month. */
export function ftePeriodProblem(period: string, now = new Date()): string | null {
  if (!ftePeriodPattern.test(period)) return "Choose a payroll month.";
  const [y, m] = period.split("-").map(Number);
  const here = new Date(now.getTime() + 8 * 3600_000); // Malaysia time
  const nextIndex = here.getUTCFullYear() * 12 + here.getUTCMonth() + 1;
  const index = y * 12 + (m - 1);
  if (y < 2024) return "Payroll months start from January 2024.";
  if (index > nextIndex) return "That month is too far ahead.";
  return null;
}

export const fteReference = (company: FteCompany, period: string) =>
  `FTE-${company}-${period}`;

/** The problems that stop HR from sending a department on. */
export function fteSendProblems(draft: FteDraft): string[] {
  if (!draft.applicable)
    return draft.reason.trim().length >= MIN_REASON ? [] : ["Give a reason why this department is not applicable."];
  if (!draft.import) return ["Upload the department's Infotech payroll Excel."];
  if (fteImportBlocked(draft.import)) return ["The Excel file has errors. Upload a corrected file."];
  if (fteImportWarnings(draft.import).length && !draft.warningsAccepted)
    return ["Check the warnings and confirm the file is right."];
  return [];
}

/** A draft that passed fteSendProblems, as it is kept for review. */
export function fteFinalParts(draft: FteDraft): FteParts {
  if (!draft.applicable || !draft.import) return { applicable: false, reason: draft.reason.trim() };
  const remark = fteCleanRemark(draft.remark);
  return { applicable: true, import: draft.import, warningsAccepted: draft.warningsAccepted, ...(remark ? { remark } : {}) };
}

/** A remark as it is kept and printed: trimmed lines, no trailing blank lines, at most FTE_REMARK_MAX. */
export function fteCleanRemark(text: string | null | undefined): string {
  return (text ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.replace(/\s+$/, ""))
    .join("\n")
    .trim()
    .slice(0, FTE_REMARK_MAX);
}

/** Marked not applicable: the department skips review. */
export const fteNothingToReviewDraft = (draft: FteDraft) => !draft.applicable;

/** The employees of a sent department. */
export const fteLinesOf = (parts: FteParts): FteLine[] => (parts.applicable ? parts.import.lines : []);

/** Pax and every column, for a department or the company. */
export interface FteSummary {
  pax: number;
  figures: FteFigureSet;
  /** Total Cost plus HRDF. */
  costWithHrdf: number;
}

export function fteSummaryOf(lines: FteLine[]): FteSummary {
  const figures = sumFteFigures(lines.map((l) => l.figures));
  return { pax: lines.length, figures, costWithHrdf: figures.totalCost + figures.hrdf };
}

export const fteDepartmentTotals = (parts: FteParts): FteSummary => fteSummaryOf(fteLinesOf(parts));

export function fteCompanyTotals(departments: FteParts[]): FteSummary {
  return fteSummaryOf(departments.flatMap(fteLinesOf));
}

/** Every department reviewed or not applicable, and at least one reviewed. */
export function fteReadyForCeo(statuses: FteDeptStatus[]): boolean {
  return (
    statuses.length === FTE_DEPARTMENT_KEYS.length &&
    statuses.every((s) => s === "reviewed" || s === "not_applicable") &&
    statuses.includes("reviewed")
  );
}

export function formatFteRm(sen: number): string {
  const sign = sen < 0 ? "-" : "";
  const abs = Math.abs(sen);
  const whole = Math.floor(abs / 100).toLocaleString("en-MY");
  return `${sign}${whole}.${String(abs % 100).padStart(2, "0")}`;
}

export function ftePeriodLabel(period: string): string {
  const [y, m] = period.split("-").map(Number);
  const name = new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-GB", {
    month: "long",
    timeZone: "UTC",
  });
  return `${name} ${y}`;
}

/** A snapshot of one department as the CEO saw it in a round. */
export interface FteRoundRow {
  department: FteDepartment;
  status: FteDeptStatus;
  version: number;
  parts: FteParts;
  totals: FteSummary;
  reviewerId: number | null;
  reviewerName: string | null;
  reviewedAt: string | null;
  submittedBy: number | null;
}
