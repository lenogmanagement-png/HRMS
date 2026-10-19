import assert from "node:assert/strict";
import test from "node:test";
import {
  annualTrainingAnalytics,
  type TrainingAnalyticsInput,
} from "../artifacts/api-server/src/lib/trainingAnalytics.ts";
const employee = (id: number, departmentId: number | null = 1) => ({
  id,
  empCode: `E${id}`,
  fullName: `Employee ${id}`,
  departmentId,
  position: "Engineer",
  employmentType: "FTE",
  gradeId: 1,
  joinDate: "2023-01-01",
  exitDate: null,
});
const record = (
  id: number,
  employeeId: number,
  hours: string,
  sessionId: number | null = 1,
) => ({
  id,
  employeeId,
  hours,
  sessionId,
  sessionStatus: sessionId ? "completed" : null,
  sessionDate: "2026-01-10",
  completedDate: "2026-01-10",
  status: "completed",
  certificateRequired: true,
  certificateReceived: true,
  trainingName: "Safety",
});
const source: TrainingAnalyticsInput = {
  employees: [
    employee(1),
    employee(2),
    employee(3, 2),
    { ...employee(4), employmentType: "Intern" },
    { ...employee(5), exitDate: "2026-03-01" },
    employee(6, null),
  ],
  departments: [
    { id: 1, name: "Operations" },
    { id: 2, name: "Engineering" },
  ],
  periods: [
    {
      id: 1,
      employeeId: 1,
      departmentId: 2,
      employmentType: "FTE",
      gradeId: 1,
      startDate: "2024-01-01",
      endDate: "2025-12-31",
    },
  ],
  records: [
    record(2, 1, "39.99"),
    { ...record(1, 1, "99"), certificateReceived: false },
    record(3, 3, "4"),
    record(4, 3, "6", 2),
    record(5, 4, "90"),
    record(6, 5, "90"),
    record(7, 2, "0", null),
  ],
  targets: [
    { departmentId: 1, year: 2026, targetHours: 40 },
    { departmentId: 2, year: 2026, targetHours: 40 },
    { departmentId: 2, year: 2025, targetHours: 24 },
  ],
  sessions: [
    {
      id: 1,
      title: "Shared Safety",
      status: "completed",
      sessionDate: "2026-01-10",
      cost: "100.50",
    },
    {
      id: 2,
      title: "Safety repeat",
      status: "completed",
      sessionDate: "2026-01-10",
      cost: "50.25",
    },
    {
      id: 3,
      title: "Cancelled",
      status: "cancelled",
      sessionDate: "2026-01-10",
      cost: "1000",
    },
    {
      id: 4,
      title: "Future",
      status: "completed",
      sessionDate: "2026-12-31",
      cost: "1000",
    },
    {
      id: 5,
      title: "Unknown cost",
      status: "completed",
      sessionDate: "2026-01-10",
      cost: null,
    },
  ],
  budgets: [
    { departmentId: 1, year: 2026, amount: "1000" },
    { departmentId: 2, year: 2026, amount: "0" },
  ],
  allocations: [
    { sessionId: 1, departmentId: 1, amount: "60.25" },
    { sessionId: 1, departmentId: 2, amount: "40.25" },
  ],
};
const report = (data = source, year = 2026, filters = {}) =>
  annualTrainingAnalytics(data, year, filters, "2026-10-19");
