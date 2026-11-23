import assert from "node:assert/strict";
import test from "node:test";
import {
  workforceYearReport,
  type ReportingInput,
  type ReportingEmployee,
} from "../artifacts/api-server/src/lib/workforceReporting";
import { fixture, employee } from "./workforce-reporting.fixture";
const report = (year: number, input = fixture, filters = {}) =>
  workforceYearReport(input, year, filters, "2026-10-28");
test("year-end snapshots use effective history, exclude interns, and calculate age and tenure at cutoff", () => {
  const y24 = report(2024),
    y25 = report(2025),
    y26 = report(2026);
  assert.equal(y24.reporting.cutoff, "2024-12-31");
  assert.equal(y26.reporting.cutoff, "2026-10-28");
  assert.deepEqual(
    [y24.headline.total, y25.headline.total, y26.headline.total],
    [2, 1, 2],
  );
  assert.deepEqual(
    [y24.headline.ics, y25.headline.ics, y26.headline.ics],
    [1, 0, 0],
  );
  assert.deepEqual(
    [y24.headline.intern, y25.headline.intern, y26.headline.intern],
    [0, 1, 1],
  );
  assert.equal(y24.headline.avg_age, "34");
  assert.equal(y26.headline.avg_age, "36");
  assert.equal(y24.headline.avg_tenure_years, "1");
  assert.deepEqual(y24.demographics.byDepartment, [
    { name: "Current Engineering", value: 1 },
    { name: "Historical Operations", value: 1 },
  ]);
  assert.ok(
    y24.demographics.byGrade.some((g) => g.name === "G1" && g.value === 1),
  );
  assert.ok(
    y24.demographics.gradeByDepartment.some(
      (g) => g.level === "Non Executive" && g.grades[0].code === "G1",
    ),
  );
});
test("annual events use calendar years, not conversions; scheduled future records are not projected", () => {
  assert.equal(
    report(2024).headcount.hiresByMonth.reduce((a, b) => a + b.total, 0),
    2,
  );
  assert.equal(
    report(2025).headcount.hiresByMonth.reduce((a, b) => a + b.total, 0),
    0,
  );
  assert.equal(report(2025).headline.attrition_exited, 1);
  assert.equal(report(2025).headline.attrition_rate, "100");
  assert.equal(report(2026).headline.exited, 1);
  assert.equal(report(2026).headline.attrition_rate, "0");
  assert.equal(report(2026).headcount.hiresByMonth.length, 10);
  assert.equal(
    report(2026).headcount.hiresByMonth.reduce((a, b) => a + b.total, 0),
    2,
  );
  const future = report(2027);
  assert.equal(future.headline.total, null);
  assert.equal(future.reporting.cutoff, null);
  assert.deepEqual(future.headcount.hiresByMonth, []);
  const actual2027 = workforceYearReport(fixture, 2027, {}, "2027-02-01");
  assert.equal(actual2027.reporting.cutoff, "2027-02-01");
  assert.equal(actual2027.headline.total, 3);
});
test("historical profiles are withheld unless evidence predates cutoff", () => {
  for (const key of [
    "byGender",
    "byEducationLevel",
    "byLocation",
    "byWorkBase",
  ])
    assert.ok(report(2024).reporting.unavailable.includes(key));
  assert.deepEqual(report(2024).demographics.byEducationLevel, []);
  const unchanged = {
    ...fixture,
    employees: fixture.employees.map((e) => ({
      ...e,
      updatedAt: "2023-01-01",
    })),
  };
  assert.equal(report(2024, unchanged).demographics.byGender[0].value, 2);
  assert.equal(
    report(2026).demographics.byEducationLevel[0].employees.length,
    2,
  );
});
test("department/type/grade filters apply to the effective snapshot and event classifications", () => {
  assert.equal(
    report(2024, fixture, {
      departmentId: 1,
      employmentType: "ICS",
      gradeId: 1,
    }).headline.total,
    1,
  );
  assert.equal(report(2025, fixture, { departmentId: 1 }).headline.total, 0);
  assert.equal(
    report(2024, fixture, { employmentType: "FTE" }).headline.total,
    1,
  );
  assert.equal(report(2026, fixture, { gradeId: 1 }).headline.total, 0);
});
test("overlapping and missing histories never inflate totals or become false zeros", () => {
  const duplicate = {
    ...fixture,
    employees: [...fixture.employees, fixture.employees[0]],
    periods: [...fixture.periods, fixture.periods[0]],
  };
  assert.deepEqual(report(2024, duplicate), report(2024));
  const conflict = {
    ...fixture,
    periods: [
      ...fixture.periods,
      { ...fixture.periods[0], employmentType: "FTE" },
    ],
  };
  const partial = report(2024, conflict);
  assert.equal(partial.headline.total, 1);
  assert.ok(partial.reporting.partial.includes("headline"));
  assert.deepEqual(partial.headcount.headcountByYear, [
    { year: 2024, value: 1, complete: false },
  ]);
  assert.equal(partial.headline.attrition_rate, null);
  const missing = {
    ...fixture,
    periods: [],
    employees: [employee(1, { joinDate: null })],
  };
  assert.equal(report(2024, missing).headline.total, null);
  assert.equal(report(2024, missing).headcount.hiresByMonth.length, 0);
});
test("current reporting uses dated membership and the directory even with overlapping history", () => {
  const overlap = {
    ...fixture,
    periods: [
      ...fixture.periods,
      {
        ...fixture.periods[1],
        employmentType: "ICS",
        departmentId: 1,
        gradeId: 1,
      },
    ],
  };
  const current = report(2026, overlap);
  assert.equal(current.headline.total, 2);
  assert.equal(current.headline.fte, 2);
  assert.equal(current.headline.ics, 0);
  assert.ok(!current.reporting.partial.includes("headline"));
  assert.ok(current.reporting.partial.includes("headcountByDeptMonth"));
  assert.equal(current.headcount.headcountByYear.at(-1)?.value, 2);
  assert.equal(
    report(2026, overlap, {
      departmentId: 2,
      employmentType: "FTE",
      gradeId: 2,
    }).headline.total,
    2,
  );
});
test("partial historical charts retain verified records without copying current education levels", () => {
  const mixed = {
    ...fixture,
    employees: fixture.employees.map((e) =>
      e.id === 1 ? { ...e, updatedAt: "2024-12-01" } : e,
    ),
    periods: fixture.periods.filter((p) => p.employeeId !== 2),
  };
  const result = report(2024, mixed);
  assert.equal(result.headline.total, 1);
  for (const key of [
    "headline",
    "age",
    "tenure",
    "byDepartment",
    "byEducationLevel",
    "hiresByMonth",
    "headcountByDeptMonth",
  ])
    assert.ok(result.reporting.partial.includes(key), key);
  assert.deepEqual(
    result.demographics.byEducationLevel[0].employees.map((e) => e.id),
    [1],
  );
  assert.equal(
    result.headcount.hiresByMonth.reduce((sum, row) => sum + row.total, 0),
    1,
  );
  assert.equal(result.headcount.headcountByDeptMonth.at(-1)?.value, 1);
});
test("rehire gaps are not counted as service, and unknown past exit reasons are withheld", () => {
  const source = {
    ...fixture,
    employees: [employee(1, { joinDate: "2026-01-01" })],
    periods: [
      { ...fixture.periods[0], endDate: "2024-06-01" },
      { ...fixture.periods[1], startDate: "2026-01-01" },
    ],
  };
  assert.equal(report(2024, source).headline.total, 0);
  assert.equal(report(2024, source).headline.attrition_rate, null);
  assert.ok(report(2024, source).reporting.unavailable.includes("attrition"));
  assert.equal(report(2025, source).headline.total, 0);
  assert.equal(report(2026, source).headline.total, 1);
  assert.ok(
    !report(2026, source).headcount.exitsByYear.some((r) => r.year === 2024),
  );
  const withActiveWorkforce = {
    ...source,
    employees: [...source.employees, fixture.employees[1]],
    periods: [
      ...source.periods,
      ...fixture.periods.filter((p) => p.employeeId === 2),
    ],
  };
  const knownRate = report(2024, withActiveWorkforce);
  assert.equal(knownRate.headline.attrition_rate, "0");
  assert.ok(knownRate.reporting.partial.includes("attrition"));
});
test("all reporting reads leave source records unchanged", () => {
  const before = JSON.stringify(fixture);
  for (const year of [2024, 2025, 2026, 2027]) report(year);
  assert.equal(JSON.stringify(fixture), before);
});
