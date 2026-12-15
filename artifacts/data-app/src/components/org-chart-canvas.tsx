import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button } from "./ui/button";
import { OrgChartControls } from "./org-chart-controls";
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
  collapseToDepth,
  toggleHierarchy,
  expandHierarchyBranch,
  withAncestors,
} from "@/lib/org-chart-layout";

export type OrgChartViewState = {
  collapsed: string[];
  depth: string;
  scale: number;
  selectedBranch: string;
  scrollLeft: number;
  scrollTop: number;
  viewportWidth: number;
};

export function OrgChartCanvas({
  nodes,
  onEmployee,
  onPosition,
  focusId,
  anchorId,
  label,
  density = "detailed",
  contextRoots = [],
  initialDepth = "all",
  onVisibleChange,
  initialState,
  onSnapshot,
  showAutoHint = false,
}: {
  nodes: OrgNode[];
  onEmployee: (e: OrgEmployee) => void;
  onPosition?: (n: OrgNode) => void;
  focusId?: string;
  anchorId?: string;
  label?: string;
  density?: ChartDensity;
  contextRoots?: string[];
  initialDepth?: number | "all";
  onVisibleChange?: (ids: string[]) => void;
  initialState?: OrgChartViewState;
  onSnapshot?: (state: OrgChartViewState) => void;
  /** HR Admin: mark cards whose reporting line was worked out automatically. */
  showAutoHint?: boolean;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(() =>
    initialState
      ? new Set(initialState.collapsed)
      : initialDepth === "all"
        ? new Set()
        : collapseToDepth(nodes, initialDepth, contextRoots),
  );
  const [depth, setDepth] = useState(
    initialState?.depth ?? String(initialDepth),
  );
  const [selectedBranch, setSelectedBranch] = useState(
    initialState?.selectedBranch ?? anchorId ?? "",
  );
  const pendingPosition = useRef<{ id?: string; x: number; y: number } | null>(
    null,
  );
  const explored = useRef<string | undefined>(
    initialState?.selectedBranch || anchorId,
  );
  const branches = useMemo(() => {
    const parents = new Set(nodes.map((n) => n.parentId));
    return nodes.filter((n) => parents.has(n.id));
  }, [nodes]);
  const [scale, setScale] = useState(initialState?.scale ?? 1);
  const [size, setSize] = useState({ width: 800, height: 600 });
  const layout = useMemo(
    () => layoutChart(nodes, collapsed, density),
    [nodes, collapsed, density],
  );
  const svg = useMemo(
    () =>
      chartSvg(layout, collapsed, true, {
        highlightId: selectedBranch || focusId,
        showAutoHint,
      }),
    [layout, collapsed, focusId, selectedBranch, showAutoHint],
  );
  const autoFit = useRef(!initialState);
  const latestState = useRef({ collapsed, depth, scale, selectedBranch });
  latestState.current = { collapsed, depth, scale, selectedBranch };
  const restored = useRef(!initialState);
  const lastFocus = useRef(initialState ? focusId : undefined);
  useLayoutEffect(() => {
    const el = viewport.current;
    return () => {
      if (el)
        onSnapshot?.({
          ...latestState.current,
          collapsed: [...latestState.current.collapsed],
          scrollLeft: el.scrollLeft,
          scrollTop: el.scrollTop,
          viewportWidth: el.clientWidth,
        });
    };
  }, []);
  useLayoutEffect(() => {
    const el = viewport.current;
    if (
      !initialState ||
      restored.current ||
      !el ||
      Math.abs(size.width - el.clientWidth) > 1
    )
      return;
    restored.current = true;
    if (Math.abs(initialState.viewportWidth - el.clientWidth) > 2) {
      fit();
    } else {
      el.scrollTo({
        left: initialState.scrollLeft,
        top: initialState.scrollTop,
      });
    }
  }, [size, layout]);
  const stageWidth = Math.max(size.width, layout.width * scale + 32);
  const stageHeight = Math.max(size.height, layout.height * scale + 32);
  const offsetX = (stageWidth - layout.width * scale) / 2;
  const offsetY = 16;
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
      y: 16,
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
            offset.y +
              (p.y + (focusId ? p.height / 2 : p.height)) * next -
              el.clientHeight / (focusId ? 2 : 1) +
              24,
          )
        : 0,
    });
  }
  function fit() {
    const el = viewport.current;
    if (!el || !el.clientWidth) return;
    autoFit.current = true;
    // Derive the floor from a 12px primary-text reading target, not a fixed zoom percentage.
    const primaryFont = density === "detailed" ? 16 : 14;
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
    requestAnimationFrame(() =>
      center(explored.current ?? focusId ?? anchorId, next),
    );
  }
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    let lastWidth = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (Math.abs(lastWidth - el.clientWidth) > 2) autoFit.current = true;
      lastWidth = el.clientWidth;
      setSize({ width: el.clientWidth, height: el.clientHeight });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const previousDensity = useRef(density);
  useEffect(() => {
    if (previousDensity.current !== density) autoFit.current = true;
    previousDensity.current = density;
  }, [density]);
  useEffect(() => {
    if (autoFit.current) fit();
  }, [layout, size.width, size.height]);
  useEffect(() => {
    onVisibleChange?.(layout.nodes.map((n) => n.node.id));
  }, [layout, onVisibleChange]);
  useEffect(() => {
    if (!focusId || lastFocus.current === focusId) return;
    lastFocus.current = focusId;
    autoFit.current = false;
    explored.current = focusId;
    setSelectedBranch(focusId);
    setCollapsed((previous) => {
      const next = new Set(previous);
      for (const n of withAncestors(nodes, [focusId]))
        if (n.id !== focusId) next.delete(n.id);
      return next;
    });
    const el = viewport.current;
    if (el)
      pendingPosition.current = {
        id: focusId,
        x: el.clientWidth / 2,
        y: el.clientHeight / 2,
      };
  }, [focusId]);
  useLayoutEffect(() => {
    const pending = pendingPosition.current,
      el = viewport.current;
    if (!pending || !el) return;
    pendingPosition.current = null;
    const p = layout.nodes.find((n) => n.node.id === pending.id);
    if (!p) return;
    const offset = geometry(scale);
    el.scrollTo({
      left:
        offset.x + (p.x + (layout.cardWidth ?? 320) / 2) * scale - pending.x,
      top: offset.y + (p.y + p.height / 2) * scale - pending.y,
    });
  }, [layout, scale]);
  function changeHierarchy(next: Set<string>, id?: string, level = "custom") {
    const el = viewport.current;
    const preferred = id ?? explored.current ?? anchorId;
    const nextLayout = layoutChart(nodes, next, density);
    if (
      el &&
      preferred &&
      !layout.nodes.some((n) => n.node.id === preferred) &&
      nextLayout.nodes.some((n) => n.node.id === preferred)
    ) {
      pendingPosition.current = {
        id: preferred,
        x: el.clientWidth / 2,
        y: el.clientHeight / 2,
      };
      autoFit.current = false;
      setDepth(level);
      setCollapsed(next);
      return;
    }
    const p =
      layout.nodes.find((n) => n.node.id === preferred) ??
      layout.nodes.find((n) => !n.node.parentId);
    if (el && p) {
      pendingPosition.current = {
        id: p.node.id,
        x: Math.max(
          24,
          Math.min(
            el.clientWidth - 24,
            offsetX +
              (p.x + (layout.cardWidth ?? 320) / 2) * scale -
              el.scrollLeft,
          ),
        ),
        y: Math.max(
          24,
          Math.min(
            el.clientHeight - 24,
            offsetY + (p.y + p.height / 2) * scale - el.scrollTop,
          ),
        ),
      };
      // If a depth change hides the explored card, anchor its nearest visible ancestor.
      const ancestors: OrgNode[] = [];
      let current: OrgNode | undefined = p.node;
      const seen = new Set<string>();
      while (current && !seen.has(current.id)) {
        seen.add(current.id);
        ancestors.push(current);
        current = nodes.find((n) => n.id === current!.parentId);
      }
      const visible = new Set(nextLayout.nodes.map((n) => n.node.id));
      const retained = ancestors.find((n) => visible.has(n.id));
      if (retained) pendingPosition.current.id = retained.id;
    }
    autoFit.current = false;
    setDepth(level);
    setCollapsed(next);
  }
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
      explored.current = id;
      setSelectedBranch(id);
      changeHierarchy(toggleHierarchy(nodes, collapsed, id), id);
      return;
    }
    const detail = target
      .closest("[data-details]")
      ?.getAttribute("data-details");
    if (detail) {
      const n = nodes.find((n) => n.id === detail);
      if (n) {
        explored.current = n.id;
        setSelectedBranch(n.id);
        onPosition?.(n);
      }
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
      data-hierarchy-depth={depth}
    >
      <OrgChartControls label="Zoom and hierarchy controls">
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
            title="Restore readable zoom without changing the view or expanded positions"
            onClick={fit}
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
            title="Reveal every position in the current view"
            onClick={() => changeHierarchy(new Set(), undefined, "all")}
          >
            <Expand className="mr-1 h-4 w-4" />
            Expand all
          </Button>
          <Button
            size="sm"
            variant="outline"
            title="Keep management, or the focused position and its direct reports, with reporting ancestors"
            onClick={() =>
              changeHierarchy(
                collapseToDepth(nodes, 2, contextRoots),
                undefined,
                "2",
              )
            }
          >
            <Minimize2 className="mr-1 h-4 w-4" />
            Collapse to management
          </Button>
          <label className="flex max-w-full flex-wrap items-center gap-2 text-xs">
            Expand by level
            <select
              aria-label="Expand by level"
              className="h-9 min-w-0 max-w-full rounded-md border bg-background px-2 text-sm"
              value={depth}
              title={
                contextRoots.length
                  ? "Depth from the focused position; reporting ancestors remain visible"
                  : "Depth follows reporting relationships from company leadership"
              }
              onChange={(e) => {
                const value = e.target.value;
                changeHierarchy(
                  value === "all"
                    ? new Set()
                    : collapseToDepth(nodes, Number(value), contextRoots),
                  undefined,
                  value,
                );
              }}
            >
              <option value="1">
                Level 1{contextRoots.length ? " · Focus only" : " · CEO only"}
              </option>
              <option value="2">
                Level 2
                {contextRoots.length
                  ? " · Direct reports"
                  : " · Senior management"}
              </option>
              <option value="3">Level 3 · Next reporting level</option>
              <option value="4">Level 4 · Next two reporting levels</option>
              <option value="all">All Levels</option>
              <option value="custom" disabled>
                Custom branches
              </option>
            </select>
          </label>
          <label className="flex min-w-0 items-center gap-2 text-xs">
            Branch
            <select
              aria-label="Branch to expand"
              className="h-9 w-44 max-w-full rounded-md border bg-background px-2 text-sm"
              value={
                branches.some((n) => n.id === selectedBranch)
                  ? selectedBranch
                  : ""
              }
              onChange={(e) => {
                setSelectedBranch(e.target.value);
              }}
            >
              <option value="">Select position</option>
              {branches.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.title}
                </option>
              ))}
            </select>
          </label>
          <Button
            size="sm"
            variant="outline"
            disabled={!branches.some((n) => n.id === selectedBranch)}
            title="Reveal the selected position's whole branch and retain its reporting ancestors"
            onClick={() => {
              explored.current = selectedBranch;
              changeHierarchy(
                expandHierarchyBranch(nodes, collapsed, selectedBranch),
                selectedBranch,
              );
            }}
          >
            Expand selected branch
          </Button>
          <span className="ml-auto text-xs text-muted-foreground" data-org-zoom>
            {Math.round(scale * 100)}% · {layout.nodes.length}/{nodes.length}{" "}
            visible · {label}
          </span>
        </div>
        <p className="border-b bg-muted/30 px-4 py-2 text-xs text-muted-foreground">
          Scroll or drag to pan. Ctrl/Alt + mouse wheel or trackpad pinch zooms
          at the pointer. Fit keeps primary text readable; use Department Focus
          for a closer view. Select View details for complete information.
        </p>
      </OrgChartControls>
      <div
        ref={viewport}
        className="relative min-h-[300px] overflow-auto overscroll-contain bg-[#f4f8f6] cursor-grab active:cursor-grabbing"
        style={{
          height: `min(72vh, 800px, ${Math.max(300, Math.ceil(layout.height * scale + 32))}px)`,
        }}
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
