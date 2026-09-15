import { useCallback, useState } from "react";
import { FileDown, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  printArea,
  whenPrintAssetsReady,
  type PrintAreaKind,
} from "@/lib/print-utils";

/**
 * How long the newly-mounted tab panels get to lay out before the page is
 * handed to the printer.
 *
 * Two things need the time. Recharts sizes its plots from the measured width
 * of their container, so a panel only produces a real chart once it has been
 * laid out on screen at least once — this is why the export mounts every tab
 * visibly rather than printing a hidden copy. And the bars, lines and arcs
 * animate in over roughly 1.5s from nothing, so printing earlier catches
 * half-grown bars or empty plots.
 */
const RENDER_SETTLE_MS = 1700;

/**
 * The printed dashboard is the desktop dashboard, scaled — never re-flowed.
 *
 * CANVAS_W is the desktop width the composition is laid out at, on screen
 * during the preparation pass and again on paper. `zoom` shrinks that canvas
 * onto an A4 landscape sheet, so what comes out is the same geometry at a
 * smaller size: four KPI cards stay four across, the three analytics cards
 * stay side by side, and the Safety Index stays a right-hand column.
 *
 * The canvas has to be the same width in both passes because Recharts sizes
 * each plot from its container when it renders, not when it prints — a
 * canvas that changed width between the two would leave every chart either
 * overflowing its card or floating inside it.
 */
const CANVAS_W = 1360;
const PAGE_MARGIN_MM = 6;
const PX_PER_MM = 96 / 25.4;
/** A4 landscape at 96dpi, less the page margin on each side. */
const PAGE_CONTENT_W = Math.floor((297 - PAGE_MARGIN_MM * 2) * PX_PER_MM);
/** Rounded down, so rounding can never push the canvas past the page edge. */
const PRINT_ZOOM = Math.floor((PAGE_CONTENT_W / CANVAS_W) * 1000) / 1000;

/**
 * Rules that exist only for the duration of one export.
 *
 * Deliberately not in index.css: the canvas width, the page size and the
 * zoom that fits one to the other are three numbers that have to agree, and
 * one file owning all three is what keeps them in step. The width rule sits
 * outside any media query on purpose — it has to apply during the on-screen
 * preparation pass as well as to the print itself.
 */
function exportStyles(kind: PrintAreaKind): string {
  return `
@page { size: A4 landscape; margin: ${PAGE_MARGIN_MM}mm; }
.${kind}-print-area {
  width: ${CANVAS_W}px !important;
  min-width: ${CANVAS_W}px !important;
  max-width: ${CANVAS_W}px !important;
  margin-left: auto !important;
  margin-right: auto !important;
}
@media print {
  .${kind}-print-area { zoom: ${PRINT_ZOOM}; }
}
`;
}

/**
 * "Export PDF" for a tabbed dashboard.
 *
 * There is no PDF library involved: this drives the browser's own print →
 * "Save as PDF", the same route every other document in the app takes (see
 * lib/print-utils.tsx). What it adds on top is the two things a dashboard
 * needs that a single-sheet document doesn't:
 *
 *  1. **Every tab, not just the open one.** Radix unmounts the panels you
 *     aren't looking at, so `onPrepare(true)` asks the page to force-mount
 *     them all and the print stylesheet gives each its own page.
 *  2. **Light theme.** Charts read the resolved theme when they render
 *     (useIsDark), and a dark dashboard prints as a sheet of near-black
 *     panels. The <html> class is swapped directly rather than through
 *     ThemeProvider so the user's own preference is never written over —
 *     it is put back the moment the print dialog closes.
 */
export function DashboardPdfButton({
  kind,
  fileName,
  onPrepare,
  label = "Export PDF",
}: {
  kind: PrintAreaKind;
  /** Seeds the browser's "Save as" name — no extension. */
  fileName: string;
  /**
   * Called with true while the page must render every tab panel, and false
   * once printing is over. The page is expected to force-mount its tabs.
   */
  onPrepare: (preparing: boolean) => void;
  label?: string;
}) {
  const [preparing, setPreparing] = useState(false);

  const run = useCallback(async () => {
    if (preparing) return;
    setPreparing(true);
    onPrepare(true);

    // Injected before the settle window, so the layout the charts measure
    // themselves against is already the printed one.
    const styleEl = document.createElement("style");
    styleEl.dataset.dashboardExport = kind;
    styleEl.textContent = exportStyles(kind);
    document.head.appendChild(styleEl);

    const root = document.documentElement;
    const wasDark = root.classList.contains("dark");
    if (wasDark) {
      root.classList.remove("dark");
      root.classList.add("light");
    }

    let restored = false;
    const restore = () => {
      if (restored) return;
      restored = true;
      styleEl.remove();
      if (wasDark) {
        root.classList.remove("light");
        root.classList.add("dark");
      }
      onPrepare(false);
      setPreparing(false);
    };

    try {
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      await new Promise((r) => window.setTimeout(r, RENDER_SETTLE_MS));
      await whenPrintAssetsReady(`.${kind}-print-area`);
      window.addEventListener("afterprint", restore, { once: true });
      // Safety net, matching printArea's own: if a browser never fires
      // afterprint the page must not stay stuck in its print layout.
      window.setTimeout(restore, 60_000);
      printArea(kind, { isolate: true, fileName });
    } catch {
      restore();
    }
  }, [preparing, kind, fileName, onPrepare]);

  return (
    <Button
      variant="outline"
      size="sm"
      onClick={run}
      disabled={preparing}
      // The button is inside the print area, so it has to take itself out.
      className="h-8 gap-1.5 text-[11px] print:hidden"
      title="Opens the browser's print dialog with every tab laid out — choose “Save as PDF”"
    >
      {preparing ? (
        <>
          <Loader2 className="w-3.5 h-3.5 animate-spin" /> Preparing…
        </>
      ) : (
        <>
          <FileDown className="w-3.5 h-3.5" /> {label}
        </>
      )}
    </Button>
  );
}
