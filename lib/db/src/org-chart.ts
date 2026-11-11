/** Safe shared chart contract. This entry point never imports a DB client. */
export type OrgPosition = {
  id: string;
  title: string;
  departmentId: number | null;
  subDepartmentId: number | null;
  parentId: string | null;
  displayOrder: number;
  capacity: number;
  status: "active" | "retired";
};
export type OrgAssignment = {
  id: string;
  positionId: string;
  employeeId: number;
  managerEmployeeId: number | null;
};
export type OrgEmployee = {
  id: number;
  empCode: string;
  fullName: string;
  position: string | null;
  departmentId: number | null;
  departmentName: string | null;
  subDepartmentId: number | null;
  subDepartmentName: string | null;
  employmentType: string;
  employmentStatus: "active" | "inactive";
  photo: string | null;
};
export type OrgNode = OrgPosition & {
  departmentName: string | null;
  subDepartmentName: string | null;
  occupants: (OrgEmployee & {
    assignmentId: string;
    managerEmployeeId: number | null;
  })[];
  vacant: boolean;
  openPlaces: number;
};
export type OrgChart = {
  ready: boolean;
  version: number;
  canAdmin: boolean;
  positions: OrgNode[];
  departments: { id: number; name: string }[];
  generatedAt: string;
};
export type OrgOperation =
  | { type: "position"; position: OrgPosition }
  | { type: "assign"; assignment: OrgAssignment }
  | { type: "unassign"; employeeId: number }
  | { type: "vacate"; positionId: string };
export type OrgChangeSet = {
  id: string;
  title: string;
  baseVersion: number;
  operations: OrgOperation[];
  status: "draft" | "approved" | "rejected";
  createdBy: number;
  reviewedBy: number | null;
  createdAt: string;
  reviewedAt: string | null;
};
export type OrgAdminData = {
  version: number;
  summary: {
    totalPositions: number;
    assignedPositions: number;
    vacantPositions: number;
    unassignedEligibleEmployees: number;
    assignmentsRequiringReview: number;
  };
  unassignedEmployees: OrgEmployee[];
  positions: OrgPosition[];
  assignments: OrgAssignment[];
  employees: OrgEmployee[];
  subDepartments: { id: number; departmentId: number; name: string }[];
  issues: {
    employeeId: number;
    employeeName: string;
    reason: string;
    kind: "unassigned" | "ineligible" | "manager";
  }[];
  changes: OrgChangeSet[];
};

/** Shared organisational placement rule; never changes the employee master. */
export function matchesOrgPosition(
  employee: { departmentId: number | null; subDepartmentId?: number | null },
  position: Pick<OrgPosition, "departmentId" | "subDepartmentId">,
) {
  return (
    (position.departmentId === null ||
      employee.departmentId === position.departmentId) &&
    (position.subDepartmentId === null ||
      employee.subDepartmentId === position.subDepartmentId)
  );
}
