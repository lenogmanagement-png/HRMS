import type { OrgEmployee, OrgNode } from "@workspace/db/org-chart";
import { NEEDS_PLACEMENT_ID, gradeRank } from "@workspace/db/org-chart";

/**
 * Every active Directory employee appears on the chart. The Directory record
 * (department, sub department, grade, job title) is already approved by HR at
 * registration, so it needs no second approval here. What the Directory does
 * not hold is the reporting line, so an employee with no saved position is
 * shown under:
 *
 *   1. the next grade up in the same sub department (an Executive under the
 *      Assistant Manager or Manager of their team, not straight under the HOD);
 *   2. otherwise the next grade up among the department's own roles (no sub
 *      department, such as the HOD), then anywhere in the department;
 *   3. otherwise the next grade up among company wide staff (no department);
 *   4. otherwise the next grade up anywhere.
 *
 * When several people tie for that place (same grade, same group), the first
 * is the parent and the rest are `coParentIds`: the chart joins them with a
 * bridge and HR picks one. Staff with no grade, or with no department below
 * Associate Director (G4), go under one "Needs placement" card for HR.
 *
 * Nothing here is written. HR saves or changes the line from the card.
 */
type Person = {
  employee: OrgEmployee;
  nodeId: string;
  rank: number | null;
  saved: boolean;
};

/** G1 to G4 (CEO, C-Level, Director, Associate Director) may be company wide. */
export const COMPANY_WIDE_GRADE = 4;

const bySeniority = (a: Person, b: Person) =>
  (a.rank ?? 999) - (b.rank ?? 999) ||
  Number(b.saved) - Number(a.saved) ||
  a.employee.id - b.employee.id;

export function autoPlacedNodes(
  official: OrgNode[],
  employees: OrgEmployee[],
  heldForReview: Set<number> = new Set(),
): OrgNode[] {
  const shown = new Set(official.flatMap((n) => n.occupants.map((e) => e.id)));
  const people: Person[] = official.flatMap((n) =>
    n.occupants.map((e) => ({
      employee: e,
      nodeId: n.id,
      rank: gradeRank(e.gradeCode),
      saved: true,
    })),
  );
  const missing: Person[] = employees
    .filter(
      (e) =>
        e.employmentStatus === "active" &&
        !shown.has(e.id) &&
        !heldForReview.has(e.id),
    )
    .sort((a, b) => a.id - b.id)
    .map((e) => ({
      employee: e,
      nodeId: `auto:${e.id}`,
      rank: gradeRank(e.gradeCode),
      saved: false,
    }));
  const needsPlacement = (p: Person) =>
    p.rank === null ||
    (p.employee.departmentId === null && p.rank > COMPANY_WIDE_GRADE);
  // Only placeable, graded people can be someone's manager.
  people.push(...missing.filter((p) => !needsPlacement(p)));
  const root = [...official]
    .filter((n) => !n.parentId)
    .sort(
      (a, b) => a.displayOrder - b.displayOrder || a.id.localeCompare(b.id),
    )[0];

  function managers(p: Person): string[] {
    const e = p.employee;
    const above = people.filter(
      (q) => q !== p && q.rank !== null && q.rank < p.rank!,
    );
    const groups = [
      e.subDepartmentId !== null
        ? above.filter(
            (q) =>
              q.employee.departmentId === e.departmentId &&
              q.employee.subDepartmentId === e.subDepartmentId,
          )
        : [],
      // Department wide roles (no sub department), such as the HOD.
      e.departmentId !== null
        ? above.filter(
            (q) =>
              q.employee.departmentId === e.departmentId &&
              q.employee.subDepartmentId === null,
          )
        : [],
      e.departmentId !== null
        ? above.filter((q) => q.employee.departmentId === e.departmentId)
        : [],
      above.filter((q) => q.employee.departmentId === null),
      above,
    ];
    const group = groups.find((g) => g.length);
    if (!group) return [];
    // The nearest grade above: the person's own line manager level.
    const top = Math.max(...group.map((q) => q.rank!));
    // Distinct cards only: two people on one saved position are one manager.
    return [
      ...new Set(
        group
          .filter((q) => q.rank === top)
          .sort(bySeniority)
          .map((q) => q.nodeId),
      ),
    ];
  }

  const result: OrgNode[] = [];
  const unplaced = missing.filter(needsPlacement);
  if (unplaced.length)
    result.push({
      id: NEEDS_PLACEMENT_ID,
      title: "Needs placement",
      departmentId: null,
      departmentName: null,
      subDepartmentId: null,
      subDepartmentName: null,
      parentId: root?.id ?? [...people].sort(bySeniority)[0]?.nodeId ?? null,
      displayOrder: 200000,
      capacity: unplaced.length,
      status: "active",
      occupants: [],
      vacant: false,
      openPlaces: 0,
      autoPlaced: true,
    });
  for (const [i, p] of missing.entries()) {
    const placeLater = needsPlacement(p);
    const [parent, ...coParents] = placeLater
      ? [NEEDS_PLACEMENT_ID]
      : managers(p);
    result.push({
      id: p.nodeId,
      title: p.employee.position?.trim() || "Job title not recorded",
      departmentId: p.employee.departmentId,
      departmentName: p.employee.departmentName,
      subDepartmentId: p.employee.subDepartmentId,
      subDepartmentName: p.employee.subDepartmentName,
      // Nobody graded above (the top of the company): under the saved top card.
      parentId: parent ?? (root && root.id !== p.nodeId ? root.id : null),
      ...(coParents.length ? { coParentIds: coParents } : {}),
      displayOrder: 100000 + i,
      capacity: 1,
      status: "active",
      occupants: [
        { ...p.employee, assignmentId: p.nodeId, managerEmployeeId: null },
      ],
      vacant: false,
      openPlaces: 0,
      autoPlaced: true,
    });
  }
  // Managers are always strictly more senior, so no loop can form. Guard
  // anyway: break any loop at the card that closes it.
  const byId = new Map<string, OrgNode>(
    [...official, ...result].map((n) => [n.id, n]),
  );
  for (const n of result) {
    const seen = new Set<string>([n.id]);
    let cur = n.parentId ? byId.get(n.parentId) : undefined;
    while (cur) {
      if (seen.has(cur.id)) {
        n.parentId = null;
        delete n.coParentIds;
        break;
      }
      seen.add(cur.id);
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
  }
  return result;
}
