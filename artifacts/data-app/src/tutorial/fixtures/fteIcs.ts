/**
 * FTE & ICS payroll: cycles per company and month, five departments each,
 * a reviewer per department and the CEO's company report. The real server
 * (api-server `routes/fteIcsPayroll.ts`) keeps this in the database, stores
 * the Excel files encrypted and emails each signer; here it lives in memory
 * for one lesson run, nobody is emailed and no file is stored.
 *
 * The same shared rules as the server decide every step
 * (`@workspace/db/fte-ics`): the demo Infotech files are read by the real
 * parser, so its warnings and totals are the ones HR sees at work.
 *
 * Every person is invented ("DEMO ..."), every code is DEMO-nnn and every
 * figure is made up. Payroll is confidential, so these lessons are listed
 * only for people who have FTE & ICS access (tutorial-provider).
 *
 * Each FTE lesson plays one role, so the learner sees the module exactly as
 * that role does:
 *   fte-hr        HR (Payroll Initiator): prepares and sends departments
 *   fte-reviewer  the Operation Department reviewer: signs or returns
 *   fte-ceo       the CEO: approves, or rejects naming departments
 * Every other lesson sees no FTE & ICS access, as before.
 */
import {
  FTE_COMPANIES,
  FTE_DEPARTMENTS,
  FTE_DEPARTMENT_KEYS,
  MIN_REASON,
  emptyFteDraft,
  emptyFteFigures,
  fteCompanyTotals,
  fteCostOf,
  fteCycleProblems,
  fteDepartmentName,
  fteDepartmentTotals,
  fteFinalParts,
  fteNettOf,
  fteNothingToReviewDraft,
  ftePeriodLabel,
  ftePeriodProblem,
  fteReadyForCeo,
  fteReference,
  fteSendProblems,
  fteSummaryOf,
  parseFteExcel,
  type FteCompany,
  type FteDepartment,
  type FteDeptStatus,
  type FteDraft,
  type FteFigureSet,
  type FteImport,
  type FteParts,
  type FteRoundRow,
  type FteSummary,
} from "@workspace/db/fte-ics";
import { created, notFound, nowIso, ok, type Json, type Routes, type SandboxContext, type SandboxResponse } from "../sandbox-kit";

export const FTE_LESSON_IDS = { hr: "fte-hr", reviewer: "fte-reviewer", ceo: "fte-ceo" } as const;
type Persona = keyof typeof FTE_LESSON_IDS;

const API = "/api/fte-ics";

/* ─── Months, in Malaysia time as the module counts them ─── */

function monthOf(offset: number): string {
  const d = new Date(Date.now() + 8 * 3600_000);
  const index = d.getUTCFullYear() * 12 + d.getUTCMonth() + offset;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}
/** This payroll month: the one the Open cycle form starts on. */
export const fteThisMonth = () => monthOf(0);
/** Last month: already approved for both companies. */
export const fteLastMonth = () => monthOf(-1);

/* ─── The invented people ─── */

/** HR's other Payroll Initiator, who sent the departments the reviewer and CEO lessons start with. */
export const DEMO_HR = { id: 900901, name: "DEMO Farah Aziz" };
export const DEMO_CEO = { id: 900920, name: "DEMO Datuk Azman Ali" };
export const DEMO_REVIEWERS: Record<FteDepartment, { id: number; name: string }> = {
  operation: { id: 900911, name: "DEMO Hafiz Rahman" },
  hr: { id: 900912, name: "DEMO Siti Hajar" },
  finance: { id: 900913, name: "DEMO Ong Wei Ming" },
  project: { id: 900914, name: "DEMO Kumar Selvam" },
  smt: { id: 900915, name: "DEMO Lim Mei Ling" },
};

interface DemoStaff {
  code: string;
  name: string;
  company: FteCompany;
  department: FteDepartment;
  type: "FTE" | "ICS";
  /** Monthly salary, RM. */
  salary: number;
  addition?: { label: string; rm: number };
}

