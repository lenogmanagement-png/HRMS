import { trainingDepartments } from "./trainingDepartments";
import {
  selectTrainingAttendance,
  summarizeTraining,
  trainingKpiProgress,
  type DirectoryRecord,
} from "./trainingDirectory";
export interface TrainingEmployee {
  id: number;
  empCode: string;
  fullName: string;
  departmentId: number | null;
  position: string | null;
  employmentType: string;
  gradeId: number | null;
  joinDate: string | null;
  exitDate: string | null;
}
export interface EmploymentPeriod {
  id: number;
  employeeId: number;
  departmentId: number | null;
  employmentType: string;
  gradeId: number | null;
  startDate: string;
  endDate: string | null;
}
export interface AnalyticsRecord extends DirectoryRecord {
  employeeId: number;
}
export interface CostSession {
  id: number;
  title: string;
  status: string;
  sessionDate: string | null;
  cost: string | null;
}
export interface TrainingAnalyticsInput {
  employees: TrainingEmployee[];
  periods: EmploymentPeriod[];
  records: AnalyticsRecord[];
  departments: { id: number; name: string }[];
  targets: { departmentId: number; year: number; targetHours: number }[];
  sessions: CostSession[];
  budgets: { departmentId: number; year: number; amount: string }[];
  allocations: { sessionId: number; departmentId: number; amount: string }[];
}
export interface AnalyticsFilters {
  departmentId?: number;
  employmentType?: string;
  gradeId?: number;
}
const round = (n: number) => Math.round(n * 100) / 100;
const cents = (n: string | number) => Math.round(Number(n) * 100);
const validDate = (s: string | null): s is string =>
  !!s &&
  /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  !Number.isNaN(Date.parse(s)) &&
  new Date(s).toISOString().slice(0, 10) === s;

