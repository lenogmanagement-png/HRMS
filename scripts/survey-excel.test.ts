import assert from "node:assert/strict";
import * as XLSX from "../artifacts/data-app/node_modules/xlsx";
import {
  readSurveyExcel,
  SURVEY_EXCEL_COLUMNS,
} from "../artifacts/data-app/src/lib/survey-excel";
const headers = SURVEY_EXCEL_COLUMNS.map((c) => c.label);
const ratings = SURVEY_EXCEL_COLUMNS.map((c) =>
  c.key === "responseId"
    ? "anon-stable"
    : c.key === "department"
      ? "QA"
      : c.key === "npsScore"
        ? 0
        : c.key === "comment"
          ? "Confidential fixture"
          : "Agree",
);
function workbook(
  rows: unknown[][],
  type: "xls" | "xlsx" = "xlsx",
  formula = false,
) {
  const b = XLSX.utils.book_new();
  const s = XLSX.utils.aoa_to_sheet(rows);
  if (formula) s.C2 = { t: "n", v: 10, f: "5+5" };
  XLSX.utils.book_append_sheet(b, s, "Responses");
  return XLSX.write(b, { type: "array", bookType: type });
}
for (const type of ["xls", "xlsx"] as const) {
  const rows = readSurveyExcel(workbook([headers, ratings], type));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].npsScore, 0);
  assert.equal(Object.keys(rows[0].sectionAnswers).length, 55);
  assert.equal(rows[0].esiScore, 5);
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
const bad = ratings.map((v, i) => (i === 2 ? "invalid" : v));
assert.equal(readSurveyExcel(workbook([headers, bad]))[0].npsScore, "invalid");
assert.equal(readSurveyExcel(workbook([headers, [], ratings]))[0].row, 3);
const invalidRecommendation = ratings.map((v, i) => (i === 2 ? "Agree" : v));
assert.equal(
  readSurveyExcel(workbook([headers, invalidRecommendation]))[0].npsScore,
  "Agree",
);
const neutral = ratings.map((v) => (v === "Agree" ? "Neutral" : v));
assert.equal(readSurveyExcel(workbook([headers, neutral]))[0].esiScore, 0);
console.log(
  "PASS: XLS/XLSX, 55 original questions, zero recommendation, formulas, headers, limits, invalid values, and row numbers.",
);