/** Everyone on the demo payroll, and so in the demo Employee Directory. */
export const DEMO_STAFF: DemoStaff[] = [
  { code: "DEMO-101", name: "DEMO Aina Rahman", company: "LPS", department: "operation", type: "FTE", salary: 3200, addition: { label: "Site allowance", rm: 300 } },
  { code: "DEMO-102", name: "DEMO Daniel Lim", company: "LPS", department: "operation", type: "ICS", salary: 2800 },
  { code: "DEMO-103", name: "DEMO Muthu Raj", company: "LPS", department: "operation", type: "FTE", salary: 2600, addition: { label: "Overtime", rm: 180 } },
  { code: "DEMO-111", name: "DEMO Nurul Izzah", company: "LPS", department: "hr", type: "FTE", salary: 3000 },
  { code: "DEMO-121", name: "DEMO Tan Mei Yee", company: "LPS", department: "finance", type: "FTE", salary: 3500 },
  { code: "DEMO-141", name: "DEMO Haris Iskandar", company: "LPS", department: "smt", type: "ICS", salary: 3300 },
  { code: "DEMO-201", name: "DEMO Faizal Hamid", company: "LSB", department: "operation", type: "FTE", salary: 3100, addition: { label: "Site allowance", rm: 250 } },
  { code: "DEMO-202", name: "DEMO Grace Wong", company: "LSB", department: "operation", type: "ICS", salary: 2700 },
  { code: "DEMO-203", name: "DEMO Ravi Kumar", company: "LSB", department: "operation", type: "FTE", salary: 2900 },
  { code: "DEMO-211", name: "DEMO Aisyah Karim", company: "LSB", department: "hr", type: "FTE", salary: 2900 },
  { code: "DEMO-221", name: "DEMO Chong Kah Wai", company: "LSB", department: "finance", type: "FTE", salary: 3600 },
  { code: "DEMO-231", name: "DEMO Syafiq Noor", company: "LSB", department: "project", type: "ICS", salary: 3400 },
  { code: "DEMO-241", name: "DEMO Melissa Teo", company: "LSB", department: "smt", type: "FTE", salary: 3100 },
];
/** Active in the directory but on no payroll file: the tracker's "Not included" example. */
export const DEMO_MISSING = { code: "DEMO-204", name: "DEMO Zul Hakim", department: "Operation", type: "FTE" };

const directoryDepartment: Record<FteDepartment, string> = {
  operation: "Operation",
  hr: "Human Resource",
  finance: "Finance",
  project: "Project",
  smt: "Sales, Marketing & Tendering",
};

/** The one employee whose Nett Wages in the HR lesson's file is RM 50.00 off the formula. */
export const DEMO_WARNING_CODE = "DEMO-201";
const WARNING_EXTRA_SEN = 5000;

/* ─── The demo Infotech Excel ─── */

const pct = (sen: number, rate: number) => Math.round(sen * rate);

/** One employee's figures as Infotech works them out (invented rates). */
export function demoFigures(s: DemoStaff): FteFigureSet {
  const f = emptyFteFigures();
  f.totSal = s.salary * 100;
  f.additions = (s.addition?.rm ?? 0) * 100;
  const gross = f.totSal + f.additions;
  f.empEpf = pct(gross, 0.11);
  f.empSocso = pct(gross, 0.005);
  f.empEis = pct(gross, 0.002);
  f.empPcb = pct(gross, 0.02);
  f.skbbk = pct(gross, 0.005);
  f.emplyrEpf = pct(gross, 0.13);
  f.emplyrSocso = pct(gross, 0.0175);
  f.emplyrEis = pct(gross, 0.002);
  f.hrdf = pct(gross, 0.01);
  f.nett = fteNettOf(f);
  f.totalCost = fteCostOf(f);
  return f;
}

export const demoStaffOf = (company: FteCompany, department: FteDepartment) =>
  DEMO_STAFF.filter((s) => s.company === company && s.department === department);

const COLUMNS = 22;
const money = (sen: number) => sen / 100;
function sheetRow(values: Record<number, unknown>): unknown[] {
  const r: unknown[] = Array(COLUMNS).fill(null);
  for (const [i, v] of Object.entries(values)) r[Number(i)] = v;
  return r;
}
const figureRow = (f: FteFigureSet) => ({
  3: money(f.totSal), 5: money(f.additions), 7: money(f.deductions), 8: money(f.empEpf), 9: money(f.empSocso),
  10: money(f.empEis), 11: money(f.empPcb), 12: money(f.cp38), 13: money(f.zakat), 14: money(f.nett),
  15: money(f.emplyrEpf), 16: money(f.emplyrSocso), 17: money(f.emplyrEis), 18: money(f.emplyrPcb),
  19: money(f.skbbk), 20: money(f.hrdf), 21: money(f.totalCost),
});

/** The cells of a demo Monthly PayRoll Summary (Format 2), as the browser reads an Excel into rows. */
export function demoCells(company: FteCompany, period: string, department: FteDepartment, withWarning: boolean): unknown[][] {
  const [y, m] = period.split("-");
  const monthName = new Date(Date.UTC(Number(y), Number(m) - 1, 1)).toLocaleString("en-GB", { month: "long", timeZone: "UTC" });
  const companyName = `${FTE_COMPANIES[company]} Sdn Bhd`;
  const people = demoStaffOf(company, department).map((s) => {
    const f = demoFigures(s);
    if (withWarning && s.code === DEMO_WARNING_CODE) f.nett += WARNING_EXTRA_SEN;
    return { s, f };
  });
  const total = people.reduce((sum, { f }) => {
    for (const k of Object.keys(sum) as (keyof FteFigureSet)[]) sum[k] += f[k];
    return sum;
  }, emptyFteFigures());
  return [
    sheetRow({ 0: companyName }),
    sheetRow({}),
    sheetRow({ 0: `Monthly PayRoll Summary (Format 2) Report (By Individual) End Pay - MONTH [${monthName}- ${y}]` }),
    sheetRow({}),
    sheetRow({ 1: `Date:25/${m}/${y}` }),
    sheetRow({ 8: "Employee", 15: "Employer" }),
    [
      "No", "Code", "Emp. Name", "Tot Sal", "Additions", "Amount", "Deductions", "Amount",
      "Emp EPF", "Emp SOCSO", "Emp EIS", "Emp PCB", "CP38", "Zakat", "Nett Wages",
      "Emplyr EPF", "Emplyr SOCSO", "Emplyr EIS", "Emplyr PCB", "SKBBK", "HRDF", "Total Cost",
    ],
    sheetRow({ 0: `Company Name : ${companyName}` }),
    ...people.flatMap(({ s, f }, i) => [
      sheetRow({ 0: i + 1, 1: s.code, 2: s.name, 4: s.addition?.label ?? " ", 6: " ", ...figureRow(f) }),
      sheetRow({ 4: "Sub Total:", 5: money(f.additions), 7: money(f.deductions) }),
    ]),
    sheetRow({ 2: "Total:", ...figureRow(total) }),
    sheetRow({ 2: "Total Cost + HRDF Amount :", 20: money(total.totalCost + total.hrdf) }),
  ];
}

