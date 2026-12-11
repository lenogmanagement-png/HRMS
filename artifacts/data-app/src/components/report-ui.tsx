/**
 * Presentation primitives for the reporting pages (HRMS and HSE MS).
 *
 * These reproduce the house style of the HR analytics report the module was
 * specified from: condensed uppercase headings with a rule, KPI tiles carrying
 * a coloured top edge, uppercase small-caps card titles, tinted table headers.
 *
 * They are kept here rather than inline in one dashboard so every reporting
 * page can adopt the same language without re-deriving it, and so the one
 * place that defines "what a KPI tile looks like" is a single file. Named
 * for the job rather than the module, because HSE MS uses them too.
 *
 * Everything is expressed in theme tokens, not the report's literal hex — the
 * source report was light-only and this app has a dark mode.
 */
import { Fragment, useState, type ReactNode } from "react";
import { TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { Table2, BarChart3, SlidersHorizontal, RotateCcw } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAccents, legendCaps, type AccentKey } from "@/lib/chart-palette";

/* ── Card surface ─────────────────────────────────────────────────────── */

/**
 * The one definition of "a card" on these pages.
 *
 * Every surface below composes this rather than repeating its own rounding,
 * border and shadow — that repetition is what made the dashboard read as a
 * pile of separate boxes instead of one system. Separation is carried by the
 * border and a very soft shadow; heavier elevation competes with the charts
 * for attention and looks worse in dark mode, where a drop shadow on a dark
 * surface is nearly invisible anyway.
 */
// `report-surface` carries no styling of its own — it is the hook the print
// stylesheet uses to keep a card from being split across two pages when a
// dashboard is exported to PDF.
export const CARD_SURFACE =
  "report-surface bg-card border border-card-border rounded-[10px] shadow-[0_1px_2px_rgba(0,0,0,0.04)]";

/* ── Page shell ───────────────────────────────────────────────────────── */

/**
 * The dashboard page frame: capped width, consistent outer padding, and one
 * rhythm for the gaps between major sections.
 *
 * A component rather than a class string on each page so every reporting page
 * is the same width and inset — they had drifted to three different values.
 */
export function DashboardShell({
  children,
  className,
}: {
  children: ReactNode;
  /** Used by the PDF export to mark this subtree as the print area. */
  className?: string;
}) {
  return (
    <div
      className={cn(
        "mx-auto w-full max-w-[1720px] px-5 py-4 sm:px-6 space-y-4",
        className,
      )}
    >
      {children}
    </div>
  );
}

/* ── Page header ──────────────────────────────────────────────────────── */

/**
 * Compact page header: identity on the left, date and controls on the right,
 * on one baseline.
 *
 * Fixed at 52px so the title, badge and date share a centre line and the row
 * cannot grow when a status word appears next to the title.
 */
export function DashboardHeader({
  icon,
  title,
  badge,
  status,
  right,
}: {
  icon?: ReactNode;
  title: string;
  badge?: ReactNode;
  /** Transient text such as "Updating…" — must not change the header height. */
  status?: ReactNode;
  right?: ReactNode;
}) {
  return (
    <header className="flex h-[52px] items-center gap-2.5">
      {icon && <span className="text-primary shrink-0">{icon}</span>}
      <h1 className="font-display text-[21px] font-bold uppercase tracking-[0.14em] leading-none">
        {title}
      </h1>
      {badge}
      {status && (
        <span className="text-[10px] text-muted-foreground">{status}</span>
      )}
      {right && <div className="ml-auto flex items-center gap-2">{right}</div>}
    </header>
  );
}

/* ── Section heading ──────────────────────────────────────────────────── */

/**
 * Section title.
 *
 * Deliberately quieter than it was — it used to be uppercase, letterspaced and
 * underlined with a 2px rule, which put a section label at roughly the same
 * visual weight as the page title. It sits at level 3 of the hierarchy, below
 * the page title and the filters, so it is a plain semibold line with a small
 * accent tick and no rule.
 */
export function SectionHeader({
  children,
  subtitle,
  right,
}: {
  children: ReactNode;
  subtitle?: ReactNode;
  right?: ReactNode;
}) {
  return (
    <div className="flex items-center gap-2.5 mb-3">
      <span className="w-[3px] h-4 rounded-full bg-primary shrink-0" aria-hidden />
      <div className="min-w-0">
        <h2 className="text-[18px] font-semibold leading-tight tracking-tight">
          {children}
        </h2>
        {subtitle && (
          <p className="text-[11px] text-muted-foreground leading-tight mt-0.5">
            {subtitle}
          </p>
        )}
      </div>
      {right && <div className="ml-auto shrink-0">{right}</div>}
    </div>
  );
}

/* ── KPI tile ─────────────────────────────────────────────────────────── */

/**
 * Headline figure with a coloured top edge.
 *
 * The colour is carried by the edge *and* the value, never by the value alone
 * — the label above it always names the measure, so the tile still reads with
 * colour removed.
 */
