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
  /** Job grade code (G1 CEO … G14 Intern); display only, places grade rows. */
  gradeCode?: string | null;
};
export type OrgNode = OrgPosition & {
  matchingPreview?: boolean;
  matchingStatus?: string;
  departmentName: string | null;
  subDepartmentName: string | null;
  occupants: (OrgEmployee & {
    assignmentId: string;
    managerEmployeeId: number | null;
  })[];
  vacant: boolean;
  /** Conflicting eligible assignments are withheld until HR resolves capacity. */
  requiresReview?: boolean;
  /**
   * An active Directory employee with no saved chart position. Shown as a
   * normal card; the reporting line was worked out from department and grade
   * and has not been saved. Id is `auto:<employeeId>`.
   */
  autoPlaced?: boolean;
  /**
   * Auto placed only: other people who tie with the manager in `parentId`
   * (same grade, same sub department). The chart draws a bridge joining them
   * and HR picks one.
   */
  coParentIds?: string[];
  openPlaces: number;
};
export type OrgChart = {
  matchingPreview?: boolean;
  ready: boolean;
  version: number;
  canAdmin: boolean;
  positions: OrgNode[];
  departments: { id: number; name: string }[];
  generatedAt: string;
};
export type OrgOperation =
  | { type: "position"; position: OrgPosition }
  | {
      type: "assign";
      assignment: OrgAssignment;
      matchingRule?: OrgTitleMapping;
    }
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

export type OrgTitleMapping = {
  positionId: string;
  targetTitle: string;
  sourceTitle: string;
  departmentId: number | null;
  subDepartmentId: number | null;
};
export type OrgMatchOptions = {
  departmentMapping?: Record<string, number | null>;
  subDepartmentMapping?: Record<string, number | null>;
  titleMappings?: OrgTitleMapping[];
};
export type OrgMatchReport = {
  chart: OrgChart;
  fingerprint: string;
  initialStructure: boolean;
  departmentMapping: Record<string, number | null>;
  summary: {
    employeesEvaluated: number;
    activeEmployees: number;
    existingApprovedEmployees: number;
    proposedEmployees: number;
    unmatchedActiveEmployees: number;
    unmatchedPositions: number;
    ambiguousEmployees: number;
  };
  matches: {
    employee: OrgEmployee;
    positionId: string;
    positionTitle: string;
    method: string;
    matchingRule?: OrgTitleMapping;
  }[];
  employees: {
    employee: OrgEmployee;
    status: string;
    reason: string;
    positionIds: string[];
  }[];
  positions: {
    positionId: string;
    title: string;
    departmentId: number | null;
    subDepartmentId: number | null;
    capacityLeft: number;
    candidateEmployeeIds: number[];
    reason: string;
    status: string;
  }[];
  departments: { id: number; name: string }[];
  subDepartments: { id: number; departmentId: number; name: string }[];
  blockers: string[];
  titleMappings: OrgTitleMapping[];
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

export const NEEDS_PLACEMENT_ID = "auto:needs-placement";
/** "G5" → 5. G1 is the most senior grade (CEO), G14 the most junior (Intern).
 * Anything that is not G plus a number has no rank. */
export function gradeRank(code: string | null | undefined): number | null {
  const m = /^\s*G\s*(\d{1,3})\s*$/i.exec(code ?? "");
  return m ? Number(m[1]) : null;
}
