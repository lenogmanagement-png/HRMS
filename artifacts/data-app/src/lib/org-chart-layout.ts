import type { OrgNode } from "@workspace/db/org-chart";
export const CARD_WIDTH = 320,
  GAP_X = 40,
  GAP_Y = 72;
export function lines(value: string, length = 33): string[] {
  const result: string[] = [];
  // Conservative glyph widths also wrap long identifiers and wide Unicode text.
  const weight = (c: string) =>
    /[WM@#%]/.test(c)
      ? 1.9
      : /[A-Z]/.test(c)
        ? 1.3
        : /[il.,' ]/.test(c)
          ? 0.5
          : (c.codePointAt(0) ?? 0) > 255
            ? 2
            : 1;
  const width = (text: string) =>
    [...text].reduce((sum, c) => sum + weight(c), 0);
  let line = "";
  for (const word of value.split(/\s+/)) {
    const pieces: string[] = [];
    let part = "";
    for (const c of word) {
      if (part && width(part + c) > length) {
        pieces.push(part);
        part = c;
      } else part += c;
    }
    if (part) pieces.push(part);
    for (const piece of pieces) {
      if (line && width(line + " " + piece) > length) {
        result.push(line);
        line = piece;
      } else line = (line + " " + piece).trim();
    }
  }
  if (line) result.push(line);
  return result.length ? result : [""];
}
export function selectNodes(
  nodes: OrgNode[],
  search: string,
  department: string,
) {
  const term = search.trim().toLocaleLowerCase();
  const byId = new Map(nodes.map((n) => [n.id, n])),
    keep = new Set<string>();
  for (const n of nodes) {
    if (department && String(n.departmentId) !== department) continue;
    if (
      term &&
      ![
        n.title,
        ...n.occupants.map((e) => e.fullName),
        ...n.occupants.map((e) => e.empCode ?? ""),
        ...n.occupants.map((e) => e.position ?? ""),
      ].some((s) => s.toLocaleLowerCase().includes(term))
    )
      continue;
    let current: OrgNode | undefined = n;
    const visited = new Set<string>();
    while (current && !visited.has(current.id)) {
      visited.add(current.id);
      keep.add(current.id);
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
  }
  return nodes.filter((n) => keep.has(n.id));
}
export type PlacedNode = {
  node: OrgNode;
  x: number;
  y: number;
  height: number;
  children: number;
};
export type ChartDensity = "compact" | "detailed";
export type OrgLayout = {
  density?: ChartDensity;
  cardWidth?: number;
  gapY?: number;
  nodes: PlacedNode[];
  width: number;
  height: number;
  edges: {
    parent: PlacedNode;
    child: PlacedNode;
    stacked?: boolean;
    routeX?: number;
  }[];
};
export function positionTier(n: OrgNode) {
  if (!n.parentId) return "Company leadership";
  if (/chief|\bC[CEOFTP]+O\b|\bDCFO\b/i.test(n.title))
    return "Senior management";
  if (/head of department|\bHOD\b/i.test(n.title)) return "Department head";
  if (/manager|supervisor/i.test(n.title)) return "Manager";
  if (/executive/i.test(n.title)) return "Executive";
  return "Team member";
}
export function withAncestors(nodes: OrgNode[], ids: Iterable<string>) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const keep = new Set<string>();
  for (const id of ids) {
    let n = byId.get(id);
    while (n && !keep.has(n.id)) {
      keep.add(n.id);
      n = n.parentId ? byId.get(n.parentId) : undefined;
    }
  }
  return nodes.filter((n) => keep.has(n.id));
}
export function branchNodes(nodes: OrgNode[], id: string) {
  const keep = new Set([id]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const n of nodes)
      if (n.parentId && keep.has(n.parentId) && !keep.has(n.id)) {
        keep.add(n.id);
        changed = true;
      }
  }
  return withAncestors(nodes, keep);
}
export function departmentHeads(nodes: OrgNode[]) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return nodes.filter((n) => {
    if (n.departmentId === null) return false;
    let p = n.parentId ? byId.get(n.parentId) : undefined;
    const seen = new Set([n.id]);
    while (p && !seen.has(p.id)) {
      if (p.departmentId === n.departmentId) return false;
      seen.add(p.id);
      p = p.parentId ? byId.get(p.parentId) : undefined;
    }
    return true;
  });
}
export function overviewNodes(nodes: OrgNode[]) {
  const roots = new Set(nodes.filter((n) => !n.parentId).map((n) => n.id));
  return withAncestors(nodes, [
    ...nodes
      .filter((n) => !n.parentId || roots.has(n.parentId))
      .map((n) => n.id),
    ...departmentHeads(nodes).map((n) => n.id),
  ]);
}
/** Presentation state only: levels follow parent IDs, relative to focused roots. */
export function collapseToDepth(
  nodes: OrgNode[],
  levels: number,
  anchors: string[] = [],
) {
  const ids = new Set(nodes.map((n) => n.id));
  const roots = anchors.length
    ? anchors.filter((id) => ids.has(id))
    : nodes.filter((n) => !n.parentId || !ids.has(n.parentId)).map((n) => n.id);
  const expanded = new Set<string>();
  for (const n of withAncestors(nodes, roots))
    if (!roots.includes(n.id)) expanded.add(n.id);
  const queue = roots.map((id) => ({ id, depth: 1 }));
  const seen = new Set<string>();
  for (let i = 0; i < queue.length; i++) {
    const { id, depth } = queue[i];
    if (seen.has(id)) continue;
    seen.add(id);
    if (depth >= levels) continue;
    expanded.add(id);
    for (const child of nodes.filter((n) => n.parentId === id))
      queue.push({ id: child.id, depth: depth + 1 });
  }
  return new Set(nodes.filter((n) => !expanded.has(n.id)).map((n) => n.id));
}
export function visibleHierarchy(nodes: OrgNode[], collapsed: Set<string>) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return nodes.filter((n) => {
    const seen = new Set([n.id]);
    let parent = n.parentId ? byId.get(n.parentId) : undefined;
    while (parent && !seen.has(parent.id)) {
      if (collapsed.has(parent.id)) return false;
      seen.add(parent.id);
      parent = parent.parentId ? byId.get(parent.parentId) : undefined;
    }
    return true;
  });
}
/** Opening a card reveals one level; deeper descendants stay folded. */
export function toggleHierarchy(
  nodes: OrgNode[],
  collapsed: Set<string>,
  id: string,
) {
  const next = new Set(collapsed),
    descendants = new Set([id]);
  for (let previous = 0; previous !== descendants.size;) {
    previous = descendants.size;
    for (const n of nodes)
      if (n.parentId && descendants.has(n.parentId)) descendants.add(n.id);
  }
  for (const child of descendants) next.add(child);
  if (collapsed.has(id)) next.delete(id);
  return next;
}
export function expandHierarchyBranch(
  nodes: OrgNode[],
  collapsed: Set<string>,
  id: string,
) {
  const next = new Set(collapsed);
  for (const n of branchNodes(nodes, id)) next.delete(n.id);
  return next;
}
/** Status comes from assignment provenance, never from an employee-name match. */
export function orgAssignmentStatus(
  n: OrgNode,
  employee?: OrgNode["occupants"][number],
) {
  if (n.requiresReview)
    return {
      kind: "review",
      label: "HR review required",
      ink: "#8a3520",
      fill: "#fff0e8",
    };
  if (employee)
    return employee.assignmentId.startsWith("proposed:")
      ? {
          kind: "proposed",
          label: "Proposed · HR approval",
          ink: "#73520d",
          fill: "#fff3cc",
        }
      : {
          kind: "approved",
          label: "Approved assignment",
          ink: "#075e4c",
          fill: "#dcf3e7",
        };
  if (n.matchingPreview)
    return {
      kind: "unmatched",
      label: "Unmatched · HR review",
      ink: "#73520d",
      fill: "#fff3cc",
    };
  if (n.id.startsWith("reference:"))
    return {
      kind: "unmatched",
      label: "Unassigned · reference",
      ink: "#73520d",
      fill: "#fff3cc",
    };
  return {
    kind: "vacant",
    label: "Vacant · open position",
    ink: "#526d64",
    fill: "#edf3f0",
  };
}
function statusBadge(
  n: OrgNode,
  employee: OrgNode["occupants"][number] | undefined,
  x: number,
  y: number,
  width: number,
) {
  const status = orgAssignmentStatus(n, employee);
  return `<g data-assignment-status="${status.kind}"><rect x="${x}" y="${y - 14}" width="${width}" height="24" rx="5" fill="${status.fill}"/>${textBlock(status.label, x + 7, y + 2, 12, status.ink, 600, 30)}</g>`;
}
export function cardHeight(n: OrgNode, density: ChartDensity = "detailed") {
  if (density === "compact")
    return (
      54 +
      lines(n.title, 24).length * 17 +
      (n.occupants.length
        ? n.occupants.reduce(
            (sum, e) =>
              sum +
              lines(e.fullName, 24).length * 17 +
              lines(e.position ?? "Job title not recorded", 28).length * 15 +
              34,
            0,
          )
        : 28) +
      (n.openPlaces > 0 && n.occupants.length ? 18 : 0)
    );

  return (
    106 +
    lines(n.title, 27).length * 22 +
    lines(n.departmentName ?? "Company-wide", 35).length * 18 +
    (n.occupants.length
      ? n.occupants.reduce(
          (h, e) =>
            h +
            48 +
            lines(e.fullName, 28).length * 20 +
            lines(e.position ?? "Job title not recorded", 33).length * 17,
          0,
        )
      : 42) +
    (n.openPlaces > 0 && n.occupants.length ? 24 : 0)
  );
}
/** Allocate a width budget across executive branches, then evaluate sibling
 * rows by their measured subtree bounds. No parent IDs or source records change. */
