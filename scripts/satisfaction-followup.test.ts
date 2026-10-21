import assert from "node:assert/strict";
import {
  calculateSurveySections,
  surveyFindings,
  surveyParticipation,
  formatEsiPercentage,
  respondentDisplay,
} from "../lib/db/src/survey-sections";
import { readSurveyExcel } from "../artifacts/data-app/src/lib/survey-excel";
import { readFileSync } from "node:fs";
import * as X from "../artifacts/data-app/node_modules/xlsx";
const parse = (name: string) => {
  const b = readFileSync("employee-satisfaction-data/" + name);
  return readSurveyExcel(
    b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength),
  );
};
const enps = parse(
  "2025 LENOG Employee Net Promoter Score (eNPS) Survey Response.xlsx",
);
const esi = parse(
  "2025 Employee Satisfaction Index (ESI) Survey Response.xlsx",
);
const all = calculateSurveySections(
  [...enps, ...esi].map((r) => ({
    npsScore: r.npsScore as number | null,
    sectionAnswers: r.sectionAnswers as Record<string, number>,
  })),
);
assert.equal(all.filter((s) => s.percentage !== null).length, 9);
const e = all.filter((s) => s.category === "eNPS"),
  s = all.filter((s) => s.category === "ESI");
assert.deepEqual(
  e.map((q) => q.percentage),
  [94.4, 90.7, 88.9, 66.7, 91.1],
);
assert.deepEqual(
  s.map((q) => q.percentage),
  [90, 89.4, 73.9, 85.6],
);
assert(
  calculateSurveySections([{ npsScore: 10 }]).every(
    (q) => q.percentage === null,
  ),
);
const only = surveyFindings([e[0]]);
assert(only.every((f) => f.highest === null && f.lowest === null));
const tied = surveyFindings([e[0], { ...e[1], percentage: e[0].percentage }]);
assert(tied.every((f) => !f.highest && !f.lowest));
const findings = surveyFindings(all);
assert(findings.every((f) => f.highest?.id !== f.lowest?.id));
assert(
  findings.every(
    (f) =>
      f.highest?.category === f.category && f.lowest?.category === f.category,
  ),
);
const counts = surveyParticipation({
  responses: 36,
  nps_responses: 18,
  esi_responses: 18,
  unique_respondents: null,
});
assert.equal(counts.uniqueRespondents, null);
assert.equal(respondentDisplay(counts), "18 eNPS / 18 ESI");
assert.equal(counts.responseRate, null);
assert.equal(counts.eligibleWorkforce, null);
assert.equal(
  respondentDisplay(
    surveyParticipation({
      responses: 36,
      nps_responses: 36,
      esi_responses: 36,
      unique_respondents: 36,
    }),
  ),
  "36",
);
assert.equal(
  surveyParticipation(
    { responses: 3, nps_responses: 3, esi_responses: 0, unique_respondents: 3 },
    4,
  ).uniqueRespondents,
  null,
);
assert.equal(formatEsiPercentage(undefined, 4.2), "84%");
assert.equal(formatEsiPercentage(84.7, 4.24), "84.7%");
assert.equal(formatEsiPercentage(null, 0), "0%");
assert.equal(formatEsiPercentage(null, null), "—");
const w = X.readFile(
  "employee-satisfaction-data/2025 LENOG Employee Net Promoter Score (eNPS) Survey Response.xlsx",
);
const sheet = w.Sheets[w.SheetNames[0]];
// Reorder original question/comment pairs; mapping must follow wording, not fixed columns.
for (let r = 0; r < 24; r++)
  for (const [a, b] of [
    [3, 5],
    [4, 6],
  ]) {
    const ac = X.utils.encode_cell({ r, c: a }),
      bc = X.utils.encode_cell({ r, c: b });
    [sheet[ac], sheet[bc]] = [sheet[bc], sheet[ac]];
  }
const reordered = readSurveyExcel(
  X.write(w, { type: "array", bookType: "xlsx" }),
);
assert.deepEqual(
  reordered.map((r) => r.sectionAnswers),
  enps.map((r) => r.sectionAnswers),
);
console.log(
  "PASS: all nine reference categories, Q11 advocacy, reordered Excel columns, no category inference from recommendation, sparse/tied findings, separate anonymous counts, missing eligibility, consistent ESI percentages.",
);
console.log(
  JSON.stringify(
    all.map(({ id, percentage, answers, respondents }) => ({
      id,
      percentage,
      answers,
      respondents,
    })),
  ),
);
