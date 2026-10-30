// Synthetic fixtures only. Requires pdftotext/pdfinfo (as the payroll browser QA does).
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";

const require = createRequire(
  new URL("../artifacts/data-app/package.json", import.meta.url),
);
const buildRequire = createRequire(
  new URL("../artifacts/api-server/package.json", import.meta.url),
);
const built = await buildRequire("esbuild").build({
  entryPoints: ["artifacts/data-app/src/lib/freelance-payroll-pdf.ts"],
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
const { createPayrollPdf, payrollPdfFileName } = mod.exports;
function record(id) {
  return {
    id,
    categoryName: "Synthetic Project",
    subtotal: "260.00",
    grandTotal: "255.00",
    approvedAt: id % 2 ? null : "2026-10-30T12:00:00Z",
    approvedByName: id % 2 ? null : "QA Approver",
    details: {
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
async function checkPdf(name, records) {
  const doc = createPayrollPdf(
    records,
    "QA Preparer",
    "2026 - October - Selected entries",
    "2026-01-02T09:00:00Z",
    { paymentStatus: "DONE", paymentDate: "2026-11-02" },
  );
  const file = `tmp/${name}.pdf`;
  await writeFile(file, Buffer.from(doc.output("arraybuffer")));
  const text = execFileSync("pdftotext", ["-layout", file, "-"], {
    encoding: "utf8",
  });
  for (const expected of [
    "LENOG SDN BHD",
    "Name / NRIC",
    "Bank / Account",
    "QA-REF-01",
    "00005550123",
    "255.00",
    "-10.00",
    "Prepared by",
    "Approved by",
    "QA Preparer",
    "Awaiting approval",
    "Batch total (RM)",
    "Payment status: Paid",
    "Payment date: 2026-11-02",
  ]) {
    assert.ok(text.includes(expected), `Missing ${expected}`);
  }
  assert.match(
    execFileSync("pdfinfo", [file], { encoding: "utf8" }),
    /Page size:\s+841\.89 x 595\.28 pts \(A4\)/,
  );
  return { doc, text };
}
const single = await checkPdf("ic-payroll-selected-qa", [record(1)]);
assert.ok(
  single.text.includes("02/01/2026"),
  "Report should keep its original preparation date",
);
assert.equal(single.doc.getNumberOfPages(), 1);
assert.ok(
  !single.text.includes("ROW-002"),
  "Selection includes an unselected record",
);

// Different contracts, references and periods must share one table and sequence.
const mixedRows = [record(1), record(2), record(3)];
mixedRows[1].categoryName = "Second Project";
mixedRows[1].details.reference = "QA-REF-02";
mixedRows[2].details.month = 2;
mixedRows[2].details.year = 2025;
const mixed = await checkPdf("ic-payroll-combined-qa", mixedRows);
assert.equal(mixed.doc.getNumberOfPages(), 1);
assert.equal(
  (mixed.text.match(/Name \/ NRIC/g) || []).length,
  1,
  "Mixed entries should have one table header",
);
assert.equal((mixed.text.match(/Batch total \(RM\)/g) || []).length, 1);
assert.ok(!mixed.text.includes("Group total"));
for (const expected of [
  "Second Project",
  "QA-REF-02",
  "February 2025",
  "765.00",
])
  assert.ok(mixed.text.includes(expected), `Missing ${expected}`);
assert.deepEqual(
  [...mixed.text.matchAll(/^\s*(\d+)\s+Synthetic\b/gm)].map((match) =>
    Number(match[1]),
  ),
  [1, 2, 3],
  "Row numbering should continue across contracts and periods",
);

const records = Array.from({ length: 90 }, (_, i) => record(i + 1));
records[89].categoryName = "Second Project";
records[89].details.reference = "QA-LUMP-SUM";
records[89].details.mode = "lump_sum";
records[89].details.remark += " " + "Long remark wraps safely. ".repeat(12);
const multi = await checkPdf("ic-payroll-multipage-qa", records);
assert.ok(multi.doc.getNumberOfPages() > 1);
for (const row of records)
  assert.ok(
    multi.text.includes(`ROW-${String(row.id).padStart(3, "0")}`),
    `Missing row ${row.id}`,
  );
for (const expected of [
  "QA Approver",
  "QA-LUMP-SUM",
  "Lump sum",
  "22950.00",
  "Second Project",
])
  assert.ok(multi.text.includes(expected), `Missing ${expected}`);
assert.deepEqual(
  [...multi.text.matchAll(/^\s*(\d+)\s+Synthetic\b/gm)].map((match) =>
    Number(match[1]),
  ),
  Array.from({ length: 90 }, (_, index) => index + 1),
);
assert.equal((multi.text.match(/Batch total \(RM\)/g) || []).length, 1);
const pages = multi.text.split("\f").filter((page) => page.trim());
pages.forEach((page, i) => {
  assert.ok(page.includes(`Page ${i + 1} of ${pages.length}`));
  if (/ROW-\d/.test(page))
    assert.ok(page.includes("Name / NRIC"), "Missing repeated table header");
});
assert.ok(!payrollPdfFileName("2026 / October: Selected").match(/[/:]/));
console.log(
  "PASS: one combined table across contracts/references/periods, continuous numbering, one batch total, selected PDF, A4 landscape, original preparation date, bank accounts, adjustments, approvals, 90-row pagination, repeated headers and page numbers.",
);