export function KpiTile({
  label,
  value,
  sub,
  accent = "teal",
  icon,
  onClick,
  active = false,
}: {
  label: string;
  value: ReactNode;
  sub?: string;
  accent?: AccentKey;
  /** Optional glyph, shown in a tinted square beside the label. */
  icon?: ReactNode;
  /** Makes the tile a button — used where a KPI doubles as a filter. */
  onClick?: () => void;
  /** Draws the tile as the filter currently in force. Needs `onClick`. */
  active?: boolean;
}) {
  const accents = useAccents();
  const color = accents[accent];
  const Tag = onClick ? "button" : "div";
  return (
    <Tag
      {...(onClick
        ? { type: "button" as const, onClick, "aria-pressed": active }
        : {})}
      className={cn(
        CARD_SURFACE,
        // Fixed height and a three-part column, so label / value / sub land on
        // the same lines across the row whether or not a tile has a `sub` or
        // an `icon`. Without this the tiles were the height of their own
        // content and a six-up row came out ragged.
        "relative overflow-hidden h-[98px] px-3.5 pt-3.5 pb-3 flex flex-col justify-between",
        "transition-shadow hover:shadow-[0_2px_6px_rgba(0,0,0,0.07)]",
        onClick &&
          "text-left w-full cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
      )}
      style={active ? { borderColor: color, background: `${color}0f` } : undefined}
    >
      <span
        className="absolute inset-x-0 top-0 h-[3px]"
        style={{ background: color }}
        aria-hidden
      />
      <div className="flex items-start justify-between gap-2">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground leading-tight line-clamp-2">
          {label}
        </p>
        {icon && (
          <span
            className="shrink-0 w-6 h-6 rounded-md grid place-items-center"
            style={{ background: `${color}1f`, color }}
            aria-hidden
          >
            {icon}
          </span>
        )}
      </div>
      <div>
        <p
          className="font-display text-[30px] font-extrabold leading-none tabular-nums"
          style={{ color }}
        >
          {value}
        </p>
        {/* Rendered even when empty so the value sits at the same height on
            every tile in the row. */}
        <p className="text-[10px] text-muted-foreground mt-1 leading-tight truncate min-h-[13px]">
          {sub ?? "\u00a0"}
        </p>
      </div>
    </Tag>
  );
}

/**
 * KPI row. Six-up by default, collapsing to three then two; `cols` picks a
 * narrower run for the pages that lead with three or four figures.
 */
export function KpiRow({
  children,
  cols = 6,
}: {
  children: ReactNode;
  cols?: 3 | 4 | 5 | 6 | 7;
}) {
  const wide = {
    3: "xl:grid-cols-3",
    4: "xl:grid-cols-4",
    5: "xl:grid-cols-5",
    6: "xl:grid-cols-6",
    // Seven only unfolds at 2xl. Seven 160px tiles need ~1400px of grid, so on
    // a 1280px laptop this stays a 4-up that wraps cleanly rather than
    // squeezing every label onto two lines.
    7: "xl:grid-cols-4 2xl:grid-cols-7",
  }[cols];
  // 2-up on phones, 3-up on tablet and laptop, the full run only once there
  // is width for it — six 160px tiles side by side on a 1280px laptop leaves
  // no room for the labels.
  return (
    <div className={cn("grid grid-cols-2 md:grid-cols-3 gap-3", wide)}>
      {children}
    </div>
  );
}

/* ── Stat tile (centred, icon-led) ────────────────────────────────────── */

/** The satisfaction scorecard variant: centred, with a leading glyph. */
export function StatTile({
  icon,
  label,
  value,
  sub,
  accent = "teal",
}: {
  icon: ReactNode;
  label: string;
  value: ReactNode;
  sub?: string;
  accent?: AccentKey;
}) {
  const accents = useAccents();
  return (
    <div className="bg-card border rounded-lg p-4 text-center shadow-sm">
      <div className="flex justify-center text-muted-foreground mb-1.5" aria-hidden>
        {icon}
      </div>
      <p className="text-[9px] font-bold uppercase tracking-[0.1em] text-muted-foreground">
        {label}
      </p>
      <p
        className="font-display text-[26px] font-extrabold leading-none mt-1 tabular-nums"
        style={{ color: accents[accent] }}
      >
        {value}
      </p>
      {sub && <p className="text-[9px] text-muted-foreground mt-1">{sub}</p>}
    </div>
  );
}

/* ── Chip ─────────────────────────────────────────────────────────────── */

/** Inline label/figure pair, for a pipeline count row. */
export function Chip({
  label,
  value,
  accent = "teal",
}: {
  label: string;
  value: ReactNode;
  accent?: AccentKey;
}) {
  const accents = useAccents();
  return (
    <div className="inline-flex items-center gap-2.5 bg-card border rounded-lg px-4 py-2.5 shadow-sm">
      <span className="text-[11px] text-muted-foreground font-medium">{label}</span>
      <span
        className="font-display text-[21px] font-extrabold leading-none tabular-nums"
        style={{ color: accents[accent] }}
      >
        {value}
      </span>
    </div>
  );
}

