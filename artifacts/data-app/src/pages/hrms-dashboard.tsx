import { departmentDonutLabels } from "@/lib/department-donut-labels";
import type { WorkforceYearReport } from "../../../api-server/src/lib/workforceReporting";
import { AnnualTrainingDashboard } from "@/components/annual-training-dashboard";
import { SatisfactionSections } from "@/components/satisfaction-sections";
import { SatisfactionDashboard } from "@/components/satisfaction-dashboard";
import { useSurveyRound } from "@/hooks/use-survey-round";
import {
  getRoundSections,
  RECRUITMENT_STATUS_LABEL,
  type RecruitmentStatus,
} from "@/lib/hrms-api";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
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
  reporting?: WorkforceYearReport["reporting"];
  headline: {
    /** Active headcount EXCLUDING interns — see `intern` for those. */
    total: number | null;
    fte: number | null;
    ics: number | null;
    /**
     * Active interns. The only figure on this page that counts them: every
     * chart and every other tile excludes internships, because a cohort
     * arriving or finishing on an academic calendar moves those numbers for
     * reasons that say nothing about the workforce they measure.
     */
    intern: number | null;
    exited: number | null;
    /** Exits the attrition rate is built from — end-of-tenure excluded. */
    attrition_exited?: number | null;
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
    byWorkBase?: { name: string; value: number }[];
    byEmploymentType?: { name: string; value: number }[];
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
    headcountByYear: { year: number; value: number; complete?: boolean }[];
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
      esiPercentage?: number | null;
      department: string | null; responses: number | null; reportable: boolean;
      nps: number | null; esi: number | null;
    }[];
    latest: {
  enpsResponses?: number | null;
  esiResponses?: number | null;
  uniqueRespondents?: number | null;
  responseRate?: number | null;
  eligibleWorkforce?: number | null;
  responseRateReason?: string;
  respondentBasis?: string;

      esiPercentage?: number | null;
      period: string;
      responses: number | null;
      computed: boolean;
      suppressedReason: string | null;
      nps: number | null;
      esi: number | null;
      promoters: number | null;
      detractors: number | null;
      passives: number | null;
    } | null;
  };
}

/**
 * The database stores statuses underscored (`on_hold`); those are storage
 * values, not English. Every place this dashboard shows one goes through here,
 * so a chart axis never reads "on_hold" at a person.
 */
const statusLabel = (status: string) =>
  Object.hasOwn(RECRUITMENT_STATUS_LABEL, status)
    ? RECRUITMENT_STATUS_LABEL[status as RecruitmentStatus]
    : status;

type RequisitionStatusFilter =
  | "all"
  | Extract<RecruitmentStatus, "open" | "on_hold" | "cancelled">;
const REQUISITION_STATUS_OPTIONS: {
  value: RequisitionStatusFilter;
  label: string;
}[] = [
  { value: "all", label: "All" },
  { value: "open", label: statusLabel("open") },
  { value: "on_hold", label: statusLabel("on_hold") },
  { value: "cancelled", label: statusLabel("cancelled") },
];

function OutstandingRequisitionsTable({
  requisitions = [],
  loading,
}: {
  requisitions: DashboardData["hiring"]["openRequisitions"];
  loading: boolean;
}) {
  const [status, setStatus] = useState<RequisitionStatusFilter>("open");
  const rows = loading
    ? []
    : requisitions.filter((request) => status === "all" || request.status === status);

  return (
    <ReportCard title="Requisitions Not Completed" className="mt-3">
      <div className="mb-3 flex">
        <SegmentedControl<RequisitionStatusFilter>
          label="Requisition status"
          value={status}
          onChange={setStatus}
          options={REQUISITION_STATUS_OPTIONS}
        />
      </div>
      <div className="overflow-x-auto" aria-busy={loading}>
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
          rows={rows.map((r) => [
            r.rrf_no,
            r.company ?? "—",
            r.position,
            r.work_location?.trim() || "Not Specified",
            r.department,
            r.grade ?? r.level ?? "—",
            r.headcount,
            r.requested_by ?? "—",
            r.requested_date ?? "—",
            r.deadline ?? "—",
            r.age_days != null ? `${r.age_days}d` : "—",
            statusLabel(r.status),
            r.delayed
              ? `Overdue ${r.days_late != null ? `${r.days_late}d` : ""}`.trim()
              : "—",
          ])}
          empty={
            loading
              ? "Loading recruitment requests…"
              : status === "open"
                ? "No open recruitment requests found."
                : status === "all"
                  ? "No requisitions to display."
                  : `No ${statusLabel(status).toLowerCase()} recruitment requests found.`
          }
        />
      </div>
    </ReportCard>
  );
}

