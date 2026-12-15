// Wide-by-grade layout, automatic Directory placement and the HR placement
// editor's change set. No database: run with `node --test` from the repo root.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";
const require = createRequire(
  new URL("../artifacts/api-server/package.json", import.meta.url),
);
const built = await require("esbuild").build({
  stdin: {
    contents: `export * from './artifacts/data-app/src/lib/org-chart-layout';
export * from './artifacts/data-app/src/lib/org-chart-placement';
export { autoPlacedNodes, titleNamesDepartment } from './artifacts/api-server/src/lib/orgChartAuto';
export { proposedState, validateStructure } from './artifacts/api-server/src/lib/orgChart';`,
    resolveDir: process.cwd(),
    loader: "ts",
  },
  bundle: true,
  write: false,
  platform: "node",
  format: "cjs",
});
const mod = { exports: {} };
new Function("module", "exports", "require", built.outputFiles[0].text)(
  mod,
  mod.exports,
  require,
);
const m = mod.exports;

let nextId = 0;
const uuid = () =>
  `00000000-0000-4000-8000-${String(++nextId).padStart(12, "0")}`;
const employee = (
  id,
  grade,
  departmentId = 1,
  subDepartmentId = null,
  v = {},
) => ({
  id,
  empCode: "E" + id,
  fullName: "Person " + id,
  position: v.position ?? "Role " + id,
  departmentId,
  departmentName: departmentId ? "Dept " + departmentId : null,
  subDepartmentId,
  subDepartmentName: subDepartmentId ? "Team " + subDepartmentId : null,
  employmentType: "FTE",
  employmentStatus: v.status ?? "active",
  photo: null,
  gradeCode: grade,
});
const node = (id, title, parentId, occupants = [], v = {}) => ({
  id,
  title,
  parentId,
  departmentId: v.departmentId ?? null,
  departmentName: null,
  subDepartmentId: v.subDepartmentId ?? null,
  subDepartmentName: null,
  displayOrder: 0,
  capacity: Math.max(1, occupants.length),
  status: "active",
  occupants: occupants.map((e) => ({
    ...e,
    assignmentId: "a" + e.id,
    managerEmployeeId: null,
  })),
  vacant: !occupants.length,
  openPlaces: 0,
});

const ceo = employee(1, "G1", null);
const ceoNode = node(uuid(), "Chief Executive Officer", null, [ceo]);
const directory = [
  ceo,
  employee(2, "G5", 1), // HOD
  employee(3, "G6", 1, 10), // two managers in team 10 tie
  employee(4, "G6", 1, 10),
  employee(5, "G9", 1, 10), // under the tie
  employee(6, "G9", 1, 11), // team 11 has nobody above: the HOD
  employee(7, null, 1), // no grade
  employee(8, "G9", null), // no department, below G4
  employee(9, "G2", null), // C-level, company wide
  employee(10, "G9", 1, 10, { status: "inactive" }),
  employee(11, "G10", 1, 10), // held for HR capacity review
];

test("every active Directory employee is placed by department and grade", () => {
  const auto = m.autoPlacedNodes([ceoNode], directory, new Set([11]));
  const by = (id) => auto.find((n) => n.id === "auto:" + id);
  assert.equal(by(10), undefined, "inactive staff stay off");
  assert.equal(by(11), undefined, "capacity review stays with HR");
  assert.equal(by(1), undefined, "already on a saved position");
  assert.equal(
    by(2).parentId,
    ceoNode.id,
    "a department with no leader set or named goes to the CEO",
  );
  assert.equal(by(3).parentId, "auto:2");
  assert.equal(by(5).parentId, "auto:3");
  assert.deepEqual(by(5).coParentIds, ["auto:4"], "tie is bridged");
  assert.equal(by(6).parentId, "auto:2", "falls back to the department's HOD");
  assert.equal(by(7).parentId, "auto:needs-placement");
  assert.equal(by(8).parentId, "auto:needs-placement");
  assert.equal(
    by(9).parentId,
    ceoNode.id,
    "company-wide senior staff are placed",
  );
  const group = auto.find((n) => n.id === "auto:needs-placement");
  assert.equal(group.parentId, ceoNode.id);
  assert.ok(auto.every((n) => n.autoPlaced));
});

test("with no saved chart, the most senior person becomes the top", () => {
  const auto = m.autoPlacedNodes([], directory);
  assert.equal(auto.find((n) => n.id === "auto:1").parentId, null);
  assert.equal(auto.find((n) => n.id === "auto:2").parentId, "auto:1");
  assert.equal(auto.find((n) => n.id === "auto:9").parentId, "auto:1");
  assert.equal(
    auto.find((n) => n.id === "auto:11").parentId,
    "auto:5",
    "the next grade up in the team, not the HOD",
  );
  assert.equal(
    auto.find((n) => n.id === "auto:needs-placement").parentId,
    "auto:1",
  );
});