/* ── Progress bar ─────────────────────────────────────────────────────── */

/**
 * Spent-against-budget bar. The figures sit above the track, so the bar is
 * reinforcement rather than the only way to read the value.
 */
export function ProgressRow({
  label,
  value,
  limit,
  format,
  accent = "teal",
}: {
  label: string;
  value: number;
  limit: number;
  format: (n: number) => string;
  accent?: AccentKey;
}) {
  const accents = useAccents();
  const pct = limit > 0 ? Math.min(100, (value / limit) * 100) : 0;
  const over = limit > 0 && value > limit;
  return (
    <div className="my-2">
      <div className="flex justify-between items-baseline text-[11px] mb-1 gap-2">
        <span className="font-medium truncate">{label}</span>
        <span className="text-muted-foreground tabular-nums shrink-0">
          {format(value)} / {limit > 0 ? format(limit) : "no budget set"}
        </span>
      </div>
      <div className="h-[7px] rounded bg-muted overflow-hidden">
        <div
          className="h-full rounded transition-[width] duration-700"
          style={{
            width: `${pct}%`,
            background: over ? accents.red : accents[accent],
          }}
        />
      </div>
      {over && (
        <p className="text-[10px] mt-1" style={{ color: accents.red }}>
          Over budget by {format(value - limit)}
        </p>
      )}
    </div>
  );
}

/**
 * Compact inline meter: label, track, and the figure that made it.
 *
 * Distinct from ProgressRow, which stacks the numbers above a wider track for
 * budget-style comparisons. This one is for dense lists — activity counts,
 * checklist categories — where a dozen rows share one card.
 */
export function MeterRow({
  label,
  done,
  total,
  accent = "teal",
  /** Fill turns green once done meets total, matching the source report. */
  completeAccent = "green",
}: {
  label: string;
  done: number;
  total: number;
  accent?: AccentKey;
  completeAccent?: AccentKey;
}) {
  const accents = useAccents();
  const pct = total > 0 ? Math.min(100, (done / total) * 100) : 0;
  const color = total > 0 && done >= total ? accents[completeAccent] : accents[accent];
  return (
    <div className="flex items-center gap-2.5">
      <span className="text-[10px] text-muted-foreground w-[112px] shrink-0 truncate">
        {label}
      </span>
      <span className="flex-1 h-1.5 rounded bg-muted overflow-hidden">
        <span
          className="block h-full rounded transition-[width] duration-700"
          style={{ width: `${pct}%`, background: color }}
        />
      </span>
      <span className="text-[10px] text-muted-foreground tabular-nums shrink-0 text-right min-w-[42px]">
        {done}/{total}
      </span>
    </div>
  );
}

/* ── Status badge ─────────────────────────────────────────────────────── */

/**
 * Accent per status word. Keyed lowercase so "Open"/"open" both resolve, and
 * anything unrecognised falls back to a neutral outline rather than picking a
 * colour that would imply a severity the caller never stated.
 */
const STATUS_ACCENT: Record<string, AccentKey> = {
  // Lifecycle
  completed: "green",
  closed: "green",
  ongoing: "blue",
  "in progress": "blue",
  investigating: "purple",
  pending: "amber",
  open: "red",
  overdue: "red",
  // Severity / rating
  low: "green",
  medium: "amber",
  high: "orange",
  critical: "red",
  excellent: "green",
  good: "teal",
  fair: "amber",
  poor: "red",
  // Validity
  valid: "green",
  ok: "green",
  clear: "green",
  expiring: "amber",
  reorder: "amber",
  expired: "red",
  // A record missing a certificate entirely — a different state from expired,
  // and it needs a different action.
  incomplete: "orange",
  active: "red",
  // Custody — a PPE holding is either back on the shelf or still out with
  // someone. "On loan" is a normal state, not a warning, so it reads blue.
  returned: "green",
  "on loan": "blue",
};

/** Pill carrying a state word, tinted from the accent set. */
export function StatusBadge({ status }: { status: string }) {
  const accents = useAccents();
  const accent = STATUS_ACCENT[status.trim().toLowerCase()];
  const color = accent ? accents[accent] : "hsl(var(--muted-foreground))";
  return (
    <span
      className="inline-block text-[10px] font-semibold rounded-full px-2 py-0.5 whitespace-nowrap border"
      style={{
        color,
        background: accent ? `${color}1a` : "hsl(var(--muted))",
        borderColor: accent ? `${color}59` : "hsl(var(--border))",
      }}
    >
      {status}
    </span>
  );
}

/* ── Indicator tile ───────────────────────────────────────────────────── */

/**
 * A single HSE indicator with an explicit Active/Clear state.
 *
 * Zero is the good outcome for every measure this renders, so the tile flips
 * to the alert accent the moment `trigger` goes above zero. `value` is what
 * gets displayed and `trigger` is what decides — they differ where the display
 * is formatted ("0.00", "Recorded") but the decision is numeric.
 */
