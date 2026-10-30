import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Columns3,
  Download,
  Filter,
  Loader2,
  Maximize2,
  Minimize2,
  Search,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useToast } from "@/hooks/use-toast";

/* A register table in the same design as ODOS's Overall Manpower Database,
   so the two systems read alike: filter cards, a toolbar (search, legend,
   focus view, Excel export, show/hide columns), a sticky "No" column, compact
   11px rows with zebra striping, a filter on every column header, column
   widths you can drag (kept per browser), and a height that fills the rest of
   the window. */

export interface RegisterColumn<T> {
  key: string;
  label: string;
  /** Plain text for search, the header filter and export. */
  get: (row: T) => string;
  left?: boolean;
  /** Tailwind width classes, e.g. "min-w-[120px]". */
  width?: string;
  /** Values are YYYY-MM-DD: shown and filtered as dd/mm/yyyy. */
  date?: boolean;
  /** Values are decimal strings: shown with a muted "RM", exported as numbers. */
  money?: boolean;
  /** Always shown; not offered in Show/Hide Columns. */
  fixed?: boolean;
  /** A whole custom <td>. */
  cell?: (row: T) => ReactNode;
}

export interface RegisterCard<T> {
  key: string;
  label: string;
  hint: string;
  /** Background class for the coloured bar on the card's left edge. */
  accent: string;
  /** Text colour class for the count. */
  tone: string;
  test: (row: T) => boolean;
}

export interface RegisterLegendItem {
  className: string;
  label: string;
}

/** Row tints shared with ODOS, for the legend and `rowTint`. */
export const ROW_TINT = {
  red: "bg-red-400/70 dark:bg-red-500/35",
  orange: "bg-orange-100 dark:bg-orange-500/20",
  yellow: "bg-yellow-100 dark:bg-yellow-400/15",
} as const;

const BLANK = "";
const BLANK_LABEL = "(Blanks)";
const MIN_COLUMN_PX = 56;
const GRIP_PX = 5;
const dash = <span className="text-muted-foreground">—</span>;

