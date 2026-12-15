import type { OrgNode, OrgOperation } from "@workspace/db/org-chart";
import { NEEDS_PLACEMENT_ID } from "@workspace/db/org-chart";

/**
 * HR edits a card's title and who it reports to, and the change is saved at
 * once (the Directory record is already HR approved). An auto placed card,
 * or an auto placed manager it is moved under, becomes a saved position here:
 * one position plus one assignment each, in a single change.
 */
export type PlacementEdit = { title: string; parentId: string | null };

const isSaved = (id: string) =>
  !id.startsWith("auto:") &&
  !id.startsWith("reference:") &&
  !id.startsWith("proposed:");

export function descendantIds(all: OrgNode[], id: string) {
  const out = new Set([id]);
  for (let size = 0; size !== out.size;) {
    size = out.size;
    for (const n of all) if (n.parentId && out.has(n.parentId)) out.add(n.id);
  }
  return out;
}

/** Cards the edited card may report to: not itself, not its own team. */
export function managerChoices(all: OrgNode[], id: string) {
  const own = descendantIds(all, id);
  return all.filter(
    (n) =>
      !own.has(n.id) &&
      n.id !== NEEDS_PLACEMENT_ID &&
      (isSaved(n.id) || n.autoPlaced),
  );
}

export function placementOperations(
  all: OrgNode[],
  id: string,
  edit: PlacementEdit,
  newId: () => string = () => crypto.randomUUID(),
): OrgOperation[] {
  const byId = new Map(all.map((n) => [n.id, n]));
  const target = byId.get(id);
  if (!target) throw Error("This card is no longer on the chart. Refresh.");
  if (id === NEEDS_PLACEMENT_ID) throw Error("Open a person to place them.");
  if (edit.parentId === NEEDS_PLACEMENT_ID)
    throw Error("Choose who this person reports to.");
  if (edit.parentId && descendantIds(all, id).has(edit.parentId))
    throw Error("A card cannot report to itself or to its own team.");
  if (!edit.title.trim()) throw Error("Enter a position title.");
  const ops: OrgOperation[] = [];
  const saved = new Map<
    string,
    { positionId: string; manager: number | null }
  >();
  const single = (n: OrgNode) =>
    n.occupants.length === 1 ? n.occupants[0].id : null;

  /** Saved position id for a card, saving auto placed managers on the way. */
  function resolve(
    nodeId: string | null,
    trail: Set<string>,
  ): {
    positionId: string | null;
    manager: number | null;
  } {
    if (!nodeId) return { positionId: null, manager: null };
    const n = byId.get(nodeId);
    if (!n) throw Error("The chosen manager is no longer on the chart.");
    if (isSaved(n.id)) return { positionId: n.id, manager: single(n) };
    const done = saved.get(n.id);
    if (done) return done;
    if (n.id === NEEDS_PLACEMENT_ID || !n.autoPlaced)
      throw Error(`Place ${n.title} before choosing them as a manager.`);
    if (trail.has(n.id)) throw Error("That reporting line would form a loop.");
    trail.add(n.id);
    const own = n.id === id;
    const parent = resolve(own ? edit.parentId : n.parentId, trail);
    const positionId = newId();
    const person = n.occupants[0];
    ops.push({
      type: "position",
      position: {
        id: positionId,
        title: own ? edit.title.trim() : n.title,
        departmentId: n.departmentId,
        subDepartmentId: n.subDepartmentId,
        parentId: parent.positionId,
        displayOrder: 0,
        capacity: 1,
        status: "active",
      },
    });
    ops.push({
      type: "assign",
      assignment: {
        id: newId(),
        positionId,
        employeeId: person.id,
        managerEmployeeId: parent.manager,
      },
    });
    const result = { positionId, manager: person.id };
    saved.set(n.id, result);
    return result;
  }

  if (!isSaved(id)) {
    resolve(id, new Set());
    return ops;
  }
  // A saved position: move it, then re-link each person to the new manager.
  const parent = resolve(edit.parentId, new Set([id]));
  ops.push({
    type: "position",
    position: {
      id: target.id,
      title: edit.title.trim(),
      departmentId: target.departmentId,
      subDepartmentId: target.subDepartmentId,
      parentId: parent.positionId,
      displayOrder: target.displayOrder,
      capacity: target.capacity,
      status: target.status,
    },
  });
  if (edit.parentId !== target.parentId)
    for (const e of target.occupants)
      ops.push({
        type: "assign",
        assignment: {
          id: newId(),
          positionId: target.id,
          employeeId: e.id,
          managerEmployeeId: parent.manager,
        },
      });
  return ops;
}