export function IndicatorTile({
  label,
  value,
  trigger,
  icon,
  alertAccent = "red",
}: {
  label: string;
  value: ReactNode;
  trigger?: number | null;
  icon: ReactNode;
  alertAccent?: AccentKey;
}) {
  const accents = useAccents();
  const raw = trigger !== undefined ? trigger : Number(value);
  const active = Number(raw) > 0;
  const color = active ? accents[alertAccent] : accents.green;
  return (
    <div
      className="bg-card border rounded-lg p-3.5 shadow-sm flex flex-col gap-2 transition-colors"
      style={active ? { borderColor: `${color}59` } : undefined}
    >
      <span
        className="w-9 h-9 rounded-[10px] grid place-items-center"
        style={{ background: `${color}1f`, color }}
        aria-hidden
      >
        {icon}
      </span>
      <p className="text-[9px] uppercase tracking-[0.07em] leading-snug text-muted-foreground">
        {label}
      </p>
      <p
        className="font-display text-[26px] font-extrabold leading-none tabular-nums"
        style={{ color }}
      >
        {value}
      </p>
      <span>
        <StatusBadge status={active ? "Active" : "Clear"} />
      </span>
    </div>
  );
}

/* ── Mini stat grid ───────────────────────────────────────────────────── */

/**
 * The safety-index strip: many small figures inside one card, where a full
 * KPI tile each would drown the page. Any non-zero figure turns red, because
 * every measure shown here counts something that should not have happened.
 */
export function MiniStat({
  label,
  value,
  accent = "green",
}: {
  label: string;
  value: ReactNode;
  accent?: AccentKey;
}) {
  const accents = useAccents();
  const bad = Number(value) > 0;
  return (
    <div className="bg-muted/50 border rounded-lg px-3 py-2.5 flex flex-col gap-1.5">
      <span className="text-[9px] text-muted-foreground leading-snug">{label}</span>
      <span
        className="font-display text-[18px] font-extrabold leading-none tabular-nums"
        style={{ color: bad ? accents.red : accents[accent] }}
      >
        {value}
      </span>
    </div>
  );
}

/* ── Target vs actual ─────────────────────────────────────────────────── */

/** Achievement against a stated target, with the target named in text. */
export function TargetTile({
  label,
  actual,
  target,
  suffix = "%",
}: {
  label: string;
  actual: number;
  target: number;
  suffix?: string;
}) {
  const accents = useAccents();
  const color = actual >= target ? accents.green : actual >= target * 0.8 ? accents.amber : accents.red;
  return (
    <div className="bg-muted/50 border rounded-lg px-3.5 py-3">
      <p className="text-[10px] text-muted-foreground mb-2">{label}</p>
      <div className="flex items-baseline justify-between mb-1.5 gap-2">
        <span
          className="font-display text-[20px] font-extrabold leading-none tabular-nums"
          style={{ color }}
        >
          {actual}
          {suffix}
        </span>
        <span className="text-[9px] text-muted-foreground shrink-0">
          Target: {target}
          {suffix}
        </span>
      </div>
      <div className="h-[5px] rounded bg-muted overflow-hidden">
        <div
          className="h-full rounded transition-[width] duration-700"
          style={{ width: `${Math.min(100, actual)}%`, background: color }}
        />
      </div>
    </div>
  );
}

/* ── Risk matrix ──────────────────────────────────────────────────────── */

/**
 * 5×5 likelihood × severity grid. Cells carrying registered hazards are
 * filled and show the count; empty cells stay recessive so the occupied part
 * of the register is what the eye lands on. Banding follows the HIRARC
 * convention already used by the risk register page: 15+ high, 8–14 medium.
 */