function balancedCompactLayout(
  nodes: OrgNode[],
  collapsed: Set<string>,
): OrgLayout {
  const cardWidth = 224,
    gapX = 16,
    gapY = 28,
    gutter = 12;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const children = new Map<string | null, OrgNode[]>();
  for (const n of nodes) {
    const parent = n.parentId && byId.has(n.parentId) ? n.parentId : null;
    children.set(parent, [...(children.get(parent) ?? []), n]);
  }
  for (const list of children.values())
    list.sort(
      (a, b) =>
        a.displayOrder - b.displayOrder ||
        a.title.localeCompare(b.title) ||
        a.id.localeCompare(b.id),
    );
  type Plan = {
    node: OrgNode;
    width: number;
    height: number;
    kids: { plan: Plan; left: number; top: number; row: number }[];
  };
  const memo = new Map<string, Plan>();
  function build(n: OrgNode, budget: number): Plan {
    budget = Math.max(cardWidth, Math.floor(budget));
    const key = n.id + ":" + budget;
    const saved = memo.get(key);
    if (saved) return saved;
    const kids = collapsed.has(n.id) ? [] : (children.get(n.id) ?? []);
    const ownHeight = cardHeight(n, "compact");
    let best: Plan | undefined;
    const maxColumns = Math.min(
      kids.length,
      Math.max(1, Math.floor((budget + gapX) / (cardWidth + gutter + gapX))),
    );
    for (let cols = 1; cols <= Math.max(1, maxColumns); cols++) {
      const childBudget = Math.max(
        cardWidth,
        (budget - (cols - 1) * gapX) / cols - gutter,
      );
      const plans = kids.map((c) => build(c, childBudget));
      const widths = Array.from({ length: cols }, (_, col) =>
        Math.max(
          cardWidth + gutter,
          ...plans
            .filter((_, i) => i % cols === col)
            .map((p) => p.width + gutter),
        ),
      );
      const placed: Plan["kids"] = [];
      let top = ownHeight + gapY;
      for (let row = 0; row * cols < plans.length; row++) {
        let left = 0,
          rowHeight = 0;
        for (const [col, plan] of plans
          .slice(row * cols, (row + 1) * cols)
          .entries()) {
          placed.push({ plan, left: left + gutter, top, row });
          rowHeight = Math.max(rowHeight, plan.height);
          left += widths[col] + gapX;
        }
        top += rowHeight + gapY;
      }
      const width = plans.length
        ? Math.max(
            cardWidth,
            widths.reduce((sum, w) => sum + w, 0) + (cols - 1) * gapX,
          )
        : cardWidth;
      const height = plans.length ? top - gapY : ownHeight;
      const plan = { node: n, width, height, kids: placed };
      if (
        !best ||
        height < best.height ||
        (height === best.height && width < best.width)
      )
        best = plan;
    }
    memo.set(key, best!);
    return best!;
  }
  const roots = children.get(null) ?? [];
  const totalArea = visibleHierarchy(nodes, collapsed).reduce(
    (sum, n) => sum + cardWidth * cardHeight(n, "compact"),
    0,
  );
  const executiveBudget = Math.sqrt(totalArea * 1.6) * 1.6;
  function rootPlan(n: OrgNode): Plan {
    const kids = collapsed.has(n.id) ? [] : (children.get(n.id) ?? []);
    if (!kids.length) return build(n, cardWidth);
    // Give tall branches more of the measured width budget so a narrow
    // department chain does not dictate the height of the whole company.
    const weights = kids.map((c) => build(c, cardWidth).height ** 2),
      sum = weights.reduce((a, b) => a + b, 0);
    const minimum =
      kids.length * (cardWidth + gutter) + (kids.length - 1) * gapX;
    const extra = Math.max(0, executiveBudget - minimum);
    const plans = kids.map((c, i) =>
      build(c, cardWidth + (extra * weights[i]) / sum),
    );
    let left = 0;
    const placed = plans.map((plan) => {
      const entry = {
        plan,
        left: left + gutter,
        top: cardHeight(n, "compact") + gapY,
        row: 0,
      };
      left += plan.width + gutter + gapX;
      return entry;
    });
    return {
      node: n,
      width: Math.max(cardWidth, left - gapX),
      height:
        cardHeight(n, "compact") +
        gapY +
        Math.max(...plans.map((p) => p.height)),
      kids: placed,
    };
  }
  const placed: PlacedNode[] = [],
    routes = new Map<string, number>(),
    side = new Set<string>();
  function place(p: Plan, left: number, top: number) {
    placed.push({
      node: p.node,
      x: left + (p.width - cardWidth) / 2,
      y: top,
      height: cardHeight(p.node, "compact"),
      children: children.get(p.node.id)?.length ?? 0,
    });
    for (const c of p.kids) {
      place(c.plan, left + c.left, top + c.top);
      if (!c.plan.kids.length && c.row > 0) side.add(c.plan.node.id);
      else if (c.row > 0)
        routes.set(c.plan.node.id, left + c.left - gutter / 2);
    }
  }
  let left = 24;
  for (const n of roots) {
    const plan = rootPlan(n);
    place(plan, left, 48);
    left += plan.width + gapX;
  }
  const map = new Map(placed.map((p) => [p.node.id, p]));
  return {
    density: "compact",
    cardWidth,
    gapY,
    nodes: placed,
    width: Math.max(272, left + 8),
    height: Math.max(180, ...placed.map((p) => p.y + p.height + 24)),
    edges: placed.flatMap((child) => {
      const parent = child.node.parentId
        ? map.get(child.node.parentId)
        : undefined;
      return parent
        ? [
            {
              parent,
              child,
              stacked: side.has(child.node.id),
              routeX: routes.get(child.node.id),
            },
          ]
        : [];
    }),
  };
}
export function layoutChart(
  nodes: OrgNode[],
  collapsed: Set<string> = new Set(),
  density: ChartDensity = "detailed",
): OrgLayout {
  if (density === "compact") return balancedCompactLayout(nodes, collapsed);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const children = new Map<string | null, OrgNode[]>();
  for (const n of nodes) {
    const parent = n.parentId && byId.has(n.parentId) ? n.parentId : null;
    children.set(parent, [...(children.get(parent) ?? []), n]);
  }
  for (const list of children.values())
    list.sort(
      (a, b) =>
        a.displayOrder - b.displayOrder ||
        a.title.localeCompare(b.title) ||
        a.id.localeCompare(b.id),
    );
  const widths = new Map<string, number>(),
    depthHeights: number[] = [];
  const visited = new Set<string>();
  function measure(n: OrgNode, depth: number): number {
    if (visited.has(n.id)) return CARD_WIDTH;
    visited.add(n.id);
    depthHeights[depth] = Math.max(depthHeights[depth] ?? 0, cardHeight(n));
    const kids = collapsed.has(n.id) ? [] : (children.get(n.id) ?? []);
    const width = Math.max(
      CARD_WIDTH,
      kids.reduce((sum, child) => sum + measure(child, depth + 1), 0) +
        Math.max(0, kids.length - 1) * GAP_X,
    );
    widths.set(n.id, width);
    return width;
  }
  const roots = children.get(null) ?? [];
  roots.forEach((n) => measure(n, 0));
  const yLevels: number[] = [64];
  depthHeights.forEach((h, i) => {
    yLevels[i + 1] = yLevels[i] + h + GAP_Y;
  });
  const placed: PlacedNode[] = [];
  function place(n: OrgNode, left: number, depth: number) {
    placed.push({
      node: n,
      x: left + (widths.get(n.id)! - CARD_WIDTH) / 2,
      y: yLevels[depth],
      height: cardHeight(n),
      children: children.get(n.id)?.length ?? 0,
    });
    if (collapsed.has(n.id)) return;
    let next = left;
    for (const child of children.get(n.id) ?? []) {
      place(child, next, depth + 1);
      next += widths.get(child.id)! + GAP_X;
    }
  }
  let x = 40;
  for (const root of roots) {
    place(root, x, 0);
    x += widths.get(root.id)! + GAP_X;
  }
  const map = new Map(placed.map((n) => [n.node.id, n]));
  return {
    nodes: placed,
    width: Math.max(360, x + 8),
    height: Math.max(240, ...placed.map((n) => n.y + n.height + 40)),
    edges: placed.flatMap((child) => {
      const parent = child.node.parentId ? map.get(child.node.parentId) : null;
      return parent ? [{ parent, child }] : [];
    }),
  };
}
const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&apos;",
      })[c]!,
  );
