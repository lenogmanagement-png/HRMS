import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";
const require = createRequire(
  new URL("../artifacts/api-server/package.json", import.meta.url),
);
const built = await require("esbuild").build({
  stdin: {
    contents: `export * from './artifacts/data-app/src/lib/org-chart-layout';export {referencePreview} from './artifacts/api-server/src/lib/orgChartReference';`,
    resolveDir: process.cwd(),
    loader: "ts",
  },
  bundle: true,
  write: false,
  platform: "node",
  format: "cjs",
});
const mod = { exports: {} };
new Function("module", "exports", built.outputFiles[0].text)(mod, mod.exports);
const m = mod.exports,
  nodes = m.referencePreview().positions,
  original = JSON.stringify(nodes);
function expectedDepth(
  source,
  level,
  anchors = source.filter((n) => !n.parentId).map((n) => n.id),
) {
  const keep = new Set(m.withAncestors(source, anchors).map((n) => n.id));
  let row = anchors;
  for (let depth = 1; depth < level; depth++) {
    row = source.filter((n) => row.includes(n.parentId)).map((n) => n.id);
    for (const id of row) keep.add(id);
  }
  return [...keep].sort();
}
function paths(layout) {
  const svg = m.chartSvg(layout);
  return [
    ...svg.matchAll(
      /<path data-parent-id="([^"]+)" data-child-id="([^"]+)" d="([^"]+)"/g,
    ),
  ].map(([, parent, child, d]) => {
    let x = 0,
      y = 0;
    const segments = [];
    for (const [, cmd, arg] of d.matchAll(/([MVH])([^MVH]+)/g)) {
      const nums = arg.trim().split(/\s+/).map(Number);
      let nx = cmd === "V" ? x : nums[0],
        ny = cmd === "H" ? y : nums.at(-1);
      if (cmd !== "M" && (nx !== x || ny !== y))
        segments.push({ x1: x, y1: y, x2: nx, y2: ny });
      x = nx;
      y = ny;
    }
    return { parent, child, segments };
  });
}
function geometry(source, collapsed, density) {
  const layout = m.layoutChart(source, collapsed, density),
    width = layout.cardWidth ?? m.CARD_WIDTH;
  assert.deepEqual(
    layout.nodes.map((n) => n.node.id).sort(),
    m
      .visibleHierarchy(source, collapsed)
      .map((n) => n.id)
      .sort(),
  );
  const visible = new Set(layout.nodes.map((n) => n.node.id));
  assert.deepEqual(
    layout.edges
      .map((e) => [e.parent.node.id, e.child.node.id].join(":"))
      .sort(),
    source
      .filter((n) => visible.has(n.id) && visible.has(n.parentId))
      .map((n) => [n.parentId, n.id].join(":"))
      .sort(),
  );
  for (const a of layout.nodes)
    for (const b of layout.nodes)
      if (a !== b)
        assert(
          a.x + width <= b.x ||
            b.x + width <= a.x ||
            a.y + a.height <= b.y ||
            b.y + b.height <= a.y,
          `overlap ${a.node.id} / ${b.node.id}`,
        );
  const edges = paths(layout);
  for (const e of edges)
    for (const s of e.segments)
      for (const card of layout.nodes) {
        if ([e.parent, e.child].includes(card.node.id)) continue;
        assert(
          !(
            Math.max(s.x1, s.x2) > card.x + 0.01 &&
            Math.min(s.x1, s.x2) < card.x + width - 0.01 &&
            Math.max(s.y1, s.y2) > card.y + 0.01 &&
            Math.min(s.y1, s.y2) < card.y + card.height - 0.01
          ),
          `connector enters card: ${e.parent}->${e.child} / ${card.node.id}`,
        );
      }
  for (const a of edges)
    for (const b of edges) {
      if (
        a.parent === b.parent ||
        a.child === b.parent ||
        b.child === a.parent ||
        a.child === b.child
      )
        continue;
      for (const s of a.segments)
        for (const t of b.segments) {
          if ((s.x1 === s.x2) === (t.x1 === t.x2)) continue;
          const v = s.x1 === s.x2 ? s : t,
            h = s.x1 === s.x2 ? t : s;
          assert(
            !(
              v.x1 > Math.min(h.x1, h.x2) + 0.01 &&
              v.x1 < Math.max(h.x1, h.x2) - 0.01 &&
              h.y1 > Math.min(v.y1, v.y2) + 0.01 &&
              h.y1 < Math.max(v.y1, v.y2) - 0.01
            ),
            `unrelated connector crossing: ${a.child} / ${b.child}`,
          );
        }
    }
  return layout;
}
test("levels derive from parent IDs, retain exact reference identity and management links", () => {
  assert.equal(nodes.length, 78);
  assert.equal(nodes.filter((n) => n.parentId).length, 77);
  for (const density of ["compact", "detailed"])
    for (const depth of [1, 2, 3, 4, 100]) {
      const collapsed = m.collapseToDepth(nodes, depth),
        layout = geometry(nodes, collapsed, density);
      assert.deepEqual(
        layout.nodes.map((n) => n.node.id).sort(),
        expectedDepth(nodes, depth),
      );
      if (depth === 2) {
        assert.equal(layout.nodes.length, 6);
        assert.equal(layout.edges.length, 5);
      }
    }
  const renamed = nodes.map((n) => ({ ...n, title: "Unclassified position" }));
  assert.deepEqual(
    [...m.collapseToDepth(renamed, 3)].sort(),
    [...m.collapseToDepth(nodes, 3)].sort(),
  );
  assert.equal(JSON.stringify(nodes), original);
});
test("individual + reveals direct reports only, minus folds descendants, selected branch preserves siblings", () => {
  for (const parent of nodes.filter((n) =>
    nodes.some((c) => c.parentId === n.id),
  )) {
    const collapsed = m.collapseToDepth(nodes, 1),
      open = m.expandHierarchyBranch(nodes, collapsed, parent.id);
    for (const density of ["compact", "detailed"])
      geometry(nodes, open, density);
    const closed = m.toggleHierarchy(nodes, open, parent.id),
      reopened = m.toggleHierarchy(nodes, closed, parent.id);
    const visible = new Set(
      m.visibleHierarchy(nodes, reopened).map((n) => n.id),
    );
    for (const child of nodes.filter((n) => n.parentId === parent.id))
      assert(visible.has(child.id));
    for (const grandchild of nodes.filter((n) =>
      nodes.some((c) => c.parentId === parent.id && c.id === n.parentId),
    ))
      assert(!visible.has(grandchild.id));
    for (const density of ["compact", "detailed"])
      geometry(nodes, reopened, density);
  }
  assert.equal(JSON.stringify(nodes), original);
});
test("department and executive depth retains ancestors and immediate reports using relative levels", () => {
  for (const department of m.referencePreview().departments) {
    const source = m.selectNodes(nodes, "", String(department.id)),
      anchors = source
        .filter(
          (n) =>
            n.departmentId === department.id &&
            source.find((p) => p.id === n.parentId)?.departmentId !==
              department.id,
        )
        .map((n) => n.id);
    for (const depth of [1, 2, 3, 4, 100])
      for (const density of ["compact", "detailed"]) {
        const layout = geometry(
          source,
          m.collapseToDepth(source, depth, anchors),
          density,
        );
        assert.deepEqual(
          layout.nodes.map((n) => n.node.id).sort(),
          expectedDepth(source, depth, anchors),
        );
      }
  }
  for (const branch of nodes.filter((n) => n.parentId === "reference:ceo")) {
    const source = m.branchNodes(nodes, branch.id),
      layout = geometry(
        source,
        m.collapseToDepth(source, 2, [branch.id]),
        "compact",
      );
    assert.deepEqual(
      layout.nodes.map((n) => n.node.id).sort(),
      expectedDepth(source, 2, [branch.id]),
    );
  }
});
test("leaf controls absent; partial SVG includes only exact visible reporting edges and approval labels", () => {
  const collapsed = m.collapseToDepth(nodes, 2),
    layout = m.layoutChart(nodes, collapsed, "compact"),
    svg = m.chartSvg(layout, collapsed, true);
  for (const n of layout.nodes)
    assert.equal(
      svg.includes(`data-collapse="${n.node.id}"`),
      nodes.some((c) => c.parentId === n.node.id),
    );
  assert(svg.includes('aria-expanded="false"'));
  assert(svg.includes("Not Yet Approved"));
  assert.equal(layout.edges.length, 5);
  const search = m.selectNodes(nodes, "QAQC", "");
  assert(search.length > 0);
  geometry(search, new Set(), "detailed");
});