test("each grade gets one row, G1 on top, reports side by side", () => {
  const all = [ceoNode, ...m.autoPlacedNodes([ceoNode], directory)];
  const layout = m.layoutChart(all, new Set(), "grade");
  const y = new Map();
  for (const p of layout.nodes) {
    const g = m.nodeGradeRank(p.node);
    if (g === null) continue;
    if (y.has(g)) assert.equal(p.y, y.get(g), `G${g} shares one row`);
    else y.set(g, p.y);
  }
  const ordered = [...y.entries()].sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < ordered.length; i++)
    assert.ok(
      ordered[i][1] > ordered[i - 1][1],
      "more senior grades are higher",
    );
  // No two cards overlap.
  const w = layout.cardWidth;
  for (const a of layout.nodes)
    for (const b of layout.nodes)
      if (a !== b)
        assert.ok(
          a.x + w <= b.x ||
            b.x + w <= a.x ||
            a.y + a.height <= b.y ||
            b.y + b.height <= a.y,
          `${a.node.id} overlaps ${b.node.id}`,
        );
  // Reports of one manager sit on one line when they share a grade: no stacking.
  const hodKids = layout.nodes.filter(
    (p) => p.node.parentId === "auto:2" && m.nodeGradeRank(p.node) === 6,
  );
  assert.equal(new Set(hodKids.map((p) => p.y)).size, 1);
  assert.deepEqual(
    layout.rows.map((r) => r.label),
    ["G1", "G2", "G5", "G6", "G9", "G10"],
  );
  assert.ok(layout.edges.some((e) => e.coParents?.length === 1));
  const svg = m.chartSvg(layout, new Set(), true, { showAutoHint: true });
  assert.match(svg, /data-bridge=/);
  assert.match(svg, /data-grade-row="G6"/);
  assert.match(svg, /G9 · Role 5/);
  assert.match(svg, /2 possible managers · pick one/);
  assert.doesNotMatch(
    m.chartSvg(layout),
    /possible managers|set automatically/,
  );
});

test("a position holding two grades is drawn once per grade", () => {
  const exec = node(uuid(), "Executive", ceoNode.id, [
    employee(20, "G8"),
    employee(21, "G9"),
  ]);
  const layout = m.layoutChart([ceoNode, exec], new Set(), "grade");
  const cards = layout.nodes.filter((p) => p.node.title === "Executive");
  assert.equal(cards.length, 2);
  assert.notEqual(cards[0].y, cards[1].y);
  assert.ok(cards.some((p) => p.node.splitOf === exec.id));
  assert.match(
    m.chartSvg(layout, new Set(), true),
    new RegExp(`data-details="${exec.id}"`),
  );
});

test("saving an auto placed card also saves the auto placed manager above it", () => {
  const auto = m.autoPlacedNodes([ceoNode], directory);
  const all = [ceoNode, ...auto];
  const ops = m.placementOperations(
    all,
    "auto:5",
    { title: "Executive", parentId: "auto:4" },
    uuid,
  );
  // HOD 2, manager 4, then person 5: a position and an assignment each.
  assert.equal(ops.length, 6);
  const assign = ops
    .filter((o) => o.type === "assign")
    .map((o) => o.assignment);
  assert.deepEqual(
    assign.map((a) => a.employeeId),
    [2, 4, 5],
  );
  assert.equal(assign[0].managerEmployeeId, 1);
  assert.equal(assign[2].managerEmployeeId, 4);
  const saved = [
    {
      ...ceoNode,
      occupants: undefined,
      vacant: undefined,
      openPlaces: undefined,
    },
  ];
  const positions = saved.map(
    ({
      id,
      title,
      departmentId,
      subDepartmentId,
      parentId,
      displayOrder,
      capacity,
      status,
    }) => ({
      id,
      title,
      departmentId,
      subDepartmentId,
      parentId,
      displayOrder,
      capacity,
      status,
    }),
  );
  const assignments = [
    {
      id: uuid(),
      positionId: ceoNode.id,
      employeeId: 1,
      managerEmployeeId: null,
    },
  ];
  const next = m.proposedState(positions, assignments, ops);
  const people = directory.map((e) => ({
    id: e.id,
    departmentId: e.departmentId,
    subDepartmentId: e.subDepartmentId,
    exitDate: null,
  }));
  m.validateStructure(
    next.positions,
    next.assignments,
    people,
    [{ id: 1 }],
    [
      { id: 10, departmentId: 1 },
      { id: 11, departmentId: 1 },
    ],
    ops,
  );
});

