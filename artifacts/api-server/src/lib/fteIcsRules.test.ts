import { test } from "node:test";
import assert from "node:assert/strict";
import {
  FTE_REMARK_MAX,
  fteCleanRemark,
  fteCompanyTotals,
  fteCycleProblems,
  fteDepartmentTotals,
  fteFinalParts,
  fteImportBlocked,
  ftePeriodProblem,
  fteReadyForCeo,
  fteSendProblems,
  parseFteExcel,
  type FteDraft,
} from "@workspace/db/fte-ics";
import { open, seal } from "./fteIcsCrypto";
import { activeIn, codeKey, lineNotes, matcher, type DirectoryPerson } from "./fteIcsStaff";

/* Synthetic copies of the Infotech Monthly PayRoll Summary (Format 2) layout
   Jason sent on 18 Dec 2026. No real names or salaries. */

const header = [
  "No", "Code", "Emp. Name", "Tot Sal", "Additions", "Amount", "Deductions", "Amount",
  "Emp EPF", "Emp SOCSO", "Emp EIS", "Emp PCB", "CP38", "Zakat", "Nett Wages",
  "Emplyr EPF", "Emplyr SOCSO", "Emplyr EIS", "Emplyr PCB", "SKBBK", "HRDF", "Total Cost",
];
const blank = () => Array<null>(22).fill(null);
const row = (values: Record<number, unknown>) => {
  const r: unknown[] = blank();
  for (const [i, v] of Object.entries(values)) r[Number(i)] = v;
  return r;
};
// tot 800, emp epf 88, socso 3.95, eis 1.5, skbbk 4.2 → nett 702.35; employer 104 + 13.85 + 1.5 → cost 919.35; hrdf 8
const person = (no: number, code: string, name: string, extra: Record<number, unknown> = {}) =>
  row({ 0: no, 1: `  ${code}`, 2: name, 3: 800, 4: " ", 5: 0, 6: " ", 7: 0, 8: 88, 9: 3.95, 10: 1.5, 11: 0, 12: 0, 13: 0, 14: 702.35, 15: 104, 16: 13.85, 17: 1.5, 18: 0, 19: 4.2, 20: 8, 21: 919.35, ...extra });

function sheet(people: unknown[][], opts: { company?: string; month?: string; total?: Record<number, unknown>; costHrdf?: number } = {}) {
  const n = people.filter((p) => typeof p[0] === "number").length;
  const total = row({ 2: "Total:", 3: 800 * n, 5: 0, 7: 0, 8: 88 * n, 9: 3.95 * n, 10: 1.5 * n, 11: 0, 12: 0, 13: 0, 14: 702.35 * n, 15: 104 * n, 16: 13.85 * n, 17: 1.5 * n, 18: 0, 19: 4.2 * n, 20: 8 * n, 21: 919.35 * n, ...opts.total });
  return [
    row({ 0: opts.company ?? "Lenog Plant Services Sdn Bhd" }),
    blank(),
    row({ 0: `Monthly PayRoll Summary (Format 2) Report (By Individual) End Pay - MONTH [${opts.month ?? "December- 2026"}]'` }),
    blank(),
    row({ 1: "Date:18/12/2026" }),
    row({ 8: "Employee", 15: "Employer" }),
    header,
    row({ 0: `Company Name : ${opts.company ?? "Lenog Plant Services Sdn Bhd"}` }),
    ...people,
    total,
    row({ 2: "Total Cost + HRDF Amount :", 20: opts.costHrdf ?? 927.35 * n }),
  ];
}

const file = { fileId: 7, fileName: "ops.xlsx" };

test("reads the usual format: every column, the totals and the header", () => {
  const imp = parseFteExcel(sheet([person(1, "LENOG001", "Staff One"), row({ 4: "Sub Total:", 5: 0, 7: 0 })]), file);
  assert.deepEqual(imp.problems, []);
  assert.equal(imp.company, "Lenog Plant Services Sdn Bhd");
  assert.equal(imp.period, "2026-12");
  assert.equal(imp.reportDate, "2026-12-18");
  assert.equal(imp.lines.length, 1);
  const l = imp.lines[0];
  assert.equal(l.code, "LENOG001");
  assert.equal(l.figures.totSal, 80000);
  assert.equal(l.figures.nett, 70235);
  assert.equal(l.figures.skbbk, 420);
  assert.equal(l.figures.totalCost, 91935);
  assert.equal(imp.totalCostWithHrdf, 92735);
  assert.deepEqual(fteCycleProblems(imp, "LPS", "2026-12"), []);
});

test("keeps every Addition and Deduction item, including continuation rows", () => {
  const imp = parseFteExcel(
    sheet(
      [
        person(1, "LENOG001", "Staff One", { 3: 700, 4: "Allowance", 5: 60 }),
        row({ 4: "Claim", 5: 40, 6: "Advance", 7: 0 }),
        row({ 4: "Sub Total:", 5: 100, 7: 0 }),
      ],
      { total: { 3: 700, 5: 100 } },
    ),
    file,
  );
  assert.equal(imp.lines[0].additionItems.length, 2);
  assert.equal(imp.lines[0].figures.additions, 10000);
  assert.ok(!fteImportBlocked(imp), JSON.stringify(imp.problems));
});

