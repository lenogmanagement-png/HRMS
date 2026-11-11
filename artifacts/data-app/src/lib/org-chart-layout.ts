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
export type OrgLayout = {
  nodes: PlacedNode[];
  width: number;
  height: number;
  edges: { parent: PlacedNode; child: PlacedNode }[];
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
export function cardHeight(n: OrgNode) {
  return (
    106 +
    lines(n.title, 27).length * 22 +
    lines(n.departmentName ?? "Company-wide", 35).length * 18 +
    (n.occupants.length
      ? n.occupants.reduce(
          (h, e) =>
            h +
            38 +
            lines(e.fullName, 28).length * 20 +
            lines(e.position ?? "Job title not recorded", 33).length * 17,
          0,
        )
      : 42) +
    (n.openPlaces > 0 && n.occupants.length ? 24 : 0)
  );
}
export function layoutChart(
  nodes: OrgNode[],
  collapsed: Set<string> = new Set(),
): OrgLayout {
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
  const reference = layout.nodes.some(({ node }) =>
    node.id.startsWith("reference:"),
  );
  const edges = layout.edges
    .map(({ parent: p, child: c }) => {
      const x1 = p.x + CARD_WIDTH / 2,
        y1 = p.y + p.height,
        x2 = c.x + CARD_WIDTH / 2,
        y2 = c.y;
      return `<path d="M${x1} ${y1} V${y2 - GAP_Y / 2} H${x2} V${y2}" fill="none" stroke="#7ca79c" stroke-width="2"/>`;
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
      let result = `<g data-position-id="${esc(n.id)}" ${highlighted ? 'data-highlighted="true"' : ""}><title>${esc(n.title + " — " + (n.occupants.map((e) => e.fullName).join(", ") || (reference ? "Unassigned reference position" : "Vacant position")))}</title>`;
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
        result += textBlock(
          reference ? "Unassigned · reference only" : "Vacant · open position",
          x + 20,
          yy,
          15,
          root ? "#fbe4a2" : "#85621d",
          600,
          34,
        );
        yy += 38;
      }
      for (const e of n.occupants) {
        const h =
          38 +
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
          result += `<g role="button" tabindex="0" data-collapse="${esc(n.id)}" aria-label="${collapsed.has(n.id) ? "Expand" : "Collapse"} ${esc(n.title)}" style="cursor:pointer"><rect x="${x + CARD_WIDTH - 54}" y="${y + height - 34}" width="38" height="28" rx="8" fill="#08745e"/><text x="${x + CARD_WIDTH - 35}" y="${y + height - 14}" text-anchor="middle" fill="white" font-family="Arial" font-size="18">${collapsed.has(n.id) ? "+" : "−"}</text></g>`;
      }
      return result + "</g>";
    })
    .join("");
  const label = [
    reference ? "Reference Structure — Not Yet Approved" : "",
    options.label ?? "",
  ]
    .filter(Boolean)
    .join(" · ");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${layout.width}" height="${layout.height}" viewBox="0 0 ${layout.width} ${layout.height}" role="${interactive ? "group" : "img"}" aria-label="${esc(label || "LENOG approved company organisation chart")}"><rect width="100%" height="100%" fill="#f4f8f6"/>${label ? textBlock(label, 40, 26, 14, "#526d64", 600, Math.max(28, Math.min(110, (layout.width - 80) / 8))) : ""}${edges}${cards}</svg>`;
}
