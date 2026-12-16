/* ── ECS payroll document review and approval (SOP, December 2026) ───────
   Shared by the API and the web app, so both read an Infotech payroll file
   and judge it the same way.

   One upload is the Infotech "Monthly PayRoll Summary Detailed Report (By
   Extra Classification)". Each Extra Classification starts with the
   contract number (C25-007 ...), so one file can carry several contracts;
   each contract becomes its own submission.

   Payroll runs in two phases a month, each its own file and its own
   submission: Basic Salary (no OT amounts) and Overtime (no basic). A
   worker with no OT is still in the OT file with RM 0; a worker missing from
   it means OT is not yet paid or checked.

   Money is held in sen (integers), so totals add up exactly.

   The workflow never recalculates payroll. It checks that the file agrees
   with itself (rows against Gross and Nett, sub totals, grand total) and
   blocks a file that does not. */

export const sopPhases = ["basic", "ot"] as const;
export type SopPhase = (typeof sopPhases)[number];
export const sopPhaseLabels: Record<SopPhase, string> = {
  basic: "Basic Salary",
  ot: "Overtime (OT)",
};

export const sopStatuses = [
  "draft",
  "pending_review",
  "returned",
  "pending_approval",
  "approved",
  "rejected",
] as const;
export type SopStatus = (typeof sopStatuses)[number];
export const sopStatusLabels: Record<SopStatus, string> = {
  draft: "Draft",
  pending_review: "Pending Review",
  returned: "Returned",
  pending_approval: "Pending Approval",
  approved: "Approved",
  rejected: "Rejected / Closed",
};
/** Still in the approval cycle: blocks a second submission for the same workers. */
export const liveSopStatuses: SopStatus[] = [
  "draft",
  "pending_review",
  "returned",
  "pending_approval",
  "approved",
];
/** Past the Reviewer: frozen, and what Contract Management receives. */
export const forwardedSopStatuses: SopStatus[] = [
  "pending_approval",
  "approved",
  "rejected",
];

export const signatoryRoles = ["reviewer", "approver"] as const;
export type SignatoryRole = (typeof signatoryRoles)[number];

export const EMPLOYMENT_TYPE = "External Contract Staff";

/** Tag Contract Management shows on a worker's month. */
export const cmStatuses = ["reviewed", "approved", "rejected"] as const;
export type CmStatus = (typeof cmStatuses)[number];

/* ─── Infotech columns ─────────────────────────────────────────────────── */

export const figureKeys = [
  "totSal",
  "otAmt",
  "shift",
  "restPh",
  "allowanceAdd",
  "noPay",
  "bonus",
  "gross",
  "ded",
  "epfEmplyr",
  "epfEmp",
  "epfTotal",
  "socsoEmplyr",
  "socsoEmp",
  "socsoTotal",
  "eisEmplyr",
  "eisEmp",
  "eisTotal",
  "skbbk",
  "hrdf",
  "zakat",
  "pcbEmplyr",
  "pcbEmp",
  "pcbTotal",
  "cp38",
  "nett",
] as const;
export type FigureKey = (typeof figureKeys)[number];
/** Sen per column. */
export type Figures = Record<FigureKey, number>;

export const figureLabels: Record<FigureKey, string> = {
  totSal: "Tot. Sal",
  otAmt: "OT Amt",
  shift: "Shift Allow",
  restPh: "Rest/PH Amount",
  allowanceAdd: "Allowance Add",
  noPay: "No Pay",
  bonus: "Bonus",
  gross: "Gross",
  ded: "Ded",
  epfEmplyr: "EPF Emplyr",
  epfEmp: "EPF Emp",
  epfTotal: "EPF Total",
  socsoEmplyr: "SOCSO Emplyr",
  socsoEmp: "SOCSO Emp",
  socsoTotal: "SOCSO Total",
  eisEmplyr: "EIS Emplyr",
  eisEmp: "EIS Emp",
  eisTotal: "EIS Total",
  skbbk: "SKBBK",
  hrdf: "HRDF",
  zakat: "Zakat",
  pcbEmplyr: "PCB Emplyr",
  pcbEmp: "PCB Emp",
  pcbTotal: "PCB Total",
  cp38: "CP38 Amount",
  nett: "NettWgs",
};

