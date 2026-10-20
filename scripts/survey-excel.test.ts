import assert from "node:assert/strict";
import * as XLSX from "../artifacts/data-app/node_modules/xlsx/xlsx.mjs";
import {
  readSurveyExcel,
  SURVEY_EXCEL_COLUMNS,
} from "../artifacts/data-app/src/lib/survey-excel";
function workbook(
  rows: unknown[][],
  type: "xlsx" | "xls" = "xlsx",
  formula = false,
) {
  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  if (formula) sheet.C2 = { t: "n", v: 10, f: "5+5" };
  XLSX.utils.book_append_sheet(book, sheet, "Responses");
  return XLSX.write(book, { type: "array", bookType: type });
}
const headers = SURVEY_EXCEL_COLUMNS.map((c) => c.label);
const ratings = ["", "stable-anon", 0, 4, ...Array(8).fill(4), ""];
for (const type of ["xlsx", "xls"] as const) {
  const result = readSurveyExcel(workbook([headers, ratings], type));
  assert.equal(result.length, 1);
  assert.equal(result[0].npsScore, 0);
  assert.equal(Object.keys(result[0].sectionAnswers).length, 8);
}
assert.throws(
  () => readSurveyExcel(workbook([headers, ratings], "xlsx", true)),
  /formulas/,
);
assert.throws(
  () => readSurveyExcel(workbook([["wrong"], ["data"]])),
  /Unrecognized/,
);
assert.throws(() => readSurveyExcel(workbook([headers])), /No response/);
assert.throws(
  () => readSurveyExcel(workbook([headers, ...Array(201).fill(ratings)])),
  /200/,
);
assert.throws(
  () => readSurveyExcel(new TextEncoder().encode("not excel").buffer),
  /not an Excel/,
);
const invalid = readSurveyExcel(
  workbook([headers, ["", "bad", "invalid", 0, ...Array(8).fill(6)]]),
)[0];
assert.equal(invalid.npsScore, "invalid");
assert.equal(invalid.esiScore, 0);
const blanks = readSurveyExcel(workbook([headers, [], ratings]));
assert.equal(blanks[0].row, 3);
console.log(
  "PASS: .xlsx and .xls parsing, nine section columns, zero advocacy, missing answers, invalid values, formulas, headers, size limits and Excel row numbers.",
);
