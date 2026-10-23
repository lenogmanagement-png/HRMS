import type { TrainingDirectoryEmployee } from "./hrms-api";

export const UNASSIGNED_DEPARTMENT = "__unassigned_department__";
const normalized = (value: string) =>
  value.trim().replace(/\s+/g, " ").toLowerCase();
export interface TrainingDirectoryFilters {
  search: string;
  department: string;
  training: string;
  certificate: string;
  kpi: string;
  employmentStatus?: string;
}

export function filterTrainingEmployees(
  employees: TrainingDirectoryEmployee[],
  filters: TrainingDirectoryFilters,
) {
  const search = normalized(filters.search);
  return employees.filter((e) => {
    // Preserve the existing broad search, including full historical training names.
    const text = normalized(
      [
        e.empCode,
        e.fullName,
        e.departmentName,
        e.position,
        ...e.trainingAttended,
        ...e.history.map((r) => r.trainingName),
      ].join(" "),
    );
    return (
      text.includes(search) &&
      (!filters.employmentStatus ||
        (e.employmentStatus ?? "Active") === filters.employmentStatus) &&
      (!filters.department ||
        (e.departmentName ?? UNASSIGNED_DEPARTMENT) === filters.department) &&
      // The independent training filter follows the selected year's eligible attendance.
      (!filters.training ||
        e.trainingAttended.some(
          (name) => normalized(name) === normalized(filters.training),
        )) &&
      (!filters.certificate || filters.certificate === e.certificateStatus) &&
      (!filters.kpi || filters.kpi === e.kpiStatus)
    );
  });
}
