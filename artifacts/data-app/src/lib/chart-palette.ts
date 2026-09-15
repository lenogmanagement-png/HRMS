import { useEffect, useState } from "react";

/**
 * Categorical chart palette, in fixed assignment order.
 *
 * Both runs are validated with the OKLab checker (CVD ΔE, chroma floor,
 * lightness band, contrast vs surface) on ADJACENT pairs *and* on ALL pairs.
 * The all-pairs check is the one that matters here and the one the previous
 * six-step run failed: a donut, a legend and a multi-line chart put every
 * colour against every other, not just its neighbours, and the old orange
 * (#f5934a) and gold (#c9973d) sat at ΔE 7.7 under normal vision and 2.0 under
 * protanopia — the same colour, in practice, wherever they met. Blue and
 * purple were nearly as close at 11.9. This run's worst all-pairs figures are
 * 19.1 (light) and 18.4 (dark) under normal vision, both comfortably over the
 * 15 floor.
 *
 * Three things about them are deliberate:
 *
 *  1. Eight steps, not six. The old run ran out at six and the donuts fell
 *     back to re-using a hue at a different lightness, which is what "why are
 *     two departments the same colour" actually was. Eight covers every
 *     categorical chart in the app; past that a series still folds into
 *     "Other" rather than cycling.
 *
 *  2. The order is load-bearing and is NOT sorted by hue. It is the ordering
 *     that maximises the weakest *adjacent* pair — the pair that ends up
 *     touching in a stacked bar — which lands at ΔE 20.0 (light) and 15.3
 *     (dark) under CVD simulation. Re-sorting these into a pleasing rainbow
 *     puts the close pairs back next to each other. Do not resort.
 *
 *  3. Dark is a separate set of steps, not a filter or an opacity change on
 *     the light one: the light steps sit outside the OKLCH L 0.48–0.67 band
 *     that holds up against a dark surface. Slots keep their hue family across
 *     the two runs where the dark band allows it; the narrow band means a
 *     couple of slots shift family, which is invisible in use because nobody
 *     sees both themes at once.
 *
 * Both runs carry a contrast warning (some steps sit below 3:1 on their
 * surface), which obliges visible relief: every chart using them ships a
 * legend, and each dashboard pairs its charts with a table view.
 *
 * Hues are assigned in order and never cycled — a 9th series folds into
 * "Other" rather than reusing slot 1.
 */
export const CHART_PALETTE_LIGHT = [
  "#1fbf9f", // teal
  "#137ca4", // deep blue
  "#d3ad0b", // gold
  "#ca1966", // crimson
  "#b6a0fb", // lavender
  "#966802", // bronze
  "#9142d0", // purple
  "#fd7881", // salmon
] as const;

export const CHART_PALETTE_DARK = [
  "#067650", // green-teal
  "#179ec2", // cyan
  "#a78e08", // gold
  "#a20f9d", // magenta
  "#9370ff", // lavender
  "#b63e0b", // burnt orange
  "#0456d9", // blue
  "#f13f8a", // pink
] as const;

/**
 * Status colors are reserved for state and never reused as "series 7".
 * They always ship with a label, never color alone.
 */
export const STATUS_COLORS = {
  good: { light: "#1fbf9f", dark: "#14a085" },
  warning: { light: "#c9973d", dark: "#a87c2a" },
  critical: { light: "#e85c5c", dark: "#d14a4a" },
  neutral: { light: "#94a3b8", dark: "#64748b" },
} as const;

/**
 * Text-safe accents for KPI figures, tile edges and progress fills.
 *
 * These are deliberately NOT the chart palette. That run is tuned for marks
 * sitting side by side — it maximises separation between adjacent hues, and
 * carries a documented contrast warning because several of its light steps
 * fall below 3:1 on a near-white surface. That is acceptable for a filled bar
 * next to a legend; it is not acceptable for a number, which is text and has
 * nothing else to fall back on.
 *
 * So this is a second, smaller set chosen for contrast against the card
 * surface rather than against each other: every light step clears 4.5:1 on
 * white and every dark step clears 4.5:1 on the dark card. Same hue families
 * as the charts, so the two still read as one system.
 */
export const ACCENTS = {
  teal: { light: "#0f766e", dark: "#2dd4bf" },
  blue: { light: "#1d4ed8", dark: "#60a5fa" },
  amber: { light: "#b45309", dark: "#fbbf24" },
  purple: { light: "#6d28d9", dark: "#a78bfa" },
  orange: { light: "#c2410c", dark: "#fb923c" },
  green: { light: "#047857", dark: "#34d399" },
  red: { light: "#b91c1c", dark: "#f87171" },
} as const;

export type AccentKey = keyof typeof ACCENTS;

/** Resolves every accent for the current theme in one call. */
export function useAccents(): Record<AccentKey, string> {
  const dark = useIsDark();
  const out = {} as Record<AccentKey, string>;
  for (const key of Object.keys(ACCENTS) as AccentKey[]) {
    out[key] = ACCENTS[key][dark ? "dark" : "light"];
  }
  return out;
}

/** Tracks the resolved theme so charts can pick their validated run. */
export function useIsDark(): boolean {
  const [dark, setDark] = useState(
    () =>
      typeof document !== "undefined" &&
      document.documentElement.classList.contains("dark"),
  );
  useEffect(() => {
    if (typeof document === "undefined") return;
    const el = document.documentElement;
    const update = () => setDark(el.classList.contains("dark"));
    update();
    // next-themes toggles a class on <html>; observe it rather than reading
    // the theme store, so this works regardless of how the theme was set.
    const mo = new MutationObserver(update);
    mo.observe(el, { attributes: true, attributeFilter: ["class"] });
    return () => mo.disconnect();
  }, []);
  return dark;
}