test("official dates, first attendance per employee/session, repeat sessions, certificates and KPI precision are reused", () => {
  const r = report();
  assert.equal(r.employees[0].completedHours, 39.99);
  assert.equal(r.employees[0].progress, 99.98);
  assert.equal(r.employees[0].remainingHours, 0.01);
  assert.equal(r.employees[0].certificateStatus, "Yes");
  assert.equal(r.employees.find((e) => e.id === 3)?.completedHours, 10);
  assert.equal(r.summary.completedHours, 49.99);
  assert.equal(r.summary.eligibleEmployees, 4);
});
test("zero hours differs from partial completion and zero-duration attendance is flagged", () => {
  const r = report();
  assert.deepEqual(
    r.noTraining.map((e) => e.id),
    [2, 6],
  );
  assert.equal(r.noTraining[0].completedAttendance, 1);
  assert.equal(r.noTraining[1].completedAttendance, 0);
  assert.equal(r.summary.employeesTrained, 2);
});
test("shared costs count once, with exact cent splits and unallocated remainder", () => {
  const r = report();
  assert.equal(r.summary.totalRecordedSpend, 150.75);
  assert.equal(r.summary.allocatedSpend, 100.5);
  assert.equal(r.summary.unallocatedSpend, 50.25);
  assert.equal(r.departments[0].spent, 60.25);
  assert.equal(r.departments[1].spent, 40.25);
  assert.equal(r.summary.missingCostCount, 1);
});
test("missing budgets and targets remain unset; explicit zero budgets permit overspend reporting", () => {
  const r = report();
  assert.equal(r.departments[2].annualBudget, null);
  assert.equal(r.departments[2].requiredHours, null);
  assert.equal(r.departments[1].annualBudget, 0);
  assert.equal(r.departments[1].remainingBudget, -40.25);
  assert.equal(r.departments[1].budgetUtilisation, null);
  assert.equal(r.summary.annualBudget, null);
});
test("department and employment/grade filters intersect; financial costs never prorate by employee count", () => {
  const r = report(source, 2026, {
    departmentId: 1,
    employmentType: "FTE",
    gradeId: 1,
  });
  assert.deepEqual(
    r.employees.map((e) => e.id),
    [1, 2],
  );
  assert.equal(r.summary.allocatedSpend, 60.25);
  assert.equal(r.summary.unallocatedSpend, 50.25);
  assert.equal(r.departments.length, 1);
  assert.equal(
    report(source, 2026, { gradeId: 999 }).summary.eligibleEmployees,
    0,
  );
});
test("excess hours cannot satisfy another employee shortfall", () => {
  const data = structuredClone(source);
  data.records = [record(1, 1, "100")];
  const r = report(data, 2026, { departmentId: 1 });
  assert.equal(r.departments[0].requiredHours, 80);
  assert.equal(r.departments[0].actualHours, 100);
  assert.equal(r.departments[0].remainingHours, 40);
  assert.equal(r.departments[0].completionPercentage, 50);
});
test("historical department uses reliable employment history; unavailable assignments are unverified, never current department", () => {
  const r = report(source, 2025);
  assert.equal(r.employees[0].departmentId, 2);
  assert.equal(r.employees[0].requiredHours, 24);
  assert.equal(r.employees.find((e) => e.id === 3)?.departmentId, null);
  assert.equal(r.summary.completedHours, 0);
  assert.ok(r.summary.historicalDepartmentUnverified > 0);
});
test("cross-year linked attendance uses official session date exclusively", () => {
  const data = structuredClone(source);
  data.records = [
    {
      ...record(1, 1, "2.5"),
      sessionDate: "2025-12-31",
      completedDate: "2026-01-01",
    },
  ];
  assert.equal(report(data, 2025).employees[0].completedHours, 2.5);
  assert.equal(report(data, 2026).employees[0].completedHours, 0);
});
test("overallocated or subsequently reduced session costs are flagged without counting or rewriting invalid splits", () => {
  const data = structuredClone(source);
  data.sessions[0].cost = "50";
  const before = structuredClone(data);
  const r = report(data);
  assert.equal(r.summary.invalidAllocationCount, 1);
  assert.equal(r.summary.allocatedSpend, 0);
  assert.equal(r.summary.unallocatedSpend, 100.25);
  assert.deepEqual(data, before);
});
test("empty and future years remain valid, preserving targets without creating attendance or costs", () => {
  const r = report(source, 2027);
  assert.equal(r.summary.completedHours, 0);
  assert.equal(r.summary.totalRecordedSpend, 0);
  assert.equal(r.summary.eligibleEmployees, 4);
  assert.equal(r.noTraining.length, 4);
  assert.ok(r.departments.every((d) => d.annualBudget === null));
});
test("undated and invalid official sessions cannot enter annual financial totals", () => {
  const data = structuredClone(source);
  data.sessions[0].sessionDate = "2026-02-30";
  data.sessions[1].sessionDate = null;
  const r = report(data);
  assert.equal(r.summary.totalRecordedSpend, 0);
  assert.equal(r.summary.undatedCompletedSessions, 2);
});
test("rehired employees use reliable old periods, while explicit exit dates still exclude ended staff", () => {
  const data = structuredClone(source);
  data.employees[0].joinDate = "2026-01-01";
  assert.equal(
    report(data, 2025).employees.find((e) => e.id === 1)?.departmentId,
    2,
  );
  data.employees[0].exitDate = "2025-06-01";
  assert.equal(
    report(data, 2025).employees.some((e) => e.id === 1),
    false,
  );
});
test("missing historical employment dates are reported, rather than inventing past eligibility", () => {
  const data = structuredClone(source);
  data.employees[1].joinDate = null;
  const r = report(data, 2025);
  assert.equal(
    r.employees.some((e) => e.id === 2),
    false,
  );
  assert.equal(r.summary.historicalEligibilityUnverified, 1);
});
