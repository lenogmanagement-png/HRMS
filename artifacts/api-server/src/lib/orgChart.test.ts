import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  eligible,
  operationsSchema,
  proposedState,
  safePhoto,
  validateStructure,
} from "./orgChart";
import { orgReference } from "./orgChartReference";
import type { OrgPosition } from "@workspace/db/org-chart";
const position = (values: Partial<OrgPosition> = {}): OrgPosition => ({
  id: randomUUID(),
  title: "Engineer",
  departmentId: 1,
  subDepartmentId: null,
  parentId: null,
  displayOrder: 0,
  capacity: 1,
  status: "active",
  ...values,
});
test("reject a cycle across differently titled positions and retain input", () => {
  const root = position(),
    child = position({ parentId: root.id });
  const before = structuredClone([root, child]);
  const ops = [
    { type: "position" as const, position: { ...root, parentId: child.id } },
  ];
  const next = proposedState(before, [], ops);
  assert.throws(
    () => validateStructure(next.positions, [], [], [{ id: 1 }], [], ops),
    /Circular/,
  );
  assert.deepEqual(before, [root, child]);
});
test("employee status and department determine eligibility without deleting history", () => {
  const p = position();
  assert.equal(eligible({ id: 1, departmentId: 1, exitDate: null }, p), true);
  assert.equal(eligible({ id: 1, departmentId: 2, exitDate: null }, p), false);
  assert.equal(
    eligible({ id: 1, departmentId: 1, exitDate: "2026-11-01" }, p),
    false,
  );
  assert.equal(
    eligible(
      { id: 1, departmentId: 2, exitDate: null },
      { ...p, departmentId: null },
    ),
    true,
  );
});
test("reject unknown employee fields and unsafe photographs", () => {
  assert.equal(
    operationsSchema.safeParse([
      { type: "position", position: { ...position(), nric: "SECRET" } },
    ]).success,
    false,
  );
  assert.equal(safePhoto("https://tracker.invalid/private"), null);
  assert.equal(safePhoto("data:image/svg+xml;base64,AAA="), null);
  assert.equal(
    safePhoto("data:image/png;base64,AAAA"),
    "data:image/png;base64,AAAA",
  );
});
test("PDF template has a connected acyclic structure and never contains employee identifiers", () => {
  const ids = new Map(orgReference.nodes.map((n) => [n.key, randomUUID()]));
  const positions = orgReference.nodes.map((n) =>
    position({
      id: ids.get(n.key)!,
      parentId: n.parentKey ? ids.get(n.parentKey)! : null,
    }),
  );
  assert.equal(orgReference.nodes.length, 78);
  assert.equal(positions.filter((p) => !p.parentId).length, 1);
  validateStructure(positions, [], [], [{ id: 1 }], [], []);
  assert.equal(
    orgReference.nodes.some((n) => "employeeId" in n),
    false,
  );
  assert.equal(
    orgReference.nodes.find((n) => n.key === "hr")?.parentKey,
    "coo",
  );
  assert.equal(
    orgReference.nodes.find((n) => n.key === "driver-2")?.parentKey,
    "driver-1",
  );
});