export function RiskMatrix({
  cells,
  xLabel = "Likelihood",
  yLabel = "Severity",
  unit = "hazard",
  footnote,
}: {
  cells: { likelihood: number; severity: number; count: number }[];
  /** The horizontal axis. Incidents rate occurrence on it, HIRARC likelihood. */
  xLabel?: string;
  yLabel?: string;
  /** What a count counts, singular — "hazard", "incident". */
  unit?: string;
  /**
   * Replaces the default note under the bands. `null` drops the note entirely,
   * for a card whose title and axes already say what the cells are.
   */
  footnote?: ReactNode | null;
}) {
  const accents = useAccents();
  const bandColor = (score: number) =>
    score >= 15 ? accents.red : score >= 8 ? accents.amber : accents.green;
  const at = (l: number, s: number) =>
    cells.find((c) => c.likelihood === l && c.severity === s)?.count ?? 0;

  // The `risk-matrix-*` classes carry no styling of their own — they are the
  // hooks the PDF export shrinks the grid by, so a matrix and the register
  // table under it can share one sheet. See `.dashboard-print-prep
  // .risk-matrix-cell` in index.css.
  return (
    <div className="risk-matrix">
      <p className="text-[9px] text-muted-foreground text-center mb-1.5">{xLabel}</p>
      <div
        className="risk-matrix-grid grid gap-[3px] justify-center"
        style={{ gridTemplateColumns: "auto repeat(5, 38px)" }}
      >
        <div />
        {[1, 2, 3, 4, 5].map((n) => (
          <div key={n} className="text-center text-[9px] text-muted-foreground py-0.5">
            {n}
          </div>
        ))}
        {[5, 4, 3, 2, 1].map((s) => (
          <Fragment key={s}>
            <div className="flex items-center justify-end pr-2 text-[9px] text-muted-foreground">
              {s}
            </div>
            {[1, 2, 3, 4, 5].map((l) => {
              const score = l * s;
              const count = at(l, s);
              const color = bandColor(score);
              return (
                <div
                  key={l}
                  title={`${xLabel} ${l} × ${yLabel} ${s} = ${score}${count ? ` — ${count} ${unit}${count > 1 ? "s" : ""}` : ""}`}
                  className="risk-matrix-cell w-[38px] h-[38px] rounded-md grid place-items-center text-[10px] font-bold tabular-nums border transition-colors"
                  style={
                    count
                      ? { background: `${color}1f`, color, borderColor: `${color}59` }
                      : {
                          background: "hsl(var(--muted))",
                          color: "hsl(var(--muted-foreground))",
                          opacity: 0.55,
                        }
                  }
                >
                  {count ? count : score}
                </div>
              );
            })}
          </Fragment>
        ))}
      </div>
      <p className="text-[9px] text-muted-foreground text-center mt-1">{yLabel}</p>
      <div className="risk-matrix-legend flex flex-col gap-1 mt-2.5">
        {(
          [
            [accents.red, "15 and above — High"],
            [accents.amber, "8 to 14 — Medium"],
            [accents.green, "Below 8 — Low"],
          ] as const
        ).map(([c, lbl]) => (
          <div key={lbl} className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-sm" style={{ background: c }} aria-hidden />
            <span className="text-[9px] text-muted-foreground">{lbl}</span>
          </div>
        ))}
      </div>
      {footnote !== null && (
        <p className="text-[9px] text-muted-foreground mt-2">
          {footnote ?? (
            <>
              Filled cells show the number of registered {unit}s; empty cells
              show the band score.
            </>
          )}
        </p>
      )}
    </div>
  );
}

/* ── Card + chart shell ───────────────────────────────────────────────── */

/** Uppercase small-caps card title, as used throughout the report. */
export function CardTitle({ children }: { children: ReactNode }) {
  return (
    <h3 className="font-display text-[12px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
      {children}
    </h3>
  );
}

/** Plain card in the report's style, for non-chart content. */
export function ReportCard({
  title,
  children,
  className,
  bodyClassName,
}: {
  title: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <div className={cn(CARD_SURFACE, "p-4", className)}>
      <div className="min-h-[34px] mb-2.5">
        <CardTitle>{title}</CardTitle>
      </div>
      <div className={bodyClassName}>{children}</div>
    </div>
  );
}

/**
 * Chart shell with a built-in table toggle. The table isn't decoration: the
 * validated light palette sits below 3:1 contrast on a near-white surface,
 * and the validator's contrast warning obliges visible relief rather than
 * being dismissable. Every chart therefore has a readable non-colour form.
 *
 * The header is one fixed-height band across every card — title (and optional
 * subtitle) on the left, controls on the right, always in the same place. It
 * is fixed rather than sized to its content because two cards side by side
 * whose headers differ by one line end up with plots that start at different
 * heights, which is most of what made the rows look misaligned.
 *
 * `actions` is for controls that belong to this chart, such as a month/year
 * toggle. They sit beside the table toggle rather than floating inside the
 * plot area.
 */
