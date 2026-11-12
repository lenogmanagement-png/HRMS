import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type {
  OrgEmployee,
  OrgNode,
  OrgPosition,
} from "@workspace/db/org-chart";
import {
  matchDirectoryPositions,
  normalizedOrgTitle,
} from "./orgChartMatching";

const position = (v: Partial<OrgPosition> = {}): OrgPosition => ({
  id: randomUUID(),
  title: "Finance Executive",
  departmentId: 1,
  subDepartmentId: null,
  parentId: null,
  displayOrder: 0,
  capacity: 1,
  status: "active",
  ...v,
});
const employee = (id: number, v: Partial<OrgEmployee> = {}): OrgEmployee => ({
  id,
  empCode: `TEST-${id}`,
  fullName: `Unrelated employee ${id}`,
  position: "Finance Executive",
  departmentId: 1,
  departmentName: "Finance",
  subDepartmentId: null,
  subDepartmentName: null,
  employmentType: "FTE",
  employmentStatus: "active",
  photo: null,
  ...v,
});
function match(
  positions: OrgPosition[],
  employees: OrgEmployee[],
  extra: Partial<Parameters<typeof matchDirectoryPositions>[0]> = {},
) {
  return matchDirectoryPositions({
    positions,
    employees,
    official: [],
    assignments: [],
    departments: [
      { id: 1, name: "Finance" },
      { id: 2, name: "Other" },
    ],
    subDepartments: [{ id: 7, departmentId: 1, name: "Accounting" }],
    invalidPositions: {},
    options: {},
    version: 0,
    initialStructure: false,
    departmentMapping: {},
    ...extra,
  });
}
test("normalization handles formatting and proven acronyms, never semantic aliases", () => {
  assert.equal(
    normalizedOrgTitle(" Chief Executive Officer (CEO) "),
    normalizedOrgTitle("Chief Executive Officer"),
  );
  assert.equal(
    normalizedOrgTitle("Finance Non-Executive"),
    normalizedOrgTitle("finance non executive"),
  );
  assert.notEqual(
    normalizedOrgTitle("Deputy Chief Finance Officer (DCFO)"),
    normalizedOrgTitle("Deputy Chief Financial Officer"),
  );
  assert.notEqual(
    normalizedOrgTitle("Project Engineer"),
    normalizedOrgTitle("Project Delivery Engineer"),
  );
  assert.notEqual(
    normalizedOrgTitle("Engineer (HSE)"),
    normalizedOrgTitle("Engineer"),
  );
});
test("exact matching uses department/team/title and ignores employee names and inactive records", () => {
  const p = position();
  const e = employee(1, { fullName: "Does not occur in PDF" });
  const r = match(
    [p],
    [
      e,
      employee(2, { departmentId: 2 }),
      employee(3, { subDepartmentId: 7 }),
      employee(4, { employmentStatus: "inactive" }),
    ],
  );
  assert.deepEqual(
    r.matches.map((m) => m.employee.id),
    [1],
  );
  assert.equal(r.chart.positions[0].occupants[0].fullName, e.fullName);
  assert.equal(
    r.employees.find((e) => e.employee.id === 4)?.status,
    "inactive",
  );
  const renamed = match([p], [{ ...e, fullName: "New saved Directory name" }]);
  assert.equal(renamed.matches[0].employee.id, 1);
  assert.equal(
    renamed.matches[0].employee.fullName,
    "New saved Directory name",
  );
});
test("capacity and competing positions remain ambiguous rather than choosing an employee", () => {
  const p = position();
  assert.equal(match([p], [employee(1), employee(2)]).matches.length, 0);
  assert.equal(match([p, position()], [employee(1)]).matches.length, 0);
  assert.equal(
    match([{ ...p, capacity: 2 }], [employee(1), employee(2)]).matches.length,
    2,
  );
});
test("existing approved employee IDs win and retained invalid assignments are not overwritten", () => {
  const p = position(),
    other = position(),
    e = employee(1, { position: "Different current Directory title" });
  const assignment = {
    id: randomUUID(),
    positionId: p.id,
    employeeId: e.id,
    managerEmployeeId: null,
  };
  const official: OrgNode = {
    ...p,
    departmentName: "Finance",
    subDepartmentName: null,
    occupants: [{ ...e, assignmentId: assignment.id, managerEmployeeId: null }],
    vacant: false,
    openPlaces: 0,
  };
  const r = match([p, other], [e], {
    assignments: [assignment],
    official: [official],
  });
  assert.equal(r.summary.existingApprovedEmployees, 1);
  assert.equal(r.matches.length, 0);
  assert.equal(
    match([p, other], [employee(1)], { assignments: [assignment] }).employees[0]
      .status,
    "conflict",
  );
});
test("title aliases require an explicit contextual mapping, with no name-based or cross-team shortcut", () => {
  const p = position({ title: "Finance Head of Department" }),
    e = employee(1, { position: "Finance HOD" });
  assert.equal(match([p], [e]).matches.length, 0);
  const rule = {
    positionId: p.id,
    targetTitle: p.title,
    sourceTitle: e.position!,
    departmentId: 1,
    subDepartmentId: null,
  };
  assert.equal(
    match([p], [e], { options: { titleMappings: [rule] } }).matches[0].method,
    "reviewed-title-mapping",
  );
  assert.equal(
    match([p], [{ ...e, subDepartmentId: 7 }], {
      options: { titleMappings: [rule] },
    }).matches.length,
    0,
  );
});
test("unmapped position context blocks proposed matches without suppressing existing Directory records", () => {
  const p = position();
  const r = match([p], [employee(1)], {
    invalidPositions: { [p.id]: "Department mapping missing" },
  });
  assert.equal(r.matches.length, 0);
  assert.deepEqual(r.blockers, ["Department mapping missing"]);
  assert.equal(r.summary.employeesEvaluated, 1);
});