/** Where each column sits: its sub header, and the group header over it when the sub header repeats. */
const columnSpecs: {
  key: FigureKey | "no" | "code" | "name";
  header: (h: string) => boolean;
  group?: RegExp;
}[] = [
  { key: "no", header: (h) => h === "no" },
  { key: "code", header: (h) => h === "code" || h === "empcode" },
  { key: "name", header: (h) => h === "empname" || h === "name" },
  { key: "totSal", header: (h) => h === "totsal" },
  { key: "otAmt", header: (h) => h === "otamt" },
  { key: "shift", header: (h) => h === "shift" },
  { key: "restPh", header: (h) => h === "amount", group: /rest|ph/ },
  { key: "allowanceAdd", header: (h) => h === "add" },
  { key: "noPay", header: (h) => h === "nopay" },
  { key: "bonus", header: (h) => h === "bonus" },
  { key: "gross", header: (h) => h === "gross" },
  { key: "ded", header: (h) => h === "ded" },
  { key: "epfEmplyr", header: (h) => h === "emplyr", group: /epf/ },
  { key: "epfEmp", header: (h) => h === "emp", group: /epf/ },
  { key: "epfTotal", header: (h) => h === "total", group: /epf/ },
  { key: "socsoEmplyr", header: (h) => h === "emplyr", group: /socso/ },
  { key: "socsoEmp", header: (h) => h === "emp", group: /socso/ },
  { key: "socsoTotal", header: (h) => h === "total", group: /socso/ },
  { key: "eisEmplyr", header: (h) => h === "emplyr", group: /eis/ },
  { key: "eisEmp", header: (h) => h === "emp", group: /eis/ },
  { key: "eisTotal", header: (h) => h === "total", group: /eis/ },
  { key: "skbbk", header: (h) => h === "skbbk" },
  { key: "hrdf", header: (h) => h === "hrdf" },
  { key: "zakat", header: (h) => h === "zakat" },
  { key: "pcbEmplyr", header: (h) => h === "emplyr", group: /pcb/ },
  { key: "pcbEmp", header: (h) => h === "emp", group: /pcb/ },
  { key: "pcbTotal", header: (h) => h === "total", group: /pcb/ },
  { key: "cp38", header: (h) => h.startsWith("cp38") },
  { key: "nett", header: (h) => h.startsWith("nett") },
];

export interface SopLine {
  /** Row number in the sheet, 1 based, for messages. */
  row: number;
  code: string;
  name: string;
  figures: Figures;
  /**
   * The Contract Management (ODOS) master contract this worker's month goes
   * to, chosen at import when the contract code is linked to more than one.
   * One worker, one contract: never split.
   */
  odosContractId?: number | null;
}

/** An ODOS master contract an ECS contract code is linked to. */
export interface LinkedContract {
  odosContractId: number;
  odosLabel: string;
  odosCtrNumber: string | null;
}

/**
 * Where a worker's month lands: their own pick when it is still one of the
 * code's linked contracts, otherwise the code's main (first) contract.
 */
export function pickContract(
  linked: LinkedContract[],
  pick: number | null | undefined,
): LinkedContract | null {
  return linked.find((c) => c.odosContractId === pick) ?? linked[0] ?? null;
}

export interface SopGroup {
  classCode: string;
  className: string;
  contractCode: string;
  lines: SopLine[];
  subtotal: Figures | null;
}

export interface SopProblem {
  level: "error" | "warning";
  message: string;
  contractCode?: string;
  code?: string;
}

export interface InfotechReport {
  /** YYYY-MM read from the title, or null. */
  period: string | null;
  /** YYYY-MM-DD printed beside "Date :", or null. */
  reportDate: string | null;
  company: string | null;
  groups: SopGroup[];
  grandTotal: Figures | null;
  problems: SopProblem[];
}

export function emptyFigures(): Figures {
  return Object.fromEntries(figureKeys.map((k) => [k, 0])) as Figures;
}

export function sumFigures(list: Figures[]): Figures {
  const out = emptyFigures();
  for (const f of list) for (const k of figureKeys) out[k] += f[k] ?? 0;
  return out;
}

export const toSen = (rm: number) => Math.round(rm * 100);
export const fromSen = (sen: number) => sen / 100;
export function formatRm(sen: number): string {
  const sign = sen < 0 ? "-" : "";
  const abs = Math.abs(sen);
  const whole = Math.floor(abs / 100).toLocaleString("en-MY");
  return `${sign}${whole}.${String(abs % 100).padStart(2, "0")}`;
}

