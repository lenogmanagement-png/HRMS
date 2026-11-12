import { z } from "zod/v4";
import type {
  OrgAssignment,
  OrgOperation,
  OrgPosition,
} from "@workspace/db/org-chart";
import { matchesOrgPosition } from "@workspace/db/org-chart";
import { normalizedOrgTitle } from "./orgChartMatching";

const positiveId = z.number().int().positive();
export const matchingRuleSchema = z
  .object({
    positionId: z.uuid(),
    targetTitle: z.string().min(1).max(160),
    sourceTitle: z.string().min(1).max(400),
    departmentId: positiveId.nullable(),
    subDepartmentId: positiveId.nullable(),
  })
  .strict();
const positionSchema = z
  .object({
    id: z.uuid(),
    title: z.string().trim().min(1).max(160),
    departmentId: positiveId.nullable(),
    subDepartmentId: positiveId.nullable(),
    parentId: z.uuid().nullable(),
    displayOrder: z.number().int().min(0).max(100000),
    capacity: z.number().int().min(1).max(1000),
    status: z.enum(["active", "retired"]),
  })
  .strict();
export const operationsSchema = z
  .array(
    z.discriminatedUnion("type", [
      z
        .object({ type: z.literal("position"), position: positionSchema })
        .strict(),
      z
        .object({
          type: z.literal("assign"),
          matchingRule: matchingRuleSchema.optional(),
          assignment: z
            .object({
              id: z.uuid(),
              positionId: z.uuid(),
              employeeId: positiveId,
              managerEmployeeId: positiveId.nullable(),
            })
            .strict(),
        })
        .strict(),
      z
        .object({ type: z.literal("unassign"), employeeId: positiveId })
        .strict(),
      z.object({ type: z.literal("vacate"), positionId: z.uuid() }).strict(),
    ]),
  )
  .min(1)
  .max(500);
export const proposalSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    baseVersion: z.number().int().nonnegative(),
    operations: operationsSchema,
  })
  .strict();

export class OrgError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export function ensure(value: unknown, message: string): asserts value {
  if (!value) throw new OrgError(400, message);
}
export type ValidationEmployee = {
  id: number;
  departmentId: number | null;
  subDepartmentId?: number | null;
  exitDate: string | null;
  position?: string | null;
};
export function eligible(
  employee: ValidationEmployee | undefined,
  position: OrgPosition | undefined,
) {
  // Preserve the employee directory's authoritative exit semantics.
  return (
    !!employee &&
    !employee.exitDate &&
    !!position &&
    position.status === "active" &&
    matchesOrgPosition(employee, position)
  );
}

/** Pure transformation, followed by complete graph validation, before any write. */
export function proposedState(
  positions: OrgPosition[],
  assignments: OrgAssignment[],
  operations: OrgOperation[],
) {
  const p = new Map(positions.map((x) => [x.id, { ...x }]));
  let a = assignments.map((x) => ({ ...x }));
  const seenAssignments = new Set(assignments.map((x) => x.id));
  for (const op of operations) {
    if (op.type === "position") p.set(op.position.id, { ...op.position });
    if (op.type === "assign") {
      ensure(
        !seenAssignments.has(op.assignment.id),
        "Use a new assignment ID when changing an assignment",
      );
      seenAssignments.add(op.assignment.id);
      a = a.filter((x) => x.employeeId !== op.assignment.employeeId);
      a.push({ ...op.assignment });
    }
    if (op.type === "unassign") {
      ensure(
        a.some((x) => x.employeeId === op.employeeId),
        "Employee has no current assignment",
      );
      a = a.filter((x) => x.employeeId !== op.employeeId);
    }
    if (op.type === "vacate") {
      ensure(p.has(op.positionId), "Position does not exist");
      a = a.filter((x) => x.positionId !== op.positionId);
    }
  }
  return { positions: [...p.values()], assignments: a };
}

