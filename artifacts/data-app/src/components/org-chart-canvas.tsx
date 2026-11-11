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
import { CARD_WIDTH, chartSvg, layoutChart } from "@/lib/org-chart-layout";

export function OrgChartCanvas({
  nodes,
  onEmployee,
  onPosition,
  focusId,
  anchorId,
  label,
}: {
  nodes: OrgNode[];
  onEmployee: (e: OrgEmployee) => void;
  onPosition?: (n: OrgNode) => void;
  focusId?: string;
  anchorId?: string;
  label?: string;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [scale, setScale] = useState(1);
  const [size, setSize] = useState({ width: 800, height: 600 });
  const layout = useMemo(
    () => layoutChart(nodes, collapsed),
    [nodes, collapsed],
  );
  const svg = useMemo(
    () => chartSvg(layout, collapsed, true, { highlightId: focusId }),
    [layout, collapsed, focusId],
  );
  const targetId = focusId ?? anchorId;
  const stageWidth = Math.max(
      size.width,
      layout.width * scale +
        (focusId || (anchorId && layout.width * scale > size.width)
          ? size.width
          : 32),
    ),
    stageHeight = Math.max(
      size.height,
      layout.height * scale +
        (focusId || (anchorId && layout.height * scale > size.height)
          ? size.height / 2
          : 32),
    );
  const offsetX = (stageWidth - layout.width * scale) / 2;
  const drag = useRef<{
    x: number;
    y: number;
    left: number;
    top: number;
    moved: boolean;
  } | null>(null);
  const suppressClick = useRef(false);
  const center = (id: string | undefined, nextScale: number) => {
    const el = viewport.current;
    if (!el) return;
    const p = layout.nodes.find((n) => n.node.id === id) ?? layout.nodes[0];
    if (!p) return;
    const width = Math.max(
      el.clientWidth,
      layout.width * nextScale +
        (focusId || (anchorId && layout.width * nextScale > el.clientWidth)
          ? el.clientWidth
          : 32),
    );
    const x =
      (width - layout.width * nextScale) / 2 +
      (p.x + CARD_WIDTH / 2) * nextScale;
    el.scrollTo({
      left: Math.max(0, x - el.clientWidth / 2),
      top: id
        ? Math.max(0, (p.y + p.height / 2) * nextScale - el.clientHeight / 2)
        : 0,
    });
  };
  function fit() {
    const el = viewport.current;
    if (!el) return;
    // Preserve legible text; larger trees use the scrollable canvas rather than tiny cards.
    const next = Math.max(
      el.clientWidth < 640 ? 1 : 0.85,
      Math.min(
        1,
        (el.clientWidth - 32) / layout.width,
        (el.clientHeight - 32) / layout.height,
      ),
    );
    setScale(next);
    requestAnimationFrame(() =>
      center(
        focusId ||
          (layout.height * next > el.clientHeight ? anchorId : undefined),
        next,
      ),
    );
  }
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      setSize({ width: el.clientWidth, height: el.clientHeight });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    fit();
  }, [layout, size.width, size.height]);
  useEffect(() => {
    if (!focusId) return;
    setCollapsed(new Set());
    setScale(1);
  }, [focusId]);
  useEffect(() => {
    if (focusId) {
      setScale(1);
      requestAnimationFrame(() => center(focusId, 1));
    }
  }, [focusId, layout]);
  function zoom(factor: number) {
    const el = viewport.current;
    if (!el) return;
    const next = Math.max(0.5, Math.min(2.5, scale * factor));
    const cx = (el.scrollLeft + el.clientWidth / 2 - offsetX) / scale;
    const cy = (el.scrollTop + el.clientHeight / 2) / scale;
    setScale(next);
    requestAnimationFrame(() => {
      const width = Math.max(
        el.clientWidth,
        layout.width * next +
          (focusId || (anchorId && layout.width * next > el.clientWidth)
            ? el.clientWidth
            : 32),
      );
      el.scrollTo({
        left: Math.max(
          0,
          (width - layout.width * next) / 2 + cx * next - el.clientWidth / 2,
        ),
        top: Math.max(0, cy * next - el.clientHeight / 2),
      });
    });
  }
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
            setScale(1);
            requestAnimationFrame(() => center(targetId, 1));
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
        Scroll or drag to explore. Fit preserves readable cards; use a
        department view for a smaller hierarchy. Select View details on any
        position.
      </p>
      <div
        ref={viewport}
        className="relative h-[72vh] min-h-[440px] overflow-auto overscroll-contain bg-[#f4f8f6] cursor-grab active:cursor-grabbing"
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
              top: 0,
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