test("errors: totals that don't add up, wrong company or month, missing columns", () => {
  const off = parseFteExcel(sheet([person(1, "LENOG001", "Staff One")], { total: { 14: 999 } }), file);
  assert.ok(off.problems.some((p) => p.level === "error" && /Total row/.test(p.message)));
  const lsb = parseFteExcel(sheet([person(1, "LENOG001", "Staff One")], { company: "Lenog Sdn Bhd", month: "November- 2026" }), file);
  const cycle = fteCycleProblems(lsb, "LPS", "2026-12");
  assert.equal(cycle.length, 2);
  assert.deepEqual(fteCycleProblems(lsb, "LSB", "2026-11"), []);
  const broken = parseFteExcel([["Code", "Emp. Name", "Nett Wages"]], file);
  assert.ok(fteImportBlocked(broken));
  const twice = parseFteExcel(sheet([person(1, "LENOG001", "A"), person(2, "LENOG001", "B")]), file);
  assert.ok(twice.problems.some((p) => /twice/.test(p.message)));
});

test("warnings: a Nett Wages that doesn't work out needs HR to confirm", () => {
  const imp = parseFteExcel(sheet([person(1, "LENOG001", "Staff One", { 14: 705 })], { total: { 14: 705 } }), file);
  assert.ok(!fteImportBlocked(imp));
  const draft: FteDraft = { applicable: true, reason: "", import: imp, warningsAccepted: false };
  assert.equal(fteSendProblems(draft).length, 1);
  assert.deepEqual(fteSendProblems({ ...draft, warningsAccepted: true }), []);
});

test("department and company totals; ready for the CEO only when all are reviewed", () => {
  const imp = parseFteExcel(sheet([person(1, "A1", "One"), person(2, "A2", "Two")]), file);
  const parts = fteFinalParts({ applicable: true, reason: "", import: imp, warningsAccepted: false });
  const t = fteDepartmentTotals(parts);
  assert.equal(t.pax, 2);
  assert.equal(t.figures.nett, 140470);
  assert.equal(t.costWithHrdf, 185470);
  const none = fteFinalParts({ applicable: false, reason: "No staff", import: null, warningsAccepted: false });
  assert.equal(fteCompanyTotals([parts, none, parts]).pax, 4);
  assert.equal(fteReadyForCeo(["reviewed", "reviewed", "not_applicable", "reviewed", "reviewed"]), true);
  assert.equal(fteReadyForCeo(["reviewed", "with_reviewer", "reviewed", "reviewed", "reviewed"]), false);
  assert.equal(fteReadyForCeo(["not_applicable", "not_applicable", "not_applicable", "not_applicable", "not_applicable"]), false);
  assert.deepEqual(fteSendProblems({ applicable: false, reason: "", import: null, warningsAccepted: false }).length, 1);
});

test("payroll months", () => {
  const now = new Date("2026-12-18T07:00:00Z");
  assert.equal(ftePeriodProblem("2026-12", now), null);
  assert.equal(ftePeriodProblem("2027-01", now), null);
  assert.ok(ftePeriodProblem("2027-02", now));
  assert.ok(ftePeriodProblem("2023-12", now));
  assert.ok(ftePeriodProblem("2026-13", now));
});

test("files round trip encrypted, and tampering is refused", () => {
  const plain = Buffer.from("PK\u0003\u0004 payroll");
  const sealed = seal(plain);
  assert.notDeepEqual(sealed.content, plain);
  assert.deepEqual(open(sealed), plain);
  const bad = { ...sealed, content: Buffer.from(sealed.content) };
  bad.content[0] ^= 1;
  assert.throws(() => open(bad));
});

test("staff tracker: codes match with or without dashes and leading zeros", () => {
  assert.equal(codeKey("LENOG042"), codeKey("LENOG-42"));
  assert.equal(codeKey(" lenog-042 "), "LENOG42");
  const dir: DirectoryPerson[] = [
    { id: 1, code: "LENOG-042", name: "Staff One", type: "FTE", department: "Operation", joinDate: "2025-01-01", exitDate: null },
    { id: 2, code: "MGT-0001", name: "Staff Two", type: "ICS", department: null, joinDate: null, exitDate: "2026-10-31" },
  ];
  const match = matcher(dir);
  assert.equal(match({ code: "LENOG042", name: "X" }).how, "code");
  assert.equal(match({ code: "OTHER9", name: "staff two" }).how, "name");
  assert.equal(match({ code: "NEW1", name: "Nobody" }).person, null);
  assert.ok(lineNotes({ code: "MGT0001", name: "Staff Two" }, match({ code: "MGT0001", name: "Staff Two" }), "2026-12").some((n) => /Left/.test(n)));
  assert.equal(activeIn(dir[0], "2026-12"), true);
  assert.equal(activeIn(dir[1], "2026-12"), false);
});

test("a remark is kept as HR typed it, trimmed, and only on a department with staff", () => {
  assert.equal(fteCleanRemark("  \r\n1. PRORATED BASIC SALARY   \r\n   ON 1.11.2026  \n\n"), "1. PRORATED BASIC SALARY\n   ON 1.11.2026");
  assert.equal(fteCleanRemark(undefined), "");
  assert.equal(fteCleanRemark("x".repeat(FTE_REMARK_MAX + 50)).length, FTE_REMARK_MAX);
  const imp = { fileId: 1, fileName: "a.xlsx", lines: [], problems: [] } as never;
  const parts = fteFinalParts({ applicable: true, reason: "", import: imp, warningsAccepted: false, remark: " Note \n" });
  assert.equal(parts.applicable && parts.remark, "Note");
  const none = fteFinalParts({ applicable: true, reason: "", import: imp, warningsAccepted: false, remark: "   " });
  assert.equal(none.applicable && "remark" in none, false);
  const na = fteFinalParts({ applicable: false, reason: "No staff", import: null, warningsAccepted: false, remark: "x" });
  assert.equal("remark" in na, false);
});
