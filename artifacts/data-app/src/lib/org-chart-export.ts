import { malaysiaToday } from "@workspace/db/calendar";
import { lines, chartSvg, type OrgLayout } from "./org-chart-layout";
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
        "This chart is too large for a readable PNG. Select a department or export the PDF, which fits the whole chart on one page.",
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
  const doc = await vectorPdf(
    svg,
    layout.width,
    layout.height,
    reference
      ? "LENOG · Reference Structure — Not Yet Approved"
      : "LENOG · Company Organisation Chart",
    `${label.slice(0, 160)} · ${malaysiaToday()}`,
  );
  doc.save(file + ".pdf");
}

/** Points per chart pixel (CSS pixels are 0.75 pt). */
const PT_PER_PX = 0.75;
/** PDF viewers refuse pages longer than 200 inches (14,400 pt) on a side. */
const MAX_PAGE_PT = 14_400;
/** Never smaller than A3 landscape, so a small chart still prints normally. */
const A3_LANDSCAPE = { width: 1190.55, height: 841.89 };

/**
 * Size of the single landscape page: the whole chart at full size, with a
 * header, padded to at least A3 landscape and to a landscape shape, and scaled
 * down only when the chart is wider than a PDF page may be.
 */
export function onePageLayout(chartWidth: number, chartHeight: number) {
  const margin = 24,
    header = 40;
  // Largest landscape page: MAX_PAGE_PT wide and MAX_PAGE_PT / √2 high.
  const maxContentWidth = MAX_PAGE_PT - margin * 2,
    maxContentHeight = MAX_PAGE_PT / Math.SQRT2 - margin * 2 - header;
  const scale = Math.min(
    1,
    maxContentWidth / (chartWidth * PT_PER_PX),
    maxContentHeight / (chartHeight * PT_PER_PX),
  );
  const contentWidth = chartWidth * PT_PER_PX * scale,
    contentHeight = chartHeight * PT_PER_PX * scale;
  const height = Math.max(
    A3_LANDSCAPE.height,
    contentHeight + margin * 2 + header,
  );
  // Landscape: a tall chart gets a wider page instead of a portrait one.
  const width = Math.max(
    A3_LANDSCAPE.width,
    contentWidth + margin * 2,
    height * Math.SQRT2,
  );
  return {
    width,
    height,
    margin,
    header,
    scale,
    x: (width - contentWidth) / 2,
    y: margin + header,
    contentWidth,
    contentHeight,
  };
}

/**
 * The whole chart as vector drawing on one landscape page: text and lines stay
 * sharp at any zoom, and names can be searched and copied.
 */
async function vectorPdf(
  svg: string,
  chartWidth: number,
  chartHeight: number,
  title: string,
  subtitle: string,
) {
  const [{ jsPDF }] = await Promise.all([
    import("jspdf"),
    import("svg2pdf.js"),
  ]);
  const page = onePageLayout(chartWidth, chartHeight);
  const doc = new jsPDF({
    orientation: "landscape",
    unit: "pt",
    format: [page.width, page.height],
    compress: true,
  });
  doc.setProperties({ title, subject: subtitle, creator: "LENOG HRMS" });
  doc.setFillColor("#f4f8f6");
  doc.rect(0, 0, page.width, page.height, "F");
  doc.setTextColor("#123d32");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.text(title, page.margin, page.margin + 14);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.setTextColor("#526d64");
  doc.text(subtitle, page.margin, page.margin + 30);
  // The PDF has Helvetica regular and bold only. Match what browsers draw for
  // Arial (500 regular, 600 bold) instead of falling back to a serif face.
  const pdfSvg = svg.replace(/font-weight="(\d+)"/g, (_, w: string) =>
    Number(w) >= 600 ? 'font-weight="bold"' : 'font-weight="normal"',
  );
  const element = new DOMParser().parseFromString(
    pdfSvg,
    "image/svg+xml",
  ).documentElement;
  if (element.nodeName !== "svg") throw new Error("PDF generation failed");
  // svg2pdf measures text through the live document, so attach it off screen.
  const holder = document.createElement("div");
  holder.style.cssText =
    "position:fixed;left:-100000px;top:0;visibility:hidden";
  holder.appendChild(document.importNode(element, true));
  document.body.appendChild(holder);
  try {
    await doc.svg(holder.firstElementChild as Element, {
      x: page.x,
      y: page.y,
      width: page.contentWidth,
      height: page.contentHeight,
    });
  } finally {
    holder.remove();
  }
  return doc;
}
