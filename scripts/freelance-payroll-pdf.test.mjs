// Synthetic fixtures only. Requires pdftotext/pdfinfo (as the payroll browser QA does).
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";

const require = createRequire(
  new URL("../artifacts/data-app/package.json", import.meta.url),
);
const buildRequire = createRequire(
  new URL("../artifacts/api-server/package.json", import.meta.url),
);
const built = await buildRequire("esbuild").build({
  stdin: {
    contents: `
      export * from "./artifacts/data-app/src/lib/freelance-payroll-pdf";
      export * from "./artifacts/data-app/src/lib/freelance-payroll-register-pdf";
      export * from "./artifacts/data-app/src/lib/freelance-payroll-register";
      export * from "./artifacts/data-app/src/lib/freelance-payroll-batch-export";
    `,
    resolveDir: process.cwd(),
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "cjs",
  external: ["jspdf", "jspdf-autotable"],
  write: false,
});
const mod = { exports: {} };
new Function("require", "module", "exports", built.outputFiles[0].text)(
  require,
  mod,
  mod.exports,
);
const {
  createPayrollPdf,
  payrollPdfFileName,
  createPayrollRegisterPdf,
  payrollRegisterPdfFileName,
  filterPayrollRecords,
  summarizePayroll,
  createPayrollBatchReportPdf,
} = mod.exports;
function record(id) {
  return {
    id,
    categoryName: "Synthetic Project",
    subtotal: "260.00",
    grandTotal: "255.00",
    approvedAt: id % 2 ? null : "2026-10-30T12:00:00Z",
    approvedByName: id % 2 ? null : "QA Approver",
    details: {
      manpowerId: id,
      categoryId: 1,
      name: `Synthetic Contractor ${id}`,
      nric: `QA-NRIC-${id}`,
      bankName: "Synthetic Bank",
      bankAccount: "00005550123",
      position: "Technician",
      pic: "QA PIC",
      reference: "QA-REF-01",
      mode: "hourly",
      rate: 20,
      hours1: 8,
      hours15: 2,
      hours2: 1,
      adjustment: -10,
      adjustment2: 5,
      remark: `ROW-${String(id).padStart(3, "0")}`,
      year: 2026,
      month: 10,
    },
  };
}
await mkdir("tmp", { recursive: true });
const logo =
  "data:image/jpeg;base64," +
  (await readFile("attached_assets/logo_lenog_1783142058982.jpeg")).toString(
    "base64",
  );
async function checkPdf(name, records, workflow) {
  const doc = createPayrollPdf(
    records,
    "QA Preparer",
    "2026 - October - Selected entries",
    "2026-01-02T09:00:00Z",
    workflow?.rejected
      ? { paymentStatus: "PENDING", paymentDate: null }
      : { paymentStatus: "DONE", paymentDate: "2026-11-02" },
    workflow,
    { logo, payrollReference: "IC-000123" },
  );
  const file = `tmp/${name}.pdf`;
  await writeFile(file, Buffer.from(doc.output("arraybuffer")));
  const text = execFileSync("pdftotext", ["-layout", file, "-"], {
    encoding: "utf8",
  });
  for (const expected of [
    "LENOG SDN BHD",
    "Name",
    "NRIC",
    "Bank Details",
    "Rate (RM)",
    "1.0x Hours",
    "1.5x Hours",
    "2.0x Hours",
    "Subtotal (RM)",
    "Adjustment 1 (RM)",
    "Adjustment 2 (RM)",
    "Grand Total (RM)",
    "Remark",
    "00005550123",
    "255.00",
    "-10.00",
    "Prepared by",
    "Approved by",
    "QA Preparer",
    workflow?.rejected ? "Approval: Rejected" : "Awaiting approval",
    "Payroll reference: IC-000123",
    "Payroll year:",
    "Payroll period:",
    "Contract subtotal (RM)",
    "Contract / reference groups",
    "Payroll entries",
    "Overall payroll total",
    workflow?.rejected ? "Payment status: Pending" : "Payment status: Done",
    workflow?.rejected ? "Payment date: Not set" : "Payment date: 2026-11-02",
  ]) {
    assert.ok(text.includes(expected), `Missing ${expected}`);
  }
  assert.match(
    execFileSync("pdfinfo", [file], { encoding: "utf8" }),
    /Page size:\s+1190\.55 x 841\.89 pts \(A3\)/,
  );
  assert.ok(
    text.indexOf("LENOG SDN BHD") <
      text.indexOf("INDEPENDENT CONTRACTOR PAYROLL REPORT"),
  );
  const headings = text.split("\n").find((line) => line.includes("1.0x Hours"));
  const ordered = [
    "No.",
    "Name",
    "NRIC",
    "Bank Details",
    "Rate (RM)",
    "1.0x Hours",
    "1.5x Hours",
    "2.0x Hours",
    "Subtotal (RM)",
    "Adjustment 1 (RM)",
    "Adjustment 2 (RM)",
    "Grand Total (RM)",
    "Remark",
  ];
  let previous = -1;
  for (const column of ordered) {
    const current = headings.indexOf(column);
    assert.ok(current > previous, `Column out of order or missing: ${column}`);
    previous = current;
  }
  assert.match(
    text,
    /20\.00\s+8\s+2\s+1\s+260\.00\s+-10\.00\s+5\.00\s+255\.00/,
  );
  return { doc, text };
}
const single = await checkPdf("ic-payroll-selected-qa", [record(1)]);
assert.ok(
  single.text.includes("02/01/2026"),
  "Report should keep its original preparation date",
);
assert.equal(single.doc.getNumberOfPages(), 1);
assert.match(single.text, /Contract \/ Reference: QA-REF-01/);
assert.match(single.text, /Payroll year: 2026/);
assert.match(single.text, /Payroll period: October 2026/);
assert.match(
  single.text,
  /Manpower entries: 1\s+Contract subtotal \(RM\)\s+255\.00/,
);
assert.match(single.text, /GRAND TOTAL: RM 255\.00/);
assert.ok(
  Buffer.from(single.doc.output("arraybuffer")).includes(
    Buffer.from("/Subtype /Image"),
  ),
);
assert.ok(
  !single.text.includes("ROW-002"),
  "Selection includes an unselected record",
);
const rejected = await checkPdf("ic-payroll-rejected-qa", [record(1)], {
  approved: {
    userId: 1,
    name: "QA Approver",
    signedAt: "2026-10-30T12:00:00Z",
    image: null,
  },
  rejected: {
    userId: 2,
    name: "QA Finaliser",
    position: "HR",
    rejectedAt: "2026-10-31T12:00:00Z",
    step: "finalisation",
    reason: "Check the payment details.",
  },
});
assert.ok(rejected.text.includes("Check the payment details."));
assert.ok(
  rejected.text.includes("QA Approver"),
  "Retain the approval signature",
);
assert.ok(!rejected.text.includes("Approval: Approved by"));

const mixedRows = Array.from({ length: 7 }, (_, index) => record(index + 1));
mixedRows[0].details.reference = "QA-REF-10";
mixedRows[1].details.categoryId = 2;
mixedRows[1].categoryName = "Second Project";
mixedRows[1].details.reference = "QA-REF-02";
mixedRows[2].details.reference = " qa-ref-10 ";
mixedRows[2].details.projectCode = "P25-20";
mixedRows[2].details.month = 2;
mixedRows[2].details.year = 2025;
mixedRows[3].details.reference = "QA-REF-02";
mixedRows[4].details.reference = " ";
mixedRows[4].details.remark += " QA-REF-02";
mixedRows[5].details.reference = "";
mixedRows[5].details.projectCode = "P26-01";
delete mixedRows[6].details.reference;
for (const [index, total] of [
  "255.00",
  "255.01",
  "-0.02",
  "10.04",
  "120.06",
  "0.10",
  "0.20",
].entries())
  mixedRows[index].grandTotal = total;
const originalMixed = structuredClone(mixedRows);
const mixed = await checkPdf("ic-payroll-mixed-references-qa", mixedRows);
assert.deepEqual(mixedRows, originalMixed);
assert.match(mixed.text, /Payroll year: 2025, 2026/);
assert.match(mixed.text, /Payroll period: February 2025, October 2026/);
assert.match(
  mixed.text,
  /Contract \/ reference groups\s+Payroll entries\s+Overall payroll total\s+5\s+7\s+RM 640\.39/,
);
assert.match(mixed.text, /GRAND TOTAL: RM 640\.39/);
assert.match(mixed.text, /Project code: P25-20/);
const sections = mixed.text
  .split(/^\s*(?:Contract \/ Reference: |Unassigned \/ No Reference)/gm)
  .slice(1);
const expectedGroups = [
  ["P26-01", "Synthetic Project", [6], "0.10"],
  ["QA-REF-02", "Second Project", [2], "255.01"],
  ["QA-REF-02", "Synthetic Project", [4], "10.04"],
  ["QA-REF-10", "Synthetic Project", [1, 3], "254.98"],
  ["", "Synthetic Project", [5, 7], "120.26"],
];
assert.equal(sections.length, expectedGroups.length);
for (const [
  index,
  [reference, project, ids, total],
] of expectedGroups.entries()) {
  const section = sections[index];
  if (reference) assert.ok(section.startsWith(reference));
  assert.ok(section.includes(`Contract / Project: ${project}`));
  assert.ok(section.includes("Bank Details"));
  assert.deepEqual(
    [...section.matchAll(/ROW-(\d+)/g)].map(([, id]) => Number(id)),
    ids,
  );
  const subtotal = section.match(
    /Manpower entries: (\d+)\s+Contract subtotal \(RM\)\s+(-?\d+\.\d{2})/,
  );
  assert.deepEqual(subtotal?.slice(1), [String(ids.length), total]);
}
assert.deepEqual(
  [...mixed.text.matchAll(/^\s*(\d+)\s+Synthetic Contractor\b/gm)].map(
    (match) => Number(match[1]),
  ),
  [1, 2, 3, 4, 5, 6, 7],
  "Row numbering should continue across contracts and periods",
);

const records = Array.from({ length: 90 }, (_, i) => record(i + 1));
records[89].categoryName = "Second Project";
records[89].details.reference = "QA-LUMP-SUM";
records[89].details.mode = "lump_sum";
records[89].details.remark += " " + "Long remark wraps safely. ".repeat(12);
const multi = await checkPdf("ic-payroll-multipage-qa", records);
assert.ok(multi.doc.getNumberOfPages() > 1);
assert.deepEqual(
  [...multi.text.matchAll(/ROW-(\d+)/g)]
    .map(([, id]) => Number(id))
    .sort((a, b) => a - b),
  records.map(({ id }) => id),
);
for (const expected of [
  "QA-LUMP-SUM",
  "Lump sum",
  "22950.00",
  "Second Project",
])
  assert.ok(multi.text.includes(expected), `Missing ${expected}`);
assert.deepEqual(
  [...multi.text.matchAll(/^\s*(\d+)\s+Synthetic Contractor\b/gm)].map(
    (match) => Number(match[1]),
  ),
  Array.from({ length: 90 }, (_, index) => index + 1),
);
assert.equal((multi.text.match(/Contract subtotal \(RM\)/g) || []).length, 2);
assert.match(multi.text, /GRAND TOTAL: RM 22950\.00/);
const pages = multi.text.split("\f").filter((page) => page.trim());
pages.forEach((page, i) => {
  assert.ok(page.includes(`Page ${i + 1} of ${pages.length}`));
  if (/ROW-\d/.test(page))
    assert.ok(page.includes("Bank Details"), "Missing repeated table header");
});

// Exercise the page boundary with a later group whose first remark wraps.
let groupMovedToNewPage = false;
for (const size of [16, 19, 22, 25]) {
  const leading = Array.from({ length: size }, (_, index) => record(index + 1));
  const next = record(size + 1);
  next.details.reference = "QA-Z-BOUNDARY";
  next.details.remark = "BOUNDARY-ROW " + "Wrapped remark detail. ".repeat(24);
  const report = await checkPdf(`ic-payroll-boundary-${size}-qa`, [
    ...leading,
    next,
  ]);
  const reportPages = report.text.split("\f");
  assert.equal(
    reportPages.findIndex((page) => page.includes("QA-Z-BOUNDARY")),
    reportPages.findIndex((page) => page.includes("BOUNDARY-ROW")),
  );
  const leadingEnd = `ROW-${String(size).padStart(3, "0")}`;
  groupMovedToNewPage ||= !reportPages
    .find((page) => page.includes(leadingEnd))
    .includes("QA-Z-BOUNDARY");
}
assert.ok(
  groupMovedToNewPage,
  "Expected at least one group to begin on a new page",
);
assert.ok(!payrollPdfFileName("2026 / October: Selected").match(/[/:]/));
console.log(
  "PASS: branded A3 batch PDF, single and mixed references, matching subtotals, unassigned entries, continuous numbering, original payment and approval details, and pagination with repeating headers.",
);

const registerRows = Array.from({ length: 64 }, (_, i) => record(i + 1));
for (const row of registerRows) {
  const { details } = row;
  details.month = row.id <= 60 ? 11 : 10;
  details.manpowerId = 1 + (row.id % 5);
  details.reference = "QA-FILTER-REGISTER";
  if (row.id % 2 === 0) row.batchId = 1;
  row.grandTotal = "1234.56";
}
registerRows[0].details.remark =
  "LONG-START " + "Scheduled site work. ".repeat(185) + " LONG-END";
registerRows[60].details.year = 2025;
registerRows[61].details.categoryId = 2;
registerRows[61].categoryName = "Excluded project";
registerRows[62].details.reference = "Outside search";
registerRows[62].details.remark = "Outside search";
const batchById = new Map([
  [1, { id: 1, paymentStatus: "DONE", paymentDate: "2026-11-02" }],
  [
    2,
    {
      id: 2,
      paymentStatus: "PENDING",
      paymentDate: null,
      workflow: { finalised: { expectedPaymentDate: "2026-11-02" } },
    },
  ],
]);
const filters = {
  year: 2026,
  month: "11",
  category: "1",
  approval: "DONE",
  search: " qa-filter ",
};
const selected = filterPayrollRecords(registerRows, batchById, filters);
assert.deepEqual(
  selected.map(({ id }) => id),
  Array.from({ length: 30 }, (_, i) => (i + 1) * 2),
);
assert.deepEqual(summarizePayroll(selected, batchById), {
  amount: 37036.8,
  entries: 30,
  manpower: 5,
  doneAmount: 37036.8,
  doneEntries: 30,
  pendingAmount: 0,
  pendingEntries: 0,
});
const allMonths = { ...filters, month: "all", approval: "all" };
const annualRecords = filterPayrollRecords(registerRows, batchById, allMonths);
assert.equal(annualRecords.length, 61);
async function registerPdf(name, rows, activeFilters) {
  const doc = createPayrollRegisterPdf(rows, batchById, {
    filters: activeFilters,
    contractName: "Synthetic Project",
    generatedBy: "QA Report User",
    generatedAt: new Date("2026-11-30T19:45:00Z"),
    logo,
  });
  const file = `tmp/${name}.pdf`;
  await writeFile(file, Buffer.from(doc.output("arraybuffer")));
  assert.match(
    execFileSync("pdfinfo", [file], { encoding: "utf8" }),
    /Page size:\s+1190\.55 x 841\.89 pts \(A3\)/,
  );
  return execFileSync("pdftotext", ["-layout", file, "-"], {
    encoding: "utf8",
  });
}
const filteredRegister = await registerPdf(
  "ic-payroll-filtered-register-qa",
  selected,
  filters,
);
for (const value of [
  "Independent Contractor Payroll Report",
  "November 2026",
  "Synthetic Project",
  "QA Report User",
  "01 Dec 2026, 03:45 MYT",
  "RM 37,036.80",
  "Total manpower involved",
  "QA-NRIC-60",
  "00005550123",
  "Synthetic Bank",
])
  assert.ok(
    filteredRegister.includes(value),
    "Filtered report missing " + value,
  );
assert.match(filteredRegister, /Payroll status\s+Done/);
assert.match(filteredRegister, /QA-NRIC-60\s+Synthetic Bank\s+02\/11\/2026/);
assert.doesNotMatch(
  filteredRegister,
  /QA-NRIC-61|Excluded project|Outside search/,
);
assert.match(payrollRegisterPdfFileName(filters), /2026-11\.pdf$/);
assert.match(payrollRegisterPdfFileName(allMonths), /2026\.pdf$/);

const annualRegister = await registerPdf(
  "ic-payroll-annual-register-qa",
  annualRecords,
  allMonths,
);
for (const value of [
  "All months of 2026",
  "October subtotal",
  "November subtotal",
  "LONG-START",
  "LONG-END",
  "RM 75,308.16",
])
  assert.ok(annualRegister.includes(value), "Annual report missing " + value);
assert.equal((annualRegister.match(/Grand total/g) ?? []).length, 1);
assert.match(annualRegister, /Done payroll amount\s+RM 38,271\.36/);
assert.match(annualRegister, /Pending payroll amount\s+RM 37,036\.80/);
assert.match(annualRegister, /October subtotal\s+RM 1,234\.56/);
assert.match(annualRegister, /November subtotal\s+RM 74,073\.60/);
const registerPages = annualRegister.split("\f").filter((page) => page.trim());
assert.ok(registerPages.length > 1);
for (const [i, page] of registerPages.entries()) {
  assert.ok(page.includes("Bank Details"), "Detail table header should repeat");
  assert.ok(page.includes("Payment Date"), "Payment Date should repeat");
  assert.ok(page.includes("Internal Use Only") && page.includes("01 Dec 2026"));
  assert.ok(page.includes(`Page ${i + 1} of ${registerPages.length}`));
}
const paymentRows = Array.from({ length: 7 }, (_, index) => record(index + 1));
paymentRows[0].details.scheduledPaymentDate = "2026-11-25";
paymentRows[1].details.scheduledPaymentDate = null;
paymentRows[1].workbookPayment = {
  status: "PENDING",
  paymentDate: "2026-10-01",
};
paymentRows[2].details.scheduledPaymentDate = "2026-11-15";
paymentRows[2].batchId = 1;
paymentRows[3].details.scheduledPaymentDate = "2026-10-30";
paymentRows[3].details.month = 11;
paymentRows[4].batchId = 2;
paymentRows[5].workbookPayment = {
  status: "PENDING",
  paymentDate: "2026-11-01",
};
paymentRows[6].details.scheduledPaymentDate = "2026-02-30";
for (const row of paymentRows) {
  row.details.bankAccount = `0000555012${row.id}`;
  row.details.adjustment2 = row.id;
  row.grandTotal = String(250 + row.id);
}
const originalRows = structuredClone(paymentRows);
const paymentReport = await registerPdf(
  "ic-payroll-payment-dates-qa",
  paymentRows,
  allMonths,
);
const headings = paymentReport
  .split("\n")
  .find((line) => line.includes("Payment Date"));
assert.match(
  headings,
  /No\.\s+Name\s+NRIC\s+Bank Details.*Payment Date\s+Rate \(RM\)\s+1\.0x\s+1\.5x\s+2\.0x\s+Subtotal \(RM\)\s+Adjustment 1 \(RM\)\s+Adjustment 2 \(RM\)\s+Grand Total\s+Remark/,
);
assert.match(paymentReport, /Account No\.\)\s+Hours\s+Hours\s+Hours\s+\(RM\)/);
const displayedRows = [
  ...paymentReport.matchAll(
    /^\s*(\d+)\s+Synthetic Contractor (\d+)\s+QA-NRIC-(\d+)\s+Synthetic Bank\s+(\d{2}\/\d{2}\/\d{4}|Not Set)\s+20\.00\s+8\s+2\s+1\s+260\.00\s+-10\.00\s+(\d+\.00)\s+(\d+\.00)\s+ROW-\d+\n\s+0*555012(\d+)/gm,
  ),
];
assert.deepEqual(
  displayedRows.map(
    ([, no, nameId, nricId, date, adjustment, total, bankId]) => [
      Number(no),
      Number(nameId),
      Number(nricId),
      date,
      Number(adjustment),
      Number(total),
      Number(bankId),
    ],
  ),
  [
    [4, "30/10/2026"],
    [6, "01/11/2026"],
    [3, "02/11/2026"],
    [5, "02/11/2026"],
    [1, "25/11/2026"],
    [2, "Not Set"],
    [7, "Not Set"],
  ].map(([id, date], index) => [index + 1, id, id, date, id, 250 + id, id]),
);
assert.deepEqual(paymentRows, originalRows);
assert.match(paymentReport, /Grand total\s+RM 1,778\.00/);
assert.match(
  await registerPdf("ic-payroll-empty-register-qa", [], filters),
  /No payroll entries match the selected filters/,
);
console.log(
  "PASS: register payment dates, chronological order, ties, missing dates, renumbering, row integrity, annual and monthly totals, repeated headers and empty results.",
);