export const demoFileName = (company: FteCompany, period: string, department: FteDepartment) =>
  `DEMO Infotech ${company} ${department} ${period}.xlsx`;

/** A department's demo file, read by the real parser and checked against the cycle, as the server does. */
export function demoImport(company: FteCompany, period: string, department: FteDepartment, fileId: number, withWarning = false): FteImport {
  const fileName = demoFileName(company, period, department);
  const imp = parseFteExcel(demoCells(company, period, department, withWarning), { fileId, fileName });
  imp.problems.unshift(...fteCycleProblems(imp, company, period));
  return imp;
}

/** A department's totals on the demo payroll (no warning), for lesson questions. */
export function demoTotals(company: FteCompany, period: string, departments: FteDepartment[]): FteSummary {
  return fteSummaryOf(departments.flatMap((d) => demoImport(company, period, d, 0).lines));
}

/* ─── The in-memory module ─── */

interface Version {
  version: number;
  parts: FteParts;
  totals: FteSummary;
  submittedBy: number;
  submittedAt: string;
  reviewerId: number | null;
  reviewedAt: string | null;
  reviewNote: string | null;
}
interface Dept {
  key: FteDepartment;
  status: FteDeptStatus;
  lockVersion: number;
  version: number;
  draft: FteDraft;
  returnReason: string | null;
  returnedBy: "reviewer" | "ceo" | null;
  versions: Version[];
}
interface Round {
  round: number;
  rows: FteRoundRow[];
  totals: FteSummary;
  sentAt: string;
  decision: "approved" | "rejected" | null;
  decidedBy: number | null;
  decidedAt: string | null;
  reason: string | null;
  returnedDepartments: string[] | null;
}
interface Cycle {
  id: number;
  company: FteCompany;
  period: string;
  status: "preparing" | "with_ceo" | "approved";
  round: number;
  lockVersion: number;
  createdAt: string;
  updatedAt: string;
  approvedAt: string | null;
  depts: Dept[];
  rounds: Round[];
  events: { id: number; department: string | null; action: string; actorName: string; comment: string; at: string }[];
}
interface Grant {
  initiator: boolean;
  ceo: boolean;
  reviewerDepartments: FteDepartment[];
}

/** Ids of the cycles each lesson starts with. */
export const FTE_CYCLE_IDS = {
  lpsLast: 900101,
  lsbLast: 900102,
  lpsThis: 900103,
  lsbThis: 900104,
  /** The cycle the HR lesson opens. */
  opened: 990001,
} as const;

const refuse = (status: number, error: string): SandboxResponse => ({ status, body: { error } });
const daysAgo = (n: number) => new Date(Date.now() - n * 86400_000).toISOString();

