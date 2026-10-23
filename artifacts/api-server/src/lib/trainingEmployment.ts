import type { TrainingEmployee, EmploymentPeriod } from "./trainingAnalytics";
import type { DirectoryRecord } from "./trainingDirectory";

export type TrainingEmploymentStatus = "Active" | "Resigned";

/** Read-only classification from the same employee IDs and effective periods as Attrition. */
export function trainingEmploymentAt(
  employee: TrainingEmployee,
  periods: EmploymentPeriod[],
  cutoff: string,
  today: string,
) {
  const own = periods.filter((p) => p.employeeId === employee.id);
  const matching = own.filter(
    (p) => p.startDate <= cutoff && (!p.endDate || p.endDate >= cutoff),
  );
  const prior = own
    .filter((p) => p.endDate && p.endDate <= cutoff)
    .sort((a, b) => b.endDate!.localeCompare(a.endDate!));
  const effectiveExit =
    employee.exitDate && employee.exitDate <= cutoff
      ? employee.exitDate
      : !matching.length &&
          prior.length &&
          !!employee.joinDate &&
          employee.joinDate > cutoff
        ? prior[0].endDate
        : null;
  const resigned = effectiveExit !== null;
  const reference = effectiveExit ?? cutoff;
  const applicable = own.filter(
    (p) => p.startDate <= reference && (!p.endDate || p.endDate >= reference),
  );
  const period = applicable.length === 1 ? applicable[0] : null;
  const departmentId = period
    ? period.departmentId
    : cutoff === today || resigned
      ? employee.departmentId
      : null;
  return {
    employmentStatus: (resigned
      ? employee.exitType === "end_of_tenure"
        ? "Exited"
        : "Resigned"
      : "Active") as TrainingEmploymentStatus | "Exited",
    effectiveExitDate: effectiveExit,
    departmentId,
    employmentType: period?.employmentType ?? employee.employmentType,
    gradeId: period ? period.gradeId : employee.gradeId,
    historicalDepartmentUnverified: !period && (cutoff !== today || resigned),
    classificationBasis: period
      ? "Employment history"
      : resigned
        ? "Exit employee record; historical department unverified"
        : cutoff === today
          ? "Current employee record"
          : "Historical department unverified",
  };
}

/** Raw records remain accessible; only reporting totals exclude attendance outside employment. */
export function trainingWithinEmployment(
  record: DirectoryRecord,
  employee: TrainingEmployee,
  periods: EmploymentPeriod[],
) {
  const date =
    record.sessionId === null ? record.completedDate : record.sessionDate;
  if (!date) return false;
  if (employee.exitDate && date > employee.exitDate) return false;
  const own = periods.filter((p) => p.employeeId === employee.id);
  if (own.some((p) => p.startDate <= date && (!p.endDate || p.endDate >= date)))
    return true;
  // A known gap before a later employment period is not active service. A closed
  // history row alone may describe a promotion; it cannot override an active master record.
  if (
    own.some((p) => p.startDate <= date) &&
    own.some((p) => p.startDate > date)
  )
    return false;
  return !employee.joinDate || date >= employee.joinDate;
}