const date = "2026-11-10";
const batchRows = Array.from({ length: 90 }, (_, i) => ({
  id: i + 1,
  manpowerId: i % 10,
  name: `Contractor ${i + 1}`,
  nric: `ID-${i + 1}`,
  position: "Mechanical technician",
  department: "Project",
  contract: "Plant maintenance",
  reference: `PROJECT-${i + 1}`,
  paymentDate: date,
  amount: "1234.56",
  status: "PENDING",
}));
const batchDoc = createPayrollBatchReportPdf(
  {
    filters: { paymentDate: date, department: "Project", status: "PENDING" },
    rows: batchRows,
    contractorCount: 10,
    total: 111110.4,
    generatedAt: "2026-11-09T16:04:00Z",
  },
  logo,
);
const batchFile = "tmp/ic-payroll-consolidated-batch-qa.pdf";
await writeFile(batchFile, Buffer.from(batchDoc.output("arraybuffer")));
const batchText = execFileSync("pdftotext", ["-layout", batchFile, "-"], {
  encoding: "utf8",
});
for (const content of [
  "INDEPENDENT CONTRACTOR PAYROLL BATCH REPORT",
  "LENOG SDN BHD",
  date,
  "Total contractors: 10",
  "RM 111,110.40",
  "Prepared by: HR",
  "Reviewed by: Project PIC",
  "Approved by: Authorised Approver",
])
  assert.ok(batchText.includes(content), "Batch PDF missing " + content);
assert.equal((batchText.match(/Signature:/g) ?? []).length, 3);
assert.equal((batchText.match(/Date: _/g) ?? []).length, 3);
assert.deepEqual(
  [...batchText.matchAll(/^\s*(\d+)\s+Contractor \d+/gm)].map((row) =>
    Number(row[1]),
  ),
  batchRows.map((row) => row.id),
);
const batchPages = batchText.split("\f").filter((page) => page.trim());
assert.ok(batchPages.length > 1);
for (const [i, page] of batchPages.entries()) {
  if (page.includes("PROJECT-"))
    assert.ok(page.includes("Identification number"));
  assert.ok(page.includes(`Page ${i + 1} of ${batchPages.length}`));
}
console.log(
  "PASS: consolidated batch PDF, 90 sequential rows, repeated headers, reconciled total and all signature/date fields.",
);
