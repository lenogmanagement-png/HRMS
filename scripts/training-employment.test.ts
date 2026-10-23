import assert from "node:assert/strict";
import test from "node:test";
import {
  annualTrainingAnalytics,
  type TrainingAnalyticsInput,
} from "../artifacts/api-server/src/lib/trainingAnalytics";
import {
  trainingEmploymentAt,
  trainingWithinEmployment,
} from "../artifacts/api-server/src/lib/trainingEmployment";
const today = "2026-10-23";
const employee = (id: number, exitDate: string | null = null) => ({
  id,
  empCode: `QA-${id}`,
  fullName: `Employee ${id}`,
  departmentId: id === 1 ? 10 : 20,
  position: "Engineer",
  employmentType: "FTE",
  gradeId: 1,
  joinDate: "2023-01-01",
  exitDate,
});
const record = (
  id: number,
  employeeId: number,
  date: string,
  hours: string,
) => ({
  id,
  employeeId,
  sessionId: null as number | null,
  sessionDate: null as string | null,
  sessionStatus: null as string | null,
  status: "completed",
  completedDate: date,
  hours,
  certificateRequired: true,
  certificateReceived: true,
  trainingName: `Training ${id}`,
});
function fixture(): TrainingAnalyticsInput {
  return {
    employees: [employee(1), employee(2, "2026-06-30")],
    periods: [
      {
        id: 1,
        employeeId: 1,
        departmentId: 10,
        employmentType: "FTE",
        gradeId: 1,
        startDate: "2023-01-01",
        endDate: null,
      },
      {
        id: 2,
        employeeId: 2,
        departmentId: 10,
        employmentType: "FTE",
        gradeId: 1,
        startDate: "2023-01-01",
        endDate: "2025-12-31",
      },
      {
        id: 3,
        employeeId: 2,
        departmentId: 20,
        employmentType: "FTE",
        gradeId: 1,
        startDate: "2026-01-01",
        endDate: "2026-06-30",
      },
    ],
    departments: [
      { id: 10, name: "Operation" },
      { id: 20, name: "Finance" },
    ],
    targets: [
      { departmentId: 10, year: 2026, targetHours: 40 },
      { departmentId: 20, year: 2026, targetHours: 40 },
    ],
    records: [
      record(20, 1, "2026-04-01", "5"),
      {
        ...record(10, 2, "2026-07-01", "5"),
        sessionId: 1,
        sessionDate: "2026-06-30",
        sessionStatus: "completed",
        trainingPrice: "999",
      },
      {
        ...record(9, 2, "2026-06-30", "999"),
        sessionId: 1,
        sessionDate: "2026-06-30",
        sessionStatus: "completed",
      },
      { ...record(11, 2, "2026-06-30", "7"), trainingPrice: "50" },
      record(12, 2, "2026-07-01", "99"),
      record(13, 2, "2024-04-01", "2"),
      { ...record(14, 2, "2025-04-01", "3"), trainingPrice: "20" },
    ],
    sessions: [
      {
        id: 1,
        title: "Shared session",
        status: "completed",
        sessionDate: "2026-06-30",
        cost: "100",
      },
    ],
    budgets: [
      { departmentId: 10, year: 2026, amount: "1000" },
      { departmentId: 20, year: 2026, amount: "1000" },
    ],
    allocations: [
      { sessionId: 1, departmentId: 10, amount: "60" },
      { sessionId: 1, departmentId: 20, amount: "40" },
    ],
  };
}
const report = (input = fixture(), year = 2026, filters = {}) =>
  annualTrainingAnalytics(input, year, filters, today);
