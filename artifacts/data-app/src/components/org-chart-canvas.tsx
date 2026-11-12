import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "./ui/button";
import {
  ZoomIn,
  ZoomOut,
  Maximize2,
  RotateCcw,
  Expand,
  Minimize2,
} from "lucide-react";
import type { OrgNode, OrgEmployee } from "@workspace/db/org-chart";
import {
  chartSvg,
  layoutChart,
  type ChartDensity,
} from "@/lib/org-chart-layout";

export function OrgChartCanvas({
  nodes,
  onEmployee,
  onPosition,
  focusId,
  anchorId,
  label,
  density = "detailed",
  onResetLayout,
}: {
  nodes: OrgNode[];
  onEmployee: (e: OrgEmployee) => void;
  onPosition?: (n: OrgNode) => void;
  focusId?: string;
  anchorId?: string;
  label?: string;
  density?: ChartDensity;
  onResetLayout?: () => void;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [scale, setScale] = useState(1);
  const [size, setSize] = useState({ width: 800, height: 600 });
  const layout = useMemo(
    () => layoutChart(nodes, collapsed, density),
    [nodes, collapsed, density],
  );
  const svg = useMemo(
    () => chartSvg(layout, collapsed, true, { highlightId: focusId }),
    [layout, collapsed, focusId],
  );
  const autoFit = useRef(true);
  const stageWidth = Math.max(size.width, layout.width * scale + 32);
  const stageHeight = Math.max(size.height, layout.height * scale + 32);
  const offsetX = (stageWidth - layout.width * scale) / 2;
  const offsetY = (stageHeight - layout.height * scale) / 2;
  const drag = useRef<{
    x: number;
    y: number;
    left: number;
    top: number;
    moved: boolean;
  } | null>(null);
  const suppressClick = useRef(false);
  function geometry(next: number) {
    const el = viewport.current!;
    return {
      x:
        (Math.max(el.clientWidth, layout.width * next + 32) -
          layout.width * next) /
        2,
      y:
        (Math.max(el.clientHeight, layout.height * next + 32) -
          layout.height * next) /
        2,
    };
  }
  function center(id: string | undefined, next: number) {
    const el = viewport.current;
    if (!el) return;
    const p = layout.nodes.find((n) => n.node.id === id);
    const offset = geometry(next);
    el.scrollTo({
      left: Math.max(
        0,
        offset.x +
          (p ? p.x + (layout.cardWidth ?? 320) / 2 : layout.width / 2) * next -
          el.clientWidth / 2,
      ),
      top: p
        ? Math.max(
            0,
            offset.y + (p.y + p.height / 2) * next - el.clientHeight / 2,
          )
        : Math.max(0, offset.y - 16),
    });
  }
  function fit() {
    const el = viewport.current;
    if (!el) return;
    autoFit.current = true;
    // Derive the floor from a 12px primary-text reading target, not a fixed zoom percentage.
    const primaryFont = density === "compact" ? 14 : 16;
    const next = Math.min(
      1,
      Math.max(
        12 / primaryFont,
        Math.min(
          (el.clientWidth - 32) / layout.width,
          (el.clientHeight - 32) / layout.height,
        ),
      ),
    );
    setScale(next);
    requestAnimationFrame(() => center(focusId ?? anchorId, next));
  }
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const observer = new ResizeObserver(() =>
      setSize({ width: el.clientWidth, height: el.clientHeight }),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    autoFit.current = true;
  }, [density]);
  useEffect(() => {
    if (autoFit.current) fit();
  }, [layout, size.width, size.height]);
  useEffect(() => {
    if (focusId) {
      setCollapsed(new Set());
      setScale(1);
      autoFit.current = false;
    }
  }, [focusId]);
  useEffect(() => {
    if (focusId) {
      setScale(1);
      requestAnimationFrame(() => center(focusId, 1));
    }
  }, [focusId, layout]);
  function zoom(factor: number, point?: { x: number; y: number }) {
    const el = viewport.current;
    if (!el) return;
    autoFit.current = false;
    const next = Math.max(0.35, Math.min(2.5, scale * factor));
    const px = point?.x ?? el.clientWidth / 2,
      py = point?.y ?? el.clientHeight / 2;
    const cx = (el.scrollLeft + px - offsetX) / scale;
    const cy = (el.scrollTop + py - offsetY) / scale;
    const offset = geometry(next);
    setScale(next);
    requestAnimationFrame(() =>
      el.scrollTo({
        left: offset.x + cx * next - px,
        top: offset.y + cy * next - py,
      }),
    );
  }
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      // Native trackpad scrolling remains available; Ctrl/pinch or Alt+wheel zooms at the pointer.
      if (!e.ctrlKey && !e.altKey) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const delta =
        e.deltaY *
        (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1);
      zoom(Math.exp(-Math.max(-150, Math.min(150, delta)) * 0.004), {
        x: e.clientX - r.left,
        y: e.clientY - r.top,
      });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [scale, layout, size]);
  function activate(target: Element) {
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    const id = target.closest("[data-collapse]")?.getAttribute("data-collapse");
    if (id) {
      setCollapsed((s) => {
        const next = new Set(s);
        next.has(id) ? next.delete(id) : next.add(id);
        return next;
      });
      return;
    }
    const detail = target
      .closest("[data-details]")
      ?.getAttribute("data-details");
    if (detail) {
      const n = nodes.find((n) => n.id === detail);
      if (n) onPosition?.(n);
      return;
    }
    const employeeId = Number(
      target.closest("[data-employee-id]")?.getAttribute("data-employee-id"),
    );
    const employee = nodes
      .flatMap((n) => n.occupants)
      .find((e) => e.id === employeeId);
    if (employee) onEmployee(employee);
  }
  return (
    <div
      className="overflow-hidden rounded-2xl border bg-card shadow-sm"
      data-org-chart
      data-chart-density={density}
    >
      <div className="flex flex-wrap items-center gap-2 border-b p-3">
        <Button
          size="sm"
          variant="outline"
          aria-label="Zoom in"
          onClick={() => zoom(1.2)}
        >
          <ZoomIn className="h-4 w-4" />
        </Button>
        <Button
          size="sm"
          variant="outline"
          aria-label="Zoom out"
          onClick={() => zoom(1 / 1.2)}
        >
          <ZoomOut className="h-4 w-4" />
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setCollapsed(new Set());
            autoFit.current = true;
            onResetLayout?.();
            fit();
          }}
        >
          <RotateCcw className="mr-1 h-4 w-4" />
          Reset zoom
        </Button>
        <Button size="sm" variant="outline" onClick={fit}>
          <Maximize2 className="mr-1 h-4 w-4" />
          Fit to view
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => setCollapsed(new Set())}
        >
          <Expand className="mr-1 h-4 w-4" />
          Expand all
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => setCollapsed(new Set(nodes.map((n) => n.id)))}
        >
          <Minimize2 className="mr-1 h-4 w-4" />
          Collapse all
        </Button>
        <span className="ml-auto text-xs text-muted-foreground" data-org-zoom>
          {Math.round(scale * 100)}% · {label}
        </span>
      </div>
      <p className="border-b bg-muted/30 px-4 py-2 text-xs text-muted-foreground">
        Scroll or drag to pan. Ctrl/Alt + mouse wheel or trackpad pinch zooms at
        the pointer. Fit keeps primary text readable; use Department Focus for a
        closer view. Select View details for complete information.
      </p>
      <div
        ref={viewport}
        className="relative h-[min(72vh,800px)] min-h-[340px] overflow-auto overscroll-contain bg-[#f4f8f6] cursor-grab active:cursor-grabbing"
        aria-label="Organisation chart viewport"
        tabIndex={0}
        onPointerDown={(e) => {
          if (
            (e.target as Element).closest("[role=button]") ||
            e.button !== 0 ||
            e.pointerType === "touch"
          )
            return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = {
            x: e.clientX,
            y: e.clientY,
            left: e.currentTarget.scrollLeft,
            top: e.currentTarget.scrollTop,
            moved: false,
          };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const dx = e.clientX - d.x,
            dy = e.clientY - d.y;
          if (Math.abs(dx) + Math.abs(dy) > 5) d.moved = true;
          e.currentTarget.scrollLeft = d.left - dx;
          e.currentTarget.scrollTop = d.top - dy;
        }}
        onPointerUp={() => {
          suppressClick.current = drag.current?.moved ?? false;
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
        onClick={(e) => activate(e.target as Element)}
        onKeyDown={(e) => {
          if (
            (e.key === "Enter" || e.key === " ") &&
            (e.target as Element).closest("[role=button]")
          ) {
            e.preventDefault();
            activate(e.target as Element);
          }
        }}
      >
        <div
          style={{
            width: stageWidth,
            height: stageHeight,
            position: "relative",
          }}
        >
          <div
            data-org-transform
            style={{
              position: "absolute",
              left: offsetX,
              top: offsetY,
              width: layout.width,
              height: layout.height,
              transformOrigin: "0 0",
              transform: `scale(${scale})`,
            }}
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        </div>
      </div>
    </div>
  );
}