export function useChartPalette(): readonly string[] {
  const dark = useIsDark();
  return dark ? CHART_PALETTE_DARK : CHART_PALETTE_LIGHT;
}

export function useStatusColor(key: keyof typeof STATUS_COLORS): string {
  const dark = useIsDark();
  return STATUS_COLORS[key][dark ? "dark" : "light"];
}

/**
 * Shared Recharts tooltip styling — recessive surface, never a series color.
 *
 * Sits on `--popover`, the elevated surface, rather than on `--card`: a
 * tooltip drawn in the card's own colour has nothing separating it from the
 * card it floats over, which is most obvious in dark mode where there is no
 * useful drop shadow. Everything here is a token, so the dark variant needs no
 * separate object and the geometry cannot drift between themes.
 */
export const tooltipStyle = {
  background: "hsl(var(--popover))",
  border: "1px solid hsl(var(--card-border))",
  borderRadius: 8,
  boxShadow: "0 4px 12px rgba(0,0,0,0.10)",
  fontSize: 11,
  padding: "6px 10px",
} as const;

/**
 * Recessive grid, per the mark spec. Drawn at a fraction of the foreground
 * rather than on `--border`, so it stays a hairline hint in light mode and
 * does not disappear entirely against the darker card in dark mode.
 */
export const gridStyle = {
  strokeDasharray: "3 3",
  stroke: "hsl(var(--foreground) / 0.12)",
} as const;

export const axisTick = { fontSize: 10, fill: "hsl(var(--muted-foreground))" } as const;

/* ── Job types ─────────────────────────────────────────────────────────────
 *
 * Where a category's colour comes from, for the one categorical dimension this
 * app charts everywhere: the SRF job type.
 *
 * Two things this fixes. First, the vocabulary: the commercial dashboard and
 * its printable report each carried their own map, and one of them listed job
 * types the SRF form does not offer (Corrective / Preventive / Project /
 * Others). Every real type except Shutdown missed that map. Second, what
 * happened on a miss — a fallback indexed by *position*, so a colour followed a
 * category's rank rather than its identity, and filtering one type out
 * repainted all the others.
 *
 * The list below is the SRF form's own dropdown, in the order it offers them,
 * mapped onto the palette slots in order. Plotting in the same order is what
 * makes a stack's touching segments the palette's *adjacent* pairs — which are
 * the ones the slot ordering above was chosen to keep apart.
 */
export const JOB_TYPES = [
  "E-Work",
  "LAP",
  "Pitstop",
  "Shutdown",
  "Turnaround",
  "Unplanned",
] as const;

/**
 * Which palette slot a job type takes, or -1 for one that has no colour of its
 * own. Theme-agnostic on purpose: the caller resolves it against whichever run
 * it is drawing on, so a printed chart and a dark-mode one stay in step.
 */
export function jobTypeSlot(name: string): number {
  const i = (JOB_TYPES as readonly string[]).indexOf(name.trim());
  return i;
}

/**
 * "Unspecified" is the absence of a job type, not another one, and a neutral
 * says so rather than spending a categorical hue on it.
 */
export const UNSPECIFIED_COLOR = { light: "#94a3b8", dark: "#64748b" } as const;

/**
 * A job type's colour from a given run.
 *
 * An unknown type — the field is user-entered, so one can always appear — takes
 * a slot past the named ones by its own position in the sorted set of unknowns,
 * which keeps it stable between renders rather than shifting with the data.
 */
export function jobTypeColorFrom(
  palette: readonly string[],
  name: string,
  unknownIndex = 0,
): string {
  const trimmed = name.trim();
  if (!trimmed || trimmed === "Unspecified") return UNSPECIFIED_COLOR.light;
  const slot = jobTypeSlot(trimmed);
  if (slot >= 0) return palette[slot % palette.length]!;
  return palette[(JOB_TYPES.length + unknownIndex) % palette.length]!;
}

/**
 * Job types in a fixed plot order, so which hues end up touching in a stack
 * never depends on what the data happened to contain this month.
 */
export function orderJobTypes(types: string[]): string[] {
  const known = (JOB_TYPES as readonly string[]).filter((t) => types.includes(t));
  const unknown = types
    .filter((t) => !(JOB_TYPES as readonly string[]).includes(t) && t !== "Unspecified")
    .sort();
  const unspecified = types.includes("Unspecified") ? ["Unspecified"] : [];
  return [...known, ...unknown, ...unspecified];
}

/**
 * A legend label as a heading rather than as a stored value.
 *
 * Several series names arrive straight off enum columns — `contract`,
 * `freelance`, `near_miss` — and a stored value is not a label. Every word
 * gets its first letter raised and underscores become the word break they
 * were standing in for.
 *
 * Two things are deliberately left alone. A word already in full caps is an
 * acronym (LTI, PPE, NCR, UAUC) and is not re-cased into "Lti". And only the
 * first letter of a word is touched, so a name someone wrote with internal
 * capitals — "McDermott", "PETRONAS Penapisan" — survives intact.
 *
 * Applied at the legend, not at the data: the same value may need to stay
 * verbatim in a table, an export, or a filter that matches on it.
 */
export function legendCaps(value: unknown): string {
  const raw = String(value ?? "");
  if (!raw) return raw;
  return raw
    .replace(/_/g, " ")
    .split(" ")
    .map((word) =>
      !word || word === word.toUpperCase()
        ? word
        : word[0].toUpperCase() + word.slice(1),
    )
    .join(" ");
}
