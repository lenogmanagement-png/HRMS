import { SatisfactionActionTracker } from "./satisfaction-action-tracker";
import {
  SatisfactionSummary,
  type SatisfactionSummaryData,
} from "./satisfaction-summary";
import {
  formatEsiPercentage,
  surveyFindings,
} from "@workspace/db/survey-sections";
import { SatisfactionSections } from "./satisfaction-sections";
import type { SurveySectionScore } from "@workspace/db/survey-sections";
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  PieChart,
  Pie,
  Cell,
} from "recharts";

type Department = {
  esiPercentage?: number | null;
  department: string | null;
  responses: number | null;
  nps: number | null;
  esi: number | null;
  reportable: boolean;
};
function Panel({
  number,
  title,
  children,
  className = "",
}: {
  number: number;
  title: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`rounded-xl border bg-card p-4 shadow-sm ${className}`}>
      <h2 className="mb-4 flex items-center gap-2 text-sm font-semibold">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-700 text-xs text-white">
          {number}
        </span>
        {title}
      </h2>
      {children}
    </section>
  );
}
export function SatisfactionDashboard({
  summary,
  roundId,
  roundLabel,
  departments,
  trend,
  scores,
  loading,
  error,
  retry,
}: {
  summary: SatisfactionSummaryData | null;
  roundId?: number;
  roundLabel?: string;
  departments: Department[];
  trend: {
    period: string;
    nps: number | null;
    esi: string | null;
    source: string;
  }[];
  scores?: SurveySectionScore[];
  loading: boolean;
  error: boolean;
  retry: () => void;
}) {
  const distribution = [
    {
      name: "Promoters (9–10)",
      value: summary?.promoters ?? null,
      color: "#159565",
    },
    {
      name: "Passives (7–8)",
      value: summary?.passives ?? null,
      color: "#f5a623",
    },
    {
      name: "Detractors (0–6)",
      value: summary?.detractors ?? null,
      color: "#e64942",
    },
  ];
  const total = distribution.every((d) => d.value !== null)
    ? distribution.reduce((n, d) => n + (d.value ?? 0), 0)
    : 0;
  const findings = surveyFindings(scores ?? []);
  return (
    <div className="space-y-4 rounded-xl bg-muted/20 p-3 pb-1">
      <SatisfactionSummary summary={summary} />
      <SatisfactionSections
        scores={scores}
        loading={loading}
        error={error}
        retry={retry}
      />
      <div className="grid gap-4 xl:grid-cols-12">
        <Panel
          number={4}
          title="eNPS & ESI Trend Over Time"
          className="xl:col-span-6"
        >
          <div className="h-64">
            {trend.some((t) => t.nps !== null || t.esi !== null) ? (
              <ResponsiveContainer>
                <LineChart
                  data={trend.map((t) => ({
                    ...t,
                    eNPS: t.nps,
                    "ESI %": t.esi == null ? null : Number(t.esi) * 20,
                  }))}
                >
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="period" tick={{ fontSize: 10 }} />
                  <YAxis domain={[-100, 100]} tick={{ fontSize: 10 }} />
                  <Tooltip />
                  <Legend />
                  <Line
                    dataKey="eNPS"
                    stroke="#159565"
                    strokeWidth={2}
                    isAnimationActive={false}
                  />
                  <Line
                    dataKey="ESI %"
                    stroke="#299bd1"
                    strokeWidth={2}
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            ) : (
              <p className="p-8 text-sm text-muted-foreground">
                No recorded trend data.
              </p>
            )}
          </div>
          <p className="text-[10px] text-muted-foreground">
            ESI displays the original questionnaire percentage where available;
            legacy index ×20 otherwise. Gaps remain where data is unavailable.
            Recorded historical aggregates retain their original scoring basis.
          </p>
        </Panel>
        <Panel
          number={5}
          title="Response Distribution"
          className="xl:col-span-3"
        >
          {total > 0 ? (
            <>
              <div className="relative h-44">
                <ResponsiveContainer>
                  <PieChart>
                    <Pie
                      data={distribution}
                      dataKey="value"
                      innerRadius={48}
                      outerRadius={75}
                      isAnimationActive={false}
                    >
                      {distribution.map((d) => (
                        <Cell key={d.name} fill={d.color} />
                      ))}
                    </Pie>
                    <Tooltip />
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                  <strong className="text-xl">{total}</strong>
                  <span className="text-[10px]">eNPS answers</span>
                </div>
              </div>
              {distribution.map((d) => (
                <p
                  key={d.name}
                  className="mb-2 flex justify-between gap-2 text-xs"
                >
                  <span>
                    <span style={{ color: d.color }}>●</span> {d.name}
                  </span>
                  <strong>
                    {d.value} ({Math.round((d.value! / total) * 100)}%)
                  </strong>
                </p>
              ))}
            </>
          ) : (
            <p className="text-xs text-muted-foreground">
              No reportable recommendation breakdown available.
            </p>
          )}
        </Panel>
        <Panel number={6} title="Key Findings" className="xl:col-span-3">
          {findings.map((f) => (
            <div
              key={f.category}
              className="mb-3 rounded-lg bg-muted/40 p-3 text-xs"
            >
              <h3 className="font-semibold">{f.category}</h3>
              {f.highest && f.lowest ? (
                <>
                  <p className="mt-2">
                    Highest recorded satisfaction: {f.highest.title} ·{" "}
                    {f.highest.percentage}%
                  </p>
                  <p className="mt-2">
                    Lowest recorded satisfaction: {f.lowest.title} ·{" "}
                    {f.lowest.percentage}%
                  </p>
                </>
              ) : (
                <p className="mt-2 text-muted-foreground">
                  {f.available} category score{f.available === 1 ? "" : "s"}{" "}
                  available. {f.reason}
                </p>
              )}
            </div>
          ))}
          <p className="text-[10px] text-muted-foreground">
            Comparisons stay within each questionnaire. Confidential comments
            are not displayed.
          </p>
        </Panel>
      </div>
      <Panel number={7} title="Scores by Department">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-muted/50">
              <tr>
                {["Department", "Responses", "eNPS", "ESI"].map((h) => (
                  <th key={h} className="p-3 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {departments.map((d, i) => (
                <tr key={i} className="border-b">
                  <td className="p-3">{d.department ?? "Unspecified"}</td>
                  <td className="p-3">{d.responses ?? "Withheld"}</td>
                  <td className="p-3">{d.nps ?? "Withheld / unavailable"}</td>
                  <td className="p-3">
                    {d.esi == null && d.esiPercentage == null
                      ? "Withheld / unavailable"
                      : formatEsiPercentage(d.esiPercentage, d.esi)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!departments.length && (
            <p className="p-4 text-muted-foreground">
              No department responses recorded.
            </p>
          )}
        </div>
        <p className="mt-3 text-[10px] text-muted-foreground">
          Scores require at least four valid responses per measure. Historical
          responses without departments remain Unspecified. No eligible
          population snapshot is available for department response rates.
        </p>
      </Panel>
      <SatisfactionActionTracker key={roundId ?? "none"} roundId={roundId} roundLabel={roundLabel} />
    </div>
  );
}