export function formatRegisterDate(value: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : value;
}
export function formatRegisterMoney(value: string | number) {
  return Number(value).toLocaleString("en-MY", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/* ─── Column widths: drag a header's right edge, double-click to reset ──── */

function readWidths(key: string): Record<string, number> {
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function useColumnWidths(storageKey: string, deps: unknown[]) {
  const theadRef = useRef<HTMLTableSectionElement>(null);
  const [widths, setWidths] = useState(() => readWidths(storageKey));
  const dragged = useRef(false);
  const keyOf = (th: HTMLElement) =>
    (th.textContent || "").replace(/\s+/g, " ").trim();

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(widths));
    } catch {
      // Private windows and blocked storage: widths just aren't remembered.
    }
  }, [storageKey, widths]);

  useLayoutEffect(() => {
    const row = theadRef.current?.rows[0];
    if (!row) return;
    for (const th of Array.from(row.cells)) {
      const px = widths[keyOf(th)];
      th.style.width =
        th.style.minWidth =
        th.style.maxWidth =
          px ? `${px}px` : "";
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [widths, ...deps]);

  const gripOf = (e: React.PointerEvent | React.MouseEvent) => {
    const th = (e.target as HTMLElement).closest?.("th");
    return th && e.clientX >= th.getBoundingClientRect().right - GRIP_PX
      ? th
      : null;
  };

  const headerProps = {
    onPointerDown(e: React.PointerEvent) {
      if (e.button !== 0) return;
      const th = gripOf(e);
      if (!th) return;
      e.preventDefault();
      const key = keyOf(th);
      const startX = e.clientX;
      const startWidth = th.getBoundingClientRect().width;
      dragged.current = false;
      const { cursor, userSelect } = document.body.style;
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
      const move = (ev: PointerEvent) => {
        const delta = ev.clientX - startX;
        if (Math.abs(delta) > 2) dragged.current = true;
        const px = Math.max(MIN_COLUMN_PX, Math.round(startWidth + delta));
        setWidths((w) => (w[key] === px ? w : { ...w, [key]: px }));
      };
      const up = () => {
        document.body.style.cursor = cursor;
        document.body.style.userSelect = userSelect;
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    },
    onDoubleClick(e: React.MouseEvent) {
      const th = gripOf(e);
      if (!th) return;
      e.preventDefault();
      e.stopPropagation();
      const key = keyOf(th);
      setWidths((w) => {
        if (!(key in w)) return w;
        const next = { ...w };
        delete next[key];
        return next;
      });
    },
    // A drag that ends over a header must not also count as a click on it.
    onClickCapture(e: React.MouseEvent) {
      if (!dragged.current) return;
      dragged.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
  };

  return {
    theadRef,
    headerProps,
    resized: Object.keys(widths).length > 0,
    resetWidths: useCallback(() => setWidths({}), []),
  };
}

/* ─── Header filter: tick the values to show ─────────────────────────────── */

function ColumnFilter({
  label,
  values,
  date,
  selected,
  onChange,
}: {
  label: string;
  values: string[];
  date?: boolean;
  selected: Set<string> | null;
  onChange: (next: Set<string> | null) => void;
}) {
  const options = useMemo(() => {
    const set = new Set(values.map((v) => (v ?? "").trim()));
    const list = [...set].filter((v) => v !== BLANK);
    list.sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }),
    );
    return set.has(BLANK) ? [BLANK, ...list] : list;
  }, [values]);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  // The menu focuses itself as it opens; give focus to the search box after.
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => searchRef.current?.focus(), 0);
    return () => clearTimeout(t);
  }, [open]);
  const [draft, setDraft] = useState<Set<string>>(
    () => selected ?? new Set(options),
  );
  useEffect(() => {
    if (open) {
      setDraft(selected ?? new Set(options));
      setQuery("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const shown = useMemo(() => {
    const q = query.toLowerCase().trim();
    const text = (v: string) =>
      v === BLANK ? BLANK_LABEL : date ? formatRegisterDate(v) : v;
    return q
      ? options.filter((v) => text(v).toLowerCase().includes(q))
      : options;
  }, [options, query, date]);
  const ticked = shown.filter((v) => draft.has(v)).length;
  const all =
    ticked === 0 ? false : ticked === shown.length ? true : "indeterminate";

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className={`shrink-0 rounded p-0.5 transition-colors hover:bg-muted ${selected ? "text-primary" : "text-muted-foreground/60"}`}
          title={`Filter ${label}`}
        >
          <Filter className="h-3 w-3" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-56 p-0" align="start">
        <div className="border-b px-2 py-1.5 text-[11px] font-semibold text-muted-foreground">
          {label}
        </div>
        {options.length === 0 ? (
          <div className="px-2 py-4 text-center text-[11px] text-muted-foreground">
            Nothing to filter yet.
          </div>
        ) : (
          <>
            <div className="border-b p-2">
              <div className="relative">
                <Search className="absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground" />
                <Input
                  ref={searchRef}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  // Keep typing in the box: the menu would treat letters as
                  // jump-to-item shortcuts.
                  onKeyDown={(e) => e.stopPropagation()}
                  placeholder="Search…"
                  className="h-7 pl-6 text-xs"
                />
              </div>
            </div>
            <label className="flex cursor-pointer items-center gap-1.5 border-b px-2 py-1.5 text-xs">
              <Checkbox
                checked={all}
                onCheckedChange={() =>
                  setDraft((d) => {
                    const next = new Set(d);
                    if (all === true) shown.forEach((v) => next.delete(v));
                    else shown.forEach((v) => next.add(v));
                    return next;
                  })
                }
                className="h-3.5 w-3.5"
              />
              (Select All)
            </label>
            <div className="max-h-56 overflow-y-auto px-2 py-1">
              {shown.length === 0 ? (
                <div className="py-4 text-center text-[11px] text-muted-foreground">
                  No matches.
                </div>
              ) : (
                shown.map((v) => (
                  <label
                    key={v || "__blank__"}
                    className="flex cursor-pointer items-center gap-1.5 py-0.5 text-xs"
                    title={v || BLANK_LABEL}
                  >
                    <Checkbox
                      checked={draft.has(v)}
                      onCheckedChange={() =>
                        setDraft((d) => {
                          const next = new Set(d);
                          if (next.has(v)) next.delete(v);
                          else next.add(v);
                          return next;
                        })
                      }
                      className="h-3.5 w-3.5 shrink-0"
                    />
                    <span
                      className={`truncate ${v === BLANK ? "italic text-muted-foreground" : ""}`}
                    >
                      {v === BLANK
                        ? BLANK_LABEL
                        : date
                          ? formatRegisterDate(v)
                          : v}
                    </span>
                  </label>
                ))
              )}
            </div>
          </>
        )}
        <div className="flex items-center justify-between gap-2 border-t px-2 py-1.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 px-2 text-[11px]"
            onClick={() => {
              onChange(null);
              setOpen(false);
            }}
          >
            Clear
          </Button>
          <Button
            type="button"
            size="sm"
            className="h-6 px-3 text-[11px]"
            onClick={() => {
              onChange(draft.size === options.length ? null : new Set(draft));
              setOpen(false);
            }}
          >
            Apply
          </Button>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/* ─── Pieces of the toolbar ──────────────────────────────────────────────── */

function FilterCard<T>({
  card,
  count,
  active,
  onClick,
}: {
  card: RegisterCard<T>;
  count: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      title={`${card.hint} — click to ${active ? "clear this filter" : "show only these"}`}
      className={`group flex min-w-[150px] items-center gap-2 rounded-md border bg-card py-1.5 pl-0 pr-3 text-left transition-colors hover:bg-muted/40 ${active ? "border-primary bg-primary/5 ring-1 ring-primary" : "border-border"}`}
    >
      <span className={`w-1 self-stretch rounded-l-md ${card.accent}`} />
      <div className="flex-1 pl-1">
        <div className="flex items-center gap-1 text-[10px] uppercase leading-none tracking-wide text-muted-foreground">
          {card.label}
          {active && <X className="h-2.5 w-2.5 text-primary" />}
        </div>
        <div className={`text-base font-semibold leading-tight ${card.tone}`}>
          {count}
        </div>
      </div>
    </button>
  );
}

const toolButton =
  "flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] transition-colors";

async function exportToExcel<T>(
  rows: T[],
  columns: RegisterColumn<T>[],
  title: string,
) {
  // Loaded on first export, so the spreadsheet library stays out of the page.
  const XLSX = await import("xlsx");
  const header = ["No", ...columns.map((c) => c.label)];
  const body = rows.map((row, i) => [
    i + 1,
    ...columns.map((c) => {
      const v = c.get(row);
      if (v === "") return null;
      if (c.money) return Number(v);
      if (c.date) {
        const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
        return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : v;
      }
      return v;
    }),
  ]);
  const sheet = XLSX.utils.aoa_to_sheet([header, ...body], { cellDates: true });
  columns.forEach((c, ci) => {
    if (!c.money && !c.date) return;
    for (let r = 1; r <= rows.length; r++) {
      const cell = sheet[XLSX.utils.encode_cell({ r, c: ci + 1 })];
      if (cell) cell.z = c.money ? '"RM "#,##0.00' : "dd/mm/yyyy";
    }
  });
  sheet["!cols"] = [
    { wch: 6 },
    ...columns.map((c) => ({
      wch: c.date ? 12 : Math.max(10, Math.min(40, c.label.length + 4)),
    })),
  ];
  sheet["!autofilter"] = {
    ref: XLSX.utils.encode_range({
      s: { r: 0, c: 0 },
      e: { r: 0, c: columns.length },
    }),
  };
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, title.slice(0, 31));
  XLSX.writeFile(book, `${title}.xlsx`);
}

/* ─── The table ──────────────────────────────────────────────────────────── */

export function RegisterTable<T extends { id: number }>({
  rows,
  columns,
  compare,
  sortTitle,
  storageKey,
  exportTitle,
  emptyText,
  defaultHidden = [],
  cards = [],
  legend = [],
  rowTint,
  rowActions,
}: {
  rows: T[];
  columns: RegisterColumn<T>[];
  compare: (a: T, b: T) => number;
  sortTitle: string;
  storageKey: string;
  exportTitle: string;
  emptyText: string;
  defaultHidden?: string[];
  cards?: RegisterCard<T>[];
  legend?: RegisterLegendItem[];
  rowTint?: (row: T) => string;
  rowActions?: (row: T) => ReactNode;
}) {
  const { toast } = useToast();
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<Record<string, Set<string> | null>>(
    {},
  );
  const [cardKey, setCardKey] = useState<string | null>(null);
  const [direction, setDirection] = useState<"asc" | "desc">("asc");
  const [hidden, setHidden] = useState(() => new Set(defaultHidden));
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [focus, setFocus] = useState(false);
  const [exporting, setExporting] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [maxHeight, setMaxHeight] = useState(560);

  const visible = useMemo(
    () => columns.filter((c) => c.fixed || !hidden.has(c.key)),
    [columns, hidden],
  );
  const { theadRef, headerProps, resized, resetWidths } = useColumnWidths(
    `${storageKey}:column-widths:v1`,
    [hidden, focus],
  );

  // Fill the window below the table's top edge, whatever sits above it.
  useLayoutEffect(() => {
    const top = scrollRef.current?.getBoundingClientRect().top;
    if (top == null) return;
    const next = Math.max(240, Math.floor(window.innerHeight - top - 24));
    if (next !== maxHeight) setMaxHeight(next);
  });
  useEffect(() => {
    const onResize = () => {
      const top = scrollRef.current?.getBoundingClientRect().top;
      if (top != null)
        setMaxHeight(Math.max(240, Math.floor(window.innerHeight - top - 24)));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Focus view: the table alone, filling the window; Esc leaves it.
  useEffect(() => {
    if (!focus) return;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (e.key === "Escape" && tag !== "INPUT" && tag !== "TEXTAREA")
        setFocus(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = overflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [focus]);

  const filtered = useMemo(() => {
    const q = search.toLowerCase().trim();
    const out = rows.filter((row) => {
      if (
        q &&
        !columns.some((c) => {
          const v = c.get(row);
          return (
            v.toLowerCase().includes(q) ||
            (c.date && formatRegisterDate(v).includes(q))
          );
        })
      )
        return false;
      for (const c of columns) {
        const f = filters[c.key];
        if (f && !f.has(c.get(row).trim())) return false;
      }
      return true;
    });
    out.sort((a, b) => (direction === "asc" ? compare(a, b) : compare(b, a)));
    return out;
  }, [rows, columns, search, filters, direction, compare]);
  const card = cards.find((c) => c.key === cardKey) ?? null;
  const shown = card ? filtered.filter(card.test) : filtered;
  const filtering =
    !!search || Object.values(filters).some(Boolean) || !!cardKey;
  const defaultView =
    hidden.size === defaultHidden.length &&
    defaultHidden.every((k) => hidden.has(k));
  const span = visible.length + 1 + (rowActions ? 1 : 0);

  return (
    <div
      className={
        focus
          ? "fixed inset-0 z-50 flex flex-col overflow-hidden bg-background"
          : "flex flex-col"
      }
    >
      {cards.length > 0 && (
        <div className="flex flex-wrap items-stretch gap-2 border-b px-3 py-2">
          {cards.map((c) => (
            <FilterCard
              key={c.key}
              card={c}
              count={filtered.filter(c.test).length}
              active={cardKey === c.key}
              onClick={() => setCardKey((k) => (k === c.key ? null : c.key))}
            />
          ))}
        </div>
      )}
      <div className="flex items-center justify-between gap-2 border-b px-3 py-2">
        <div className="relative max-w-xs flex-1">
          <Search className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search across all columns..."
            className="h-7 pl-7 text-xs"
          />
        </div>
        {legend.length > 0 && (
          <div className="hidden shrink-0 items-center gap-3 text-[10px] text-muted-foreground md:flex">
            {legend.map((l) => (
              <span key={l.label} className="flex items-center gap-1">
                <span
                  className={`inline-block h-3 w-3 rounded-sm border border-border ${l.className}`}
                />
                {l.label}
              </span>
            ))}
          </div>
        )}
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setFocus((f) => !f)}
            title={
              focus
                ? "Leave focus view (Esc)"
                : "Focus view — show this table on its own, filling the window"
            }
            className={`${toolButton} ${focus ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground hover:bg-muted"}`}
          >
            {focus ? (
              <>
                <Minimize2 className="h-3.5 w-3.5" /> Exit focus
              </>
            ) : (
              <>
                <Maximize2 className="h-3.5 w-3.5" /> Focus view
              </>
            )}
          </button>
          <button
            type="button"
            onClick={async () => {
              setExporting(true);
              try {
                await exportToExcel(shown, visible, exportTitle);
              } catch (e) {
                toast({
                  title: "Export failed",
                  description: e instanceof Error ? e.message : String(e),
                  variant: "destructive",
                });
              } finally {
                setExporting(false);
              }
            }}
            disabled={exporting || shown.length === 0}
            title="Export the rows and columns currently shown to Excel"
            className={`${toolButton} border-border text-muted-foreground hover:bg-muted disabled:opacity-50`}
          >
            {exporting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            Export
          </button>
          <div className="relative">
            <button
              type="button"
              onClick={() => setColumnsOpen((o) => !o)}
              className={`${toolButton} border-border text-muted-foreground hover:bg-muted`}
            >
              <Columns3 className="h-3.5 w-3.5" /> Columns{" "}
              {hidden.size > 0 ? `(${hidden.size} hidden)` : ""}
            </button>
            {columnsOpen && (
              <>
                <div
                  className="fixed inset-0 z-30"
                  onClick={() => setColumnsOpen(false)}
                />
                <div className="absolute right-0 top-full z-40 mt-1 max-h-80 w-56 overflow-y-auto rounded-lg border border-border bg-card p-2 shadow-lg">
                  <div className="mb-1 flex items-center justify-between border-b border-border px-1 pb-1.5">
                    <span className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Show/Hide Columns
                    </span>
                    {!defaultView && (
                      <button
                        type="button"
                        onClick={() => setHidden(new Set(defaultHidden))}
                        className="text-[10px] text-primary hover:underline"
                      >
                        Reset
                      </button>
                    )}
                  </div>
                  <div className="mb-1 flex items-start justify-between gap-2 border-b border-border px-1 pb-1.5">
                    <span className="text-[10px] leading-snug text-muted-foreground">
                      Drag a column header's right edge to resize it;
                      double-click the edge to reset that one.
                    </span>
                    {resized && (
                      <button
                        type="button"
                        onClick={resetWidths}
                        className="shrink-0 text-[10px] text-primary hover:underline"
                      >
                        Reset widths
                      </button>
                    )}
                  </div>
                  {columns
                    .filter((c) => !c.fixed)
                    .map((c) => (
                      <label
                        key={c.key}
                        className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 text-xs hover:bg-muted/50"
                      >
                        <Checkbox
                          checked={!hidden.has(c.key)}
                          onCheckedChange={(on) =>
                            setHidden((h) => {
                              const next = new Set(h);
                              if (on) next.delete(c.key);
                              else next.add(c.key);
                              return next;
                            })
                          }
                        />
                        {c.label}
                      </label>
                    ))}
                </div>
              </>
            )}
          </div>
          {filtering && (
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setFilters({});
                setCardKey(null);
              }}
              className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground hover:text-primary"
            >
              <X className="h-3 w-3" /> Clear filters
            </button>
          )}
        </div>
      </div>
      <div className="group relative">
        <button
          type="button"
          onClick={() =>
            scrollRef.current?.scrollBy({ left: -300, behavior: "smooth" })
          }
          className="absolute left-0 top-1/2 z-20 -translate-y-1/2 rounded-full border border-border bg-card/90 p-1.5 opacity-0 shadow-sm transition-opacity hover:bg-muted group-hover:opacity-100"
          aria-label="Scroll left"
        >
          <ChevronLeft className="h-4 w-4 text-muted-foreground" />
        </button>
        <button
          type="button"
          onClick={() =>
            scrollRef.current?.scrollBy({ left: 300, behavior: "smooth" })
          }
          className="absolute right-0 top-1/2 z-20 -translate-y-1/2 rounded-full border border-border bg-card/90 p-1.5 opacity-0 shadow-sm transition-opacity hover:bg-muted group-hover:opacity-100"
          aria-label="Scroll right"
        >
          <ChevronRight className="h-4 w-4 text-muted-foreground" />
        </button>
        <div ref={scrollRef} className="overflow-auto" style={{ maxHeight }}>
          <table className="srf-resizable min-w-full border-collapse whitespace-nowrap text-[11px] [&_td]:border-r [&_td]:border-border/60 [&_th]:border-r [&_th]:border-border/60">
            <thead
              ref={theadRef}
              {...headerProps}
              className="sticky top-0 z-20 bg-muted shadow-[0_1px_0_0_hsl(var(--border))]"
            >
              <tr className="border-b border-border bg-muted">
                <th
                  onClick={() =>
                    setDirection((d) => (d === "asc" ? "desc" : "asc"))
                  }
                  className="sticky left-0 z-10 w-14 cursor-pointer select-none bg-muted px-2 py-2 text-center font-semibold text-muted-foreground hover:[background-image:linear-gradient(hsl(var(--foreground)/0.05),hsl(var(--foreground)/0.05))]"
                  title={sortTitle}
                >
                  <span className="flex items-center justify-center gap-1">
                    No{" "}
                    {direction === "asc" ? (
                      <ChevronUp className="h-3 w-3" />
                    ) : (
                      <ChevronDown className="h-3 w-3" />
                    )}
                  </span>
                </th>
                {visible.map((c) => (
                  <th
                    key={c.key}
                    className={`${c.left ? "text-left" : "text-center"} px-2 py-2 font-semibold text-muted-foreground ${c.width ?? ""}`}
                  >
                    <div
                      className={`flex items-center gap-1 ${c.left ? "" : "justify-center"}`}
                    >
                      <span>{c.label}</span>
                      <ColumnFilter
                        label={c.label}
                        values={rows.map((r) => c.get(r))}
                        date={c.date}
                        selected={filters[c.key] ?? null}
                        onChange={(next) =>
                          setFilters((f) => ({ ...f, [c.key]: next }))
                        }
                      />
                    </div>
                  </th>
                ))}
                {rowActions && (
                  <th className="w-10 px-2 py-2" aria-label="Actions" />
                )}
              </tr>
            </thead>
            <tbody>
              {shown.length === 0 ? (
                <tr>
                  <td
                    colSpan={span}
                    className="px-4 py-10 text-center text-xs text-muted-foreground"
                  >
                    {rows.length === 0
                      ? emptyText
                      : "Nothing matches these filters."}
                  </td>
                </tr>
              ) : (
                shown.map((row, i) => {
                  const tint =
                    rowTint?.(row) || (i % 2 === 1 ? "bg-muted/25" : "");
                  return (
                    <tr
                      key={row.id}
                      className={`border-b border-border/60 hover:bg-muted/20 ${tint}`}
                    >
                      <td className="sticky left-0 z-10 bg-card px-2 py-2 text-center text-muted-foreground">
                        {tint && (
                          <span
                            aria-hidden
                            className={`pointer-events-none absolute inset-0 -z-10 ${tint}`}
                          />
                        )}
                        {i + 1}
                      </td>
                      {visible.map((c) =>
                        c.cell ? (
                          <CellSlot key={c.key}>{c.cell(row)}</CellSlot>
                        ) : (
                          <td
                            key={c.key}
                            className={`px-2 py-2 ${c.left ? "text-left" : "text-center"} ${c.money ? "tabular-nums" : ""}`}
                          >
                            <PlainValue column={c} value={c.get(row)} />
                          </td>
                        ),
                      )}
                      {rowActions && (
                        <td className="px-1 py-1 text-center">
                          {rowActions(row)}
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function CellSlot({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

function PlainValue<T>({
  column,
  value,
}: {
  column: RegisterColumn<T>;
  value: string;
}) {
  if (!value) return dash;
  if (column.date) return <>{formatRegisterDate(value)}</>;
  if (column.money)
    return (
      <>
        <span className="text-muted-foreground">RM </span>
        {formatRegisterMoney(value)}
      </>
    );
  return <>{value}</>;
}
