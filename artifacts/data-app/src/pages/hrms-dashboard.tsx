import { useMemo, useState } from "react";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import {
  LayoutDashboard,
  Users,
  Briefcase,
  GraduationCap,
  Star,
  TrendingUp,
  ClipboardList,
  Send,
  Smile,
  Frown,
  CheckCircle2,
  CalendarClock,
  Info,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table";
import {
  BarChart,
  Bar,
  LineChart,
  Line,
  PieChart,
  Pie,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RTooltip,
  Legend,
  ResponsiveContainer,
  Cell,
  LabelList,
  type PieLabelRenderProps,
} from "recharts";
import {
  useChartPalette,
  tooltipStyle,
  gridStyle,
  axisTick,
  type AccentKey,
  legendCaps,
} from "@/lib/chart-palette";
import { listDepartments, listGrades } from "@/lib/hrms-api";
import {
  DashboardShell,
  DashboardHeader,
  SegmentedControl,
  EmptyState,
  EmptyCard,
  SectionHeader,
  FilterBar,
  FilterSelect,
  KpiTile,
  KpiRow,
  StatTile,
  ProgressRow,
  ChartCard,
  ReportCard,
  DataTable,
  ReportTabsList,
  ReportTab,
} from "@/components/report-ui";
import { DashboardPdfButton } from "@/components/dashboard-pdf-button";
import { workLocationBreakdown } from "@/lib/work-location-breakdown";

/**
 * Ringgit formatting. Still needed by the Training tab, which reports course
 * budget and spend — those are departmental costs, not anyone's pay.
 */
const MYR = (n: number) => `RM ${Math.round(n).toLocaleString("en-MY")}`;

/** Compact form for KPI tiles, where "RM 128,400" would wrap. */
const MYRk = (n: number) =>
  n >= 1000 ? `RM ${(n / 1000).toFixed(1)}K` : `RM ${Math.round(n)}`;

/**
 * The standard card-height system.
 *
 * These are **plot** heights, not card heights. A card is the plot plus a
 * fixed 34px header band, 10px of gap and 32px of padding — 76px — so any row
 * whose cards share one of these constants comes out the same height overall.
 * Setting card heights directly is what let neighbouring cards drift apart
 * whenever one of them grew a subtitle.
 *
 *   CH     standard analytics  → card ≈ 310px
 *   CH_LG  large analytics     → card ≈ 348px
 *   CH_SM  content / list card → card ≈ 268px
 */
const CH = 234;
const CH_LG = 272;
const CH_SM = 192;

/** Column spans, so a row's shape is written the same way everywhere. */
const COL_4 = "lg:col-span-4";
const COL_6 = "lg:col-span-6";
const COL_8 = "lg:col-span-8";
const COL_12 = "lg:col-span-12";

/**
 * One row of analytics cards: a 12-column grid on desktop that collapses to a
 * single column below it, so a card is never squeezed under its legible width.
 */
function Row({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`grid grid-cols-1 lg:grid-cols-12 gap-3 ${className ?? ""}`}>
      {children}
    </div>
  );
}

interface DashboardData {
  /** What the server actually applied, plus the panels that could not honour it. */
  filters: {
    departmentId: number | null;
    employmentType: string | null;
    gradeId: number | null;
    active: boolean;
    unfiltered: string[];
  };
  headline: {
    /** Active headcount EXCLUDING interns — see `intern` for those. */
    total: number;
    fte: number;
    ics: number;
    /**
     * Active interns. The only figure on this page that counts them: every
     * chart and every other tile excludes internships, because a cohort
     * arriving or finishing on an academic calendar moves those numbers for
     * reasons that say nothing about the workforce they measure.
     */
    intern: number;
    exited: number;
    /** Exits the attrition rate is built from — end-of-tenure excluded. */
    attrition_exited?: number;
    avg_age: string | null;
    attrition_rate: string | null;
    /** Average years of service — join date to exit date, or to today. */
    avg_tenure_years?: string | null;
    /** How many non-intern records have a join date to compute it from. */
    tenure_basis?: number;
  };
  /**
   * Fields added after the first release of this page are typed optional on
   * purpose. The API server is deployed as a bundle and restarts separately
   * from the frontend, so there is a window where a browser running today's
   * client talks to yesterday's server. A missing array must render an empty
   * chart, not take the whole dashboard down with it — every read of one goes
   * through `?? []`.
   */
  demographics: {
    byDepartment: { name: string; value: number }[];
    byGender: { name: string; value: number }[];
    byLocation: { name: string; value: number }[];
    byEducation: { name: string; value: number }[];
    byEducationLevel?: {
      name: string;
      value: number;
      employees?: { id: number; fullName: string; education: string | null }[];
    }[];
    byGrade: { name: string; value: number }[];
    byAgeBand: { band: string; employment_type: string; value: number }[];
    gradeByDepartment: {
      department: string;
      level: string;
      value: number;
      grades?: { code: string | null; value: number }[];
    }[];
  };
  headcount: {
    headcountByYear: { year: number; value: number }[];
    hiresByYear: { year: number; hires: number }[];
    exitsByYear: { year: number; exits: number }[];
    onboardingByDeptYear: { year: number; department: string; value: number }[];
    hiresByMonth?: {
      month: string;
      fte: number;
      ics: number;
      total: number;
    }[];
    onboardingByDeptMonth?: {
      month: string;
      department: string | null;
      value: number;
    }[];
    headcountByDeptMonth?: {
      period: string;
      department: string;
      value: number;
    }[];
    headcountByDeptYear?: {
      period: string;
      department: string;
      value: number;
    }[];
  };
  hiring: {
    byWorkBase?: { name: string; value: number }[];
    byStatus: { name: string; value: number }[];
    byDepartment: { name: string; value: number }[];
    /**
     * Successful hires per year from the pipeline: completed requisitions,
     * `hires` in heads and `requests` in requisitions. Every year in the span
     * is present, zeros included.
     */
    completedByYear?: { year: number; hires: number; requests: number }[];
    /** Completed requisitions with no date, so absent from the series above. */
    completedUndated?: number;
    openRequisitions?: {
      rrf_no: string;
      position: string;
      work_location: string | null;
      /** The company's short code, else its name; null when unattributed. */
      company: string | null;
      department: string;
      level: string | null;
      /** The linked grade code, falling back to the legacy free-text band. */
      grade: string | null;
      headcount: number;
      status: string;
      requested_date: string | null;
      /** The date it is meant to be filled by; null when none was committed. */
      deadline: string | null;
      closed_date: string | null;
      requested_by: string | null;
      /** Linked employee name, else the name typed at offer stage. */
      filled_by: string | null;
      /** Derived server-side: past the deadline and still open. */
      delayed: boolean;
      days_late: number | null;
      remark: string | null;
      age_days: number | null;
    }[];
  };
  training: {
    byDepartment: {
      name: string;
      actual_hours: number;
      completed: number;
      planned: number;
      in_progress: number;
    }[];
    byCategory: { name: string; completed: number; hours: number }[];
    budget: { name: string; spent: string; budget: string }[];
    targets: {
      name: string;
      target_per_head: number;
      target_hours: number;
      actual_hours: number;
    }[];
    summary: {
      sessions_this_year: number;
      employees_trained: number;
      total_hours: string;
      assigned_records: number;
      completed_records: number;
    };
    plannedSessions: {
      title: string; session_date: string | null; trainer: string | null;
      hours: string | null; budget: string | null;
      department_scope: string | null; course_name: string | null;
    }[];
    recentSessions: {
      title: string; session_date: string | null; trainer: string | null;
      hours: string | null; cost: string | null; category: string | null;
      course_name: string | null; attendees: number;
    }[];
  };
  satisfaction: {
    trend: { period: string; nps: number | null; esi: string | null; source: string }[];
    byDepartment: {
      department: string | null; responses: number; reportable: boolean;
      nps: number | null; esi: number | null;
    }[];
    latest: {
      period: string;
      responses: number;
      computed: boolean;
      nps: number | null;
      esi: number | null;
      promoters: number | null;
      detractors: number | null;
    } | null;
  };
}

/**
 * The database stores statuses underscored (`on_hold`); those are storage
 * values, not English. Every place this dashboard shows one goes through here,
 * so a chart axis never reads "on_hold" at a person.
 */
const STATUS_LABEL: Record<string, string> = {
  open: "Open",
  completed: "Completed",
  on_hold: "On Hold",
  not_completed: "Not Completed",
  cancelled: "Cancelled",
};
const statusLabel = (s: string) => STATUS_LABEL[s] ?? s;

/** Accent rotation for tiles built from a variable-length list. */
const ACCENT_CYCLE: AccentKey[] = [
  "teal",
  "blue",
  "amber",
  "purple",
  "green",
  "orange",
];

/** Single-measure category bar. One series ⇒ no legend; the title names it. */
function CategoryBar({
  data,
  color,
  labelled = true,
}: {
  data: { name: string; value: number }[];
  color: string;
  labelled?: boolean;
}) {
  return (
    <ResponsiveContainer>
      <BarChart barCategoryGap={2} barGap={2} data={data} margin={{ top: 10, right: 6, left: -20, bottom: 0 }}>
        <CartesianGrid {...gridStyle} vertical={false} />
        <XAxis dataKey="name" tick={axisTick} interval={0} angle={-18} textAnchor="end" height={52} />
        <YAxis tick={axisTick} allowDecimals={false} />
        <RTooltip contentStyle={tooltipStyle} cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }} />
        <Bar dataKey="value" fill={color} radius={[4, 4, 0, 0]}>
          {labelled && (
            <LabelList
              dataKey="value"
              position="top"
              style={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }}
            />
          )}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

/**
 * Lighten a #rrggbb toward white by `amount` (0–1).
 *
 * Used to extend the categorical palette when a chart has more categories than
 * it has hues. Clamped so a heavily-shaded step never washes out to invisible
 * against a light surface.
 */