export function ChartCard({
  title,
  subtitle,
  children,
  table,
  height = 200,
  className,
  actions,
  aside,
  footer,
}: {
  title: string;
  /** One quiet line under the title — scope, caveat, what is being counted. */
  subtitle?: ReactNode;
  children: ReactNode;
  table?: ReactNode;
  /**
   * Height of the card body. Cards in the same row must share it.
   *
   * `"fill"` instead takes the height the parent gives the card, for a card
   * stacked with others inside a row whose height is set by a neighbour —
   * two half-height cards beside one full-height one, say. The parent has to
   * resolve to a definite height or the plot inside collapses.
   */
  height?: number | "fill";
  className?: string;
  /** Controls for this chart, rendered left of the table toggle. */
  actions?: ReactNode;
  /** @deprecated Use `subtitle` or `actions`; this sat between the header and
   *  the plot and made otherwise-identical cards different heights. */
  aside?: ReactNode;
  /** Visible chart details below the fixed-height plot; Table view supplies its own details. */
  footer?: ReactNode;
}) {
  const [showTable, setShowTable] = useState(false);
  const fill = height === "fill";
  return (
    <div className={cn(CARD_SURFACE, "p-4 flex flex-col", fill && "h-full min-h-0", className)}>
      <div className="flex items-start justify-between gap-3 min-h-[34px] mb-2.5">
        <div className="min-w-0">
          <CardTitle>{title}</CardTitle>
          {subtitle && (
            <p className="text-[10.5px] text-muted-foreground leading-snug mt-1">
              {subtitle}
            </p>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {actions}
          {table && (
            <Button
              variant="ghost"
              size="sm"
              className="h-6 px-1.5 text-[10px] gap-1 text-muted-foreground hover:text-foreground"
              onClick={() => setShowTable((v) => !v)}
              title={showTable ? "Show chart" : "Show data table"}
            >
              {showTable ? (
                <>
                  <BarChart3 className="w-3 h-3" /> Chart
                </>
              ) : (
                <>
                  <Table2 className="w-3 h-3" /> Table
                </>
              )}
            </Button>
          )}
        </div>
      </div>
      {/*
        `height` is the height of the whole card BODY, not of the plot. The
        body is a fixed-height flex column: anything in `aside` — a budget
        summary, a legend strip — takes its natural height and the plot takes
        whatever is left. That is what lets a card carrying a summary block sit
        at exactly the same height as the plain chart card beside it, instead
        of being that block taller.
      */}
      <div
        className={cn("flex flex-col min-h-0", fill && "flex-1")}
        style={{ height: fill ? undefined : height, width: "100%" }}
      >
        {aside && <div className="shrink-0">{aside}</div>}
        {showTable && table ? (
          <div className="flex-1 min-h-0 overflow-auto">{table}</div>
        ) : (
          <div className="flex-1 min-h-0">{children}</div>
        )}
      </div>
      {!showTable && footer}
    </div>
  );
}

/* ── Chart legend ─────────────────────────────────────────────────────── */

/**
 * A legend the browser cannot re-flow.
 *
 * Recharts lays its own legend out as inline items and then measures the
 * result: the plot gets whatever height is left over once the legend has
 * wrapped. That is fine on screen and comes apart in the PDF export, where
 * the same card is laid out twice — once on screen for Recharts to measure
 * against, once on paper at a different media width — and a legend that took
 * two lines in one pass and four in the other ends up sitting on top of its
 * own plot, or on the card below it.
 *
 * So the legend is given a shape that cannot change between the two passes:
 * a fixed column count, exactly one line per entry, names clipped rather than
 * wrapped, and an explicit `height` so Recharts reserves precisely the space
 * the grid occupies instead of measuring it. The manhour charts are the worst
 * case — every location that booked an hour becomes a series, so the number
 * of entries is unbounded and only known at render time.
 *
 * Text is drawn in the foreground colour, not the series colour. The light
 * palette carries a documented sub-3:1 contrast warning on a near-white
 * surface (see chart-palette.ts); the swatch may sit under it, the label
 * that names the series may not.
 */
const LEGEND_ROW_H = 15;
/** Extra row height when a legend entry carries a share underneath it. */
const LEGEND_SUB_H = 12;
const LEGEND_PAD_T = 4;
/** Past this the legend gains rows rather than ever-narrower columns. */
const LEGEND_MAX_COLS = 4;

function LegendGrid({
  payload = [],
  cols,
  round,
  shares,
  spread,
  center,
}: {
  /** Injected by Recharts when this element is passed as `content`. */
  payload?: { value?: unknown; color?: string }[];
  cols: number;
  /** Circles rather than rounded squares, for pie and donut slices. */
  round?: boolean;
  /**
   * Lay the entries out edge to edge instead of on a fixed column grid: the
   * first hugs the left, the last the right, the rest spaced between. For a
   * legend that belongs to one full-width mark — a composition bar — where
   * the legend spanning the same distance is what ties the two together.
   */
  spread?: boolean;
  /**
   * Centre the entries as a group, each sized by its own content. For a
   * legend under a plot rather than under a bar: a fixed column grid leaves
   * a lone series pinned to the far left of the card, and three series with
   * short names sitting in a wide left-aligned column each.
   */
  center?: boolean;
  /**
   * Each series' share of the whole, already formatted, keyed by the legend
   * value. Given, every entry gains a second line under its name — see
   * `legendGrid`, which is what reserves the height for it.
   */
  shares?: Record<string, string>;
}) {
  return (
    <ul
      style={{
        ...(spread || center
          ? {
              display: "flex",
              flexWrap: "wrap",
              justifyContent: spread ? "space-between" : "center",
              columnGap: spread ? 10 : 14,
            }
          : {
              display: "grid",
              gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
              columnGap: 10,
            }),
        rowGap: 0,
        margin: 0,
        padding: `${LEGEND_PAD_T}px 0 0`,
        listStyle: "none",
        fontSize: 10,
        lineHeight: `${LEGEND_ROW_H}px`,
      }}
    >
      {payload.map((entry, i) => {
        const label = legendCaps(entry.value);
        const share = shares?.[String(entry.value ?? "")];
        return (
          <li
            key={`${label}-${i}`}
            title={share ? `${label} — ${share}` : label}
            style={{
              minWidth: 0,
              // Laid-out-by-content items size themselves — a 1fr column
              // would put them back on a grid, which is what these undo.
              ...(spread || center ? { flex: "0 1 auto", maxWidth: "100%" } : null),
              height: LEGEND_ROW_H + (shares ? LEGEND_SUB_H : 0),
            }}
          >
            <span
              style={{
                display: "flex",
                alignItems: "center",
                gap: 5,
                minWidth: 0,
                height: LEGEND_ROW_H,
              }}
            >
              <span
                style={{
                  width: 8,
                  height: 8,
                  flex: "0 0 auto",
                  borderRadius: round ? "50%" : 2,
                  background: entry.color,
                }}
              />
              <span
                style={{
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  color: "hsl(var(--foreground))",
                }}
              >
                {label}
              </span>
            </span>
            {shares && (
              /* Indented past the swatch so it hangs under the name rather
                 than under the dot, and quieter than the name — the label is
                 what identifies the slice, the share only sizes it. */
              <span
                style={{
                  display: "block",
                  paddingLeft: 13,
                  height: LEGEND_SUB_H,
                  lineHeight: `${LEGEND_SUB_H}px`,
                  fontSize: 10,
                  fontVariantNumeric: "tabular-nums",
                  color: "hsl(var(--muted-foreground))",
                }}
              >
                {share ?? ""}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Props for a Recharts `<Legend>` that lays out as a fixed grid.
 *
 * Spread onto the legend, passing the number of series the chart is about to
 * draw: `<Legend {...legendGrid(sites.length)} />`. The count has to be given
 * because the height is decided before Recharts hands over the payload.
 */
export function legendGrid(
  count: number,
  opts: {
    cols?: number;
    round?: boolean;
    shares?: Record<string, string>;
    /** Lay the entries edge to edge rather than on a column grid. */
    spread?: boolean;
    /** Centre the entries as a group rather than on a column grid. */
    center?: boolean;
  } = {},
) {
  // One row while the legend is short, then as many rows as the column run
  // needs. Both numbers are pure functions of the series count, so the two
  // export passes cannot disagree about them.
  const cols = Math.max(1, Math.min(opts.cols ?? LEGEND_MAX_COLS, count || 1));
  const rows = Math.max(1, Math.ceil((count || 1) / cols));
  const rowH = LEGEND_ROW_H + (opts.shares ? LEGEND_SUB_H : 0);
  return {
    height: LEGEND_PAD_T + rows * rowH,
    content: (
      <LegendGrid
        cols={cols}
        round={opts.round}
        shares={opts.shares}
        spread={opts.spread}
        center={opts.center}
      />
    ),
  };
}

/**
 * Compact segmented control, for the in-header toggles.
 *
 * Sits on `surface-raised` rather than on the card, so it reads as a control
 * on top of the card in both themes without needing a per-theme rule.
 */
export function SegmentedControl<T extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
  label?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="flex items-center rounded-md bg-surface-raised border border-card-border p-[2px]"
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          aria-pressed={value === o.value}
          className={cn(
            "px-2 py-[3px] text-[10px] font-medium rounded-[4px] transition-colors",
            value === o.value
              ? "bg-card text-foreground shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/* ── Empty state ──────────────────────────────────────────────────────── */

/**
 * The one empty state for the reporting pages.
 *
 * Sized to its message, not to the chart card it replaces. A card that would
 * be 330px tall when full has no reason to be 330px tall when it is empty —
 * that is the single biggest source of dead space on these dashboards, and it
 * makes "nothing here" look like "something failed to draw".
 *
 * `matchHeight` exists for the case where a row's alignment genuinely matters:
 * an empty card sitting beside a populated one still has to reach the same
 * bottom edge.
 */
export function EmptyState({
  icon,
  title,
  children,
  matchHeight,
  className,
}: {
  icon?: ReactNode;
  title: string;
  /** One quiet supporting line. Optional — the title often says enough. */
  children?: ReactNode;
  /** Fill a fixed height instead of collapsing, to line up with a neighbour. */
  matchHeight?: number;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center text-center px-6",
        // Only claims a minimum when it is standing on its own; given a
        // `matchHeight` or an `h-full` from the caller it fills the slot.
        matchHeight == null && !className?.includes("h-full") && "min-h-[104px] py-6",
        className,
      )}
      style={matchHeight != null ? { height: matchHeight } : undefined}
    >
      {icon && (
        <span className="text-muted-foreground/60 mb-2" aria-hidden>
          {icon}
        </span>
      )}
      <p className="text-[13px] font-medium text-foreground/80">{title}</p>
      {children && (
        <p className="text-[11px] text-muted-foreground mt-1 max-w-[38ch] leading-snug">
          {children}
        </p>
      )}
    </div>
  );
}

/**
 * A card that holds only an empty state — compact, rather than a full-height
 * analytics card with a message floating in the middle of it.
 */
export function EmptyCard({
  icon,
  title,
  children,
  className,
}: {
  icon?: ReactNode;
  title: string;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn(CARD_SURFACE, "px-4 py-3", className)}>
      <EmptyState icon={icon} title={title}>
        {children}
      </EmptyState>
    </div>
  );
}

/* ── Table ────────────────────────────────────────────────────────────── */

/**
 * Compact report table: uppercase tinted header, hover tint, first column
 * left-aligned and the rest numeric-right.
 */
export function DataTable({
  cols,
  rows,
  empty = "No data yet.",
}: {
  cols: string[];
  rows: ReactNode[][];
  empty?: string;
}) {
  if (rows.length === 0) {
    return (
      <p className="text-xs text-muted-foreground text-center py-8">{empty}</p>
    );
  }
  return (
    <table className="w-full border-collapse text-xs">
      <thead>
        <tr>
          {cols.map((c, i) => (
            <th
              key={c}
              className={cn(
                "font-display text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground",
                // Opaque, not tinted: this header sticks while the body
                // scrolls under it, and a translucent fill shows the rows
                // through.
                "bg-surface-raised border-b border-card-border px-3 py-2.5 text-left sticky top-0 z-10",
                i > 0 && "text-right",
              )}
            >
              {c}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr
            key={i}
            className="border-b border-card-border last:border-0 hover:bg-surface-raised transition-colors"
          >
            {r.map((v, j) => (
              <td
                key={j}
                className={cn(
                  // ~40px rows: tall enough to scan, short enough that a
                  // twenty-row table does not become the page.
                  "px-3 py-2.5 align-middle",
                  j > 0 && "text-right tabular-nums",
                )}
              >
                {v}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/* ── Filter bar ───────────────────────────────────────────────────────── */

/**
 * One labelled filter control. Renders as a compact select with an "All"
 * option, which is the cleared state rather than a value of its own.
 */
export function FilterSelect({
  label,
  value,
  onChange,
  allLabel,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  allLabel: string;
  options: { value: string; label: string }[];
}) {
  return (
    // Label beside the control, not stacked above it: stacked, each filter was
    // two lines tall and the toolbar took as much height as a KPI card for
    // three dropdowns' worth of content.
    <label className="flex items-center gap-2 shrink-0">
      <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground whitespace-nowrap">
        {label}
      </span>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger className="h-9 w-[168px] text-xs bg-surface-raised" data-tour={`filter:${label}`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">{allLabel}</SelectItem>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </label>
  );
}

/** The bar the filter controls sit in, with the reset affordance. */
export function FilterBar({
  children,
  active,
  onReset,
}: {
  children: ReactNode;
  active: boolean;
  onReset: () => void;
}) {
  return (
    // One surface, one row. `gap-y` is what lets the controls wrap onto a
    // second line on a narrow screen instead of being squeezed — each keeps
    // its own width rather than every dropdown shrinking together.
    //
    // Whether it survives an export is the caller's call, not this
    // component's: the HSE dashboard wraps it in `.dashboard-export-hide`
    // (see index.css) because a dropdown on paper is a control nobody can
    // operate, while a dashboard that would rather print the scope it was
    // filtered to simply leaves the wrapper off.
    <div
      className={cn(
        CARD_SURFACE,
        "flex flex-wrap items-center gap-x-3 gap-y-2 px-3.5 py-2.5",
      )}
    >
      <div className="flex items-center gap-1.5 mr-0.5 shrink-0">
        <SlidersHorizontal className="w-3.5 h-3.5 text-primary" />
        <span className="font-display text-[11px] font-bold uppercase tracking-[0.12em]">
          Filters
        </span>
      </div>
      {children}
      <Button
        variant={active ? "default" : "outline"}
        size="sm"
        className="h-9 text-[11px] gap-1.5 ml-auto shrink-0"
        onClick={onReset}
        disabled={!active}
        data-tour="filter-reset"
      >
        <RotateCcw className="w-3 h-3" />
        Reset
      </Button>
    </div>
  );
}

/* ── Tab bar ──────────────────────────────────────────────────────────── */

/** Underlined tab strip, replacing the default pill group. */
export function ReportTabsList({ children }: { children: ReactNode }) {
  return (
    // Scrolls sideways rather than wrapping on a narrow screen: a tab strip
    // that reflows to two lines moves every tab the user was aiming at.
    <TabsList className="h-auto w-full justify-start gap-0 rounded-none bg-transparent p-0 border-b border-card-border overflow-x-auto flex">
      {children}
    </TabsList>
  );
}

export function ReportTab({
  value,
  icon,
  children,
}: {
  value: string;
  icon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <TabsTrigger
      value={value}
      className={cn(
        // Three cues on the active tab, not one: weight, colour and the
        // underline. Colour alone would be the only thing distinguishing it,
        // which is exactly the case a colour-blind reader loses.
        "font-display text-[12px] uppercase tracking-[0.12em]",
        "gap-1.5 rounded-none border-b-2 border-transparent px-3.5 py-2 shadow-none",
        "font-medium text-muted-foreground whitespace-nowrap shrink-0",
        "transition-colors hover:text-foreground",
        "data-[state=active]:border-primary data-[state=active]:text-primary",
        "data-[state=active]:font-bold data-[state=active]:bg-transparent",
        "data-[state=active]:shadow-none",
      )}
    >
      {icon}
      {children}
    </TabsTrigger>
  );
}