test("resigned history is separate; active KPIs and shared expenses remain accurate", () => {
  const input = fixture(),
    before = structuredClone(input),
    r = report(input);
  assert.equal(r.summary.eligibleEmployees, 1);
  assert.equal(r.summary.completedHours, 5);
  assert.equal(
    r.departments.find((d) => d.departmentId === 10)!.requiredHours,
    40,
  );
  assert.equal(r.summary.activeTrainingHours, 5);
  assert.equal(r.summary.resignedTrainingHours, 12);
  assert.equal(r.summary.resignedTrainingEmployees, 1);
  assert.equal(
    r.departments.find((d) => d.departmentId === 20)!.resignedTrainingHours,
    12,
  );
  assert.equal(
    r.departments.find((d) => d.departmentId === 20)!.requiredHours,
    0,
  );
  assert.equal(r.resignedEmployees[0].requiredHours, null);
  assert.equal(r.resignedEmployees[0].completedHours, 12);
  assert.equal(r.resignedEmployees[0].certificateStatus, "Yes");
  assert.equal(r.summary.totalRecordedSpend, 150);
  assert.equal(r.summary.allocatedSpend, 150);
  assert.equal(r.departments.find((d) => d.departmentId === 20)!.spent, 90);
  assert.deepEqual(input, before);
});
test("year-specific status and department preserve 2024/2025 achievements", () => {
  for (const [year, hours] of [
    [2024, 2],
    [2025, 3],
  ]) {
    const r = report(fixture(), year);
    assert.equal(r.summary.eligibleEmployees, 2);
    assert.equal(r.summary.activeTrainingHours, hours);
    assert.equal(r.summary.resignedTrainingHours, 0);
    assert.equal(
      r.departments.find((d) => d.departmentId === 10)!.activeTrainingHours,
      hours,
    );
    assert.equal(r.employees.find((e) => e.id === 2)!.departmentId, 10);
  }
  const future = report(fixture(), 2027);
  assert.equal(future.summary.eligibleEmployees, 1);
  assert.equal(future.summary.resignedTrainingHours, 0);
  assert.equal(future.summary.totalRecordedSpend, 0);
});
test("employment status affects chart contributions, never eligible headcount or finance", () => {
  for (const status of ["Active", "Resigned"] as const) {
    const r = report(fixture(), 2026, { employmentStatus: status });
    assert.equal(r.summary.eligibleEmployees, 1);
    assert.equal(r.summary.completedHours, 5);
    assert.equal(r.summary.allocatedSpend, 150);
    assert.equal(r.summary.activeTrainingHours, status === "Active" ? 5 : 0);
    assert.equal(
      r.summary.resignedTrainingHours,
      status === "Resigned" ? 12 : 0,
    );
  }
  const d = report(fixture(), 2026, { departmentId: 20 });
  assert.equal(d.summary.resignedTrainingEmployees, 1);
  assert.equal(d.summary.eligibleEmployees, 0);
  assert.equal(d.summary.resignedTrainingHours, 12);
  assert.equal(d.summary.allocatedSpend, 90);
});
test("official session date governs inclusive resignation-day counting", () => {
  const input = fixture(),
    e = input.employees[1];
  assert.equal(
    trainingWithinEmployment(input.records[1], e, input.periods),
    true,
  );
  assert.equal(
    trainingWithinEmployment(
      input.records.find((r) => r.id === 12)!,
      e,
      input.periods,
    ),
    false,
  );
  input.records.push({
    ...record(30, 2, "2026-06-29", "30"),
    sessionId: 2,
    sessionDate: "2026-07-01",
    sessionStatus: "completed",
  });
  assert.equal(report(input).summary.resignedTrainingHours, 12);
});
test("rehire periods preserve old service and exclude gaps without duplicating identities", () => {
  const input = fixture();
  input.employees[1] = { ...employee(2), joinDate: "2026-01-01" };
  input.periods = input.periods.filter((p) => p.employeeId !== 2);
  input.periods.push(
    {
      id: 2,
      employeeId: 2,
      departmentId: 20,
      employmentType: "FTE",
      gradeId: 1,
      startDate: "2023-01-01",
      endDate: "2024-06-30",
    },
    {
      id: 3,
      employeeId: 2,
      departmentId: 10,
      employmentType: "FTE",
      gradeId: 1,
      startDate: "2026-01-01",
      endDate: null,
    },
  );
  assert.equal(
    trainingEmploymentAt(input.employees[1], input.periods, "2025-12-31", today)
      .employmentStatus,
    "Resigned",
  );
  assert.equal(
    trainingEmploymentAt(input.employees[1], input.periods, today, today)
      .employmentStatus,
    "Active",
  );
  assert.equal(report(input, 2025).summary.resignedTrainingHours, 0);
  assert.equal(new Set(report(input).employees.map((e) => e.id)).size, 2);
});
test("a closed promotion/history row alone never resigns an active employee", () => {
  const e = employee(1);
  const periods = [
    {
      id: 1,
      employeeId: 1,
      departmentId: 10,
      employmentType: "FTE",
      gradeId: 1,
      startDate: "2023-01-01",
      endDate: "2025-12-31",
    },
  ];
  assert.equal(
    trainingEmploymentAt(e, periods, today, today).employmentStatus,
    "Active",
  );
  assert.equal(
    trainingWithinEmployment(record(1, 1, "2026-04-01", "2"), e, periods),
    true,
  );
});
test("department transfers split hours but count each trained employee once globally", () => {
  const input = fixture();
  input.records.push(record(40, 2, "2026-01-10", "2"));
  input.periods[1].endDate = "2026-01-31";
  input.periods[2].startDate = "2026-02-01";
  const r = report(input);
  assert.equal(r.summary.resignedTrainingHours, 14);
  assert.equal(r.summary.resignedTrainingEmployees, 1);
  assert.equal(
    r.departments.find((d) => d.departmentId === 10)!.resignedTrainingEmployees,
    1,
  );
  assert.equal(
    r.departments.find((d) => d.departmentId === 20)!.resignedTrainingEmployees,
    1,
  );
});

test("end-of-tenure history remains separate from resignation and active headcount", () => {
  const input = fixture();
  input.employees[1].exitType = "end_of_tenure";
  const snapshot = trainingEmploymentAt(
    input.employees[1],
    input.periods,
    today,
    today,
  );
  assert.equal(snapshot.employmentStatus, "Exited");
  const r = report(input);
  assert.equal(r.summary.eligibleEmployees, 1);
  assert.equal(r.summary.resignedTrainingHours, 0);
  assert.equal(r.summary.totalRecordedSpend, 150);
});