function shadeHex(hex: string, amount: number): string {
  const a = Math.min(Math.max(amount, 0), 0.6);
  const n = parseInt(hex.replace("#", ""), 16);
  const mix = (c: number) => Math.round(c + (255 - c) * a);
  const r = mix((n >> 16) & 255);
  const g = mix((n >> 8) & 255);
  const b = mix(n & 255);
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

/**
 * Share-of-total donut.
 *
 * The percentage is what the reader is here for, so it is drawn on the slice
 * rather than left to a tooltip — a printed dashboard has no hover. Slices
 * under 6% get no inline label because the text would overflow the arc; the
 * legend and the card's table view carry them instead.
 */
function ShareDonut({
  data,
  colors,
  showGenderShares = false,
}: {
  data: { name: string; value: number }[];
  colors: readonly string[];
  /** Keep the gender shares visible even when a filtered slice is tiny. */
  showGenderShares?: boolean;
}) {
  const total = data.reduce((s, r) => s + r.value, 0);
  const pct = (v: number) => (total > 0 ? (v / total) * 100 : 0);
  /**
   * Every category gets its own slice — nothing is folded into "Other".
   *
   * That can need more colours than the palette has. Rather than cycling it,
   * which would give two departments the identical fill, slices past the last
   * palette slot take the same hue shifted in lightness: adjacent slices still
   * differ in hue, and a slice differs from its same-hue twin a full lap away
   * by being visibly lighter. The legend names every slice, and the table view
   * carries the exact figures, so the colour is doing recognition work rather
   * than carrying the value on its own.
   */
  const slices = data;
  const sliceColor = (i: number) => {
    const base = colors[i % colors.length];
    const lap = Math.floor(i / colors.length);
    return lap === 0 ? base : shadeHex(base, lap * 0.28);
  };
  return (
    <ResponsiveContainer>
      <PieChart margin={{ top: 2, right: 2, bottom: 0, left: 2 }}>
        <Pie
          data={slices}
          cx="50%"
          // Centred on the plot area above the legend rather than on the card,
          // and grown to fill it: the ring used to sit high with a band of
          // dead space between it and the legend.
          cy="46%"
          innerRadius="52%"
          outerRadius="88%"
          dataKey="value"
          paddingAngle={2}
          labelLine={false}
          label={(props: PieLabelRenderProps) => {
            const share = pct(props.value);
            if (!showGenderShares) return share >= 6 ? `${share.toFixed(0)}%` : "";
            // Returning a string uses Recharts' default OUTSIDE position
            // (outerRadius + 20), which clips the upper gender label. Draw
            // the text at the ring's midpoint instead. Small slices retain
            // their exact share in the legend without crowding the ring.
            if (share < 6) return <g />;
            const radius = (Number(props.innerRadius) + Number(props.outerRadius)) / 2;
            const angle = -Number(props.midAngle) * Math.PI / 180;
            return (
              <text
                x={Number(props.cx) + radius * Math.cos(angle)}
                y={Number(props.cy) + radius * Math.sin(angle)}
                textAnchor="middle"
                dominantBaseline="central"
                fill="hsl(var(--foreground))"
                stroke="hsl(var(--card))"
                strokeWidth={3}
                paintOrder="stroke"
                fontSize={12}
                fontWeight={600}
                pointerEvents="none"
              >
                {share.toFixed(1)}%
              </text>
            );
          }}
        >
          {slices.map((_, i) => (
            <Cell key={i} fill={sliceColor(i)} />
          ))}
        </Pie>
        <RTooltip
          contentStyle={tooltipStyle}
          formatter={(v: number, name: string) => [
            `${v} (${pct(v).toFixed(1)}%)`,
            name,
          ]}
        />
        <Legend formatter={showGenderShares
          ? (name: string) => {
              const row = data.find((r) => r.name === name);
              return (
                <span style={{ color: "hsl(var(--foreground))" }}>
                  {legendCaps(`${name} ${pct(row?.value ?? 0).toFixed(1)}%`)}
                </span>
              );
            }
          : legendCaps}
          iconSize={8}
          iconType="circle"
          wrapperStyle={{ fontSize: 10, paddingTop: 0, lineHeight: "16px" }}
        />
      </PieChart>
    </ResponsiveContainer>
  );
}

/**
 * Waterfall tooltip — a floating bar is meaningless without the numbers that
 * put it where it is, so the opening and closing counts are named explicitly
 * alongside the hires and exits that moved it.
 */
function WaterfallTooltip({ active, payload }: any) {
  if (!active || !payload?.length) return null;
  const r = payload[0].payload;
  return (
    <div style={tooltipStyle as React.CSSProperties} className="text-xs">
      <p className="font-medium mb-1">{r.label}</p>
      {r.isTotal ? (
        <p>Current headcount: {r.total}</p>
      ) : (
        <>
          <p>Opened at {r.opening}</p>
          <p>
            Net {r.net >= 0 ? "+" : ""}
            {r.net} ({r.hires} joined, {r.exits} left)
          </p>
          <p>Closed at {r.closing}</p>
        </>
      )}
    </div>
  );
}

/** Centred message filling a chart slot that has nothing to plot yet. */
/**
 * A chart slot with nothing to plot.
 *
 * Fills the plot area rather than collapsing, because it sits inside a row
 * whose other cards are full — the alignment is worth more here than the
 * saved height. A card that is empty *as a whole* uses `EmptyCard`, which does
 * collapse.
 */
function EmptyPlot({
  icon,
  title,
  children,
}: {
  icon?: React.ReactNode;
  title?: string;
  children: React.ReactNode;
}) {
  return (
    <EmptyState
      icon={icon ?? <Info className="w-5 h-5" />}
      title={title ?? "Nothing to show yet"}
      className="h-full"
    >
      {children}
    </EmptyState>
  );
}

export default function HrmsDashboardPage() {
  const palette = useChartPalette();

  // "all" is the cleared state for each filter rather than a value, so the
  // query string only ever carries filters that are actually set.
  // True only while the PDF export needs every tab in the DOM at once —
  // see DashboardPdfButton and `.dashboard-print-prep` in index.css.
  const [pdfPreparing, setPdfPreparing] = useState(false);
  const [activeTab, setActiveTab] = useState("summary");
  const [departmentId, setDepartmentId] = useState("all");
  const [employmentType, setEmploymentType] = useState("all");
  const [gradeId, setGradeId] = useState("all");
  const [selectedGradeDepartment, setSelectedGradeDepartment] = useState<string | null>(null);
  const [selectedEducationLevel, setSelectedEducationLevel] = useState<string | null>(null);
  /** Month or year buckets for the per-department headcount chart. */
  const [headcountGrain, setHeadcountGrain] = useState<"month" | "year">(
    "month",
  );
  const filtersActive =
    departmentId !== "all" || employmentType !== "all" || gradeId !== "all";

  const resetFilters = () => {
    setDepartmentId("all");
    setEmploymentType("all");
    setGradeId("all");
  };

  const { data: departments = [] } = useQuery({
    queryKey: ["hrms-departments"],
    queryFn: listDepartments,
  });
  const { data: grades = [] } = useQuery({
    queryKey: ["hrms-grades"],
    queryFn: listGrades,
  });

  const { data, isLoading, isFetching, refetch } = useQuery<DashboardData>({
    queryKey: ["hrms-dashboard", departmentId, employmentType, gradeId],
    queryFn: async () => {
      const qs = new URLSearchParams();
      if (departmentId !== "all") qs.set("departmentId", departmentId);
      if (employmentType !== "all") qs.set("employmentType", employmentType);
      if (gradeId !== "all") qs.set("gradeId", gradeId);
      const res = await fetch(`/api/hrms/dashboard?${qs}`, {
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to load dashboard");
      return res.json();
    },
    // Keep the previous result on screen while a filter change is in flight —
    // otherwise every filter tap blanks the whole page back to "Loading…".
    placeholderData: keepPreviousData,
    // Employee saves already invalidate this query. Also pick up changes made
    // in another session while the location chart is open.
    refetchInterval: activeTab === "hiring" ? 60_000 : false,
    refetchOnWindowFocus: true,
  });

  const workLocationRows = useMemo(() => workLocationBreakdown(
    data?.hiring.byWorkBase ?? [],
    data?.hiring.openRequisitions ?? [],
  ), [data]);

  function openEducationLevel(name: string) {
    if (isFetching) return;
    setSelectedEducationLevel(name);
    const level = data?.demographics.byEducationLevel?.find((row) => row.name === name);
    // A tab left open across an API restart can still have counts-only data.
    // Fetch the current response instead of treating missing details as no matches.
    if (level && level.employees?.length !== level.value) void refetch();
  }

  // Hires and exits share a year axis; merged so the two series line up.
  // FTE and ICS only — interns are excluded from every chart on this page, so
  // there is no Intern series to plot here.
  const ageByType = useMemo(() => {
    if (!data) return [];
    const bands = ["20-24", "25-29", "30-34", "35-39", "40+"];
    return bands.map((b) => {
      const row: Record<string, string | number> = { band: b };
      ["FTE", "ICS"].forEach((t) => {
        row[t] =
          data.demographics.byAgeBand.find(
            (r) => r.band === b && r.employment_type === t,
          )?.value ?? 0;
      });
      return row;
    });
  }, [data]);

  /**
   * Successful hires per year. Already a complete, ordered, zero-filled series
   * from the server — this only unwraps the optional, so a cached response
   * from before the field existed renders the empty state instead of throwing.
   */
  const completedByYear = useMemo(
    () => data?.hiring.completedByYear ?? [],
    [data],
  );

  const satTrend = useMemo(
    () =>
      (data?.satisfaction.trend ?? []).map((r) => ({
        period: r.period,
        ENP: r.nps,
        "ESI ×20": r.esi != null ? Math.round(Number(r.esi) * 20) : null,
      })),
    [data],
  );

  /**
   * Headcount as a waterfall: where each year's number came from.
   *
   * The step per year is taken from `headcountByYear`, which is the same
   * series the old line chart drew — so the chart still agrees with the KPI
   * tiles. Hires and exits ride along in the tooltip as the explanation for
   * the step, not as its source: they count events during the year, while the
   * headcount series counts people standing at year end, and the two need not
   * reconcile exactly when a joiner also leaves inside the same year.
   */
  const headcountWaterfall = useMemo(() => {
    if (!data) return [];
    const hires = new Map(
      data.headcount.hiresByYear.map((r) => [r.year, r.hires]),
    );
    const exits = new Map(
      data.headcount.exitsByYear.map((r) => [r.year, r.exits]),
    );
    const rows: Record<string, any>[] = [];
    let prev = 0;
    for (const r of data.headcount.headcountByYear) {
      const net = r.value - prev;
      rows.push({
        label: String(r.year),
        // The invisible pedestal that floats the step to the right height.
        base: net >= 0 ? prev : r.value,
        rise: net >= 0 ? net : 0,
        fall: net < 0 ? -net : 0,
        total: 0,
        opening: prev,
        closing: r.value,
        net,
        hires: hires.get(r.year) ?? 0,
        exits: exits.get(r.year) ?? 0,
        isTotal: false,
      });
      prev = r.value;
    }
    if (rows.length > 0) {
      rows.push({
        label: "Current",
        base: 0,
        rise: 0,
        fall: 0,
        total: prev,
        isTotal: true,
      });
    }
    return rows;
  }, [data]);

  /** New hires per month, stacked by employment type. */
  const hiresByMonth = useMemo(
    () =>
      (data?.headcount.hiresByMonth ?? []).map((r) => ({
        month: r.month,
        FTE: r.fte,
        ICS: r.ics,
        total: r.total,
      })),
    [data],
  );

  /**
   * Headcount per department at each period end — the size of each team over
   * time, rather than what arrived during the period.
   *
   * Pivoted from the long form the server returns; a department with nobody in
   * a given period simply has no row, which becomes a 0 here so the stack does
   * not develop holes.
   */
  const headcountByDept = useMemo(() => {
    if (!data) return { rows: [], depts: [] as string[] };
    const src =
      headcountGrain === "year"
        ? (data.headcount.headcountByDeptYear ?? [])
        : (data.headcount.headcountByDeptMonth ?? []);
    // Ranked by headcount in the most recent period, so the six that get a
    // line are the six that matter rather than the six that sorted first
    // alphabetically. Ties fall back to the total across the window.
    const periods = [...new Set(src.map((r) => r.period))];
    const latest = periods[periods.length - 1];
    const weight = new Map<string, [number, number]>();
    for (const r of src) {
      const [last, total] = weight.get(r.department) ?? [0, 0];
      weight.set(r.department, [
        r.period === latest ? r.value : last,
        total + r.value,
      ]);
    }
    const depts = [...weight.keys()].sort((a, b) => {
      const [al, at] = weight.get(a)!;
      const [bl, bt] = weight.get(b)!;
      return bl - al || bt - at || a.localeCompare(b);
    });
    const rows = periods.map((p) => {
      const row: Record<string, string | number> = { period: p };
      depts.forEach((d) => {
        row[d] = src.find((r) => r.period === p && r.department === d)?.value ?? 0;
      });
      return row;
    });
    return { rows, depts };
  }, [data, headcountGrain]);

  /**
   * Onboarding per month, stacked by department.
   *
   * `department` is null for a month with no hires at all — the query emits
   * every month in the window so the gaps stay visible — so those rows must
   * not become a "null" series.
   */
  const onboardingByMonth = useMemo(() => {
    if (!data) return { rows: [], depts: [] as string[] };
    const src = data.headcount.onboardingByDeptMonth ?? [];
    const depts = [
      ...new Set(
        src.filter((r) => r.department && r.value > 0).map((r) => r.department!),
      ),
    ];
    const months = [...new Set(src.map((r) => r.month))];
    const rows = months.map((m) => {
      const row: Record<string, string | number> = { month: m };
      depts.forEach((d) => {
        row[d] =
          src.find((r) => r.month === m && r.department === d)?.value ?? 0;
      });
      return row;
    });
    return { rows, depts };
  }, [data]);

  // Keep the category stacks; the tooltip and table share employee-linked detail.
  const gradeByDept = useMemo(() => {
    if (!data) return { rows: [], levels: [] as string[] };
    const src = data.demographics.gradeByDepartment;
    const levels = [...new Set(src.map((r) => r.level))];
    const depts = [...new Set(src.map((r) => r.department))];
    const rows = depts.map((d) => {
      const row: Record<string, string | number> = { department: d };
      levels.forEach((l) => {
        row[l] = src.find((r) => r.department === d && r.level === l)?.value ?? 0;
      });
      return row;
    });
    return { rows, levels };
  }, [data]);

  const gradeBreakdown = data?.demographics.gradeByDepartment ?? [];
  const highlightedGradeDepartment = gradeBreakdown.some(
    (row) => row.department === selectedGradeDepartment,
  ) ? selectedGradeDepartment : null;
  const gradeDetailRows = gradeBreakdown.flatMap((row) =>
    // Older API responses must never be presented as a known grade assignment.
    row.grades?.length
      ? row.grades.map((grade) => ({
          department: row.department, level: row.level,
          code: grade.code ?? "Unassigned grade", value: grade.value,
        }))
      : [{ department: row.department, level: row.level, code: "Grade details unavailable", value: row.value }],
  );
  const renderGradeBreakdown = () => (
    <div className="overflow-x-auto">
      <table className="w-full text-xs border-collapse" aria-label="Department grade breakdown">
        <thead>
          <tr className="border-b border-card-border text-muted-foreground">
            <th scope="col" className="p-2 text-left">Department</th>
            <th scope="col" className="p-2 text-left">Position category</th>
            <th scope="col" className="p-2 text-left">Grade</th>
            <th scope="col" className="p-2 text-right">Employees</th>
          </tr>
        </thead>
        <tbody>
          {gradeDetailRows.map((row) => (
            <tr key={JSON.stringify([row.department, row.level, row.code])}
              data-highlighted={row.department === highlightedGradeDepartment}
              className={`border-b border-card-border last:border-0 ${row.department === highlightedGradeDepartment ? "bg-primary/10 font-medium" : ""}`}>
              <td className="p-2">
                <button type="button" className="text-left underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 rounded-sm"
                  aria-pressed={row.department === highlightedGradeDepartment}
                  onClick={() => setSelectedGradeDepartment((current) => current === row.department ? null : row.department)}>
                  {row.department}
                </button>
              </td>
              <td className="p-2">{row.level}</td>
              <td className="p-2">{row.code}</td>
              <td className="p-2 text-right tabular-nums">{row.value}</td>
            </tr>
          ))}
          {!gradeDetailRows.length && <tr><td colSpan={4} className="p-4 text-center text-muted-foreground">No employees match the current filters.</td></tr>}
        </tbody>
      </table>
    </div>
  );


  const trainingBudgetTotals = useMemo(() => {
    const rows = data?.training.budget ?? [];
    return {
      spent: rows.reduce((s, r) => s + Number(r.spent || 0), 0),
      budget: rows.reduce((s, r) => s + Number(r.budget || 0), 0),
    };
  }, [data]);

  if (isLoading || !data) {
    return (
      <DashboardShell>
        <p className="text-sm text-muted-foreground">Loading dashboard…</p>
      </DashboardShell>
    );
  }

  const h = data.headline;
  const headcount = h.total;
  const ts = data.training.summary;
  const trainingHours = Number(ts?.total_hours ?? 0);
  const sat = data.satisfaction.latest;
  const selectedEducationData = (data.demographics.byEducationLevel ?? [])
    .find((level) => level.name === selectedEducationLevel);
  const educationEmployees = selectedEducationData?.employees ?? [];
  const educationDetailsUnavailable = selectedEducationData != null &&
    educationEmployees.length !== selectedEducationData.value;

  return (
    <DashboardShell
      className={`hrms-dashboard-print-area${
        pdfPreparing ? " dashboard-print-prep" : ""
      }`}
    >
      <DashboardHeader
        icon={<LayoutDashboard className="w-5 h-5" />}
        title="HR Analytics Dashboard"
        badge={
          <Badge variant="outline" className="text-[10px]">
            Live data
          </Badge>
        }
        status={isFetching ? "Updating…" : undefined}
        right={
          <>
            <span className="text-[11px] font-semibold text-primary bg-primary/10 border border-primary/20 rounded-md px-3 py-1.5 whitespace-nowrap">
              {new Date().toLocaleDateString("en-MY", {
                day: "numeric",
                month: "long",
                year: "numeric",
              })}
            </span>
            <DashboardPdfButton
              kind="hrms-dashboard"
              fileName={`HR Analytics Dashboard ${new Date()
                .toISOString()
                .slice(0, 10)}`}
              onPrepare={setPdfPreparing}
            />
          </>
        }
      />

      {/* ── Filters ── */}
      <FilterBar active={filtersActive} onReset={resetFilters}>
        <FilterSelect
          label="Department"
          value={departmentId}
          onChange={setDepartmentId}
          allLabel="All Departments"
          options={departments.map((d) => ({
            value: String(d.id),
            label: d.name,
          }))}
        />
        <FilterSelect
          label="Employment Type"
          value={employmentType}
          onChange={setEmploymentType}
          allLabel="All Types"
          // No Intern option: internships are excluded from every chart here,
          // so filtering to them would return a page of empty plots — which
          // reads as "no data" rather than "excluded by design".
          options={[
            { value: "FTE", label: "FTE" },
            { value: "ICS", label: "ICS" },
          ]}
        />
        <FilterSelect
          label="Position Grade"
          value={gradeId}
          onChange={setGradeId}
          allLabel="All Grades"
          options={grades.map((g) => ({
            value: String(g.id),
            label: g.code,
          }))}
        />
      </FilterBar>

      {/*
        Named explicitly rather than left to be discovered: a filtered KPI row
        sitting above an unfiltered panel, with nothing saying so, is how a
        dashboard gets quietly misread.
      */}
      {data.filters?.active && data.filters.unfiltered.length > 0 && (
        <p className="text-[11px] text-muted-foreground -mt-2">
          Not affected by the current filter:{" "}
          {data.filters.unfiltered.join(", ")} — a training session is
          scheduled rather than staffed, and recruitment and survey records
          carry a department but no employment type or grade.
        </p>
      )}

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-0">
        <ReportTabsList>
          <ReportTab value="summary" icon={<LayoutDashboard className="w-3.5 h-3.5" />}>
            Main Summary
          </ReportTab>
          <ReportTab value="demographics" icon={<Users className="w-3.5 h-3.5" />}>
            Demographics
          </ReportTab>
          <ReportTab value="hiring" icon={<Briefcase className="w-3.5 h-3.5" />}>
            Hiring Pipeline
          </ReportTab>
          <ReportTab value="satisfaction" icon={<Star className="w-3.5 h-3.5" />}>
            Satisfaction
          </ReportTab>
          <ReportTab value="training" icon={<GraduationCap className="w-3.5 h-3.5" />}>
            Training
          </ReportTab>
        </ReportTabsList>

        {/* ── Summary ─────────────────────────────────────────────────── */}
        <TabsContent value="summary"
          forceMount={pdfPreparing || undefined} className="mt-4 space-y-3">
          <SectionHeader>Main HR Summary</SectionHeader>

          <KpiRow cols={7}>
            <KpiTile
              label="Total Headcount"
              value={h.total}
              sub="Active FTE + ICS"
              accent="teal"
            />
            <KpiTile label="Active FTE" value={h.fte} sub="Full-time employees" accent="teal" />
            <KpiTile label="Active ICS" value={h.ics} sub="Contract staff" accent="blue" />
            {/* The one tile that counts interns. Everything else on this page,
                this row's Total Headcount included, leaves them out. */}
            <KpiTile
              label="Active Interns"
              value={h.intern}
              sub="Not in any other figure"
              accent="amber"
            />
            <KpiTile
              label="Average Age"
              value={h.avg_age ?? "—"}
              sub={h.avg_age ? "Years" : "Needs dates of birth"}
              accent="purple"
            />
            {/* Length of service, join date to exit date — or to today for
                anyone still here, which is the only endpoint an open-ended FTE
                contract has. Past staff are counted: leaving is what a
                completed tenure is, and averaging only the people still here
                would report how long the survivors have stayed. */}
            <KpiTile
              label="Average Employee Tenure"
              value={
                h.avg_tenure_years != null
                  ? `${Number(h.avg_tenure_years).toFixed(1)} yrs`
                  : "—"
              }
              sub={
                h.avg_tenure_years != null
                  ? "Join date to exit, or to today"
                  : "Needs join dates"
              }
              accent="green"
            />
            <KpiTile
              label="Attrition Rate"
              value={h.attrition_rate != null ? `${h.attrition_rate}%` : "—"}
              sub={`${h.attrition_exited ?? h.exited} resignations on record`}
              accent="orange"
            />
          </KpiRow>

          {/* Said once, plainly, rather than left to be inferred from tiles
              that quietly disagree with the Employee Directory's row count. */}
          <p className="text-[11px] text-muted-foreground">
            Interns are excluded from every figure and chart on this dashboard
            except the Active Interns tile — an internship runs to a fixed term
            on an academic calendar, so folding it in moves headcount, tenure,
            hiring and attrition for reasons that have nothing to do with the
            workforce being measured.
          </p>

          <Row className="mt-3">
            <ChartCard
              className={COL_4}
              title="Department Headcount"
              height={CH}
              table={
                <DataTable
                  cols={["Department", "Headcount", "Share"]}
                  rows={(() => {
                    const total = data.demographics.byDepartment.reduce(
                      (t, r) => t + r.value,
                      0,
                    );
                    return data.demographics.byDepartment.map((r) => [
                      r.name,
                      r.value,
                      total > 0 ? `${((r.value / total) * 100).toFixed(1)}%` : "—",
                    ]);
                  })()}
                />
              }
            >
              {data.demographics.byDepartment.length === 0 ? (
                <EmptyPlot>
                  No employees are assigned to a department yet.
                </EmptyPlot>
              ) : (
                <ShareDonut
                  data={data.demographics.byDepartment}
                  colors={palette}
                />
              )}
            </ChartCard>

            {/* Waterfall rather than a line: the question is not "what shape
                was the curve" but "what did each year add or take away", and
                a floating step answers that directly. */}
            <ChartCard
              className={COL_4}
              title="Headcount Growth by Year"
              height={CH}
              table={
                <DataTable
                  cols={["Year", "Opening", "Joined", "Left", "Net", "Closing"]}
                  rows={headcountWaterfall
                    .filter((r) => !r.isTotal)
                    .map((r) => [
                      r.label,
                      r.opening,
                      r.hires,
                      r.exits,
                      `${r.net >= 0 ? "+" : ""}${r.net}`,
                      r.closing,
                    ])}
                />
              }
            >
              {headcountWaterfall.length === 0 ? (
                <EmptyPlot>
                  Headcount by year needs join dates on the employee records.
                </EmptyPlot>
              ) : (
                <ResponsiveContainer>
                  <BarChart
                    barCategoryGap={2}
                    barGap={2}
                    data={headcountWaterfall}
                    margin={{ top: 12, right: 10, left: -20, bottom: 0 }}
                  >
                    <CartesianGrid {...gridStyle} vertical={false} />
                    <XAxis dataKey="label" tick={axisTick} />
                    <YAxis tick={axisTick} allowDecimals={false} />
                    <RTooltip
                      content={<WaterfallTooltip />}
                      cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }}
                    />
                    {/* The pedestal carries no meaning of its own — it exists
                        to lift the visible step to the running total. */}
                    <Bar
                      dataKey="base"
                      stackId="w"
                      fill="transparent"
                      isAnimationActive={false}
                    />
                    <Bar dataKey="rise" stackId="w" fill={palette[0]}>
                      <LabelList
                        dataKey="net"
                        position="top"
                        formatter={(v: number) => (v > 0 ? `+${v}` : "")}
                        style={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }}
                      />
                    </Bar>
                    <Bar dataKey="fall" stackId="w" fill={palette[3]}>
                      <LabelList
                        dataKey="net"
                        position="top"
                        formatter={(v: number) => (v < 0 ? String(v) : "")}
                        style={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }}
                      />
                    </Bar>
                    <Bar dataKey="total" stackId="w" fill={palette[1]}>
                      <LabelList
                        dataKey="total"
                        position="top"
                        formatter={(v: number) => (v > 0 ? String(v) : "")}
                        style={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }}
                      />
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              )}
            </ChartCard>

            {/* Level, not discipline. Grouping the free-text field gave one
                bar per job title; the level is a ladder, so it is drawn in
                ladder order rather than sorted by count. */}
            <ChartCard
              className={COL_4}
              title="Employee Education Level"
              height={CH}
              table={
                <DataTable
                  cols={["Education Level", "Count"]}
                  rows={(data.demographics.byEducationLevel ?? []).map((r) => [
                    r.name,
                    r.value,
                  ])}
                />
              }
            >
              {(data.demographics.byEducationLevel ?? []).length === 0 ? (
                <EmptyPlot>
                  No education level has been recorded yet. It is a field on the
                  employee record — the Field of Study box is a different thing
                  and does not fill this in.
                </EmptyPlot>
              ) : (
              <ResponsiveContainer>
                <BarChart
                  barCategoryGap={2}
                  barGap={2}
                  data={data.demographics.byEducationLevel ?? []}
                  layout="vertical"
                  margin={{ top: 4, right: 26, left: 72, bottom: 0 }}
                >
                  <CartesianGrid {...gridStyle} horizontal={false} />
                  <XAxis type="number" tick={axisTick} allowDecimals={false} />
                  <YAxis
                    type="category"
                    dataKey="name"
                    tick={{ ...axisTick, fontSize: 9 }}
                    width={74}
                  />
                  <RTooltip contentStyle={tooltipStyle} cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }} />
                  <Bar
                    dataKey="value"
                    fill={palette[2]}
                    radius={[0, 4, 4, 0]}
                    onClick={(entry) => {
                      openEducationLevel(entry.name);
                    }}
                  >
                    {(data.demographics.byEducationLevel ?? []).map((level) => (
                      <Cell
                        key={level.name}
                        cursor="pointer"
                        role="button"
                        tabIndex={isFetching ? -1 : 0}
                        aria-label={`Show employees with education level ${level.name}`}
                        onKeyDown={(event) => {
                          if (!isFetching && (event.key === "Enter" || event.key === " ")) {
                            event.preventDefault();
                            openEducationLevel(level.name);
                          }
                        }}
                      />
                    ))}
                    <LabelList
                      dataKey="value"
                      position="right"
                      style={{ fontSize: 9, fill: "hsl(var(--muted-foreground))" }}
                    />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
              )}
            </ChartCard>
          </Row>

          <Row className="mt-3">
            {/* Stacked, not grouped: the month's intake is the bar height and
                the split says what kind of intake it was. Every month in the
                window is plotted, including the empty ones — dropping them
                would close the gaps and make a quiet quarter read as steady
                hiring. */}
            <ChartCard
              className={COL_6}
              title="New Hires by Month"
              height={CH_LG}
              table={
                <DataTable
                  cols={["Month", "FTE", "ICS", "Total"]}
                  rows={hiresByMonth.map((r) => [
                    r.month,
                    r.FTE,
                    r.ICS,
                    r.total,
                  ])}
                />
              }
            >
              <ResponsiveContainer>
                <BarChart
                  barCategoryGap={2}
                  barGap={2}
                  data={hiresByMonth}
                  margin={{ top: 10, right: 6, left: -20, bottom: 0 }}
                >
                  <CartesianGrid {...gridStyle} vertical={false} />
                  <XAxis
                    dataKey="month"
                    tick={{ ...axisTick, fontSize: 9 }}
                    interval={1}
                    angle={-35}
                    textAnchor="end"
                    height={52}
                  />
                  <YAxis tick={axisTick} allowDecimals={false} />
                  <RTooltip contentStyle={tooltipStyle} cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }} />
                  <Legend formatter={legendCaps} wrapperStyle={{ fontSize: 11, paddingTop: 2 }} iconSize={9} iconType="circle" />
                  <Bar dataKey="FTE" stackId="hire" fill={palette[0]} />
                  <Bar dataKey="ICS" stackId="hire" fill={palette[1]} />
                </BarChart>
              </ResponsiveContainer>
            </ChartCard>

            {/* Headcount, not intake: how big each team was at the close of
                each period. The chart on the left is the flow that moves this
                one.

                Lines rather than a stack, because this is a level per team and
                a stack answers a different question. In a stacked bar only the
                bottom series sits on the axis — every band above it is
                displaced by the ones below, so "did Engineering grow?" cannot
                be read off it without doing arithmetic. Separate lines put
                every department on the same baseline and make the trend the
                thing you see. The total is still available in the table view.

                The palette holds six hues and is never cycled, so teams past
                the sixth are named in the table rather than being given a
                colour that already means another department. */}
            <ChartCard
              className={COL_6}
              title="Employee Count per Department"
              height={CH_LG}
              subtitle={
                headcountByDept.depts.length > 6
                  ? `Showing the 6 largest of ${headcountByDept.depts.length} departments — the rest are in the table view.`
                  : "Headcount standing at the close of each period."
              }
              // In the header beside the table toggle, not floating above the
              // plot — where it used to sit it pushed this card's plot down
              // and left it shorter than the one next to it.
              actions={
                <SegmentedControl<"month" | "year">
                  label="Granularity"
                  value={headcountGrain}
                  onChange={(v) => setHeadcountGrain(v)}
                  options={[
                    { value: "month", label: "Month" },
                    { value: "year", label: "Year" },
                  ]}
                />
              }
              table={
                <DataTable
                  cols={[
                    headcountGrain === "year" ? "Year" : "Month",
                    ...headcountByDept.depts,
                    "Total",
                  ]}
                  rows={headcountByDept.rows.map((r) => [
                    r.period as string,
                    ...headcountByDept.depts.map((d) => r[d] as number),
                    headcountByDept.depts.reduce(
                      (t, d) => t + ((r[d] as number) ?? 0),
                      0,
                    ),
                  ])}
                />
              }
            >
              {headcountByDept.depts.length === 0 ? (
                <EmptyPlot>
                  Headcount by department needs join dates on the employee
                  records.
                </EmptyPlot>
              ) : (
                <ResponsiveContainer>
                  <LineChart
                    data={headcountByDept.rows}
                    margin={{ top: 10, right: 10, left: -20, bottom: 0 }}
                  >
                    <CartesianGrid {...gridStyle} vertical={false} />
                    <XAxis
                      dataKey="period"
                      tick={{ ...axisTick, fontSize: 9 }}
                      interval={headcountGrain === "year" ? 0 : 1}
                      angle={headcountGrain === "year" ? 0 : -35}
                      textAnchor={headcountGrain === "year" ? "middle" : "end"}
                      height={headcountGrain === "year" ? 24 : 52}
                    />
                    <YAxis tick={axisTick} allowDecimals={false} />
                    <RTooltip contentStyle={tooltipStyle} />
                    <Legend formatter={legendCaps} wrapperStyle={{ fontSize: 10, paddingTop: 2 }} iconSize={8} iconType="circle" />
                    {headcountByDept.depts.slice(0, 6).map((d, i) => (
                      <Line
                        key={d}
                        type="monotone"
                        dataKey={d}
                        stroke={palette[i % palette.length]}
                        strokeWidth={2}
                        // No dot per point at monthly granularity: 24 markers
                        // per line across six lines is noise, and the shape is
                        // what the chart is for. The active dot still marks
                        // whatever the tooltip is reading.
                        dot={headcountGrain === "year" ? { r: 3 } : false}
                        activeDot={{ r: 4 }}
                      />
                    ))}
                  </LineChart>
                </ResponsiveContainer>
              )}
            </ChartCard>
          </Row>
        </TabsContent>

        {/* ── Demographics ────────────────────────────────────────────── */}
        <TabsContent value="demographics"
          forceMount={pdfPreparing || undefined} className="mt-4 space-y-3">
          <SectionHeader>Workforce Demographics</SectionHeader>

          <Row>
            <ChartCard
              className={COL_4}
              title="Gender Distribution"
              height={CH}
              table={
                <DataTable
                  cols={["Gender", "Count", "Share"]}
                  rows={(() => {
                    const total = data.demographics.byGender.reduce(
                      (t, r) => t + r.value,
                      0,
                    );
                    return data.demographics.byGender.map((r) => [
                      r.name,
                      r.value,
                      total > 0 ? `${((r.value / total) * 100).toFixed(1)}%` : "—",
                    ]);
                  })()}
                />
              }
            >
              {data.demographics.byGender.length === 0 ? (
                <EmptyPlot>No gender has been recorded yet.</EmptyPlot>
              ) : (
                <ShareDonut
                  data={data.demographics.byGender}
                  colors={palette}
                  showGenderShares
                />
              )}
            </ChartCard>

            <ChartCard
              className={COL_4}
              title="Age Distribution by Type"
              height={CH}
              table={
                <DataTable
                  cols={["Band", "FTE", "ICS"]}
                  rows={ageByType.map((r) => [
                    r.band as string,
                    r.FTE as number,
                    r.ICS as number,
                  ])}
                />
              }
            >
              {data.demographics.byAgeBand.length === 0 ? (
                <EmptyPlot>
                  No dates of birth recorded yet — this chart fills in as they're
                  entered in the Employee Directory.
                </EmptyPlot>
              ) : (
                <ResponsiveContainer>
                  <BarChart barCategoryGap={2} barGap={2} data={ageByType} margin={{ top: 10, right: 6, left: -20, bottom: 0 }}>
                    <CartesianGrid {...gridStyle} vertical={false} />
                    <XAxis dataKey="band" tick={axisTick} />
                    <YAxis tick={axisTick} allowDecimals={false} />
                    <RTooltip contentStyle={tooltipStyle} cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }} />
                    <Legend formatter={legendCaps} wrapperStyle={{ fontSize: 11, paddingTop: 2 }} iconSize={9} iconType="circle" />
                    <Bar dataKey="FTE" fill={palette[0]} radius={[4, 4, 0, 0]} />
                    <Bar dataKey="ICS" fill={palette[1]} radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </ChartCard>

            <ChartCard
              className={COL_4}
              title="Position Grade Distribution"
              height={CH}
              table={
                <DataTable
                  cols={["Grade", "Count"]}
                  rows={data.demographics.byGrade.map((r) => [r.name, r.value])}
                />
              }
            >
              <CategoryBar data={data.demographics.byGrade} color={palette[6]} />
            </ChartCard>
          </Row>

          <Row className="mt-3">
            <ChartCard
              className={`${COL_6} self-start`}
              title="Employee Locality by State"
              height={CH_LG}
              table={
                <DataTable
                  cols={["State", "Count"]}
                  rows={data.demographics.byLocation.map((r) => [r.name, r.value])}
                />
              }
            >
              <CategoryBar data={data.demographics.byLocation} color={palette[1]} />
            </ChartCard>

            <ChartCard
              className={COL_6}
              title="Grade Level by Department"
              height={CH_LG}
              table={renderGradeBreakdown()}
              footer={
                <section className="mt-4 border-t border-card-border pt-3" aria-label="Grade details by department">
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <h3 className="text-xs font-semibold">Grade breakdown by department</h3>
                    {highlightedGradeDepartment && <button type="button" className="text-xs underline" onClick={() => setSelectedGradeDepartment(null)}>Clear highlight</button>}
                  </div>
                  <p className="text-xs text-muted-foreground mb-2" aria-live="polite">
                    {highlightedGradeDepartment ? `Highlighted: ${highlightedGradeDepartment}.` : "Click a department’s bar or name to highlight its grades."}
                  </p>
                  {renderGradeBreakdown()}
                </section>
              }
            >
              <ResponsiveContainer>
                <BarChart barCategoryGap={2} barGap={2} data={gradeByDept.rows} margin={{ top: 10, right: 6, left: -20, bottom: 0 }}>
                  <CartesianGrid {...gridStyle} vertical={false} />
                  <XAxis dataKey="department" tick={axisTick} interval={0} angle={-18} textAnchor="end" height={52} />
                  <YAxis tick={axisTick} allowDecimals={false} />
                  <RTooltip
                    contentStyle={tooltipStyle}
                    cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }}
                    formatter={(value: number, level: string, item) => {
                      const detail = data.demographics.gradeByDepartment.find(
                        (d) => d.department === item.payload.department && d.level === level,
                      );
                      const codes = detail?.grades?.map((g) => g.code ?? "Unassigned grade");
                      return [
                        <span className="inline-flex flex-col align-top">
                          <span>{value} employees</span>
                          {detail?.grades?.map((g) => (
                            <span key={g.code ?? "unassigned"}>
                              {g.code ?? "Unassigned grade"}: {g.value}
                            </span>
                          ))}
                        </span>,
                        codes?.length ? `${level} (${codes.join(", ")})` : level,
                      ];
                    }}
                  />
                  <Legend formatter={legendCaps} wrapperStyle={{ fontSize: 10, paddingTop: 2 }} iconSize={8} iconType="circle" />
                  {gradeByDept.levels.map((l, i) => (
                    <Bar
                      key={l}
                      dataKey={l}
                      stackId="grade"
                      fill={palette[i % palette.length]}
                      cursor="pointer"
                      onClick={(entry) => setSelectedGradeDepartment((current) => current === entry.department ? null : entry.department)}
                    />
                  ))}
                </BarChart>
              </ResponsiveContainer>
            </ChartCard>
          </Row>
        </TabsContent>

        {/* ── Hiring ──────────────────────────────────────────────────── */}
        <TabsContent value="hiring"
          forceMount={pdfPreparing || undefined} className="mt-4 space-y-3">
          <SectionHeader>Hiring Pipeline</SectionHeader>

          {/* KPI cards, not chips. As inline chips these were sized to their
              own text, so five status counts occupied about a third of the
              width and read as buttons rather than as figures — the same data
              at the same weight as the Main Summary KPIs makes the two tabs
              scan alike. The row is `cols` wide so it fills the dashboard. */}
          <KpiRow cols={7}>
            <KpiTile
              label="Total Requests"
              value={data.hiring.byStatus.reduce((s, r) => s + r.value, 0)}
              sub="All requisitions on record"
              accent="teal"
            />
            {data.hiring.byStatus.map((s, i) => (
              <KpiTile
                key={s.name}
                label={statusLabel(s.name)}
                value={s.value}
                sub={`${statusLabel(s.name)} requisitions`}
                accent={ACCENT_CYCLE[(i + 1) % ACCENT_CYCLE.length]}
              />
            ))}
            <KpiTile
              label="Overdue"
              value={(data.hiring.openRequisitions ?? []).filter((r) => r.delayed).length}
              sub="Included in Open requests"
              accent="red"
            />
          </KpiRow>

          <Row>
            <ChartCard
              className={COL_6}
              title="Recruitment Status Overview"
              height={CH_LG}
              table={
                <DataTable
                  cols={["Status", "Requests"]}
                  rows={data.hiring.byStatus.map((r) => [
                    statusLabel(r.name),
                    r.value,
                  ])}
                />
              }
            >
              {data.hiring.byStatus.length === 0 ? (
                <EmptyPlot>
                  No recruitment requests raised yet — this fills in from the
                  Recruitment page.
                </EmptyPlot>
              ) : (
                <ResponsiveContainer>
                  <BarChart
                    barCategoryGap={2}
                    barGap={2}
                    data={data.hiring.byStatus.map((r) => ({
                      ...r,
                      name: statusLabel(r.name),
                    }))}
                    margin={{ top: 10, right: 6, left: -20, bottom: 0 }}
                  >
                    <CartesianGrid {...gridStyle} vertical={false} />
                    <XAxis dataKey="name" tick={axisTick} />
                    <YAxis tick={axisTick} allowDecimals={false} />
                    <RTooltip contentStyle={tooltipStyle} cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }} />
                    <Bar dataKey="value" radius={[4, 4, 0, 0]}>
                      {data.hiring.byStatus.map((_, i) => (
                        <Cell key={i} fill={palette[i % palette.length]} />
                      ))}
                      <LabelList
                        dataKey="value"
                        position="top"
                        style={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }}
                      />
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              )}
            </ChartCard>

            <ChartCard
              className={COL_6}
              title="Requests by Department"
              height={CH_LG}
              table={
                <DataTable
                  cols={["Department", "Requests"]}
                  rows={data.hiring.byDepartment.map((r) => [r.name, r.value])}
                />
              }
            >
              <CategoryBar data={data.hiring.byDepartment} color={palette[2]} />
            </ChartCard>
          </Row>

          <Row>
            <ChartCard
              className={`${COL_12} min-w-0`}
              title="Employees by Current Work Location"
              subtitle="Active FTE/ICS employees plus Open requisition heads. Open positions follow the department filter only."
              height={CH_LG}
              table={
                <DataTable
                  cols={["Work Location", "Current Employees", "Open Positions"]}
                  rows={workLocationRows.map((row) => [row.name, row.currentEmployees, row.openPositions])}
                  empty="No current employees or open positions match the current filters."
                />
              }
            >
              {workLocationRows.length === 0 ? (
                <EmptyPlot>No current employees or open positions match the current filters.</EmptyPlot>
              ) : (
                <div className="h-full overflow-x-auto">
                  <div className="h-full" style={{ minWidth: Math.max(320, workLocationRows.length * 110) }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={workLocationRows}
                        accessibilityLayer
                        margin={{ top: 24, right: 20, left: 16, bottom: 4 }}
                      >
                        <CartesianGrid {...gridStyle} vertical={false} />
                        <XAxis
                          dataKey="name" tick={axisTick} interval={0}
                          angle={-18} textAnchor="end" height={68}
                          label={{ value: "Work Location", position: "insideBottom", offset: 0, ...axisTick }}
                        />
                        <YAxis
                          tick={axisTick} allowDecimals={false} width={52}
                          label={{ value: "Count", angle: -90, position: "insideLeft", ...axisTick }}
                        />
                        <RTooltip
                          contentStyle={tooltipStyle}
                          cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }}
                          formatter={(value: number, name: string) => [value, name]}
                        />
                        <Legend formatter={legendCaps} wrapperStyle={{ fontSize: 10 }} iconSize={8} iconType="circle" />
                        <Bar dataKey="currentEmployees" name="Current Employees" stackId="work-location" fill={palette[0]} maxBarSize={64}>
                          <LabelList dataKey="currentEmployees" position="center" formatter={(value: number) => value || ""} style={{ fontSize: 10, fill: "hsl(var(--foreground))" }} />
                        </Bar>
                        <Bar dataKey="openPositions" name="Open Positions" stackId="work-location" fill={palette[2]} radius={[4, 4, 0, 0]} maxBarSize={64}>
                          <LabelList dataKey="openPositions" position="center" formatter={(value: number) => value || ""} style={{ fontSize: 10, fill: "hsl(var(--foreground))" }} />
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              )}
            </ChartCard>
          </Row>

          {/* Successful hires per year — the pipeline's own outcome over time,
              where the two charts above are a snapshot of where requisitions
              stand today. Full width and on its own row: a trend line reads by
              its shape, and half a row of years compresses the x-axis to the
              point where the shape is the chart's least legible feature. */}
          <Row>
            <ChartCard
              className={COL_12}
              title="Successful Hires per Year"
              subtitle="Completed recruitment requests, counted in hires."
              height={CH_LG}
              table={
                <DataTable
                  cols={["Year", "Hires", "Requisitions Completed"]}
                  rows={completedByYear.map((r) => [
                    r.year,
                    r.hires,
                    r.requests,
                  ])}
                />
              }
            >
              {completedByYear.length === 0 ? (
                <EmptyPlot>
                  No requisition has been completed yet — this fills in as
                  requests are closed on the Recruitment page.
                </EmptyPlot>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={completedByYear}
                    accessibilityLayer
                    margin={{ top: 28, right: 20, left: 4, bottom: 8 }}
                  >
                    <CartesianGrid {...gridStyle} vertical={false} />
                    {/* Keep year labels readable on narrow screens while
                        retaining every point in the plotted series. */}
                    <XAxis
                      dataKey="year"
                      tick={{ ...axisTick, fontSize: 12 }}
                      tickLine={false}
                      axisLine={{ stroke: "hsl(var(--foreground) / 0.18)" }}
                      tickMargin={10}
                      interval="preserveStartEnd"
                      minTickGap={24}
                      padding={{ left: 12, right: 12 }}
                      height={44}
                      label={{
                        value: "Year",
                        position: "insideBottom",
                        offset: -2,
                        ...axisTick,
                        fontSize: 12,
                      }}
                    />
                    <YAxis
                      tick={{ ...axisTick, fontSize: 12 }}
                      allowDecimals={false}
                      domain={[0, "auto"]}
                      tickLine={false}
                      axisLine={false}
                      tickMargin={10}
                      width={60}
                      label={{
                        value: "Hires",
                        angle: -90,
                        position: "insideLeft",
                        ...axisTick,
                        fontSize: 12,
                      }}
                    />
                    <RTooltip
                      contentStyle={{ ...tooltipStyle, fontSize: 12, padding: "10px 14px" }}
                      labelStyle={{ fontWeight: 600, marginBottom: 4 }}
                      labelFormatter={(year) => `Year ${year}`}
                      cursor={{
                        stroke: "hsl(var(--foreground) / 0.18)",
                        strokeDasharray: gridStyle.strokeDasharray,
                      }}
                      formatter={(value: number) => [value, "Hires"]}
                    />
                    <Line
                      type="monotone"
                      dataKey="hires"
                      name="Hires"
                      stroke={palette[0]}
                      strokeWidth={2}
                      strokeLinecap="round"
                      dot={{
                        r: 4,
                        fill: palette[0],
                        stroke: "hsl(var(--card))",
                        strokeWidth: 2,
                      }}
                      activeDot={{
                        r: 6,
                        fill: palette[0],
                        stroke: "hsl(var(--card))",
                        strokeWidth: 2,
                      }}
                    >
                      {/* Dense histories keep every point, with values in
                          the tooltip and table instead of crowded labels. */}
                      {completedByYear.length <= 12 && (
                        <LabelList
                          dataKey="hires"
                          position="top"
                          offset={10}
                          style={{
                            fontSize: 12,
                            fontWeight: 600,
                            fill: "hsl(var(--foreground))",
                          }}
                        />
                      )}
                    </Line>
                  </LineChart>
                </ResponsiveContainer>
              )}
            </ChartCard>
          </Row>

          {/* The chart counts only what can be placed on a year: a completed
              requisition with neither a close nor a requested date has no year
              to sit in, and would make the line disagree with the Completed
              KPI above with no explanation. */}
          {(data.hiring.completedUndated ?? 0) > 0 && (
            <p className="text-[10px] text-muted-foreground">
              {data.hiring.completedUndated} completed{" "}
              {data.hiring.completedUndated === 1
                ? "requisition carries"
                : "requisitions carry"}{" "}
              no close or requested date, so {data.hiring.completedUndated === 1 ? "it is" : "they are"}{" "}
              not on this chart. Setting a close date on the Recruitment page
              brings {data.hiring.completedUndated === 1 ? "it" : "them"} in.
            </p>
          )}

          {/* The charts above count requisitions; a count is not actionable
              until you know which ones. Everything not completed is listed
              here with RET before standard references, ordered numerically
              including suffixes regardless of status. */}
          {/* Adaptive: a compact card when there is nothing outstanding, a
              full data card when there is. An empty state has no reason to
              occupy the height its populated form would. */}
          {(data.hiring.openRequisitions ?? []).length === 0 ? (
            <EmptyCard
              className="mt-3"
              icon={<CheckCircle2 className="w-5 h-5" />}
              title="All requisitions completed"
            >
              Every requisition on record has been filled and closed.
            </EmptyCard>
          ) : (
            <ReportCard title="Requisitions Not Completed" className="mt-3">
              <div className="overflow-x-auto">
                <DataTable
                  cols={[
                    "RRF No",
                    "Company",
                    "Position",
                    "Work Location",
                    "Department",
                    "Grade",
                    "Heads",
                    "Requested By",
                    "Requested",
                    "Deadline",
                    "Days Open",
                    "Status",
                    "Overdue",
                  ]}
                  rows={(data.hiring.openRequisitions ?? []).map((r) => [
                    r.rrf_no,
                    r.company ?? "—",
                    r.position,
                    r.work_location?.trim() || "Not Specified",
                    r.department,
                    // The linked grade code, falling back to the legacy band
                    // for requests raised before grades reached this form.
                    r.grade ?? r.level ?? "—",
                    r.headcount,
                    r.requested_by ?? "—",
                    r.requested_date ?? "—",
                    r.deadline ?? "—",
                    // Days open for anything still moving; days it took to
                    // stop for anything that already has.
                    r.age_days != null ? `${r.age_days}d` : "—",
                    statusLabel(r.status),
                    r.delayed
                      ? `Overdue ${r.days_late != null ? `${r.days_late}d` : ""}`.trim()
                      : "—",
                  ])}
                />
              </div>
            </ReportCard>
          )}
        </TabsContent>

        {/* ── Satisfaction ────────────────────────────────────────────── */}
        <TabsContent value="satisfaction"
          forceMount={pdfPreparing || undefined} className="mt-4 space-y-3">
          <SectionHeader
            right={
              sat && (
                <span className="text-[11px] text-muted-foreground normal-case">
                  Latest round: {sat.period}
                </span>
              )
            }
          >
            Employee Satisfaction
          </SectionHeader>

          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
            <StatTile
              icon={<TrendingUp className="w-5 h-5" />}
              label="ENP Score"
              value={sat?.nps ?? "—"}
              sub="Net Promoter"
              accent="teal"
            />
            <StatTile
              icon={<ClipboardList className="w-5 h-5" />}
              label="ESI Score"
              value={sat?.esi?.toFixed(1) ?? "—"}
              sub="Satisfaction Index"
              accent="blue"
            />
            <StatTile
              icon={<Users className="w-5 h-5" />}
              label="Respondents"
              value={sat?.responses ?? "—"}
              sub="Total responses"
              accent="purple"
            />
            <StatTile
              icon={<Send className="w-5 h-5" />}
              label="Response Rate"
              value={
                sat && headcount > 0
                  ? `${Math.round((sat.responses / headcount) * 100)}%`
                  : "—"
              }
              sub="Of active workforce"
              accent="amber"
            />
            <StatTile
              icon={<Smile className="w-5 h-5" />}
              label="Promoters"
              value={sat?.promoters ?? "—"}
              sub="Scored 9–10"
              accent="green"
            />
            <StatTile
              icon={<Frown className="w-5 h-5" />}
              label="Detractors"
              value={sat?.detractors ?? "—"}
              sub="Scored 0–6"
              accent="orange"
            />
          </div>

          {sat && !sat.computed && (
            <p className="text-[10px] text-muted-foreground mt-2">
              The latest round carries a company-wide score only — individual
              responses were not captured for it, so the promoter and detractor
              split is unavailable.
            </p>
          )}

          <Row className="mt-3">
            <ChartCard
              className={COL_6}
              title="ENP by Department"
              height={CH}
              table={
                <DataTable
                  cols={["Department", "Responses", "ENP"]}
                  rows={data.satisfaction.byDepartment.map((r) => [
                    r.department ?? "—",
                    r.responses,
                    r.reportable ? (r.nps ?? "—") : "withheld",
                  ])}
                />
              }
            >
              {data.satisfaction.byDepartment.length === 0 ? (
                <EmptyPlot>
                  No individual responses recorded yet. Historical rounds carry a
                  company-wide score only, so there is nothing to split by
                  department.
                </EmptyPlot>
              ) : (
                <ResponsiveContainer>
                  <BarChart
                    barCategoryGap={2}
                    barGap={2}
                    data={data.satisfaction.byDepartment.filter((r) => r.reportable)}
                    margin={{ top: 10, right: 6, left: -20, bottom: 0 }}
                  >
                    <CartesianGrid {...gridStyle} vertical={false} />
                    <XAxis dataKey="department" tick={axisTick} interval={0} angle={-18} textAnchor="end" height={52} />
                    <YAxis tick={axisTick} />
                    <RTooltip contentStyle={tooltipStyle} cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }} />
                    <Bar dataKey="nps" name="ENP" fill={palette[0]} radius={[4, 4, 0, 0]}>
                      <LabelList dataKey="nps" position="top" style={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} />
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              )}
            </ChartCard>

            <ChartCard
              className={COL_6}
              title="ESI by Department"
              height={CH}
              table={
                <DataTable
                  cols={["Department", "Responses", "ESI"]}
                  rows={data.satisfaction.byDepartment.map((r) => [
                    r.department ?? "—",
                    r.responses,
                    r.reportable ? (r.esi?.toFixed(1) ?? "—") : "withheld",
                  ])}
                />
              }
            >
              {data.satisfaction.byDepartment.length === 0 ? (
                <EmptyPlot>
                  Fills in once individual responses are recorded for a round.
                </EmptyPlot>
              ) : (
                <ResponsiveContainer>
                  <BarChart
                    barCategoryGap={2}
                    barGap={2}
                    data={data.satisfaction.byDepartment.filter((r) => r.reportable)}
                    margin={{ top: 10, right: 6, left: -20, bottom: 0 }}
                  >
                    <CartesianGrid {...gridStyle} vertical={false} />
                    <XAxis dataKey="department" tick={axisTick} interval={0} angle={-18} textAnchor="end" height={52} />
                    <YAxis domain={[0, 5]} tick={axisTick} />
                    <RTooltip contentStyle={tooltipStyle} cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }} />
                    <Bar dataKey="esi" name="ESI" fill={palette[1]} radius={[4, 4, 0, 0]}>
                      <LabelList dataKey="esi" position="top" style={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} />
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              )}
            </ChartCard>
          </Row>

          <div className="mt-3">
            <ChartCard
              title="ENP and ESI Trend Over Time"
              height={CH_LG}
              table={
                <DataTable
                  cols={["Period", "ENP", "ESI", "Source"]}
                  rows={data.satisfaction.trend.map((r) => [
                    r.period,
                    r.nps ?? "—",
                    r.esi ?? "—",
                    r.source,
                  ])}
                />
              }
            >
              <ResponsiveContainer>
                <LineChart data={satTrend} margin={{ top: 10, right: 12, left: -20, bottom: 0 }}>
                  <CartesianGrid {...gridStyle} vertical={false} />
                  <XAxis dataKey="period" tick={axisTick} />
                  <YAxis domain={[50, 100]} tick={axisTick} />
                  <RTooltip contentStyle={tooltipStyle} />
                  <Legend formatter={legendCaps} wrapperStyle={{ fontSize: 11, paddingTop: 2 }} iconSize={9} iconType="circle" />
                  <Line
                    type="monotone"
                    dataKey="ENP"
                    stroke={palette[0]}
                    strokeWidth={2}
                    dot={{ r: 4 }}
                    connectNulls
                  />
                  <Line
                    type="monotone"
                    dataKey="ESI ×20"
                    stroke={palette[1]}
                    strokeWidth={2}
                    dot={{ r: 4 }}
                    connectNulls
                  />
                </LineChart>
              </ResponsiveContainer>
            </ChartCard>
          </div>

          {data.satisfaction.byDepartment.some((r) => !r.reportable) && (
            <p className="text-[10px] text-muted-foreground mt-2">
              Departments with fewer than 4 responses are omitted from these two
              charts and shown as "withheld" in the table — a team score from two
              or three answers identifies the individuals who gave it.
            </p>
          )}

          <p className="text-[10px] text-muted-foreground mt-2">
            ESI is 1–5, scaled ×20 to share the ENP axis. Rows marked "recorded"
            are historical aggregates carried over from the previous system;
            individual responses were not captured for those rounds.
          </p>
        </TabsContent>

        {/* ── Training ────────────────────────────────────────────────── */}
        <TabsContent value="training"
          forceMount={pdfPreparing || undefined} className="mt-4 space-y-3">
          <SectionHeader>Training Management</SectionHeader>

          <KpiRow>
            <KpiTile
              label="Sessions This Year"
              value={ts?.sessions_this_year ?? 0}
              sub="Completed trainings"
              accent="teal"
            />
            <KpiTile
              label="Total Hours Delivered"
              value={Math.round(trainingHours)}
              sub="Across all programmes"
              accent="blue"
            />
            <KpiTile
              label="Budget Used"
              value={MYRk(trainingBudgetTotals.spent)}
              sub={
                trainingBudgetTotals.budget > 0
                  ? `of ${MYRk(trainingBudgetTotals.budget)} budgeted`
                  : "no budget set"
              }
              accent="amber"
            />
            <KpiTile
              label="Employees Trained"
              value={ts?.employees_trained ?? 0}
              sub="Unique participants"
              accent="green"
            />
            <KpiTile
              label="Avg Hours / Employee"
              value={
                ts?.employees_trained
                  ? (trainingHours / ts.employees_trained).toFixed(1)
                  : "—"
              }
              sub="Of those trained"
              accent="purple"
            />
            <KpiTile
              label="Completion Rate"
              value={
                ts?.assigned_records
                  ? `${Math.round((ts.completed_records / ts.assigned_records) * 100)}%`
                  : "—"
              }
              sub="Assigned courses done"
              accent="orange"
            />
          </KpiRow>

          <Row className="mt-3">
            <ChartCard
              className={COL_6}
              title="Budget Utilisation by Category"
              height={160}
              table={
                <DataTable
                  cols={["Category", "Budget", "Spent"]}
                  rows={data.training.budget.map((r) => [
                    r.name,
                    MYR(Number(r.budget)),
                    MYR(Number(r.spent)),
                  ])}
                />
              }
              // The compact budget summary the brief asks for, above the
              // chart; the plot flexes into what is left, so this card still
              // matches the height of the one beside it.
              aside={
                data.training.budget.length > 0 && (
                  <div className="mb-2.5">
                    {data.training.budget.map((b, i) => (
                      <ProgressRow
                        key={b.name}
                        label={b.name}
                        value={Number(b.spent)}
                        limit={Number(b.budget)}
                        format={MYR}
                        accent={ACCENT_CYCLE[i % ACCENT_CYCLE.length]}
                      />
                    ))}
                  </div>
                )
              }
            >
              {data.training.budget.length === 0 ? (
                <EmptyPlot>
                  No training sessions recorded yet — this fills in once sessions
                  with a budget or cost are created on the Training page.
                </EmptyPlot>
              ) : (
                <ResponsiveContainer>
                  <BarChart
                    barCategoryGap={2}
                    barGap={2}
                    data={data.training.budget.map((r) => ({
                      name: r.name,
                      Budget: Number(r.budget),
                      Spent: Number(r.spent),
                    }))}
                    margin={{ top: 10, right: 6, left: -8, bottom: 0 }}
                  >
                    <CartesianGrid {...gridStyle} vertical={false} />
                    <XAxis dataKey="name" tick={axisTick} />
                    <YAxis tick={axisTick} tickFormatter={(v) => `${v / 1000}k`} />
                    <RTooltip contentStyle={tooltipStyle} formatter={(v: number) => MYR(v)} cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }} />
                    <Legend formatter={legendCaps} wrapperStyle={{ fontSize: 11, paddingTop: 2 }} iconSize={9} iconType="circle" />
                    <Bar dataKey="Budget" fill={palette[2]} radius={[4, 4, 0, 0]} />
                    <Bar dataKey="Spent" fill={palette[0]} radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </ChartCard>

            <ChartCard
              className={COL_6}
              title="Target vs Actual Hours by Department"
              height={CH_LG}
              table={
                <DataTable
                  cols={["Department", "Target/head", "Target", "Actual"]}
                  rows={data.training.targets.map((r) => [
                    r.name,
                    r.target_per_head,
                    r.target_hours,
                    r.actual_hours,
                  ])}
                />
              }
            >
              <ResponsiveContainer>
                <BarChart barCategoryGap={2} barGap={2} data={data.training.targets} margin={{ top: 10, right: 6, left: -20, bottom: 0 }}>
                  <CartesianGrid {...gridStyle} vertical={false} />
                  <XAxis dataKey="name" tick={axisTick} interval={0} angle={-18} textAnchor="end" height={52} />
                  <YAxis tick={axisTick} allowDecimals={false} />
                  <RTooltip contentStyle={tooltipStyle} cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }} />
                  <Legend formatter={legendCaps} wrapperStyle={{ fontSize: 11, paddingTop: 2 }} iconSize={9} iconType="circle" />
                  <Bar dataKey="target_hours" name="Target" fill={palette[2]} radius={[4, 4, 0, 0]} />
                  <Bar dataKey="actual_hours" name="Actual" fill={palette[0]} radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </ChartCard>
          </Row>

          <Row className="mt-3">
            <ChartCard
              className={COL_6}
              title="Training Hours by Department"
              height={CH}
              table={
                <DataTable
                  cols={["Department", "Hours", "Completed", "Planned"]}
                  rows={data.training.byDepartment.map((r) => [
                    r.name,
                    r.actual_hours,
                    r.completed,
                    r.planned,
                  ])}
                />
              }
            >
              <CategoryBar
                data={data.training.byDepartment.map((r) => ({
                  name: r.name,
                  value: r.actual_hours,
                }))}
                color={palette[0]}
              />
            </ChartCard>

            <ChartCard
              className={COL_6}
              title="Completed Training by Category"
              height={CH}
              table={
                <DataTable
                  cols={["Category", "Completed", "Hours"]}
                  rows={data.training.byCategory.map((r) => [
                    r.name,
                    r.completed,
                    r.hours,
                  ])}
                />
              }
            >
              <ResponsiveContainer>
                <BarChart
                  barCategoryGap={2}
                  barGap={2}
                  data={data.training.byCategory}
                  margin={{ top: 10, right: 6, left: -20, bottom: 0 }}
                >
                  <CartesianGrid {...gridStyle} vertical={false} />
                  <XAxis dataKey="name" tick={axisTick} />
                  <YAxis tick={axisTick} allowDecimals={false} />
                  <RTooltip contentStyle={tooltipStyle} cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }} />
                  <Legend formatter={legendCaps} wrapperStyle={{ fontSize: 11, paddingTop: 2 }} iconSize={9} iconType="circle" />
                  <Bar dataKey="completed" name="Completed" fill={palette[0]} radius={[4, 4, 0, 0]} />
                  <Bar dataKey="hours" name="Hours" fill={palette[2]} radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </ChartCard>
          </Row>

          {/* 4/8, not 6/6: the sessions table has five columns of real data
              and the planned list is usually empty or near-empty, so the width
              goes where the information is. */}
          <Row className="mt-3 items-start">
            {data.training.plannedSessions.length === 0 ? (
              <EmptyCard
                className={COL_4}
                icon={<CalendarClock className="w-5 h-5" />}
                title="No training planned"
              >
                No upcoming sessions have been scheduled.
              </EmptyCard>
            ) : (
              <ReportCard
                className={COL_4}
                title="Planned Training"
                bodyClassName="overflow-y-auto max-h-[290px] -mx-4 px-4"
              >
                <DataTable
                  cols={["Programme", "Date", "Trainer", "Budget"]}
                  rows={data.training.plannedSessions.map((r) => [
                    r.title,
                    r.session_date ?? "—",
                    r.trainer ?? "—",
                    r.budget ? MYR(Number(r.budget)) : "—",
                  ])}
                />
              </ReportCard>
            )}

            {data.training.recentSessions.length === 0 ? (
              <EmptyCard
                className={COL_8}
                icon={<GraduationCap className="w-5 h-5" />}
                title="No completed sessions yet"
              >
                Sessions appear here once they are marked completed on the
                Training page.
              </EmptyCard>
            ) : (
              <ReportCard
                className={COL_8}
                title="Recent Training Sessions"
                bodyClassName="overflow-x-auto overflow-y-auto max-h-[290px] -mx-4 px-4"
              >
                <DataTable
                  cols={["Programme", "Date", "Category", "Participants", "Cost"]}
                  rows={data.training.recentSessions.map((r) => [
                    r.title,
                    r.session_date ?? "—",
                    r.category ?? "—",
                    r.attendees,
                    r.cost ? MYR(Number(r.cost)) : "—",
                  ])}
                />
              </ReportCard>
            )}
          </Row>
        </TabsContent>
      </Tabs>
      <Dialog
        open={selectedEducationLevel != null}
        onOpenChange={(open) => {
          if (!open) setSelectedEducationLevel(null);
        }}
      >
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{selectedEducationLevel} — Employees</DialogTitle>
            <DialogDescription>
              Active employees matching the dashboard filters. Interns are excluded.
            </DialogDescription>
          </DialogHeader>
          {isFetching ? (
            <p className="text-sm text-muted-foreground">Loading employee details…</p>
          ) : educationDetailsUnavailable ? (
            <p role="alert" className="text-sm text-destructive">
              Employee details could not be loaded for this chart. Refresh the dashboard to try again.
            </p>
          ) : (
            <div className="max-h-[60vh] overflow-y-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Employee Name</TableHead>
                    <TableHead>Field of Study</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {educationEmployees.map((employee) => (
                    <TableRow key={employee.id}>
                      <TableCell>{employee.fullName}</TableCell>
                      <TableCell>{employee.education?.trim() || "—"}</TableCell>
                    </TableRow>
                  ))}
                  {educationEmployees.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={2} className="text-center text-muted-foreground">
                        No employees match this education level and the current filters.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </DashboardShell>
  );
}