function textBlock(
  text: string,
  x: number,
  y: number,
  size: number,
  color: string,
  weight = 400,
  max = 33,
) {
  return `<text x="${x}" y="${y}" fill="${color}" font-family="Arial,sans-serif" font-size="${size}" font-weight="${weight}">${lines(
    text,
    max,
  )
    .map((s, i) => `<tspan x="${x}" dy="${i ? size + 3 : 0}">${esc(s)}</tspan>`)
    .join("")}</text>`;
}
export function chartSvg(
  layout: OrgLayout,
  collapsed: Set<string> = new Set(),
  interactive = false,
  options: { highlightId?: string; label?: string } = {},
) {
  const compact = layout.density === "compact",
    cardWidth = layout.cardWidth ?? CARD_WIDTH,
    gapY = layout.gapY ?? GAP_Y;
  const reference = layout.nodes.some(
    ({ node }) => node.id.startsWith("reference:") || !!node.matchingPreview,
  );
  const edges = layout.edges
    .map(({ parent: p, child: c, stacked, routeX }) => {
      const x1 = p.x + cardWidth / 2,
        y1 = p.y + p.height,
        x2 = c.x + cardWidth / 2,
        y2 = c.y;
      if (compact && routeX !== undefined)
        return `<path data-parent-id="${esc(p.node.id)}" data-child-id="${esc(c.node.id)}" d="M${x1} ${y1} V${y1 + gapY / 2} H${routeX} V${y2 - gapY / 2} H${x2} V${y2}" fill="none" stroke="#659486" stroke-width="1.5"/>`;
      if (compact && stacked)
        return `<path data-parent-id="${esc(p.node.id)}" data-child-id="${esc(c.node.id)}" d="M${x1} ${y1} V${y1 + gapY / 2} H${c.x - 12} V${c.y + c.height / 2} H${c.x}" fill="none" stroke="#659486" stroke-width="1.5"/>`;
      return `<path data-parent-id="${esc(p.node.id)}" data-child-id="${esc(c.node.id)}" d="M${x1} ${y1} V${y2 - gapY / 2} H${x2} V${y2}" fill="none" stroke="#7ca79c" stroke-width="2"/>`;
    })
    .join("");
  const cards = layout.nodes
    .map(({ node: n, x, y, height, children }) => {
      const tier = positionTier(n),
        root = !n.parentId,
        senior = tier === "Senior management",
        highlighted = options.highlightId === n.id;
      const ink = root ? "#ffffff" : "#123d32",
        muted = root ? "#c4e3da" : "#526d64",
        fill = root ? "#075e4c" : senior ? "#eaf5ef" : "#ffffff";
      if (compact) {
        const title =
          n.title +
          " — " +
          (n.departmentName ?? "Company-wide") +
          " — " +
          (n.occupants
            .map((e) => e.fullName + " / " + (e.position ?? "No saved title"))
            .join(", ") || "No assigned employee");
        let result = `<g data-position-id="${esc(n.id)}" ${highlighted ? 'data-highlighted="true"' : ""}><title>${esc(title)}</title><rect x="${x}" y="${y}" width="${cardWidth}" height="${height}" rx="10" fill="${fill}" stroke="${highlighted ? "#d68b08" : "#86afa1"}" stroke-width="${highlighted ? 3 : 1.5}"/>`;
        let yy = y + 24;
        result += textBlock(n.title, x + 12, yy, 14, ink, 700, 24);
        yy += lines(n.title, 24).length * 17 + 7;
        for (const e of n.occupants) {
          result += `<g ${interactive ? `role="button" tabindex="0" aria-label="View ${esc(e.fullName)}" data-employee-id="${e.id}" style="cursor:pointer"` : ""}>`;
          result += textBlock(e.fullName, x + 12, yy, 14, ink, 600, 24);
          yy += lines(e.fullName, 24).length * 17;
          result += textBlock(
            e.position ?? "Job title not recorded",
            x + 12,
            yy,
            12,
            muted,
            400,
            28,
          );
          yy +=
            lines(e.position ?? "Job title not recorded", 28).length * 15 + 8;
          result += statusBadge(n, e, x + 12, yy, cardWidth - 24) + "</g>";
          yy += 26;
        }
        if (!n.occupants.length) {
          result += statusBadge(n, undefined, x + 12, yy, cardWidth - 24);
          yy += 28;
        }
        if (n.openPlaces && n.occupants.length)
          result += textBlock(
            `${n.openPlaces} open place(s)`,
            x + 12,
            yy,
            12,
            muted,
            400,
            28,
          );
        if (interactive) {
          result += `<g role="button" tabindex="0" aria-label="Position details: ${esc(n.title)}" data-details="${esc(n.id)}" style="cursor:pointer"><rect x="${x + 8}" y="${y + height - 28}" width="100" height="22" rx="4" fill="${root ? "#197b66" : "#edf5f1"}"/><text x="${x + 14}" y="${y + height - 13}" fill="${ink}" font-family="Arial" font-size="11">View details ↗</text></g>`;
          if (children)
            result += `<g role="button" tabindex="0" data-collapse="${esc(n.id)}" aria-expanded="${!collapsed.has(n.id)}" aria-label="${collapsed.has(n.id) ? "Expand" : "Collapse"} ${esc(n.title)}" style="cursor:pointer"><rect x="${x + cardWidth - 38}" y="${y + height - 28}" width="28" height="22" rx="5" fill="#08745e"/><text x="${x + cardWidth - 24}" y="${y + height - 12}" fill="white" text-anchor="middle" font-size="16">${collapsed.has(n.id) ? "+" : "−"}</text></g>`;
        }
        return result + "</g>";
      }
      let result = `<g data-position-id="${esc(n.id)}" ${highlighted ? 'data-highlighted="true"' : ""}><title>${esc(n.title + " — " + (n.occupants.map((e) => e.fullName).join(", ") || (n.requiresReview ? "Placement review required" : reference ? "Unassigned reference position" : "Vacant position")))}</title>`;
      result += `<rect x="${x}" y="${y}" width="${CARD_WIDTH}" height="${height}" rx="16" fill="${fill}" stroke="${highlighted ? "#d68b08" : root ? "#075e4c" : "#b5cec5"}" stroke-width="${highlighted ? 4 : 1.5}" ${n.vacant && !root ? 'stroke-dasharray="6 3"' : ""}/>`;
      result += textBlock(
        tier.toUpperCase(),
        x + 20,
        y + 28,
        11,
        muted,
        700,
        40,
      );
      let yy = y + 57;
      result += textBlock(n.title, x + 20, yy, 18, ink, 700, 27);
      yy += lines(n.title, 27).length * 22 + 8;
      result += textBlock(
        n.departmentName ?? "Company-wide",
        x + 20,
        yy,
        14,
        muted,
        400,
        35,
      );
      yy += lines(n.departmentName ?? "Company-wide", 35).length * 18 + 22;
      if (!n.occupants.length) {
        result += statusBadge(n, undefined, x + 20, yy, CARD_WIDTH - 40);
        yy += 38;
      }
      for (const e of n.occupants) {
        const h =
          48 +
          lines(e.fullName, 28).length * 20 +
          lines(e.position ?? "Job title not recorded", 33).length * 17;
        result += `<g ${interactive ? `role="button" tabindex="0" aria-label="View ${esc(e.fullName)}" data-employee-id="${e.id}" style="cursor:pointer"` : ""}>`;
        if (
          e.photo &&
          /^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/=\r\n]+$/.test(
            e.photo,
          )
        )
          result += `<image x="${x + 264}" y="${yy - 14}" width="32" height="32" href="${esc(e.photo)}" preserveAspectRatio="xMidYMid slice"/>`;
        result += textBlock(e.fullName, x + 20, yy, 16, ink, 600, 28);
        result += textBlock(
          e.position ?? "Job title not recorded",
          x + 20,
          yy + lines(e.fullName, 28).length * 20 + 5,
          13,
          muted,
          400,
          33,
        );
        result += statusBadge(n, e, x + 20, yy + h - 28, CARD_WIDTH - 40);
        result += "</g>";
        yy += h;
      }
      if (n.openPlaces > 0 && n.occupants.length)
        result += textBlock(
          `${n.openPlaces} additional open place(s)`,
          x + 20,
          yy,
          13,
          root ? "#fbe4a2" : "#85621d",
          500,
          35,
        );
      if (interactive) {
        result += `<g role="button" tabindex="0" aria-label="Position details: ${esc(n.title)}" data-details="${esc(n.id)}" style="cursor:pointer"><rect x="${x + 16}" y="${y + height - 32}" width="100" height="24" rx="6" fill="${root ? "#197b66" : "#edf5f1"}"/><text x="${x + 26}" y="${y + height - 15}" fill="${ink}" font-family="Arial" font-size="12">View details ↗</text></g>`;
        if (children)
          result += `<g role="button" tabindex="0" data-collapse="${esc(n.id)}" aria-expanded="${!collapsed.has(n.id)}" aria-label="${collapsed.has(n.id) ? "Expand" : "Collapse"} ${esc(n.title)}" style="cursor:pointer"><rect x="${x + CARD_WIDTH - 54}" y="${y + height - 34}" width="38" height="28" rx="8" fill="#08745e"/><text x="${x + CARD_WIDTH - 35}" y="${y + height - 14}" text-anchor="middle" fill="white" font-family="Arial" font-size="18">${collapsed.has(n.id) ? "+" : "−"}</text></g>`;
      }
      return result + "</g>";
    })
    .join("");
  const label = [
    layout.nodes.some(({ node }) => node.matchingPreview)
      ? "Directory matching preview — HR confirmation required"
      : reference
        ? "Reference Structure — Not Yet Approved"
        : "",
    options.label ?? "",
  ]
    .filter(Boolean)
    .join(" · ");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${layout.width}" height="${layout.height}" viewBox="0 0 ${layout.width} ${layout.height}" role="${interactive ? "group" : "img"}" aria-label="${esc(label || "LENOG approved company organisation chart")}"><rect width="100%" height="100%" fill="#f4f8f6"/>${label ? textBlock(label, 40, 26, 14, "#526d64", 600, Math.max(28, Math.min(110, (layout.width - 80) / 8))) : ""}${edges}${cards}</svg>`;
}