/** Accent rotation for tiles built from a variable-length list. */
const ACCENT_CYCLE: AccentKey[] = [
  "teal",
  "blue",
  "amber",
  "purple",
  "green",
  "orange",
];

/** Theme-aware value labels for the Demographics bar charts. */
const BAR_VALUE_STYLE = {
  fontSize: 12,
  fontWeight: 700,
  fill: "hsl(var(--foreground))",
  stroke: "hsl(var(--card))",
  strokeWidth: 3,
  paintOrder: "stroke",
  pointerEvents: "none",
} as const;
const countAxisUpper = (maximum: number) => Math.max(1, Math.ceil(maximum * 1.25));

/** Single-measure category bar. One series ⇒ no legend; the title names it. */
function CategoryBar({
  data,
  color,
  labelled = true,
  reserveLabelSpace = false,
}: {
  data: { name: string; value: number }[];
  color: string;
  labelled?: boolean;
  reserveLabelSpace?: boolean;
}) {
  return (
    <ResponsiveContainer>
      <BarChart barCategoryGap={2} barGap={2} data={data} margin={{ top: reserveLabelSpace ? 24 : 10, right: 6, left: -20, bottom: 0 }}>
        <CartesianGrid {...gridStyle} vertical={false} />
        <XAxis dataKey="name" tick={axisTick} interval={0} angle={-18} textAnchor="end" height={52} />
        <YAxis
          tick={axisTick}
          allowDecimals={false}
          // Reserve label headroom from the visible counts after every filter change.
          domain={reserveLabelSpace ? [0, countAxisUpper] : undefined}
          tickCount={reserveLabelSpace ? 6 : undefined}
        />
        <RTooltip contentStyle={tooltipStyle} cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }} />
        <Bar dataKey="value" fill={color} radius={[4, 4, 0, 0]}>
          {labelled && (
            <LabelList
              dataKey="value"
              position="top"
              offset={reserveLabelSpace ? 8 : undefined}
              style={reserveLabelSpace ? BAR_VALUE_STYLE : { fontSize: 10, fill: "hsl(var(--muted-foreground))" }}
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
 * under 6% use outside callouts on Department Headcount so every department
 * remains visible on the chart without crowding the ring.
 */
function ShareDonut({
  data,
  colors,
  showShares = false,
  outsideSmallShares = false,
}: {
  data: { name: string; value: number }[];
  colors: readonly string[];
  /** Keep every category share visible in the legend, including tiny slices. */
  showShares?: boolean;
  /** Department Headcount alone uses collision-aware callouts for small slices. */
  outsideSmallShares?: boolean;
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
            if (outsideSmallShares) {
              // Draw one coordinated label layer so neighbouring small slices
              // can share the available space without colliding.
              if (props.index !== 0) return <g />;
              const labels = departmentDonutLabels(data, {
                cx: Number(props.cx), cy: Number(props.cy),
                innerRadius: Number(props.innerRadius), outerRadius: Number(props.outerRadius),
              });
              return <g pointerEvents="none">
                {labels.map(label => <g key={label.name} data-department-label={label.name}
                  data-placement={label.outside ? "outside" : "inside"} aria-label={`${label.name}: ${label.text}`}>
                  {label.outside && <polyline
                    points={`${label.anchorX},${label.anchorY} ${label.leaderX},${label.anchorY} ${label.leaderX},${label.y} ${label.x - label.side * 2},${label.y}`}
                    fill="none" stroke="hsl(var(--muted-foreground))" strokeOpacity={0.6} strokeWidth={1} strokeLinejoin="round"
                  />}
                  <text x={label.x} y={label.y} textAnchor={label.outside ? label.side > 0 ? "start" : "end" : "middle"}
                    dominantBaseline="central" fill="hsl(var(--foreground))" stroke="hsl(var(--card))"
                    strokeWidth={3} paintOrder="stroke" fontSize={label.fontSize} fontWeight={600}>
                    {label.text}
                  </text>
                </g>)}
              </g>;
            }
            const share = pct(props.value);
            if (!showShares) return share >= 6 ? `${share.toFixed(0)}%` : "";
            // Returning a string uses Recharts' default OUTSIDE position
            // (outerRadius + 20), which can clip the upper label. Draw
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
        <Legend formatter={showShares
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
        <p>{r.complete === false ? "Verified" : r.snapshot ? "Snapshot" : "Current"} headcount: {r.total}</p>
      ) : r.net == null ? (
        <p>{r.complete ? "Snapshot headcount" : "Verified headcount"} · {r.closing}</p>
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
 * saved height.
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

const HISTORICAL_UNAVAILABLE = "Historical Data Unavailable";
function ReportingChartCard({ message, coverage, children, table, subtitle, ...props }: React.ComponentProps<typeof ChartCard> & { message?: string; coverage?: string }) {
  const state = message ? <p role="status" className="p-4 text-xs text-muted-foreground">{message}</p> : null;
  return <ChartCard {...props} subtitle={coverage ? <>{coverage} {subtitle}</> : subtitle} table={state ?? table}>{state ?? children}</ChartCard>;
}

export default function HrmsDashboardPage() {
  const palette = useChartPalette();
  const surveyRound = useSurveyRound();

  // "all" is the cleared state for each filter rather than a value, so the
  // query string only ever carries filters that are actually set.
  // True only while the PDF export needs every tab in the DOM at once —
  // see DashboardPdfButton and `.dashboard-print-prep` in index.css.
  const [pdfPreparing, setPdfPreparing] = useState(false);
  const [activeTab, setActiveTab] = useState("summary");
  const workforceVisible = activeTab === "summary" || activeTab === "demographics";
  const [reportingYear, setReportingYear] = useState("overview");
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
    departmentId !== "all" || employmentType !== "all" || gradeId !== "all" ||
    (workforceVisible && reportingYear !== "overview");

  const resetFilters = () => {
    setDepartmentId("all");
    setEmploymentType("all");
    setGradeId("all");
    if (workforceVisible) setReportingYear("overview");
    setSelectedEducationLevel(null);
    setSelectedGradeDepartment(null);
  };

  const { data: departments = [] } = useQuery({
    queryKey: ["hrms-departments"],
    queryFn: listDepartments,
  });
  const { data: grades = [] } = useQuery({
    queryKey: ["hrms-grades"],
    queryFn: listGrades,
  });

  const { data: overviewData, isLoading, isFetching, isPlaceholderData, refetch } = useQuery<DashboardData>({
    queryKey: ["hrms-dashboard", departmentId, employmentType, gradeId, surveyRound.current?.id],
    queryFn: async () => {
      const qs = new URLSearchParams();
      if (surveyRound.current) qs.set("surveyRoundId", String(surveyRound.current.id));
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
    // Employee saves invalidate this query. Poll the visible employee charts
    // for directory or classification changes made in another session.
    refetchInterval: activeTab === "hiring" || activeTab === "demographics" || activeTab === "satisfaction" ? 60_000 : false,
    refetchOnWindowFocus: true,
  });

  const yearly = useQuery<WorkforceYearReport>({
    queryKey: ["hrms-dashboard", "workforce-year", reportingYear, departmentId, employmentType, gradeId],
    queryFn: async ({ signal }) => {
      const qs = new URLSearchParams({ reportingYear });
      if (departmentId !== "all") qs.set("departmentId", departmentId);
      if (employmentType !== "all") qs.set("employmentType", employmentType);
      if (gradeId !== "all") qs.set("gradeId", gradeId);
      const response = await fetch(`/api/hrms/dashboard?${qs}`, { credentials: "include", signal });
      if (!response.ok) throw new Error("Could not load reporting year");
      const result = await response.json();
      if (result.reporting?.year !== Number(reportingYear) || !Array.isArray(result.reporting.unavailable)) {
        throw new Error("Invalid reporting-year response");
      }
      return result;
    },
    enabled: reportingYear !== "overview" && (workforceVisible || pdfPreparing),
    refetchOnWindowFocus: true,
    refetchInterval: workforceVisible && reportingYear !== "overview" ? 60_000 : false,
  });
  // The base response remains the source for Hiring, Satisfaction and Training.
  const data = useMemo(() => overviewData && reportingYear !== "overview" && yearly.data
    ? { ...overviewData, ...yearly.data }
    : overviewData, [overviewData, reportingYear, yearly.data]);
  const reportingMessage = (key: string) => reportingYear === "overview" ? undefined
    : yearly.isError ? "Reporting-year data could not be loaded. Try again."
    : !yearly.data ? "Loading reporting-year data…"
    : yearly.data.reporting.unavailable.includes(key)
      ? key === "byEducationLevel" && yearly.data.reporting.cutoff
        ? "Historical Data Unavailable. No education levels could be verified at the reporting cutoff."
        : HISTORICAL_UNAVAILABLE
      : undefined;
  const isPartial = (key: string) => reportingYear !== "overview" &&
    !yearly.isError && yearly.data?.reporting.partial?.includes(key);
  const chartCoverage = (key: string) => isPartial(key) ? "Partial data. Verified records only." : undefined;

  const satisfactionSections = useQuery({
    queryKey: ["hrms-survey-sections", surveyRound.current?.id, departmentId],
    queryFn: () => getRoundSections(surveyRound.current!.id, departmentId === "all" ? undefined : Number(departmentId)),
    enabled: !!surveyRound.current && (activeTab === "satisfaction" || pdfPreparing),
    refetchInterval: activeTab === "satisfaction" ? 60_000 : false,
    refetchOnWindowFocus: true,
  });

  const workLocationRows = useMemo(() => workLocationBreakdown(
    data?.hiring.byWorkBase ?? [],
    data?.hiring.openRequisitions ?? [],
  ), [data]);

  function openEducationLevel(name: string) {
    if (reportingMessage("byEducationLevel") || (reportingYear === "overview" && isFetching)) return;
    setSelectedEducationLevel(name);
    const level = data?.demographics.byEducationLevel?.find((row) => row.name === name);
    // A tab left open across an API restart can still have counts-only data.
    // Fetch the current response instead of treating missing details as no matches.
    if (level && level.employees?.length !== level.value) {
      if (reportingYear === "overview") void refetch();
      else void yearly.refetch();
    }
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
    let previous: (typeof data.headcount.headcountByYear)[number] | undefined;
    for (const r of data.headcount.headcountByYear) {
      const opening = reportingYear === "overview" ? previous?.value ?? 0
        : r.complete && previous?.complete && previous.year === r.year - 1 ? previous.value : null;
      const net = opening == null ? null : r.value - opening;
      rows.push({
        label: String(r.year),
        // The invisible pedestal that floats the step to the right height.
        base: net == null ? 0 : net >= 0 ? opening : r.value,
        rise: net == null ? 0 : Math.max(net, 0),
        fall: net == null ? 0 : Math.max(-net, 0),
        total: net == null ? r.value : 0,
        opening,
        closing: r.value,
        complete: r.complete,
        net,
        hires: hires.get(r.year) ?? (reportingYear === "overview" ? 0 : HISTORICAL_UNAVAILABLE),
        exits: exits.get(r.year) ?? (reportingYear === "overview" ? 0 : HISTORICAL_UNAVAILABLE),
        isTotal: false,
      });
      previous = r;
    }
    if (previous && (reportingYear === "overview" || previous.year === Number(reportingYear))) {
      rows.push({
        label: reportingYear === "overview" ? "Current" : `${reportingYear} total`,
        snapshot: reportingYear !== "overview",
        base: 0,
        rise: 0,
        fall: 0,
        total: previous.value,
        complete: previous.complete,
        isTotal: true,
      });
    }
    return rows;
  }, [data, reportingYear]);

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
    // Preserve the existing category colours even when filters remove a level.
    // These are presentation slots, never mappings from grade codes to levels.
    const colourOrder = ["Non Executive", "Executive", "Management"];
    const levels = [...new Set(src.map((r) => r.level))].sort((a, b) =>
      (colourOrder.includes(a) ? colourOrder.indexOf(a) : colourOrder.length) -
      (colourOrder.includes(b) ? colourOrder.indexOf(b) : colourOrder.length),
    );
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

  const gradeCategoryLabel = (level: string) => level === "Non Executive" ? "Non-Executive" : level;
  const gradeCategoryColour = (level: string) => {
    const existingSlots: Record<string, number> = { "Non Executive": 0, Executive: 1, Management: 2 };
    const slot = existingSlots[level] ?? 3 + gradeByDept.levels.filter(
      (l) => !(l in existingSlots),
    ).indexOf(level);
    return palette[slot % palette.length];
  };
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
              <td className="p-2">{gradeCategoryLabel(row.level)}</td>
              <td className="p-2">{row.code}</td>
              <td className="p-2 text-right tabular-nums">{row.value}</td>
            </tr>
          ))}
          {!gradeDetailRows.length && <tr><td colSpan={4} className="p-4 text-center text-muted-foreground">No employees match the current filters.</td></tr>}
        </tbody>
      </table>
    </div>
  );


  if (isLoading || !data) {
    return (
      <DashboardShell>
        <p className="text-sm text-muted-foreground">Loading dashboard…</p>
      </DashboardShell>
    );
  }

  const h = reportingYear === "overview" ? data.headline : yearly.data?.headline;
  const kpiValue = (value: React.ReactNode, key: string) => {
    const message = reportingMessage(key);
    return message ? <span className="block font-sans text-[10.5px] font-medium leading-tight">{message.includes("could not be loaded") ? "Unable to load" : message.startsWith("Loading") ? "Loading…" : message}</span> : value ?? "—";
  };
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
        status={isFetching || (workforceVisible && yearly.isFetching) ? "Updating…" : undefined}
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
      {activeTab !== "training" && data.filters?.active && data.filters.unfiltered.length > 0 && (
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
        {(workforceVisible || pdfPreparing) && (
          <div className="mt-4 space-y-2" data-workforce-reporting>
            <div className="flex flex-wrap items-center gap-2.5">
              <label htmlFor="workforce-reporting-year" className="text-xs font-medium">Reporting Year</label>
              <Select value={reportingYear} onValueChange={(value) => {
                setReportingYear(value); setSelectedEducationLevel(null); setSelectedGradeDepartment(null);
              }}>
                <SelectTrigger id="workforce-reporting-year" className="h-9 w-40 border-primary/20"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="overview">Overview</SelectItem>
                  {[2024, 2025, 2026, 2027].map(year => <SelectItem key={year} value={String(year)}>{year}</SelectItem>)}
                </SelectContent>
              </Select>
              {yearly.isError && reportingYear !== "overview" && <button className="text-xs text-primary underline" onClick={() => void yearly.refetch()}>Try again</button>}
            </div>
            {reportingYear !== "overview" && yearly.data && <>
              <p role="status" className="text-[11px] leading-relaxed text-muted-foreground">
                {yearly.data.reporting.cutoff ? `Workforce snapshot: ${yearly.data.reporting.cutoff} · Annual events from ${reportingYear}-01-01.` : "Historical Data Unavailable — this reporting year is in the future. Only actual records through today can be reported."}
              </p>
              <details className="text-[11px] text-muted-foreground">
                <summary className="w-fit cursor-pointer hover:text-primary">Reporting basis and historical availability</summary>
                <p className="mt-1 leading-relaxed">{yearly.data.reporting.notes}</p>
              </details>
            </>}
          </div>
        )}


        {/* ── Summary ─────────────────────────────────────────────────── */}
        <TabsContent value="summary"
          forceMount={pdfPreparing || undefined} className="mt-4 space-y-3">
          <SectionHeader>Main HR Summary</SectionHeader>

          <KpiRow cols={7}>
            <KpiTile
              label="Total Headcount"
              value={kpiValue(h?.total, "headline")}
              sub={isPartial("headline") ? "Verified FTE + ICS" : "Active FTE + ICS"}
              accent="teal"
            />
            <KpiTile label="Active FTE" value={kpiValue(h?.fte, "headline")} sub={isPartial("headline") ? "Verified FTE" : "Full-time employees"} accent="teal" />
            <KpiTile label="Active ICS" value={kpiValue(h?.ics, "headline")} sub={isPartial("headline") ? "Verified ICS" : "Contract staff"} accent="blue" />
            {/* The one tile that counts interns. Everything else on this page,
                this row's Total Headcount included, leaves them out. */}
            <KpiTile
              label="Active Interns"
              value={kpiValue(h?.intern, "headline")}
              sub={isPartial("headline") ? "Verified interns" : "Not in any other figure"}
              accent="amber"
            />
            <KpiTile
              label="Average Age"
              value={kpiValue(h?.avg_age, "age")}
              sub={isPartial("age") ? "Years · verified records" : h?.avg_age != null ? "Years" : reportingYear === "overview" ? "Needs dates of birth" : "At reporting cutoff"}
              accent="purple"
            />
            {/* Length of service, join date to exit date — or to today for
                anyone still here, which is the only endpoint an open-ended FTE
                contract has. Past staff are counted: leaving is what a
                completed tenure is, and averaging only the people still here
                would report how long the survivors have stayed. */}
            <KpiTile
              label="Average Employee Tenure"
              value={kpiValue(
                h?.avg_tenure_years != null
                  ? `${Number(h.avg_tenure_years).toFixed(1)} yrs`
                  : null, "tenure")
              }
              sub={
                isPartial("tenure") ? "Verified records at cutoff" : h?.avg_tenure_years != null
                  ? reportingYear === "overview" ? "Join date to exit, or to today" : "Snapshot workforce service at reporting date"
                  : reportingYear === "overview" ? "Needs join dates" : "At reporting cutoff"
              }
              accent="green"
            />
            <KpiTile
              label="Attrition Rate"
              value={kpiValue(h?.attrition_rate != null ? `${h.attrition_rate}%` : null, "attrition")}
              sub={reportingYear === "overview" ? `${h?.attrition_exited ?? h?.exited} resignations on record` : reportingMessage("attrition") ? "Requires verified exits and headcount" : h?.attrition_rate == null ? "No headcount at cutoff" : isPartial("attrition") ? `${h.attrition_exited} recorded · partial history` : `${h.attrition_exited} resignations in ${reportingYear}`}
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
            <ReportingChartCard
              className={COL_4}
              title="Department Headcount"
              message={reportingMessage("byDepartment")}
              coverage={chartCoverage("byDepartment")}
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
                  showShares
                  outsideSmallShares
                />
              )}
            </ReportingChartCard>

            {/* Waterfall rather than a line: the question is not "what shape
                was the curve" but "what did each year add or take away", and
                a floating step answers that directly. */}
            <ReportingChartCard
              className={COL_4}
              title="Headcount Growth by Year"
              message={reportingMessage("headcountByYear")}
              coverage={chartCoverage("headcountByYear")}
              height={CH}
              table={
                <DataTable
                  cols={["Year", "Opening", "Joined", "Left", "Net", "Closing"]}
                  rows={headcountWaterfall
                    .filter((r) => !r.isTotal)
                    .map((r) => [
                      r.label,
                      r.opening ?? "—",
                      r.hires,
                      r.exits,
                      r.net == null ? "—" : `${r.net >= 0 ? "+" : ""}${r.net}`,
                      r.complete === false ? `${r.closing} verified` : r.closing,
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
            </ReportingChartCard>

            {/* Level, not discipline. Grouping the free-text field gave one
                bar per job title; the level is a ladder, so it is drawn in
                ladder order rather than sorted by count. */}
            <ReportingChartCard
              className={COL_4}
              title="Employee Education Level"
              message={reportingMessage("byEducationLevel")}
              coverage={chartCoverage("byEducationLevel")}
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
            </ReportingChartCard>
          </Row>

          <Row className="mt-3">
            {/* Stacked, not grouped: the month's intake is the bar height and
                the split says what kind of intake it was. Every month in the
                window is plotted, including the empty ones — dropping them
                would close the gaps and make a quiet quarter read as steady
                hiring. */}
            <ReportingChartCard
              className={COL_6}
              title="New Hires by Month"
              message={reportingMessage("hiresByMonth")}
              coverage={chartCoverage("hiresByMonth")}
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
            </ReportingChartCard>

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
            <ReportingChartCard
              className={COL_6}
              title="Employee Count per Department"
              message={reportingMessage(headcountGrain === "year" ? "headcountByDeptYear" : "headcountByDeptMonth")}
              coverage={chartCoverage(headcountGrain === "year" ? "headcountByDeptYear" : "headcountByDeptMonth")}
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
            </ReportingChartCard>
          </Row>
        </TabsContent>

        {/* ── Demographics ────────────────────────────────────────────── */}
        <TabsContent value="demographics"
          forceMount={pdfPreparing || undefined} className="mt-4 space-y-3">
          <SectionHeader>Workforce Demographics</SectionHeader>

          <Row>
            <ReportingChartCard
              className={COL_4}
              title="Gender Distribution"
              message={reportingMessage("byGender")}
              coverage={chartCoverage("byGender")}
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
                  showShares
                />
              )}
            </ReportingChartCard>

            <ReportingChartCard
              className={COL_4}
              title="Age Distribution by Type"
              message={reportingMessage("byAgeBand")}
              coverage={chartCoverage("byAgeBand")}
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
                  <BarChart barCategoryGap={2} barGap={2} data={ageByType} margin={{ top: 24, right: 6, left: -20, bottom: 0 }}>
                    <CartesianGrid {...gridStyle} vertical={false} />
                    <XAxis dataKey="band" tick={axisTick} />
                    <YAxis tick={axisTick} allowDecimals={false} domain={[0, countAxisUpper]} tickCount={6} />
                    <RTooltip contentStyle={tooltipStyle} cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }} />
                    <Legend formatter={legendCaps} wrapperStyle={{ fontSize: 11, paddingTop: 2 }} iconSize={9} iconType="circle" />
                    <Bar dataKey="FTE" fill={palette[0]} radius={[4, 4, 0, 0]}>
                      <LabelList dataKey="FTE" position="top" offset={8} style={BAR_VALUE_STYLE} />
                    </Bar>
                    <Bar dataKey="ICS" fill={palette[1]} radius={[4, 4, 0, 0]}>
                      <LabelList dataKey="ICS" position="top" offset={8} style={BAR_VALUE_STYLE} />
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              )}
            </ReportingChartCard>

            <ReportingChartCard
              className={COL_4}
              title="Position Grade Distribution"
              message={reportingMessage("byGrade")}
              coverage={chartCoverage("byGrade")}
              height={CH}
              table={
                <DataTable
                  cols={["Grade", "Count"]}
                  rows={data.demographics.byGrade.map((r) => [r.name, r.value])}
                />
              }
            >
              <CategoryBar data={data.demographics.byGrade} color={palette[6]} reserveLabelSpace />
            </ReportingChartCard>
          </Row>

          <Row className="mt-3">
            <ReportingChartCard
              className={`${COL_6} self-start`}
              title="Employee Locality by State"
              message={reportingMessage("byLocation")}
              coverage={chartCoverage("byLocation")}
              height={CH_LG}
              table={
                <DataTable
                  cols={["State", "Count"]}
                  rows={data.demographics.byLocation.map((r) => [r.name, r.value])}
                />
              }
            >
              <CategoryBar data={data.demographics.byLocation} color={palette[1]} reserveLabelSpace />
            </ReportingChartCard>

            <ReportingChartCard
              className={COL_6}
              title="Grade Level by Department"
              message={reportingMessage("gradeByDepartment")}
              coverage={chartCoverage("gradeByDepartment")}
              height={CH_LG}
              table={renderGradeBreakdown()}
            >
              <ResponsiveContainer>
                <BarChart barCategoryGap={2} barGap={2} data={gradeByDept.rows} margin={{ top: 24, right: 6, left: -20, bottom: 0 }}>
                  <CartesianGrid {...gridStyle} vertical={false} />
                  <XAxis dataKey="department" tick={axisTick} interval={0} angle={-18} textAnchor="end" height={52} />
                  <YAxis tick={axisTick} allowDecimals={false} domain={[0, countAxisUpper]} tickCount={6} />
                  <RTooltip
                    cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }}
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null;
                      const department = payload[0].payload.department as string;
                      return (
                        <div style={tooltipStyle} className="max-w-[min(28rem,calc(100vw-2rem))] p-3 text-xs leading-relaxed">
                          <p className="font-semibold mb-1">{department}</p>
                          {gradeByDept.levels.flatMap((level) => {
                            const detail = gradeBreakdown.find((row) =>
                              row.department === department && row.level === level,
                            );
                            if (!detail?.value) return [];
                            const grades = detail.grades?.length ? detail.grades : [
                              { code: "Grade details unavailable", value: detail.value },
                            ];
                            return grades.map((grade) => (
                              <p key={JSON.stringify([level, grade.code])} className="flex items-start gap-2">
                                <span aria-hidden="true" className="mt-1 h-2 w-2 shrink-0 rounded-full"
                                  style={{ backgroundColor: gradeCategoryColour(level) }} />
                                <span>{gradeCategoryLabel(level)} — {grade.code ?? "Unassigned grade"}: {grade.value} {grade.value === 1 ? "employee" : "employees"}</span>
                              </p>
                            ));
                          })}
                        </div>
                      );
                    }}
                  />
                  <Legend formatter={(level: string) => legendCaps(gradeCategoryLabel(level))} wrapperStyle={{ fontSize: 10, paddingTop: 2 }} iconSize={8} iconType="circle" />
                  {gradeByDept.levels.map((l) => (
                    <Bar
                      key={l}
                      dataKey={l}
                      stackId="grade"
                      fill={gradeCategoryColour(l)}
                      cursor="pointer"
                      onClick={(entry) => setSelectedGradeDepartment((current) => current === entry.department ? null : entry.department)}
                    >
                      {/* Recharts' default label accessor gives the stacked upper
                          value: one department total, without overlapping labels. */}
                      {l === gradeByDept.levels[gradeByDept.levels.length - 1] && (
                        <LabelList position="top" offset={8} style={BAR_VALUE_STYLE} />
                      )}
                    </Bar>
                  ))}
                </BarChart>
              </ResponsiveContainer>
            </ReportingChartCard>
          </Row>
          <Row className="mt-3">
            {[
              { title: "Education Level", key: "byEducationLevel", rows: data.demographics.byEducationLevel ?? [] },
              { title: "Employment Type", key: "byEmploymentType", rows: data.demographics.byEmploymentType ?? [{ name: "FTE", value: data.headline.fte ?? 0 }, { name: "ICS", value: data.headline.ics ?? 0 }] },
              { title: "Department Distribution", key: "byDepartment", rows: data.demographics.byDepartment },
              { title: "Work Location Distribution", key: "byWorkBase", rows: data.demographics.byWorkBase ?? overviewData?.hiring.byWorkBase ?? [] },
            ].map(({ title, key, rows }, index) => (
              <ReportingChartCard key={key} title={title} className={COL_6} height={CH_LG}
                message={reportingMessage(key)}
                coverage={chartCoverage(key)}
                table={<DataTable cols={[title, "Count"]} rows={rows.map(r => [r.name, r.value])} />}>
                <CategoryBar data={rows} color={palette[index % palette.length]} reserveLabelSpace />
              </ReportingChartCard>
            ))}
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

          <Row className="[&_.report-surface_h3]:leading-4">
            <ChartCard
              className={`${COL_6} min-w-0`}
              title="Employees by Current Work Location"
              height={CH}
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
            {/* Keep the hiring outcome alongside the current work-location snapshot. */}
            <ChartCard
              className={`${COL_6} min-w-0`}
              title="Successful Hires per Year"
              height={CH}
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
          <p className="text-[10.5px] leading-snug text-muted-foreground">
            Work location: Active FTE/ICS employees plus Open requisition heads.
            Open positions follow the department filter only. Successful hires:
            Completed recruitment requests, counted in hires.
          </p>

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

          <OutstandingRequisitionsTable
            requisitions={data.hiring.openRequisitions}
            loading={isPlaceholderData}
          />
        </TabsContent>

        {/* ── Satisfaction ────────────────────────────────────────────── */}
        <TabsContent value="satisfaction"
          forceMount={pdfPreparing || undefined} className="mt-4 space-y-3">
          <SectionHeader
            right={
              sat && (
                <span className="text-[11px] text-muted-foreground normal-case">
                  Survey round: {surveyRound.current?.periodLabel ?? sat.period}
                </span>
              )
            }
          >
            Employee Satisfaction
          </SectionHeader>


          <div className="flex items-center gap-3 flex-wrap">
            <label htmlFor="dashboard-survey-round" className="text-xs font-medium">Survey round</label>
            <Select value={surveyRound.current ? String(surveyRound.current.id) : undefined} onValueChange={(id) => surveyRound.setSelectedId(Number(id))}>
              <SelectTrigger id="dashboard-survey-round" className="h-9 w-full sm:w-72"><SelectValue placeholder="No survey rounds" /></SelectTrigger>
              <SelectContent>{(surveyRound.rounds ?? []).slice().reverse().map((round) => <SelectItem key={round.id} value={String(round.id)}>{round.periodLabel} — {round.name}</SelectItem>)}</SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">Section charts follow the round and department filters. Employment type and grade do not apply to survey answers.</p>
          </div>

          <SatisfactionDashboard roundId={surveyRound.current?.id} roundLabel={surveyRound.current?.periodLabel} summary={isPlaceholderData ? null : sat} departments={isPlaceholderData ? [] : data.satisfaction.byDepartment} trend={isPlaceholderData ? [] : data.satisfaction.trend}
            scores={satisfactionSections.data}
            loading={surveyRound.isPending || (!!surveyRound.current && satisfactionSections.isPending)}
            error={surveyRound.isError || satisfactionSections.isError}
            retry={() => { void surveyRound.refetch(); if (surveyRound.current) void satisfactionSections.refetch(); }}
          />

        </TabsContent>

        {/* ── Training ────────────────────────────────────────────────── */}
        <TabsContent value="training"
          forceMount={pdfPreparing || undefined} className="mt-4 space-y-3">
          <AnnualTrainingDashboard departmentId={departmentId} employmentType={employmentType} gradeId={gradeId}/>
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
              Employees matching the dashboard filters and reporting date. Interns are excluded.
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