test("the editor refuses loops and the needs placement group", () => {
  const all = [ceoNode, ...m.autoPlacedNodes([ceoNode], directory)];
  assert.throws(
    () =>
      m.placementOperations(all, "auto:2", {
        title: "HOD",
        parentId: "auto:5",
      }),
    /own team/,
  );
  assert.throws(
    () =>
      m.placementOperations(all, "auto:7", {
        title: "X",
        parentId: "auto:needs-placement",
      }),
    /Choose who/,
  );
  assert.ok(
    !m
      .managerChoices(all, "auto:2")
      .some((n) => n.id === "auto:5" || n.id === "auto:needs-placement"),
  );
});

test("moving a saved position re-links its people to the new manager", () => {
  const hod = employee(30, "G5");
  const mgr = employee(31, "G6");
  const hodNode = node(uuid(), "HOD", ceoNode.id, [hod]);
  const mgrNode = node(uuid(), "Manager", ceoNode.id, [mgr]);
  const ops = m.placementOperations(
    [ceoNode, hodNode, mgrNode],
    mgrNode.id,
    { title: "Manager", parentId: hodNode.id },
    uuid,
  );
  assert.equal(ops[0].position.parentId, hodNode.id);
  assert.equal(ops[1].assignment.managerEmployeeId, 30);
});

test("each department hangs under its own C-level, never another department", () => {
  const CL = 9,
    OPS = 4,
    FIN = 3,
    SALES = 2,
    HR = 5;
  const staff = [
    employee(100, "G1", CL, null, { position: "Chief Executive Officer" }),
    employee(101, "G2", CL, null, { position: "Chief Operation Officer" }),
    employee(102, "G2", CL, null, { position: "Chief Commercial Officer" }),
    employee(103, "G2", CL, null, {
      position: "Deputy Chief Financial Officer",
    }),
    employee(104, "G2", CL, null, { position: "Chief Project Officer" }),
    employee(110, "G7", OPS, null, {
      position: "Assistant Manager, Operation",
    }),
    employee(111, "G7", OPS, null, {
      position: "Assistant Manager, Logistics",
    }),
    employee(112, "G9", OPS, null, { position: "Operation Executive" }),
    employee(120, "G5", FIN, null, { position: "Finance Head of Department" }),
    employee(130, "G6", SALES, null, { position: "Sales Manager" }),
    employee(140, "G9", HR, null, { position: "HR Executive" }),
  ];
  const departments = [
    { id: CL, name: "C-Level" },
    { id: OPS, name: "Operation" },
    { id: FIN, name: "Finance" },
    { id: SALES, name: "Sales & Marketing", reportsToEmployeeId: 102 },
    { id: HR, name: "Human Resources" },
  ];
  const auto = m.autoPlacedNodes([], staff, new Set(), departments);
  const parent = (id) => auto.find((n) => n.id === "auto:" + id);
  assert.equal(parent(101).parentId, "auto:100", "C-levels under the CEO");
  assert.equal(
    parent(110).parentId,
    "auto:101",
    "Operation top goes to the COO",
  );
  assert.equal(parent(111).parentId, "auto:101");
  assert.equal(parent(112).parentId, "auto:110", "inside Operation by grade");
  assert.deepEqual(parent(112).coParentIds, ["auto:111"]);
  assert.equal(
    parent(120).parentId,
    "auto:103",
    "Finance matches the Financial officer",
  );
  assert.equal(
    parent(130).parentId,
    "auto:102",
    "HR set Sales & Marketing to the CCO",
  );
  assert.equal(parent(140).parentId, "auto:100", "no leader named: the CEO");
  assert.ok(
    auto.every(
      (n) =>
        !n.coParentIds?.some((id) =>
          ["auto:101", "auto:102", "auto:103", "auto:104"].includes(id),
        ),
    ),
    "no bridges across C-levels",
  );
  // Nobody in a department is linked to someone in a different department,
  // except a department's top person to its leader.
  const byId = new Map(auto.map((n) => [n.id, n]));
  for (const n of auto) {
    const p = byId.get(n.parentId);
    if (!p || n.departmentId === CL) continue;
    if (p.departmentId !== n.departmentId)
      assert.equal(p.departmentId, CL, n.title);
  }
});

test("department titles match by stem", () => {
  assert.ok(m.titleNamesDepartment("Chief Operation Officer", "Operation"));
  assert.ok(
    m.titleNamesDepartment("Deputy Chief Financial Officer", "Finance"),
  );
  assert.ok(m.titleNamesDepartment("Chief Project Officer", "Project"));
  assert.ok(
    !m.titleNamesDepartment("Chief Commercial Officer", "Sales & Marketing"),
  );
  assert.ok(
    !m.titleNamesDepartment("Chief Executive Officer", "Human Resources"),
  );
});