export function registerFteIcs(routes: Routes, ctx: SandboxContext): void {
  const persona = (Object.keys(FTE_LESSON_IDS) as Persona[]).find((k) => FTE_LESSON_IDS[k] === ctx.lessonId);
  if (!persona) {
    // Outside the FTE lessons the module stays closed, as for most staff.
    routes.json("/api/auth/fte-ics-access", { mode: "none" });
    return;
  }

  const me = { id: Number(ctx.user.id), name: ctx.userName };
  const grant: Grant = {
    initiator: persona === "hr",
    ceo: persona === "ceo",
    reviewerDepartments: persona === "reviewer" ? ["operation"] : [],
  };
  const seats = new Map<FteDepartment, number>(FTE_DEPARTMENT_KEYS.map((k) => [k, DEMO_REVIEWERS[k].id]));
  if (persona === "reviewer") seats.set("operation", me.id);
  const ceoId = persona === "ceo" ? me.id : DEMO_CEO.id;
  const names = new Map<number, string>([
    [DEMO_HR.id, DEMO_HR.name],
    [DEMO_CEO.id, DEMO_CEO.name],
    ...Object.values(DEMO_REVIEWERS).map((r) => [r.id, r.name] as [number, string]),
  ]);
  names.set(me.id, me.name);
  const nameOf = (id: number | null | undefined) => (id ? (names.get(id) ?? "") : "");

  const seesAll = grant.initiator || grant.ceo;
  const seesDept = (k: string) => seesAll || (grant.reviewerDepartments as string[]).includes(k);

  let nextFileId = 990101;
  let nextEventId = 990001;
  let nextCycleId: number = FTE_CYCLE_IDS.opened;

  /* Building the starting state. */

  const sentVersion = (company: FteCompany, period: string, k: FteDepartment, at: string, reviewed: string | null): Version => {
    const staff = demoStaffOf(company, k);
    const parts: FteParts = staff.length
      ? { applicable: true, import: demoImport(company, period, k, nextFileId++), warningsAccepted: false }
      : { applicable: false, reason: `No ${fteDepartmentName(k)} staff on the ${company} payroll this month.` };
    return {
      version: 1,
      parts,
      totals: fteDepartmentTotals(parts),
      submittedBy: DEMO_HR.id,
      submittedAt: at,
      reviewerId: reviewed && parts.applicable ? seats.get(k)! : null,
      reviewedAt: parts.applicable ? reviewed : null,
      reviewNote: null,
    };
  };

  /** A cycle sent by DEMO HR: `state` gives each department's status (default reviewed or not applicable). */
  function makeCycle(
    id: number,
    company: FteCompany,
    period: string,
    opts: { status: Cycle["status"]; state?: Partial<Record<FteDepartment, "draft" | "with_reviewer" | "reviewed">>; age: number },
  ): Cycle {
    const at = daysAgo(opts.age);
    const reviewedAt = daysAgo(opts.age - 1);
    const events: Cycle["events"] = [];
    const ev = (department: string | null, action: string, actorName: string, comment = "", when = at) =>
      events.push({ id: nextEventId++, department, action, actorName, comment, at: when });
    ev(null, "opened", DEMO_HR.name, "", daysAgo(opts.age + 1));
    const depts: Dept[] = FTE_DEPARTMENT_KEYS.map((k) => {
      const wanted = opts.state?.[k] ?? "reviewed";
      const hasStaff = demoStaffOf(company, k).length > 0;
      if (wanted === "draft") return { key: k, status: "draft", lockVersion: 1, version: 0, draft: emptyFteDraft(), returnReason: null, returnedBy: null, versions: [] };
      const v = sentVersion(company, period, k, at, wanted === "reviewed" ? reviewedAt : null);
      const status: FteDeptStatus = !hasStaff ? "not_applicable" : wanted === "with_reviewer" ? "with_reviewer" : "reviewed";
      const draft: FteDraft = v.parts.applicable
        ? { applicable: true, reason: "", import: v.parts.import, warningsAccepted: false }
        : { applicable: false, reason: v.parts.reason, import: null, warningsAccepted: false };
      ev(k, "uploaded", DEMO_HR.name, v.parts.applicable ? `${v.parts.import.fileName} · ${v.parts.import.lines.length} employees · 0 errors, 0 warnings` : "");
      if (status === "not_applicable") ev(k, "not_applicable", DEMO_HR.name, draft.reason);
      else ev(k, "sent", DEMO_HR.name, `Version 1 to ${nameOf(seats.get(k))}`);
      if (status === "reviewed") ev(k, "reviewed", nameOf(seats.get(k)), "", reviewedAt);
      return { key: k, status, lockVersion: 3, version: 1, draft, returnReason: null, returnedBy: null, versions: [v] };
    });
    const cycle: Cycle = {
      id, company, period, status: "preparing", round: 0, lockVersion: 1,
      createdAt: daysAgo(opts.age + 1), updatedAt: reviewedAt, approvedAt: null, depts, rounds: [], events,
    };
    if (opts.status !== "preparing") {
      sendToCeo(cycle, DEMO_HR.name, reviewedAt);
      if (opts.status === "approved") {
        const round = cycle.rounds[0];
        const approvedAt = daysAgo(opts.age - 2);
        Object.assign(round, { decision: "approved", decidedBy: ceoId, decidedAt: approvedAt });
        Object.assign(cycle, { status: "approved", approvedAt });
        ev(null, "approved", nameOf(ceoId), "", approvedAt);
      }
    }
    return cycle;
  }

  function sendToCeo(cycle: Cycle, actorName: string, at = nowIso()): boolean {
    if (cycle.status !== "preparing" || !fteReadyForCeo(cycle.depts.map((d) => d.status))) return false;
    const rows: FteRoundRow[] = cycle.depts.map((d) => {
      const v = d.versions.find((x) => x.version === d.version)!;
      return {
        department: d.key,
        status: d.status,
        version: v.version,
        parts: v.parts,
        totals: v.totals,
        reviewerId: v.reviewerId,
        reviewerName: v.reviewerId ? nameOf(v.reviewerId) : null,
        reviewedAt: v.reviewedAt,
        submittedBy: v.submittedBy,
      };
    });
    const round = cycle.round + 1;
    cycle.rounds.push({
      round, rows, totals: fteCompanyTotals(rows.map((r) => r.parts)), sentAt: at,
      decision: null, decidedBy: null, decidedAt: null, reason: null, returnedDepartments: null,
    });
    Object.assign(cycle, { status: "with_ceo", round, lockVersion: cycle.lockVersion + 1, updatedAt: at });
    cycle.events.push({ id: nextEventId++, department: null, action: "sent_to_ceo", actorName, comment: `Company report ${round}: every department is reviewed.`, at });
    return true;
  }

  const last = fteLastMonth();
  const now = fteThisMonth();
  const cycles: Cycle[] = [
    makeCycle(FTE_CYCLE_IDS.lpsLast, "LPS", last, { status: "approved", age: 30 }),
    makeCycle(FTE_CYCLE_IDS.lsbLast, "LSB", last, { status: "approved", age: 29 }),
  ];
  if (persona === "hr")
    cycles.push(makeCycle(FTE_CYCLE_IDS.lpsThis, "LPS", now, { status: "preparing", age: 4, state: { finance: "with_reviewer", smt: "draft" } }));
  if (persona === "reviewer")
    cycles.push(makeCycle(FTE_CYCLE_IDS.lpsThis, "LPS", now, { status: "preparing", age: 2, state: { operation: "with_reviewer", finance: "with_reviewer", smt: "draft" } }));
  if (persona === "ceo") {
    cycles.push(makeCycle(FTE_CYCLE_IDS.lpsThis, "LPS", now, { status: "with_ceo", age: 3 }));
    cycles.push(makeCycle(FTE_CYCLE_IDS.lsbThis, "LSB", now, { status: "with_ceo", age: 2 }));
  }

  /* Reading. */

  function deptActions(cycle: Cycle, d: Dept): string[] {
    if (cycle.status !== "preparing") return [];
    const out: string[] = [];
    if (grant.initiator) {
      if (d.status === "draft" || d.status === "returned") out.push("upload", "save", "send");
      if (d.status === "with_reviewer") out.push("recall");
      if (d.status === "not_applicable") out.push("reopen");
    }
    if (d.status === "with_reviewer" && seats.get(d.key) === me.id) out.push("sign", "return");
    return out;
  }

  const summary = (c: Cycle) => {
    const mine = c.depts.filter((d) => seesDept(d.key));
    const todo: string[] = [];
    if (c.status === "preparing")
      for (const d of mine) {
        if (grant.initiator && (d.status === "draft" || d.status === "returned"))
          todo.push(`${d.status === "returned" ? "Correct" : "Prepare"} ${fteDepartmentName(d.key)}`);
        if (d.status === "with_reviewer" && seats.get(d.key) === me.id) todo.push(`Review ${fteDepartmentName(d.key)}`);
      }
    if (c.status === "with_ceo" && grant.ceo) todo.push("Approve the company report");
    return {
      id: c.id,
      reference: fteReference(c.company, c.period),
      company: c.company,
      companyName: FTE_COMPANIES[c.company],
      period: c.period,
      status: c.status,
      round: c.round,
      updatedAt: c.updatedAt,
      departments: mine.map((d) => ({ key: d.key, status: d.status })),
      todo,
    };
  };

  /** Payroll lines of a month, with how far each has got (the tracker's source). */
  function paidLines(period: string) {
    const status = (c: Cycle, d: Dept) =>
      c.status === "approved" ? "approved" : c.status === "with_ceo" ? "with_ceo" : d.status === "reviewed" ? "reviewed" : d.status === "with_reviewer" ? "with_reviewer" : "with_hr";
    return cycles
      .filter((c) => c.period === period)
      .flatMap((c) =>
        c.depts.flatMap((d) => {
          const sent = d.versions.find((v) => v.version === d.version);
          const imp = d.status === "draft" || d.status === "returned" ? d.draft.import : sent?.parts.applicable ? sent.parts.import : null;
          return (imp?.lines ?? []).map((l) => ({
            code: l.code,
            name: l.name,
            cycleId: c.id,
            reference: fteReference(c.company, c.period),
            company: c.company,
            companyName: FTE_COMPANIES[c.company],
            department: d.key,
            departmentName: fteDepartmentName(d.key),
            status: status(c, d),
            nettSen: l.figures.nett,
          }));
        }),
      );
  }

  const directory = [
    ...DEMO_STAFF.map((s, i) => ({ id: 900951 + i, code: s.code, name: s.name, type: s.type, department: directoryDepartment[s.department] })),
    { id: 900999, ...DEMO_MISSING },
  ];

  function tracker(period: string) {
    const rows = new Map<string, Json & { payments: Json[]; notes: string[]; state: string; name: string }>();
    for (const l of paidLines(period)) {
      const person = directory.find((p) => p.code === l.code);
      const key = person ? `e${person.id}` : `c${l.code}`;
      const row = rows.get(key) ?? {
        key,
        employeeId: person?.id ?? null,
        code: l.code,
        name: person?.name ?? l.name,
        directoryType: person?.type ?? null,
        directoryDepartment: person?.department ?? null,
        payments: [],
        state: "in_progress",
        notes: person ? [] : ["Not in the Employee Directory."],
      };
      const { code: _c, name: _n, ...payment } = l;
      row.payments.push(payment);
      rows.set(key, row);
    }
    for (const row of rows.values())
      row.state = !row.employeeId ? "not_in_directory" : row.payments.some((p) => p.status === "approved") ? "paid" : "in_progress";
    for (const p of directory) {
      if (rows.has(`e${p.id}`)) continue;
      rows.set(`e${p.id}`, {
        key: `e${p.id}`,
        employeeId: p.id,
        code: p.code,
        name: p.name,
        directoryType: p.type,
        directoryDepartment: p.department,
        payments: [],
        state: "not_included",
        notes: ["Active in the Employee Directory this month, but not in any FTE & ICS payroll file yet."],
      });
    }
    const order: Record<string, number> = { not_included: 0, not_in_directory: 1, in_progress: 2, paid: 3 };
    return [...rows.values()].sort((a, b) => order[a.state] - order[b.state] || a.name.localeCompare(b.name));
  }

  function detail(c: Cycle) {
    const departments = c.depts
      .filter((d) => seesDept(d.key))
      .map((d) => {
        const latest = d.versions.find((v) => v.version === d.version) ?? null;
        const seat = seats.get(d.key) ?? null;
        const actions = deptActions(c, d);
        const draft = grant.initiator ? d.draft : null;
        return {
          key: d.key,
          name: fteDepartmentName(d.key),
          status: d.status,
          lockVersion: d.lockVersion,
          version: d.version,
          reviewer: seat ? { id: seat, name: nameOf(seat) } : null,
          returnReason: d.returnReason,
          returnedBy: d.returnedBy,
          draft,
          draftTotals: draft?.applicable && draft.import ? fteDepartmentTotals(fteFinalParts(draft)) : null,
          sendProblems: draft ? fteSendProblems(draft) : [],
          sent: latest
            ? {
                ...latest,
                submittedBy: nameOf(latest.submittedBy),
                submittedById: latest.submittedBy,
                reviewer: latest.reviewerId ? nameOf(latest.reviewerId) : null,
              }
            : null,
          history: d.versions.map((v) => ({
            version: v.version,
            submittedBy: nameOf(v.submittedBy),
            submittedAt: v.submittedAt,
            reviewer: v.reviewerId ? nameOf(v.reviewerId) : null,
            reviewedAt: v.reviewedAt,
            fileName: v.parts.applicable ? v.parts.import.fileName : null,
            fileId: v.parts.applicable ? v.parts.import.fileId : null,
          })),
          actions,
          signBlocked: null,
        };
      });
    return {
      cycle: {
        id: c.id,
        reference: fteReference(c.company, c.period),
        company: c.company,
        companyName: FTE_COMPANIES[c.company],
        period: c.period,
        status: c.status,
        round: c.round,
        lockVersion: c.lockVersion,
        createdAt: c.createdAt,
        approvedAt: c.approvedAt,
      },
      you: { ...grant, canEdit: true },
      departments,
      ceo: { id: ceoId, name: nameOf(ceoId), problem: null },
      rounds: seesAll ? c.rounds.map((r) => ({ ...r, decidedBy: r.decidedBy ? nameOf(r.decidedBy) : null })) : [],
      ceoActions: c.status === "with_ceo" && grant.ceo ? ["approve", "reject"] : [],
      ceoBlocked: null,
      events: c.events.filter((e) => !e.department || seesDept(e.department)),
      staffNotes: Object.fromEntries(departments.map((d) => [d.key, {}])),
      notIncluded: seesAll ? tracker(c.period).filter((r) => r.state === "not_included").length : null,
    };
  }

  /* Answering. */

  const findCycle = (id: string) => cycles.find((c) => String(c.id) === id && (seesAll || c.depts.some((d) => seesDept(d.key))));
  const eventOf = (c: Cycle, department: string | null, action: string, comment = "") => {
    const at = nowIso();
    c.events.push({ id: nextEventId++, department, action, actorName: me.name, comment, at });
    c.updatedAt = at;
  };
  /** The department a write names, checked like the server's lockDept. */
  function deptFor(c: Cycle, key: string, body: Json | null): Dept | SandboxResponse {
    const d = c.depts.find((x) => x.key === key);
    if (!d || !seesDept(key)) return notFound("Department");
    if (Number(body?.lockVersion) !== d.lockVersion) return refuse(409, "Someone else changed this department. Reload and try again.");
    return d;
  }
  const bump = (d: Dept, changes: Partial<Dept>) => Object.assign(d, changes, { lockVersion: d.lockVersion + 1 });

  const access = { mode: "edit" as const };
  routes.json("/api/auth/fte-ics-access", access);
  routes.json(`${API}/session`, {
    ...access,
    workflow: {
      ...grant,
      departments: FTE_DEPARTMENTS.map((d) => ({ key: d.key, name: d.name, reviewer: { id: seats.get(d.key)!, name: nameOf(seats.get(d.key)) } })),
      ceos: [{ id: ceoId, name: nameOf(ceoId) }],
    },
  });

  routes.get(`${API}/cycles`, () => ({
    cycles: [...cycles]
      .filter((c) => seesAll || c.depts.some((d) => seesDept(d.key)))
      .sort((a, b) => b.period.localeCompare(a.period) || a.company.localeCompare(b.company))
      .map(summary),
  }));

  routes.add("POST", `${API}/cycles`, (req) => {
    if (!grant.initiator) return refuse(403, "Only HR (Payroll Initiator) can open a payroll cycle.");
    const company = String(req.body?.company ?? "") as FteCompany;
    const period = String(req.body?.period ?? "");
    if (!(company in FTE_COMPANIES)) return refuse(400, "Check the details and try again.");
    const problem = ftePeriodProblem(period);
    if (problem) return refuse(400, problem);
    const existing = cycles.find((c) => c.company === company && c.period === period);
    if (existing) return { status: 409, body: { error: "This company and month already has a payroll cycle.", details: { id: existing.id } } };
    const at = nowIso();
    const cycle: Cycle = {
      id: nextCycleId++, company, period, status: "preparing", round: 0, lockVersion: 1, createdAt: at, updatedAt: at,
      approvedAt: null, rounds: [], events: [],
      depts: FTE_DEPARTMENT_KEYS.map((k) => ({ key: k, status: "draft", lockVersion: 1, version: 0, draft: emptyFteDraft(), returnReason: null, returnedBy: null, versions: [] })),
    };
    eventOf(cycle, null, "opened");
    cycles.push(cycle);
    return created({ id: cycle.id });
  });

  routes.add("GET", `${API}/cycles/:id`, (_req, m) => {
    const c = findCycle(m[1]);
    return c ? ok(detail(c)) : notFound("Payroll cycle");
  });

  // Upload: no file leaves the learner's computer. The screen sends no cells
  // in a lesson; the demo Infotech file for this company, month and
  // department is read here instead, by the same parser the server uses.
  routes.add("POST", `${API}/cycles/:id/departments/:dept/upload`, (req, m) => {
    if (!grant.initiator) return refuse(403, "Only HR (Payroll Initiator) can upload payroll.");
    const c = findCycle(m[1]);
    if (!c) return notFound("Payroll cycle");
    const d = deptFor(c, m[2], req.body);
    if (!("key" in d)) return d;
    if (!deptActions(c, d).includes("upload")) return refuse(409, "This department can't take a new file now.");
    const imp = demoImport(c.company, c.period, d.key, nextFileId++, c.company === "LSB" && d.key === "operation");
    bump(d, { draft: { applicable: true, reason: "", import: imp, warningsAccepted: false } });
    const count = (level: string) => imp.problems.filter((p) => p.level === level).length;
    eventOf(c, d.key, "uploaded", `${imp.fileName} · ${imp.lines.length} employees · ${count("error")} errors, ${count("warning")} warnings`);
    return ok({ problems: imp.problems, lines: imp.lines.length });
  });

  routes.add("PUT", `${API}/cycles/:id/departments/:dept`, (req, m) => {
    if (!grant.initiator) return refuse(403, "Only HR (Payroll Initiator) can prepare payroll.");
    const c = findCycle(m[1]);
    if (!c) return notFound("Payroll cycle");
    const d = deptFor(c, m[2], req.body);
    if (!("key" in d)) return d;
    if (!deptActions(c, d).includes("save")) return refuse(409, "This department can't be changed now.");
    bump(d, {
      draft: {
        ...d.draft,
        applicable: req.body?.applicable !== false,
        reason: String(req.body?.reason ?? "").slice(0, 500),
        warningsAccepted: req.body?.warningsAccepted === true,
      },
    });
    return ok({ ok: true });
  });

  routes.add("POST", `${API}/cycles/:id/departments/:dept/actions`, (req, m) => {
    const c = findCycle(m[1]);
    if (!c) return notFound("Payroll cycle");
    const d = deptFor(c, m[2], req.body);
    if (!("key" in d)) return d;
    const action = String(req.body?.action ?? "");
    const comment = String(req.body?.comment ?? "").trim();
    if (!deptActions(c, d).includes(action))
      return refuse(409, "That step isn't available for this department now. Reload to see where it is.");
    switch (action) {
      case "send": {
        const problems = fteSendProblems(d.draft);
        if (problems.length) return refuse(400, problems.join(" "));
        const parts = fteFinalParts(d.draft);
        const version = d.version + 1;
        const v: Version = {
          version, parts, totals: fteDepartmentTotals(parts), submittedBy: me.id, submittedAt: nowIso(),
          reviewerId: null, reviewedAt: null, reviewNote: null,
        };
        d.versions.push(v);
        if (fteNothingToReviewDraft(d.draft)) {
          bump(d, { status: "not_applicable", version, returnReason: null, returnedBy: null });
          eventOf(c, d.key, "not_applicable", d.draft.reason.trim());
          sendToCeo(c, me.name);
          break;
        }
        bump(d, { status: "with_reviewer", version, returnReason: null, returnedBy: null });
        eventOf(c, d.key, "sent", `Version ${version} to ${nameOf(seats.get(d.key))}`);
        break;
      }
      case "recall":
      case "reopen":
        bump(d, { status: "draft" });
        eventOf(c, d.key, action === "recall" ? "recalled" : "reopened", comment);
        break;
      case "sign": {
        const v = d.versions.find((x) => x.version === d.version);
        if (!v) return refuse(409, "Nothing was sent for review.");
        Object.assign(v, { reviewerId: me.id, reviewedAt: nowIso(), reviewNote: comment || null });
        bump(d, { status: "reviewed" });
        eventOf(c, d.key, "reviewed", comment);
        sendToCeo(c, me.name);
        break;
      }
      case "return":
        if (comment.length < MIN_REASON) return refuse(400, "Give HR a reason for returning it.");
        bump(d, { status: "returned", returnReason: comment, returnedBy: "reviewer" });
        eventOf(c, d.key, "returned", comment);
        break;
    }
    return ok({ ok: true });
  });

  routes.add("POST", `${API}/cycles/:id/actions`, (req, m) => {
    const c = findCycle(m[1]);
    if (!c) return notFound("Payroll cycle");
    if (Number(req.body?.lockVersion) !== c.lockVersion) return refuse(409, "This payroll changed. Reload and try again.");
    if (c.status !== "with_ceo" || !grant.ceo)
      return refuse(409, "Only the CEO can decide this report, and only while it is with the CEO.");
    const round = c.rounds[c.rounds.length - 1];
    const comment = String(req.body?.comment ?? "").trim();
    const at = nowIso();
    if (req.body?.action === "reject") {
      if (comment.length < MIN_REASON) return refuse(400, "Give a reason for rejecting the report.");
      const reviewed = round.rows.filter((r) => r.status === "reviewed").map((r) => r.department as string);
      const chosen = [...new Set(Array.isArray(req.body?.departments) ? req.body.departments.map(String) : [])];
      if (!chosen.length || chosen.some((k) => !reviewed.includes(k)))
        return refuse(400, "Choose at least one reviewed department to send back to HR.");
      Object.assign(round, { decision: "rejected", decidedBy: me.id, decidedAt: at, reason: comment, returnedDepartments: chosen });
      for (const d of c.depts) if (chosen.includes(d.key)) bump(d, { status: "returned", returnReason: comment, returnedBy: "ceo" });
      Object.assign(c, { status: "preparing", lockVersion: c.lockVersion + 1 });
      eventOf(c, null, "ceo_rejected", `${chosen.map(fteDepartmentName).join(", ")}: ${comment}`);
      return ok({ ok: true });
    }
    if (req.body?.action !== "approve") return refuse(400, "Check the details and try again.");
    Object.assign(round, { decision: "approved", decidedBy: me.id, decidedAt: at, reason: comment || null });
    Object.assign(c, { status: "approved", approvedAt: at, lockVersion: c.lockVersion + 1 });
    eventOf(c, null, "approved", comment);
    return ok({ ok: true });
  });

  routes.get(`${API}/approved`, (req) => {
    const q = req.query;
    const allowed = seesAll ? (FTE_DEPARTMENT_KEYS as string[]) : grant.reviewerDepartments;
    const search = (q.get("q") ?? "").trim().toLowerCase();
    let id = 990001;
    const lines = cycles
      .filter((c) => c.status === "approved")
      .sort((a, b) => b.period.localeCompare(a.period) || a.company.localeCompare(b.company))
      .flatMap((c) => {
        const round = c.rounds[c.rounds.length - 1];
        return round.rows.flatMap((r) =>
          r.parts.applicable && allowed.includes(r.department)
            ? r.parts.import.lines.map((l) => ({
                id: id++,
                cycleId: c.id,
                reference: fteReference(c.company, c.period),
                company: c.company,
                period: c.period,
                department: r.department,
                code: l.code,
                name: l.name,
                figures: l.figures,
                additionItems: l.additionItems,
                deductionItems: l.deductionItems,
                approvedAt: c.approvedAt,
              }))
            : [],
        );
      });
    const periods = [...new Set(lines.map((l) => l.period))];
    const shown = lines.filter(
      (l) =>
        (!q.get("company") || l.company === q.get("company")) &&
        (!q.get("from") || l.period >= q.get("from")!) &&
        (!q.get("to") || l.period <= q.get("to")!) &&
        (!q.get("department") || l.department === q.get("department")) &&
        (!search || l.code.toLowerCase().includes(search) || l.name.toLowerCase().includes(search)),
    );
    return { lines: shown, truncated: false, periods };
  });

  routes.add("GET", `${API}/tracker`, (req) => {
    if (!seesAll) return notFound("Page");
    const period = req.query.get("period") ?? "";
    if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(period)) return refuse(400, "Choose a month.");
    // Everyone in the demo directory is active in every month the lessons show.
    return ok({ period, rows: tracker(period) });
  });
}

/** For lesson text: "December 2026". */
export const fteMonthLabel = (offset: 0 | -1) => ftePeriodLabel(offset === 0 ? fteThisMonth() : fteLastMonth());
