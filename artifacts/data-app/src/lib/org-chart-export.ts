import { malaysiaToday } from "@workspace/db/calendar";
import {
  CARD_WIDTH,
  lines,
  chartSvg,
  type OrgLayout,
} from "./org-chart-layout";
export function pdfTiles(layout: OrgLayout) {
  const tileWidth = 1600,
    stride = 1280;
  const levels = [...new Set(layout.nodes.map((n) => n.y))].sort(
    (a, b) => a - b,
  );
  const bands: { top: number; height: number }[] = [];
  if (layout.density === "compact") {
    // Leaf stacks have interleaved row heights. Overlap vertical tiles by the
    // tallest card so every card is whole on at least one readable PDF page.
    const tallest = Math.max(...layout.nodes.map((n) => n.height), 0);
    const tileHeight = Math.max(1000, tallest + 80),
      strideY = tileHeight - tallest - 32;
    for (let top = 0; top < layout.height; top += strideY)
      bands.push({ top, height: Math.min(tileHeight, layout.height - top) });
  } else {
    let top = 0,
      bottom = 0;
    for (const y of levels) {
      const rowBottom = Math.max(
        ...layout.nodes.filter((n) => n.y === y).map((n) => n.y + n.height),
      );
      if (rowBottom - top > 1000 && bottom > top) {
        const boundary = y - 32;
        bands.push({ top, height: boundary - top });
        top = boundary;
      }
      bottom = rowBottom;
    }
    bands.push({ top, height: layout.height - top });
  }
  const columns = Math.max(1, Math.ceil((layout.width - 320) / stride));
  return bands.flatMap((band, row) =>
    Array.from({ length: columns }, (_, col) => {
      const left = col * stride;
      // Overlapping columns ensure each card fits completely on at least one
      // sheet. Omit partial cards instead of cutting through names or photos.
      const nodes = layout.nodes.filter(
        (n) =>
          n.x >= left &&
          n.x + (layout.cardWidth ?? CARD_WIDTH) <= left + tileWidth &&
          n.y >= band.top &&
          n.y + n.height <= band.top + band.height,
      );
      return {
        ...band,
        left,
        width: tileWidth,
        row,
        col,
        rows: bands.length,
        columns,
        nodes,
      };
    }).filter((tile) => tile.nodes.length),
  );
}
async function raster(svg: string, width: number, height: number) {
  const url = URL.createObjectURL(
    new Blob([svg], { type: "image/svg+xml;charset=utf-8" }),
  );
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Image export is unavailable in this browser");
    ctx.fillStyle = "#f4f8f6";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}
function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob),
    a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export async function exportOrgChart(
  layout: OrgLayout,
  kind: "png" | "pdf",
  label: string,
) {
  if (!layout.nodes.length) throw new Error("There are no positions to export");
  const reference = layout.nodes.some(
    ({ node }) => node.id.startsWith("reference:") || !!node.matchingPreview,
  );
  // Reserve space for a long scope label without moving or clipping card text.
  const header = [
    reference ? "Reference Structure — Not Yet Approved" : "",
    label,
  ]
    .filter(Boolean)
    .join(" · ");
  const labelWidth = Math.max(28, Math.min(110, (layout.width - 80) / 8));
  const extraTop = Math.max(0, (lines(header, labelWidth).length - 2) * 17);
  if (extraTop) {
    const shifted = layout.nodes.map((n) => ({ ...n, y: n.y + extraTop }));
    const byId = new Map(shifted.map((n) => [n.node.id, n]));
    layout = {
      ...layout,
      height: layout.height + extraTop,
      nodes: shifted,
      edges: layout.edges.map((e) => ({
        ...e,
        parent: byId.get(e.parent.node.id)!,
        child: byId.get(e.child.node.id)!,
      })),
    };
  }
  const file =
    (reference
      ? "LENOG-Reference-Structure-Not-Approved-"
      : "LENOG-Organisation-Chart-") +
    label.replace(/[^a-zA-Z0-9]+/g, "-").slice(0, 70) +
    "-" +
    malaysiaToday();
  const svg = chartSvg(layout, new Set(), false, { label });
  if (kind === "png") {
    const scale = Math.min(
      2,
      16000 / layout.width,
      16000 / layout.height,
      Math.sqrt(32_000_000 / (layout.width * layout.height)),
    );
    if (scale < 0.5)
      throw new Error(
        "This chart is too large for a readable PNG. Select a department or export a multipage PDF.",
      );
    const canvas = await raster(
      svg,
      Math.ceil(layout.width * scale),
      Math.ceil(layout.height * scale),
    );
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error("PNG generation failed"))),
        "image/png",
      ),
    );
    download(blob, file + ".png");
    return;
  }
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({
    orientation: "landscape",
    unit: "mm",
    format: "a3",
    compress: true,
  });
  const tiles = pdfTiles(layout);
  if (tiles.length > 200)
    throw new Error("Select a department to export fewer than 200 pages");
  let page = 0;
  for (const tile of tiles) {
    if (page++) doc.addPage();
    doc.setFontSize(12);
    doc.text(
      reference
        ? "LENOG · Reference Structure — Not Yet Approved"
        : "LENOG · Company Organisation Chart",
      10,
      10,
    );
    doc.setFontSize(8);
    doc.text(
      `${label.slice(0, 100)} · ${new Date().toISOString()} · row ${tile.row + 1}/${tile.rows}, column ${tile.col + 1}/${tile.columns}`,
      10,
      16,
    );
    if (tile.width * tile.height > 32_000_000 || tile.height > 16000)
      throw new Error(
        "This position contains too many occupants for one PDF sheet. Export a smaller structure.",
      );
    const pageSvg = chartSvg(
      { ...layout, nodes: tile.nodes },
      new Set(),
      false,
      { label },
    ).replace(
      /width="[^"]+" height="[^"]+" viewBox="[^"]+"/,
      `width="${tile.width}" height="${tile.height}" viewBox="${tile.left} ${tile.top} ${tile.width} ${tile.height}"`,
    );
    const canvas = await raster(pageSvg, tile.width, tile.height);
    const width = Math.min(400, (250 * tile.width) / tile.height),
      height = (width * tile.height) / tile.width;
    doc.addImage(
      canvas.toDataURL("image/png"),
      "PNG",
      10,
      22,
      width,
      height,
      undefined,
      "FAST",
    );
  }
  doc.save(file + ".pdf");
}
