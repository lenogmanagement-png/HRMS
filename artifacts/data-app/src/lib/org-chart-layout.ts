import type { OrgNode } from "@workspace/db/org-chart";
export const CARD_WIDTH = 280,
  GAP_X = 32,
  GAP_Y = 64;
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
export function cardHeight(n: OrgNode) {
  return (
    68 +
    lines(n.title).length * 18 +
    lines(n.departmentName ?? "Company-wide").length * 16 +
    (n.occupants.length
      ? n.occupants.reduce(
          (h, e) =>
            h +
            30 +
            lines(e.fullName, 28).length * 17 +
            lines(e.position ?? "Job title not recorded").length * 15,
          0,
        )
      : 48)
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
  const yLevels: number[] = [40];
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
    height: Math.max(240, yLevels[depthHeights.length] ?? 40),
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
) {
  const edges = layout.edges
    .map(({ parent: p, child: c }) => {
      const x1 = p.x + CARD_WIDTH / 2,
        y1 = p.y + p.height,
        x2 = c.x + CARD_WIDTH / 2,
        y2 = c.y;
      return `<path d="M${x1} ${y1} V${y2 - GAP_Y / 2} H${x2} V${y2}" fill="none" stroke="#59a998" stroke-width="2"/>`;
    })
    .join("");
  const cards = layout.nodes
    .map(({ node: n, x, y, height, children }) => {
      let yy = y + 28;
      let result = `<g data-position-id="${esc(n.id)}"><rect x="${x}" y="${y}" width="${CARD_WIDTH}" height="${height}" rx="12" fill="#fff" stroke="${n.vacant ? "#a5b7b3" : "#b3d7cf"}" stroke-width="1.5"/><rect x="${x + 1}" y="${y + 1}" width="${CARD_WIDTH - 2}" height="6" rx="3" fill="#08745e"/>`;
      result += textBlock(n.title, x + 16, yy, 14, "#075d4c", 700);
      yy += lines(n.title).length * 18 + 6;
      result += textBlock(
        n.departmentName ?? "Company-wide",
        x + 16,
        yy,
        12,
        "#64746e",
      );
      yy += lines(n.departmentName ?? "Company-wide").length * 16 + 18;
      if (!n.occupants.length)
        result += textBlock(
          "Vacant · no active employee",
          x + 16,
          yy,
          12,
          "#796325",
        );
      for (const e of n.occupants) {
        const h =
          30 +
          lines(e.fullName, 28).length * 17 +
          lines(e.position ?? "Job title not recorded").length * 15;
        result += `<g ${interactive ? `role="button" tabindex="0" aria-label="View ${esc(e.fullName)}" data-employee-id="${e.id}" style="cursor:pointer"` : ""}>`;
        result += `<rect x="${x + 8}" y="${yy - 14}" width="264" height="${h - 6}" rx="6" fill="#f2f8f6"/>`;
        if (
          e.photo &&
          /^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/=\r\n]+$/.test(
            e.photo,
          )
        )
          result += `<image x="${x + 238}" y="${yy - 10}" width="24" height="24" href="${esc(e.photo)}" preserveAspectRatio="xMidYMid slice"/>`;
        result += textBlock(e.fullName, x + 16, yy, 13, "#20372e", 600, 28);
        // Match height calculations even when the name reserves room for a photograph.
        const nameLines = lines(e.fullName, 28).length;
        result += textBlock(
          e.position ?? "Job title not recorded",
          x + 16,
          yy + nameLines * 17 + 3,
          11,
          "#64746e",
        );
        result += "</g>";
        yy += h;
      }
      if (n.openPlaces > 0 && n.occupants.length)
        result += textBlock(
          `${n.openPlaces} additional vacant place(s)`,
          x + 16,
          y + height - 24,
          11,
          "#796325",
        );
      if (children && interactive)
        result += `<g role="button" tabindex="0" data-collapse="${esc(n.id)}" aria-label="${collapsed.has(n.id) ? "Expand" : "Collapse"} ${esc(n.title)}" style="cursor:pointer"><rect x="${x + CARD_WIDTH / 2 - 16}" y="${y + height - 16}" width="32" height="28" rx="8" fill="#08745e"/><text x="${x + CARD_WIDTH / 2}" y="${y + height + 3}" text-anchor="middle" fill="white" font-family="Arial" font-size="18">${collapsed.has(n.id) ? "+" : "−"}</text></g>`;
      return result + "</g>";
    })
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${layout.width}" height="${layout.height}" viewBox="0 0 ${layout.width} ${layout.height}" role="img" aria-label="LENOG approved company organisation chart"><rect width="100%" height="100%" fill="#f4f8f6"/>${edges}${cards}</svg>`;
}