export function validateStructure(
  positions: OrgPosition[],
  assignments: OrgAssignment[],
  employees: ValidationEmployee[],
  departments: { id: number }[],
  subDepartments: { id: number; departmentId: number }[],
  operations: OrgOperation[],
) {
  const p = new Map(positions.map((x) => [x.id, x]));
  const e = new Map(employees.map((x) => [x.id, x]));
  for (const node of positions) {
    ensure(node.parentId !== node.id, "A position cannot report to itself");
    ensure(
      node.departmentId === null ||
        departments.some((d) => d.id === node.departmentId),
      "Department does not exist",
    );
    ensure(
      node.subDepartmentId === null ||
        subDepartments.some(
          (d) =>
            d.id === node.subDepartmentId &&
            d.departmentId === node.departmentId,
        ),
      "Subdepartment must belong to the selected department",
    );
    if (node.parentId) {
      const parent = p.get(node.parentId);
      ensure(parent, "Parent position does not exist");
      ensure(
        node.status !== "active" || parent.status === "active",
        "An active position cannot report to a retired position",
      );
    }
    const visited = new Set<string>();
    let current: OrgPosition | undefined = node;
    while (current) {
      ensure(
        !visited.has(current.id),
        "Circular reporting relationships are not permitted",
      );
      visited.add(current.id);
      current = current.parentId ? p.get(current.parentId) : undefined;
    }
  }
  const newlyAssigned = new Set(
    operations.filter((x) => x.type === "assign").map((x) => x.assignment.id),
  );
  const employeeIds = new Set<number>();
  for (const assignment of assignments) {
    const position = p.get(assignment.positionId),
      employee = e.get(assignment.employeeId);
    ensure(
      employee && position,
      "Referenced employee or position does not exist",
    );
    ensure(
      position.status === "active",
      "Vacate a position before retiring it",
    );
    ensure(
      !employeeIds.has(assignment.employeeId),
      "Employee has conflicting current assignments",
    );
    employeeIds.add(assignment.employeeId);
    // Existing assignments may become ineligible via an external HRMS save.
    // Keep their provenance and flag them; never rewrite the employee to fit.
    if (newlyAssigned.has(assignment.id))
      ensure(
        eligible(employee, position),
        "Assign an active employee whose current department and subdepartment match this position. Reconcile the employee in Staff Directory first.",
      );
    const operation = operations.find(
      (op) => op.type === "assign" && op.assignment.id === assignment.id,
    );
    if (operation?.type === "assign" && operation.matchingRule) {
      const rule = operation.matchingRule;
      ensure(
        rule.positionId === position.id &&
          normalizedOrgTitle(rule.targetTitle) ===
            normalizedOrgTitle(position.title) &&
          normalizedOrgTitle(rule.sourceTitle) ===
            normalizedOrgTitle(employee.position ?? "") &&
          rule.departmentId === employee.departmentId &&
          rule.subDepartmentId === (employee.subDepartmentId ?? null),
        "Matching evidence changed. Refresh the preview and confirm the current employee title and context.",
      );
    }
    ensure(
      assignment.managerEmployeeId !== assignment.employeeId,
      "An employee cannot report to themselves",
    );
    if (assignment.managerEmployeeId !== null) {
      const manager = assignments.find(
        (x) => x.employeeId === assignment.managerEmployeeId,
      );
      ensure(
        e.has(assignment.managerEmployeeId),
        "Reporting manager does not exist",
      );
      // Historical mismatches can be resolved separately; new/changed links must be valid.
      const changed =
        newlyAssigned.has(assignment.id) ||
        operations.some(
          (x) => x.type === "position" && x.position.id === position.id,
        );
      if (changed)
        ensure(
          manager &&
            manager.positionId === position.parentId &&
            eligible(e.get(manager.employeeId), p.get(manager.positionId)),
          "Reporting manager must actively occupy the parent position",
        );
    }
    const visited = new Set<number>();
    let current: OrgAssignment | undefined = assignment;
    while (current) {
      ensure(
        !visited.has(current.employeeId),
        "Circular employee reporting relationships are not permitted",
      );
      visited.add(current.employeeId);
      current = assignments.find(
        (x) => x.employeeId === current!.managerEmployeeId,
      );
    }
  }
  for (const node of positions)
    ensure(
      assignments.filter(
        (x) => x.positionId === node.id && eligible(e.get(x.employeeId), node),
      ).length <= node.capacity,
      "Position capacity exceeded",
    );
}

export function safePhoto(value: string | null) {
  // Avoid remote tracking, SVG scripts, and credential-bearing export requests.
  return value &&
    value.length <= 2_000_000 &&
    /^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/=\r\n]+$/.test(value)
    ? value
    : null;
}