test("card status follows provenance and review state; compact and detailed cards retain Directory job titles", () => {
  const node = {
    ...nodes[0],
    id: "qa-position",
    matchingPreview: false,
    requiresReview: false,
  };
  const approved = {
    id: 123,
    fullName: "Synthetic Employee",
    position: "Saved Directory job title",
    assignmentId: "approved-123",
    managerEmployeeId: null,
  };
  const proposed = { ...approved, assignmentId: "proposed:123" };
  assert.equal(m.orgAssignmentStatus(node, approved).kind, "approved");
  assert.equal(m.orgAssignmentStatus(node, proposed).kind, "proposed");
  assert.equal(
    m.orgAssignmentStatus({ ...node, requiresReview: true }, approved).kind,
    "review",
  );
  assert.equal(m.orgAssignmentStatus(node).kind, "vacant");
  assert.equal(
    m.orgAssignmentStatus({ ...node, matchingPreview: true }).kind,
    "unmatched",
  );
  for (const density of ["compact", "detailed"])
    for (const employee of [approved, proposed]) {
      const svg = m.chartSvg(
        m.layoutChart([{ ...node, occupants: [employee] }], new Set(), density),
      );
      assert(svg.includes("Saved Directory job title"));
      assert(
        svg.includes(
          employee === approved
            ? 'data-assignment-status="approved"'
            : 'data-assignment-status="proposed"',
        ),
      );
      if (employee === proposed) assert(!svg.includes("Approved assignment"));
    }
  assert.equal(JSON.stringify(nodes), original);
});

test("mixed approved/proposed Directory names and job titles preserve connector geometry at each depth", () => {
  const mixed = nodes.map((n, i) => ({
    ...n,
    matchingPreview: true,
    occupants:
      i % 3 === 0
        ? [
            {
              id: i + 1,
              fullName:
                i % 2
                  ? "Synthetic Employee"
                  : "Synthetic Employee With A Long Complete Name 李明文",
              position:
                i % 2
                  ? "Directory Engineer"
                  : "Directory Engineering and Organisational Development Manager",
              assignmentId: (i % 2 ? "approved:" : "proposed:") + i,
              managerEmployeeId: null,
            },
          ]
        : [],
  }));
  for (const depth of [1, 2, 3, 4, 100])
    for (const density of ["compact", "detailed"])
      geometry(mixed, m.collapseToDepth(mixed, depth), density);
  assert.equal(JSON.stringify(nodes), original);
});

test("management connectors terminate at card tops without side extensions", () => {
  const layout = m.layoutChart(nodes, m.collapseToDepth(nodes, 2), "compact");
  assert.equal(layout.edges.length, 5);
  for (const edge of layout.edges) {
    assert.equal(edge.stacked, false);
    assert.equal(edge.routeX, undefined);
  }
  geometry(nodes, m.collapseToDepth(nodes, 2), "compact");
});