const normalizeHeader = (v: unknown) =>
  String(v ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
const cellText = (v: unknown) =>
  v == null ? "" : String(v).replace(/\s+/g, " ").trim();

/** Sen from a cell: a number, "1,234.50", "(120.00)" or blank (0). NaN when unreadable. */
export function cellSen(v: unknown): number {
  if (v == null) return 0;
  if (typeof v === "number") return Number.isFinite(v) ? toSen(v) : NaN;
  const s = String(v).trim();
  if (s === "" || s === "-") return 0;
  const negative = /^\(.*\)$/.test(s);
  const n = Number(s.replace(/[(),\s]|RM/gi, ""));
  if (!Number.isFinite(n)) return NaN;
  return toSen(negative ? -Math.abs(n) : n);
}

const months = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
];

export function periodLabel(period: string): string {
  const [y, m] = period.split("-").map(Number);
  const name = new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-GB", {
    month: "long",
    timeZone: "UTC",
  });
  return `${name} ${y}`;
}

/** Contract number at the start of an Extra Classification Name. */
export function contractCodeOf(className: string): string {
  return (className.trim().split(/\s+/)[0] ?? "").toUpperCase();
}

export const normalizeCode = (code: string) => code.trim().toUpperCase();
export const normalizeName = (name: string) =>
  name
    .toUpperCase()
    .replace(/\b(BIN|BINTI|BT|BTE|A\/L|A\/P|AL|AP)\b/g, " ")
    .replace(/[^A-Z0-9]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/**
 * Reads the sheet as rows of cells (SheetJS `sheet_to_json(ws, { header: 1 })`).
 * Never throws: anything it cannot read becomes an error in `problems`.
 */
export function parseInfotech(cells: unknown[][]): InfotechReport {
  const problems: SopProblem[] = [];
  const report: InfotechReport = {
    period: null,
    reportDate: null,
    company: null,
    groups: [],
    grandTotal: null,
    problems,
  };
  const rows = cells.map((r) => (Array.isArray(r) ? r : []));
  const headerAt = rows.findIndex((r) => {
    const h = r.map(normalizeHeader);
    return h.includes("code") && (h.includes("empname") || h.includes("name"));
  });
  for (const r of rows.slice(0, headerAt < 0 ? 15 : headerAt + 1)) {
    const text = r.map(cellText).join(" ");
    const month = /MONTH\s*\[\s*([A-Za-z]+)\s*[-/]?\s*(\d{4})\s*\]/i.exec(text);
    if (month && !report.period) {
      const m = months.indexOf(month[1].slice(0, 3).toLowerCase());
      if (m >= 0) report.period = `${month[2]}-${String(m + 1).padStart(2, "0")}`;
    }
    const date = /\bDate\s*:\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/i.exec(text);
    if (date && !report.reportDate)
      report.reportDate = `${date[3]}-${date[2].padStart(2, "0")}-${date[1].padStart(2, "0")}`;
  }
  if (headerAt < 0) {
    problems.push({
      level: "error",
      message:
        "This is not the Infotech Monthly PayRoll Summary Detailed Report: no header row with Code and Emp. Name.",
    });
    return report;
  }
  if (!report.period)
    problems.push({
      level: "error",
      message: "The payroll month could not be read from the report title.",
    });

  const subHeaders = rows[headerAt].map(normalizeHeader);
  const groupRow = (rows[headerAt - 1] ?? []).map(normalizeHeader);
  const groupOf = (col: number) => {
    for (let c = col; c >= 0; c--) if (groupRow[c]) return groupRow[c];
    return "";
  };
  const col = {} as Record<(typeof columnSpecs)[number]["key"], number>;
  for (const spec of columnSpecs) {
    const at = subHeaders.findIndex(
      (h, i) => spec.header(h) && (!spec.group || spec.group.test(groupOf(i))),
    );
    if (at < 0 && spec.key !== "no") {
      problems.push({
        level: "error",
        message: `Column "${spec.key in figureLabels ? figureLabels[spec.key as FigureKey] : spec.key}" was not found in the header row.`,
      });
    }
    col[spec.key] = at;
  }
  if (problems.some((p) => p.level === "error" && /Column/.test(p.message)))
    return report;

  const figuresOf = (r: unknown[], rowNo: number, where: string) => {
    const f = emptyFigures();
    for (const k of figureKeys) {
      const sen = cellSen(r[col[k]]);
      if (Number.isNaN(sen)) {
        problems.push({
          level: "error",
          message: `${where}: ${figureLabels[k]} on row ${rowNo} is not a number.`,
        });
        f[k] = 0;
      } else f[k] = sen;
    }
    return f;
  };

  let group: SopGroup | null = null;
  for (let i = headerAt + 1; i < rows.length; i++) {
    const r = rows[i];
    const rowNo = i + 1;
    const text = r.map(cellText).filter(Boolean).join(" ");
    if (!text) continue;
    const cls =
      /Extra\s*Classification\s*Code\s*:\s*(.*?)\s*Extra\s*Classification\s*Name\s*:\s*(.+)$/i.exec(
        text,
      ) ?? /Extra\s*Classification\s*Name\s*:\s*(.+)$/i.exec(text);
    if (cls) {
      const className = (cls.length > 2 ? cls[2] : cls[1]).trim();
      group = {
        classCode: cls.length > 2 ? cls[1].trim() : "",
        className,
        contractCode: contractCodeOf(className),
        lines: [],
        subtotal: null,
      };
      report.groups.push(group);
      continue;
    }
    if (/company\s*name\s*:/i.test(text)) {
      report.company = text.replace(/.*company\s*name\s*:\s*/i, "").trim() || null;
      continue;
    }
    if (/grand\s*total/i.test(text)) {
      report.grandTotal = figuresOf(r, rowNo, "Grand Total");
      continue;
    }
    if (/sub\s*total/i.test(text)) {
      if (group) group.subtotal = figuresOf(r, rowNo, "Sub Total");
      continue;
    }
    const code = cellText(r[col.code]);
    const name = cellText(r[col.name]);
    if (!code && !name) continue;
    if (!code || !name) {
      problems.push({
        level: "error",
        message: `Row ${rowNo} has ${code ? "a code but no name" : "a name but no code"}.`,
        code: code || undefined,
      });
      continue;
    }
    if (!group) {
      problems.push({
        level: "error",
        message: `Row ${rowNo} (${code}) sits above any Extra Classification, so its contract is unknown.`,
        code,
      });
      continue;
    }
    group.lines.push({
      row: rowNo,
      code: normalizeCode(code),
      name,
      figures: figuresOf(r, rowNo, code),
    });
  }
  validateReport(report);
  return report;
}

const near = (a: number, b: number) => Math.abs(a - b) <= 1;

/** Gross from its parts, as Infotech computes it. */
export function grossOf(f: Figures) {
  return f.totSal + f.otAmt + f.shift + f.restPh + f.allowanceAdd + f.bonus - f.noPay;
}
/** Nett: Gross less Ded and every employee deduction. */
export function nettOf(f: Figures) {
  return (
    f.gross - f.ded - f.epfEmp - f.socsoEmp - f.eisEmp - f.skbbk - f.zakat - f.pcbEmp - f.cp38
  );
}
/** What the company pays: Gross plus employer contributions and HRDF. */
export function costOf(f: Figures) {
  return f.gross + f.epfEmplyr + f.socsoEmplyr + f.eisEmplyr + f.hrdf;
}

function validateReport(report: InfotechReport) {
  const { problems } = report;
  if (!report.groups.length)
    problems.push({ level: "error", message: "No Extra Classification was found in the file." });
  const seen = new Map<string, string>();
  for (const g of report.groups) {
    const where = g.contractCode || g.className;
    if (!/^[A-Z0-9][A-Z0-9/-]*\d/.test(g.contractCode))
      problems.push({
        level: "error",
        message: `"${g.className}" does not start with a contract number.`,
        contractCode: g.contractCode,
      });
    if (!g.lines.length)
      problems.push({ level: "warning", message: `${where} has no workers.`, contractCode: g.contractCode });
    for (const l of g.lines) {
      const at = `${l.code} ${l.name} (row ${l.row})`;
      if (seen.has(l.code))
        problems.push({
          level: "error",
          message: `${l.code} appears twice (${seen.get(l.code)} and ${where}).`,
          code: l.code,
          contractCode: g.contractCode,
        });
      seen.set(l.code, where);
      if (!near(nettOf(l.figures), l.figures.nett))
        problems.push({
          level: "error",
          message: `${at}: NettWgs ${formatRm(l.figures.nett)} does not equal Gross less deductions (${formatRm(nettOf(l.figures))}).`,
          code: l.code,
          contractCode: g.contractCode,
        });
      if (!near(grossOf(l.figures), l.figures.gross))
        problems.push({
          level: "warning",
          message: `${at}: Gross ${formatRm(l.figures.gross)} differs from its parts (${formatRm(grossOf(l.figures))}). Check the source report.`,
          code: l.code,
          contractCode: g.contractCode,
        });
      for (const [p, label] of [
        ["epf", "EPF"],
        ["socso", "SOCSO"],
        ["eis", "EIS"],
      ] as const) {
        const f = l.figures;
        const total = f[`${p}Total`];
        if (!near(f[`${p}Emplyr`] + f[`${p}Emp`], total))
          problems.push({
            level: "warning",
            message: `${at}: ${label} Total is not Emplyr plus Emp.`,
            code: l.code,
            contractCode: g.contractCode,
          });
      }
      if (figureKeys.some((k) => l.figures[k] < 0))
        problems.push({
          level: "warning",
          message: `${at} has a negative amount.`,
          code: l.code,
          contractCode: g.contractCode,
        });
    }
    if (!g.subtotal) {
      if (g.lines.length)
        problems.push({
          level: "warning",
          message: `${where} has no Sub Total row to check against.`,
          contractCode: g.contractCode,
        });
    } else {
      const sum = sumFigures(g.lines.map((l) => l.figures));
      const off = figureKeys.filter((k) => !near(sum[k], g.subtotal![k]));
      if (off.length)
        problems.push({
          level: "error",
          message: `${where}: the workers do not add up to the Sub Total (${off.map((k) => figureLabels[k]).join(", ")}).`,
          contractCode: g.contractCode,
        });
    }
  }
  if (report.grandTotal) {
    const sum = sumFigures(report.groups.flatMap((g) => g.lines.map((l) => l.figures)));
    const off = figureKeys.filter((k) => Math.abs(sum[k] - report.grandTotal![k]) > report.groups.length);
    if (off.length)
      problems.push({
        level: "error",
        message: `The workers do not add up to the Grand Total (${off.map((k) => figureLabels[k]).join(", ")}).`,
      });
  } else if (report.groups.length)
    problems.push({ level: "warning", message: "The file has no Grand Total row to check against." });
}

/** Problems that come from uploading the file as the wrong phase. */
export function phaseProblems(report: InfotechReport, phase: SopPhase): SopProblem[] {
  const out: SopProblem[] = [];
  for (const g of report.groups)
    for (const l of g.lines) {
      const f = l.figures;
      if (phase === "basic" && (f.otAmt !== 0 || f.restPh !== 0))
        out.push({
          level: "error",
          message: `${l.code} ${l.name} has OT amounts. A Basic Salary file must not carry OT; upload it as the OT phase instead.`,
          code: l.code,
          contractCode: g.contractCode,
        });
      if (phase === "ot" && f.totSal !== 0)
        out.push({
          level: "error",
          message: `${l.code} ${l.name} has a basic salary. An OT file must not carry basic salary; upload it as the Basic Salary phase instead.`,
          code: l.code,
          contractCode: g.contractCode,
        });
    }
  return out;
}

/** One submission's worth of a file: every classification with this contract number. */
export interface ContractSlice {
  contractCode: string;
  contractName: string;
  lines: SopLine[];
}
export function slicesOf(report: InfotechReport): ContractSlice[] {
  const by = new Map<string, ContractSlice>();
  for (const g of report.groups) {
    const s = by.get(g.contractCode) ?? {
      contractCode: g.contractCode,
      contractName: g.className,
      lines: [],
    };
    s.lines.push(...g.lines);
    by.set(g.contractCode, s);
  }
  return [...by.values()];
}

export function sliceTotals(lines: SopLine[]) {
  const totals = sumFigures(lines.map((l) => l.figures));
  return { totals, pax: lines.length, nett: totals.nett };
}

export const sopReference = (year: number, seq: number) =>
  `ECS-${year}-${String(seq).padStart(4, "0")}`;

/** A worker's month for Contract Management, from its Basic and OT parts. */
export function cmStatusOf(parts: SopStatus[]): CmStatus {
  if (parts.includes("rejected")) return "rejected";
  if (parts.every((s) => s === "approved")) return "approved";
  return "reviewed";
}

export const cmStatusLabels: Record<CmStatus, string> = {
  reviewed: "Reviewed",
  approved: "Approved",
  rejected: "Rejected",
};
