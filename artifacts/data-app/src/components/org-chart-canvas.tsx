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
import { chartSvg, layoutChart } from "@/lib/org-chart-layout";

export function OrgChartCanvas({
  nodes,
  onEmployee,
}: {
  nodes: OrgNode[];
  onEmployee: (e: OrgEmployee) => void;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [view, setView] = useState({ x: 20, y: 20, scale: 1 });
  const layout = useMemo(
    () => layoutChart(nodes, collapsed),
    [nodes, collapsed],
  );
  const svg = useMemo(
    () => chartSvg(layout, collapsed, true),
    [layout, collapsed],
  );
  const drag = useRef<{
    x: number;
    y: number;
    startX: number;
    startY: number;
    moved: boolean;
  } | null>(null);
  const suppressClick = useRef(false);
  const fit = () => {
    const el = viewport.current;
    if (!el) return;
    const scale = Math.max(
      0.03,
      Math.min(
        1,
        (el.clientWidth - 40) / layout.width,
        (el.clientHeight - 40) / layout.height,
      ),
    );
    setView({
      x: (el.clientWidth - layout.width * scale) / 2,
      y: (el.clientHeight - layout.height * scale) / 2,
      scale,
    });
  };
  useEffect(() => {
    fit();
  }, [layout]);
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const resize = new ResizeObserver(() => fit());
    resize.observe(el);
    return () => resize.disconnect();
  }, [layout]);
  function zoom(factor: number) {
    const el = viewport.current;
    if (!el) return;
    setView((v) => {
      const scale = Math.max(0.03, Math.min(3, v.scale * factor)),
        ratio = scale / v.scale;
      return {
        scale,
        x: el.clientWidth / 2 - (el.clientWidth / 2 - v.x) * ratio,
        y: el.clientHeight / 2 - (el.clientHeight / 2 - v.y) * ratio,
      };
    });
  }
  function activate(target: Element) {
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    const collapseId = target
      .closest("[data-collapse]")
      ?.getAttribute("data-collapse");
    if (collapseId) {
      setCollapsed((s) => {
        const next = new Set(s);
        if (next.has(collapseId)) next.delete(collapseId);
        else next.add(collapseId);
        return next;
      });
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
    <div className="overflow-hidden rounded-xl border bg-card" data-org-chart>
      <div className="flex flex-wrap items-center gap-2 border-b p-3">
        <Button
          size="sm"
          variant="outline"
          aria-label="Zoom in"
          onClick={() => zoom(1.25)}
        >
          <ZoomIn className="h-4 w-4" />
        </Button>
        <Button
          size="sm"
          variant="outline"
          aria-label="Zoom out"
          onClick={() => zoom(0.8)}
        >
          <ZoomOut className="h-4 w-4" />
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => setView({ x: 20, y: 20, scale: 1 })}
        >
          <RotateCcw className="mr-1 h-4 w-4" />
          Reset zoom
        </Button>
        <Button size="sm" variant="outline" onClick={fit}>
          <Maximize2 className="mr-1 h-4 w-4" />
          Fit chart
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
        <span className="text-xs text-muted-foreground" data-org-zoom>
          {Math.round(view.scale * 100)}% · Drag to pan
        </span>
      </div>
      <div
        ref={viewport}
        className="relative h-[65vh] min-h-[380px] overflow-hidden bg-[#f4f8f6] touch-none cursor-grab active:cursor-grabbing"
        aria-label="Organisation chart viewport"
        onPointerDown={(e) => {
          if ((e.target as Element).closest("[role=button]")) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = {
            x: e.clientX,
            y: e.clientY,
            startX: e.clientX,
            startY: e.clientY,
            moved: false,
          };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const dx = e.clientX - d.x,
            dy = e.clientY - d.y;
          if (
            Math.abs(e.clientX - d.startX) + Math.abs(e.clientY - d.startY) >
            5
          )
            d.moved = true;
          d.x = e.clientX;
          d.y = e.clientY;
          setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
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
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            activate(e.target as Element);
          }
        }}
      >
        <div
          data-org-transform
          style={{
            width: layout.width,
            height: layout.height,
            transformOrigin: "0 0",
            transform: `translate(${view.x}px,${view.y}px) scale(${view.scale})`,
          }}
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      </div>
    </div>
  );
}
