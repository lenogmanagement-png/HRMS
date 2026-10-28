import type {
  ReportingInput,
  ReportingEmployee,
} from "../artifacts/api-server/src/lib/workforceReporting";
export const employee = (
  id: number,
  extra: Partial<ReportingEmployee> = {},
): ReportingEmployee => ({
  id,
  fullName: `Synthetic ${id}`,
  joinDate: "2024-01-01",
  exitDate: null,
  exitType: null,
  employmentType: "FTE",
  departmentId: 2,
  gradeId: 2,
  dateOfBirth: "1990-06-15",
  gender: "Female",
  education: "Engineering",
  educationLevel: "Bachelor's Degree",
  location: "Sabah",
  workBased: "Office",
  updatedAt: "2026-10-01",
  ...extra,
});
export const fixture: ReportingInput = {
  employees: [
    employee(1),
    employee(2, { exitDate: "2025-05-01", exitType: "resignation" }),
    employee(3, { joinDate: "2025-04-01", employmentType: "Intern" }),
    employee(4, { joinDate: "2026-01-10" }),
    employee(5, {
      joinDate: "2026-03-10",
      exitDate: "2026-08-01",
      exitType: "end_of_tenure",
    }),
    employee(6, { joinDate: "2027-01-01" }),
  ],
  periods: [
    {
      employeeId: 1,
      startDate: "2024-01-01",
      endDate: "2024-12-31",
      employmentType: "ICS",
      departmentId: 1,
      gradeId: 1,
    },
    {
      employeeId: 1,
      startDate: "2025-01-01",
      endDate: null,
      employmentType: "FTE",
      departmentId: 2,
      gradeId: 2,
    },
    ...[2, 3, 4, 5, 6].map((id) => {
      const e = [
        employee(2, { exitDate: "2025-05-01" }),
        employee(3, { joinDate: "2025-04-01", employmentType: "Intern" }),
        employee(4, { joinDate: "2026-01-10" }),
        employee(5, { joinDate: "2026-03-10", exitDate: "2026-08-01" }),
        employee(6, { joinDate: "2027-01-01" }),
      ].find((e) => e.id === id)!;
      return {
        employeeId: id,
        startDate: e.joinDate!,
        endDate: e.exitDate,
        employmentType: e.employmentType,
        departmentId: e.departmentId,
        gradeId: e.gradeId,
      };
    }),
  ],
  departments: [
    { id: 1, name: "Historical Operations" },
    { id: 2, name: "Current Engineering" },
  ],
  grades: [
    { id: 1, code: "G1", level: "Non Executive", sortOrder: 1 },
    { id: 2, code: "G2", level: "Executive", sortOrder: 2 },
  ],
};