/** Read-only analytics: no reconstruction or rewriting of historical employee records. */
export function annualTrainingAnalytics(
  input: TrainingAnalyticsInput,
  year: number,
  filters: AnalyticsFilters = {},
  today = new Date().toISOString().slice(0, 10),
) {
  const cutoff = `${year}-12-31` < today ? `${year}-12-31` : today;
  const grouping = trainingDepartments(input.departments);
  const filterDepartmentId = grouping.id(filters.departmentId ?? null);
  const names = new Map(input.departments.map((d) => [d.id, d.name]));
  const employees = input.employees.flatMap((employee) => {
    const matching = input.periods.filter(
      (p) =>
        p.employeeId === employee.id &&
        p.startDate <= cutoff &&
        (!p.endDate || p.endDate >= cutoff),
    );
    const period = matching.length === 1 ? matching[0] : null;
    const historical = cutoff < today;
    // Reliable historical periods take precedence over the master record's latest rehire date.
    if (
      (employee.exitDate && employee.exitDate <= cutoff) ||
      (!period && employee.joinDate && employee.joinDate > cutoff)
    )
      return [];
    if (!period && historical && !employee.joinDate) return [];
    const departmentId = grouping.id(
      period ? period.departmentId : historical ? null : employee.departmentId,
    );
    const employmentType = period?.employmentType ?? employee.employmentType;
    const gradeId = period ? period.gradeId : employee.gradeId;
    if (
      employmentType === "Intern" ||
      (filterDepartmentId != null && departmentId !== filterDepartmentId) ||
      (filters.employmentType && employmentType !== filters.employmentType) ||
      (filters.gradeId != null && gradeId !== filters.gradeId)
    )
      return [];
    const target =
      input.targets.find(
        (t) => t.departmentId === departmentId && t.year === year,
      )?.targetHours ?? null;
    // Source order is completed_date DESC/id DESC, exactly as in the directory.
    const history = input.records.filter((r) => r.employeeId === employee.id);
    const summary = summarizeTraining(history, year, target, today);
    return [
      {
        ...employee,
        ...summary,
        requiredHours: target,
        departmentId,
        departmentName:
          departmentId === null
            ? "Unassigned / unverified"
            : (names.get(departmentId) ?? "Unassigned / unverified"),
        historicalDepartmentUnverified: historical && !period,
        classificationBasis: period
          ? "Employment history"
          : historical
            ? "Current classification; historical department unverified"
            : "Current employee record",
        completedAttendance: selectTrainingAttendance(history, year, today)
          .length,
      },
    ];
  });
  const allocated = new Map<number, number>();
  const sessions = input.sessions.filter(
    (s) =>
      validDate(s.sessionDate) &&
      s.sessionDate.startsWith(`${year}-`) &&
      s.sessionDate <= today,
  );
  let unallocated = 0,
    invalidAllocationCount = 0,
    missingCostCount = 0;
  const costs = sessions
    .filter((s) => s.status === "completed")
    .map((s) => {
      if (s.cost === null) {
        missingCostCount++;
        return { ...s, unallocated: null, allocations: [] };
      }
      const cost = cents(s.cost),
        splits = input.allocations.filter((a) => a.sessionId === s.id);
      const total = splits.reduce((sum, a) => sum + cents(a.amount), 0);
      const invalid =
        cost < 0 ||
        splits.some((a) => cents(a.amount) < 0 || !names.has(a.departmentId)) ||
        total > cost;
      if (invalid) invalidAllocationCount++;
      const valid = invalid ? [] : splits;
      for (const a of valid)
        allocated.set(
          grouping.id(a.departmentId)!,
          (allocated.get(grouping.id(a.departmentId)!) ?? 0) + cents(a.amount),
        );
      const remaining = Math.max(0, cost - (invalid ? 0 : total));
      unallocated += remaining;
      return {
        ...s,
        unallocated: remaining / 100,
        allocations: valid,
        allocationReview: invalid,
      };
    });
  const departmentIds = [
    ...grouping.departments
      .filter((d) => filterDepartmentId == null || d.id === filterDepartmentId)
      .map((d) => d.id),
    ...(filterDepartmentId == null &&
    employees.some((e) => e.departmentId === null)
      ? [null]
      : []),
  ];
  const departments = departmentIds.map((departmentId) => {
    const staff = employees.filter((e) => e.departmentId === departmentId);
    const target =
      input.targets.find(
        (t) => t.departmentId === departmentId && t.year === year,
      )?.targetHours ?? null;
    const budgetRows = input.budgets.filter(
      (b) => grouping.id(b.departmentId) === departmentId && b.year === year,
    );
    const actualHours = round(
      staff.reduce((sum, e) => sum + e.completedHours, 0),
    );
    const requiredHours = target === null ? null : round(target * staff.length);
    const remainingHours =
      target === null
        ? null
        : round(staff.reduce((sum, e) => sum + (e.remainingHours ?? 0), 0));
    const credited =
      requiredHours === null ? 0 : round(requiredHours - (remainingHours ?? 0));
    const spent =
      (departmentId === null ? 0 : (allocated.get(departmentId) ?? 0)) / 100;
    const annualBudget = budgetRows.length
      ? budgetRows.reduce((sum, b) => sum + cents(b.amount), 0) / 100
      : null;
    return {
      departmentId,
      name:
        departmentId === null
          ? "Unassigned / unverified"
          : names.get(departmentId)!,
      eligibleEmployees: staff.length,
      employeesTrained: staff.filter((e) => e.completedHours > 0).length,
      employeesNotTrained: staff.filter((e) => e.completedHours === 0).length,
      requiredHours,
      actualHours,
      remainingHours,
      completionPercentage: staff.length
        ? trainingKpiProgress(credited, requiredHours)
        : null,
      annualBudget,
      budgetAllocations: [
        {
          departmentId,
          name:
            departmentId === null
              ? "Unassigned / unverified"
              : names.get(departmentId)!,
          amount:
            budgetRows.find((b) => b.departmentId === departmentId)?.amount ??
            null,
        },
        ...budgetRows
          .filter((b) => b.departmentId !== departmentId)
          .map((b) => ({
            departmentId: b.departmentId,
            name: names.get(b.departmentId)!,
            amount: b.amount,
          })),
      ],
      spent,
      remainingBudget:
        annualBudget === null ? null : round(annualBudget - spent),
      budgetUtilisation:
        annualBudget === null || annualBudget === 0
          ? null
          : round((spent / annualBudget) * 100),
    };
  });
  const knownBudget = round(
    departments.reduce((s, d) => s + (d.annualBudget ?? 0), 0),
  );
  const spent = round(departments.reduce((s, d) => s + d.spent, 0));
  const noTraining = employees.filter((e) => e.completedHours === 0);
  const historicalEligibilityUnverified =
    cutoff < today
      ? input.employees.filter(
          (e) =>
            !e.joinDate &&
            (!e.exitDate || e.exitDate > cutoff) &&
            !input.periods.some(
              (p) =>
                p.employeeId === e.id &&
                p.startDate <= cutoff &&
                (!p.endDate || p.endDate >= cutoff),
            ),
        ).length
      : 0;
  return {
    year,
    cutoff,
    employees,
    departments,
    noTraining,
    costs,
    summary: {
      eligibleEmployees: employees.length,
      employeesTrained: employees.length - noTraining.length,
      employeesNotTrained: noTraining.length,
      completedHours: round(
        employees.reduce((s, e) => s + e.completedHours, 0),
      ),
      knownBudget,
      annualBudget: departments.some((d) => d.annualBudget === null)
        ? null
        : knownBudget,
      budgetsNotSet: departments.filter((d) => d.annualBudget === null).length,
      allocatedSpend: spent,
      unallocatedSpend: unallocated / 100,
      totalRecordedSpend: round(
        costs.reduce((s, c) => s + Math.max(0, Number(c.cost ?? 0)), 0),
      ),
      missingCostCount,
      invalidAllocationCount,
      undatedCompletedSessions: input.sessions.filter(
        (s) => s.status === "completed" && !validDate(s.sessionDate),
      ).length,
      historicalDepartmentUnverified: employees.filter(
        (e) => e.historicalDepartmentUnverified,
      ).length,
      historicalEligibilityUnverified,
    },
    plannedSessions: sessions.filter((s) => s.status === "planned"),
  };
}
