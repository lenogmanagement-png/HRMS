import assert from "node:assert/strict";
import test from "node:test";
import {
  annualTrainingAnalytics,
  type TrainingAnalyticsInput,
} from "../artifacts/api-server/src/lib/trainingAnalytics";
import { trainingDepartments } from "../artifacts/api-server/src/lib/trainingDepartments";
const employee = (
  id: number,
  departmentId: number | null,
  position = "Executive",
) => ({
  id,
  departmentId,
  empCode: `QA-${id}`,
  fullName: `Synthetic ${id}`,
  position,
  employmentType: "FTE",
  gradeId: 1,
  joinDate: "2023-01-01",
  exitDate: null,
});
function fixture(year: number): TrainingAnalyticsInput {
  return {
    departments: [
      { id: 1, name: "C-Level" },
      { id: 2, name: "CEO" },
      { id: 3, name: "Engineering" },
    ],
    employees: [
      employee(1, 2, "CEO"),
      employee(2, 1),
      employee(3, 3, "CEO"),
      employee(4, null, "CEO"),
    ],
    periods: [1, 2, 3].map((id) => ({
      id,
      employeeId: id,
      departmentId: id === 1 ? 2 : id === 2 ? 1 : 3,
      employmentType: "FTE",
      gradeId: 1,
      startDate: "2023-01-01",
      endDate: null,
    })),
    targets: [
      { departmentId: 1, year, targetHours: 40 },
      { departmentId: 2, year, targetHours: 80 },
      { departmentId: 3, year, targetHours: 24 },
    ],
    records: [
      {
        id: 2,
        employeeId: 1,
        hours: "10",
        status: "completed",
        completedDate: `${year}-01-10`,
        sessionId: 1,
        sessionDate: `${year}-01-10`,
        sessionStatus: "completed",
        certificateRequired: false,
        certificateReceived: false,
        trainingName: "Executive QA",
      },
      {
        id: 1,
        employeeId: 1,
        hours: "999",
        status: "completed",
        completedDate: `${year}-01-10`,
        sessionId: 1,
        sessionDate: `${year}-01-10`,
        sessionStatus: "completed",
        certificateRequired: false,
        certificateReceived: false,
        trainingName: "Duplicate QA",
      },
      {
        id: 3,
        employeeId: 2,
        hours: "20",
        status: "completed",
        completedDate: `${year}-01-10`,
        sessionId: null,
        sessionDate: null,
        sessionStatus: null,
        certificateRequired: false,
        certificateReceived: false,
        trainingName: "External QA",
      },
    ],
    sessions: [
      {
        id: 1,
        title: "Executive QA",
        sessionDate: `${year}-01-10`,
        status: "completed",
        cost: "50",
      },
    ],
    budgets: [
      { departmentId: 1, year, amount: "100" },
      { departmentId: 2, year, amount: "25" },
    ],
    allocations: [
      { sessionId: 1, departmentId: 1, amount: "20" },
      { sessionId: 1, departmentId: 2, amount: "30" },
    ],
  };
}
for (const year of [2024, 2025, 2026, 2027, 2030])
  test(`CEO grouping and existing targets preserved in ${year}`, () => {
    const input = fixture(year),
      before = structuredClone(input);
    const report = annualTrainingAnalytics(input, year, {}, "2031-01-01");
    const executive = report.departments.find((d) => d.name === "C-Level")!;
    assert(!report.departments.some((d) => d.name === "CEO"));
    assert.equal(report.employees.length, 4);
    assert.equal(new Set(report.employees.map((e) => e.id)).size, 4);
    assert.equal(executive.eligibleEmployees, 2);
    assert.equal(executive.actualHours, 30);
    assert.equal(executive.requiredHours, 80);
    assert.equal(executive.remainingHours, 50);
    assert.equal(executive.completionPercentage, 37.5);
    assert.equal(executive.annualBudget, 125);
    assert.equal(executive.spent, 50);
    assert.deepEqual(
      executive.budgetAllocations.map((b) => [b.departmentId, b.amount]),
      [
        [1, "100"],
        [2, "25"],
      ],
    );
    assert.equal(report.summary.allocatedSpend, 50);
    assert.equal(report.summary.totalRecordedSpend, 50);
    assert.equal(report.employees.find((e) => e.id === 1)!.requiredHours, 40);
    assert.equal(report.employees.find((e) => e.id === 3)!.departmentId, 3);
    assert.equal(report.employees.find((e) => e.id === 4)!.departmentId, null);
    for (const departmentId of [1, 2]) {
      const slice = annualTrainingAnalytics(
        input,
        year,
        { departmentId },
        "2031-01-01",
      );
      assert.deepEqual(
        slice.employees.map((e) => e.id),
        [1, 2],
      );
      assert.equal(slice.departments.length, 1);
      assert.equal(slice.summary.completedHours, 30);
    }
    assert.deepEqual(input, before);
  });
test("missing C-Level target is not borrowed from hidden historical CEO target", () => {
  const input = fixture(2026);
  input.targets = input.targets.filter((t) => t.departmentId !== 1);
  const r = annualTrainingAnalytics(input, 2026, {}, "2031-01-01");
  assert.equal(r.employees[0].requiredHours, null);
  assert.equal(
    r.departments.find((d) => d.name === "C-Level")!.requiredHours,
    null,
  );
});
test("historical assignment is not inferred from a current CEO title or department", () => {
  const input = fixture(2024);
  input.periods = [];
  const r = annualTrainingAnalytics(input, 2024, {}, "2026-10-21");
  assert(r.employees.every((e) => e.departmentId === null));
  assert.equal(
    r.departments.find((d) => d.name === "C-Level")!.eligibleEmployees,
    0,
  );
});
test("missing or ambiguous C-Level records preserve source classifications", () => {
  for (const departments of [
    [{ id: 2, name: "CEO" }],
    [
      { id: 1, name: "C-Level" },
      { id: 2, name: "CEO" },
      { id: 3, name: "C Level" },
    ],
  ]) {
    const grouping = trainingDepartments(departments);
    assert.equal(grouping.id(2), 2);
    assert.equal(grouping.departments.length, departments.length);
  }
});
