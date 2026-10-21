import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateSurveySections,
  SURVEY_SECTIONS,
} from "../lib/db/src/survey-sections.ts";

test("all nine sections have unique, stable question mappings", () => {
  assert.equal(SURVEY_SECTIONS.length, 9);
  const ids = SURVEY_SECTIONS.flatMap((s) => s.questions.map((q) => q.id));
  assert.equal(new Set(ids).size, ids.length);
});
test("actual ratings normalize consistently; missing answers do not dilute averages", () => {
  const rows = [
    { npsScore: 10, sectionAnswers: { enps_culture_v1: 5, esi_role_v1: 3 } },
    { npsScore: 0, sectionAnswers: { enps_culture_v1: 2 } },
    { npsScore: null, sectionAnswers: { esi_role_v1: 4 } },
  ];
  const before = JSON.stringify(rows);
  const sections = calculateSurveySections(rows);
  assert.equal(sections.find((s) => s.id === "enps-culture")!.percentage, 70);
  assert.equal(sections.find((s) => s.id === "esi-role")!.percentage, 70);
  assert.equal(
    sections.find((s) => s.id === "enps-advocacy")!.percentage,
    null,
  );
  assert.equal(sections.find((s) => s.id === "enps-advocacy")!.respondents, 0);
  assert.equal(
    sections.find((s) => s.id === "esi-environment")!.percentage,
    null,
  );
  assert.equal(JSON.stringify(rows), before);
});
test("legacy and historical records never manufacture section answers; zero NPS is real data", () => {
  assert.ok(calculateSurveySections([]).every((s) => s.percentage === null));
  const sections = calculateSurveySections([{ npsScore: 0 }]);
  assert.equal(
    sections.find((s) => s.id === "enps-advocacy")!.percentage,
    null,
  );
  assert.equal(sections.filter((s) => s.percentage === null).length, 9);
});
test("invalid recorded ratings are excluded and fractional ESI is retained", () => {
  const sections = calculateSurveySections([
    { npsScore: -1, sectionAnswers: { esi_role_v1: 0, enps_growth_v1: NaN } },
    { npsScore: 11, sectionAnswers: { esi_role_v1: 6 } },
    { npsScore: null, sectionAnswers: { esi_role_v1: 4.25 } },
  ]);
  assert.equal(sections.find((s) => s.id === "esi-role")!.percentage, 85);
  assert.equal(sections.find((s) => s.id === "esi-role")!.respondents, 1);
  assert.equal(
    sections.find((s) => s.id === "enps-advocacy")!.percentage,
    null,
  );
});

// Count valid respondents per section, not all respondents in a department.
test("department anonymity threshold applies independently to every section", () => {
  const records = Array.from({ length: 4 }, (_, index) => ({
    npsScore: 10,
    sectionAnswers:
      index === 0 ? { esi_role_v1: 5, enps_q11: 5 } : { enps_q11: 5 },
  }));
  const sections = calculateSurveySections(records, 4);
  assert.equal(sections.find((s) => s.id === "enps-advocacy")!.percentage, 100);
  const role = sections.find((s) => s.id === "esi-role")!;
  assert.equal(role.percentage, null);
  assert.equal(role.reportable, false);
  assert.match(role.suppressedReason!, /Fewer than 4/);
  assert.ok(
    calculateSurveySections([], 4).every(
      (s) => s.percentage === null && s.suppressedReason === null,
    ),
  );
});
