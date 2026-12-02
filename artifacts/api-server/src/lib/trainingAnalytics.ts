import { malaysiaToday } from "@workspace/db/calendar";
import {
  trainingEmploymentAt,
  trainingWithinEmployment,
  type TrainingEmploymentStatus,
} from "./trainingEmployment";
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
  exitType?: string | null;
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
  trainingPrice?: string | null;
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
  employmentStatus?: TrainingEmploymentStatus;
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
  today = malaysiaToday(),
) {
  const cutoff = `${year}-12-31` < today ? `${year}-12-31` : today;
  const grouping = trainingDepartments(input.departments);
  const filterDepartmentId = grouping.id(filters.departmentId ?? null);
  const names = new Map(input.departments.map((d) => [d.id, d.name]));
  const employees = input.employees.flatMap((employee) => {
    if (
      trainingEmploymentAt(employee, input.periods, cutoff, today)
        .employmentStatus !== "Active"
    )
      return [];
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
    const history = input.records.filter(
      (r) =>
        r.employeeId === employee.id &&
        trainingWithinEmployment(r, employee, input.periods),
    );
    const summary = summarizeTraining(history, year, target, today);
    return [
      {
        ...employee,
        ...summary,
        employmentStatus: "Active" as const,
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
  const resignedEmployees = input.employees.flatMap((employee) => {
    const snapshot = trainingEmploymentAt(
      employee,
      input.periods,
      cutoff,
      today,
    );
    if (snapshot.employmentStatus !== "Resigned") return [];
    const departmentId = grouping.id(snapshot.departmentId);
    if (
      (filterDepartmentId !== null && departmentId !== filterDepartmentId) ||
      (filters.employmentType &&
        filters.employmentType !== snapshot.employmentType) ||
      (filters.gradeId !== undefined && filters.gradeId !== snapshot.gradeId)
    )
      return [];
    const history = input.records.filter(
      (r) =>
        r.employeeId === employee.id &&
        trainingWithinEmployment(r, employee, input.periods),
    );
    const attendance = selectTrainingAttendance(history, year, today);
    if (!attendance.length) return [];
    return [
      {
        ...employee,
        ...snapshot,
        ...summarizeTraining(history, year, null, today),
        requiredHours: null,
        departmentId,
        departmentName: names.get(departmentId!) ?? "Unassigned / unverified",
        completedAttendance: attendance.length,
      },
    ];
  });
  const contributions = new Map<
    number | null,
    {
      activeTrainingHours: number;
      resignedTrainingHours: number;
      activeIds: Set<number>;
      resignedIds: Set<number>;
    }
  >();
  const activeTrainedIds = new Set<number>(),
    resignedTrainedIds = new Set<number>();
  for (const employee of input.employees) {
    const snapshot = trainingEmploymentAt(
      employee,
      input.periods,
      cutoff,
      today,
    );
    if (snapshot.employmentStatus === "Exited") continue;
    if (
      filters.employmentStatus &&
      snapshot.employmentStatus !== filters.employmentStatus
    )
      continue;
    if (
      (filters.employmentType &&
        filters.employmentType !== snapshot.employmentType) ||
      (filters.gradeId !== undefined && filters.gradeId !== snapshot.gradeId)
    )
      continue;
    const history = input.records.filter(
      (r) =>
        r.employeeId === employee.id &&
        trainingWithinEmployment(r, employee, input.periods),
    );
    for (const r of selectTrainingAttendance(history, year, today)) {
      const date = (r.sessionId === null ? r.completedDate : r.sessionDate)!;
      const atTraining = trainingEmploymentAt(
        employee,
        input.periods,
        date,
        today,
      );
      const departmentId = grouping.id(atTraining.departmentId);
      if (filterDepartmentId !== null && departmentId !== filterDepartmentId)
        continue;
      const row = contributions.get(departmentId) ?? {
        activeTrainingHours: 0,
        resignedTrainingHours: 0,
        activeIds: new Set<number>(),
        resignedIds: new Set<number>(),
      };
      const hours = Number(r.hours ?? 0);
      if (snapshot.employmentStatus === "Active") {
        row.activeTrainingHours = round(row.activeTrainingHours + hours);
        if (hours > 0) {
          row.activeIds.add(employee.id);
          activeTrainedIds.add(employee.id);
        }
      } else {
        row.resignedTrainingHours = round(row.resignedTrainingHours + hours);
        if (hours > 0) {
          row.resignedIds.add(employee.id);
          resignedTrainedIds.add(employee.id);
        }
      }
      contributions.set(departmentId, row);
    }
  }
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
  // Individual expenses are counted once by record ID. Linked attendance always
  // uses its session cost/splits, even if a legacy row contains a per-record price.
  // Finance includes departed employees and ignores workforce-only filters.
  const recordExpenses = [
    ...new Map(input.records.map((r) => [r.id, r])).values(),
  ]
    .filter((r) => r.sessionId === null && r.trainingPrice != null)
    .filter(
      (r) =>
        r.status === "completed" &&
        validDate(r.completedDate) &&
        r.completedDate.startsWith(`${year}-`) &&
        r.completedDate <= today,
    )
    .map((r) => {
      const employee = input.employees.find((e) => e.id === r.employeeId);
      const periods = input.periods.filter(
        (p) =>
          p.employeeId === r.employeeId &&
          p.startDate <= r.completedDate! &&
          (!p.endDate || p.endDate >= r.completedDate!),
      );
      // Historical assignments use employment history at the training date.
      // Only current-year records without history can use the current directory.
      const source =
        periods.length === 1
          ? periods[0].departmentId
          : periods.length === 0 && year === Number(today.slice(0, 4))
            ? (employee?.departmentId ?? null)
            : null;
      const departmentId = grouping.id(source);
      const verifiedDepartment =
        departmentId !== null && names.has(departmentId) ? departmentId : null;
      const amount = Math.max(0, cents(r.trainingPrice!));
      if (verifiedDepartment === null) unallocated += amount;
      else
        allocated.set(
          verifiedDepartment,
          (allocated.get(verifiedDepartment) ?? 0) + amount,
        );
      return {
        recordId: r.id,
        employeeId: r.employeeId,
        trainingName: r.trainingName,
        completedDate: r.completedDate!,
        price: amount / 100,
        departmentId: verifiedDepartment,
        departmentName:
          verifiedDepartment === null
            ? "Unassigned / unverified"
            : names.get(verifiedDepartment)!,
        classificationBasis:
          periods.length === 1
            ? "Employment history at training date"
            : verifiedDepartment === null
              ? "Department unverified"
              : "Current employee record",
      };
    });
  const departmentIds = [
    ...grouping.departments
      .filter((d) => filterDepartmentId == null || d.id === filterDepartmentId)
      .map((d) => d.id),
    ...(filterDepartmentId == null &&
    (employees.some((e) => e.departmentId === null) || contributions.has(null))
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
      activeTrainingHours:
        contributions.get(departmentId)?.activeTrainingHours ?? 0,
      resignedTrainingHours:
        contributions.get(departmentId)?.resignedTrainingHours ?? 0,
      activeTrainingEmployees:
        contributions.get(departmentId)?.activeIds.size ?? 0,
      resignedTrainingEmployees:
        contributions.get(departmentId)?.resignedIds.size ?? 0,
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
    resignedEmployees,
    employmentStatus: filters.employmentStatus ?? "All",
    departments,
    noTraining,
    costs,
    recordExpenses,
    summary: {
      activeTrainingHours: round(
        departments.reduce((sum, d) => sum + d.activeTrainingHours, 0),
      ),
      resignedTrainingHours: round(
        departments.reduce((sum, d) => sum + d.resignedTrainingHours, 0),
      ),
      activeTrainingEmployees: activeTrainedIds.size,
      resignedTrainingEmployees: resignedTrainedIds.size,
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
        costs.reduce((s, c) => s + Math.max(0, Number(c.cost ?? 0)), 0) +
          recordExpenses.reduce((s, r) => s + r.price, 0),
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
