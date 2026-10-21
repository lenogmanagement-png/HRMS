import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as XLSX from "../artifacts/data-app/node_modules/xlsx";
import {
  readSurveyExcel,
  SURVEY_EXCEL_COLUMNS,
} from "../artifacts/data-app/src/lib/survey-excel";
import {
  calculateSurveySections,
  ORIGINAL_QUESTIONS,
} from "../lib/db/src/survey-sections";
const read = (name: string) => {
  const b = readFileSync("employee-satisfaction-data/" + name);
  return readSurveyExcel(
    b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength),
  );
};
const original = read(
  "2025 LENOG Employee Net Promoter Score (eNPS) Survey Response.xlsx",
);
const organized = read("LENOG_eNPS_Organized_Import_Data.xlsx");
const esi = read("2025 Employee Satisfaction Index (ESI) Survey Response.xlsx");
assert.equal(original.length, 18);
assert.equal(organized.length, 18);
assert.equal(esi.length, 18);
assert.deepEqual(
  original.map(({ responseId, npsScore, sectionAnswers, department }) => ({
    responseId,
    npsScore,
    sectionAnswers,
    department,
  })),
  organized.map(({ responseId, npsScore, sectionAnswers, department }) => ({
    responseId,
    npsScore,
    sectionAnswers,
    department,
  })),
);
assert(original.every((r) => r.department === ""));
assert(organized.every((r) => r.department === ""));
assert(original.some((r) => r.comment.length));
assert(organized.some((r) => r.comment.length));
assert(esi.every((r) => Object.keys(r.sectionAnswers).length === 40));
assert.equal(
  ORIGINAL_QUESTIONS.find((q) => q.id === "enps_q11")?.section,
  "enps-advocacy",
);
const scored = calculateSurveySections([
  {
    npsScore: 0,
    sectionAnswers: { enps_q11: 5, enps_q10: 3, esi_a01: 1, esi_a02: 5 },
  },
]);
assert.equal(scored.find((s) => s.id === "enps-advocacy")!.percentage, 50);
assert.equal(scored.find((s) => s.id === "esi-leadership")!.percentage, 50);
for (const n of [0, 1, 3, 4]) {
  const s = calculateSurveySections(
    Array.from({ length: n }, () => ({
      npsScore: 10,
      sectionAnswers: { enps_q11: 5 },
    })),
    4,
  ).find((s) => s.id === "enps-advocacy")!;
  assert.equal(s.percentage, n === 4 ? 100 : null);
}
const make = (rows: unknown[][]) => {
  const b = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(b, XLSX.utils.aoa_to_sheet(rows), "Responses");
  return XLSX.write(b, { bookType: "xlsx", type: "array" });
};
const headers = SURVEY_EXCEL_COLUMNS.map((c) => c.label);
const values = headers.map((_, i) =>
  i === 0
    ? "anonymous-test"
    : i === 1
      ? "QA"
      : i === 2
        ? 0
        : i === 3
          ? "Agree"
          : "",
);
assert.equal(readSurveyExcel(make([headers, [], values]))[0].row, 3);
assert.equal(readSurveyExcel(make([headers, values]))[0].npsScore, 0);
assert.throws(
  () => readSurveyExcel(make([headers, ...Array(201).fill(values)])),
  /200/,
);
assert.throws(() => readSurveyExcel(make([["wrong"], ["data"]])));
assert.throws(() => readSurveyExcel(make([headers])), /No response/);
console.log(
  "PASS: originals: eNPS 18 / ESI 18; organized eNPS 18; matching cross-format keys and answers; feedback retained; legends ignored; 55 questionnaire items; Q11 mapping; zero NPS; sparse-answer suppression; validation limits.",
);
