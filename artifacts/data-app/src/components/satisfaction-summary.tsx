import { Handshake, Info, Smile } from "lucide-react";
import { formatEsiPercentage } from "@workspace/db/survey-sections";

/** Only aggregates already released by the survey API belong in this view. */
export type SatisfactionSummaryData = {
  enpsResponses?: number | null;
  esiResponses?: number | null;
  uniqueRespondents?: number | null;
  eligibleWorkforce?: number | null;
  responseRate?: number | null;
  responseRateReason?: string;
  respondentBasis?: string;
  esiPercentage?: number | null;
  nps: number | null;
  esi: number | null;
  promoters: number | null;
  passives: number | null;
  detractors: number | null;
  suppressedReason?: string | null;
};

const noData = "No Data Available";
const percentage = (value: number) => `${Math.round(value * 10) / 10}%`;

export function SatisfactionSummary({
  summary,
}: {
  summary: SatisfactionSummaryData | null;
}) {
  const categories = [
    {
      label: "Promoters",
      range: "9–10",
      count: summary?.promoters,
      color: "bg-emerald-600",
      gradient: "from-emerald-700 to-emerald-500",
    },
    {
      label: "Passives",
      range: "7–8",
      count: summary?.passives,
      color: "bg-amber-500",
      gradient: "from-amber-400 to-orange-500",
    },
    {
      label: "Detractors",
      range: "0–6",
      count: summary?.detractors,
      color: "bg-red-500",
      gradient: "from-red-400 to-red-600",
    },
  ];
  const breakdownAvailable = categories.every((c) => c.count != null);
  const total = breakdownAvailable
    ? categories.reduce((sum, c) => sum + c.count!, 0)
    : null;
  const validResponses = summary?.enpsResponses ?? total;
  const hasBreakdown =
    breakdownAvailable && validResponses != null && validResponses > 0;
  const promoterPercentage = hasBreakdown
    ? (summary!.promoters! / validResponses!) * 100
    : null;
  // Use the existing formatter and its legacy index fallback, without changing scoring.
  const esiText = formatEsiPercentage(summary?.esiPercentage, summary?.esi);
  const esiValue =
    summary?.esiPercentage ?? (summary?.esi == null ? null : summary.esi * 20);
  const esiAvailable = esiValue != null && Number.isFinite(esiValue);
  const hasSurveyData =
    esiAvailable ||
    summary?.nps != null ||
    (summary?.enpsResponses ?? 0) > 0 ||
    (summary?.esiResponses ?? 0) > 0 ||
    (summary?.uniqueRespondents ?? 0) > 0;
  const knownRespondents = summary?.uniqueRespondents;
  const knownWorkforce = summary?.eligibleWorkforce;
  const verifiedRespondents =
    knownRespondents != null &&
    Number.isInteger(knownRespondents) &&
    knownRespondents >= 0;
  const verifiedWorkforce =
    knownWorkforce != null &&
    Number.isInteger(knownWorkforce) &&
    knownWorkforce > 0;
  const reportableRate =
    verifiedRespondents &&
    verifiedWorkforce &&
    knownRespondents! <= knownWorkforce! &&
    summary?.responseRate != null &&
    Number.isFinite(summary.responseRate) &&
    summary.responseRate >= 0 &&
    summary.responseRate <= 100;

  const panel =
    "min-w-0 rounded-2xl border p-5 shadow-sm ring-1 ring-inset ring-white/60 sm:p-6 dark:ring-white/5";
  const largeValue =
    "mt-1 text-5xl font-bold tracking-tight tabular-nums xl:text-6xl";

  return (
    <div
      className="grid grid-cols-1 gap-4 md:grid-cols-2"
      aria-label="Satisfaction executive summary"
    >
      <section
        aria-labelledby="overall-enps-heading"
        data-summary="enps"
        className={`${panel} border-emerald-100 bg-gradient-to-br from-emerald-50 via-emerald-50/70 to-teal-50 text-emerald-950 dark:border-emerald-800/60 dark:from-emerald-950/70 dark:via-emerald-950/40 dark:to-teal-950/50 dark:text-emerald-50`}
      >
        <div className="flex h-full flex-col gap-5">
          <div className="flex flex-wrap items-start gap-4">
            <div
              className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-emerald-200/70 to-emerald-100 text-emerald-700 dark:from-emerald-800/60 dark:to-teal-900/70 dark:text-emerald-300"
              aria-hidden="true"
            >
              <Handshake className="h-10 w-10" strokeWidth={1.8} />
            </div>
            <div className="min-w-0 flex-1 basis-40">
              <h2
                id="overall-enps-heading"
                className="flex items-center gap-2 text-base font-semibold tracking-tight"
              >
                <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-700 text-xs text-white">
                  1
                </span>
                Overall eNPS Advocacy
                <Info
                  className="h-3.5 w-3.5 shrink-0 opacity-60"
                  aria-hidden="true"
                />
              </h2>
              <p
                data-metric="promoter-percentage"
                className={
                  promoterPercentage === null
                    ? "mt-3 text-lg font-semibold"
                    : `${largeValue} text-emerald-700 dark:text-emerald-400`
                }
              >
                {promoterPercentage === null
                  ? noData
                  : percentage(promoterPercentage)}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-emerald-100/70">
                Promoters as % of valid eNPS responses
              </p>
            </div>
            <div className="border-l border-emerald-800/20 pl-4 dark:border-emerald-200/20">
              <p className="text-xs font-medium">Traditional eNPS Score</p>
              <p
                data-metric="traditional-enps"
                className="mt-2 text-3xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400"
              >
                {summary?.nps == null ? (
                  <span className="text-sm">{noData}</span>
                ) : (
                  `${summary.nps > 0 ? "+" : ""}${summary.nps}`
                )}
              </p>
              <p className="mt-1 text-[11px] text-slate-600 dark:text-emerald-100/70">
                −100 to +100
              </p>
            </div>
          </div>
          <div className="mt-auto flex flex-wrap items-end gap-4">
            <div className="min-w-0 flex-1 basis-64 space-y-3">
              <div
                role="img"
                aria-label={
                  hasBreakdown
                    ? categories
                        .map(
                          (c) =>
                            `${c.label} (${c.range}): ${percentage((c.count! / validResponses!) * 100)}, ${c.count} responses`,
                        )
                        .join("; ")
                    : noData
                }
                className="flex h-3.5 overflow-hidden rounded-full bg-emerald-950/10 ring-2 ring-white/60 dark:bg-white/10 dark:ring-white/5"
              >
                {hasBreakdown &&
                  categories.map((c) => (
                    <div
                      key={c.label}
                      className={`h-full bg-gradient-to-r ${c.gradient}`}
                      style={{
                        width: `${(c.count! / validResponses!) * 100}%`,
                      }}
                    />
                  ))}
              </div>
              <div className="grid grid-cols-3 gap-2">
                {categories.map((c) => (
                  <div
                    key={c.label}
                    className="min-w-0 text-[11px] leading-relaxed"
                  >
                    <p className="flex flex-wrap items-center gap-x-1.5">
                      <span
                        className={`h-2.5 w-2.5 shrink-0 rounded-full ${c.color}`}
                        aria-hidden="true"
                      />
                      <span>
                        {c.label}{" "}
                        <span className="opacity-65">({c.range})</span>
                      </span>
                    </p>
                    <p
                      className="mt-0.5 font-semibold tabular-nums"
                      data-metric={c.label.toLowerCase()}
                    >
                      {hasBreakdown
                        ? `${percentage((c.count! / validResponses!) * 100)} (${c.count})`
                        : noData}
                    </p>
                  </div>
                ))}
              </div>
            </div>
            <div className="rounded-lg bg-emerald-100/60 px-4 py-3 dark:bg-emerald-800/20">
              <p className="text-[11px]">Total valid eNPS responses</p>
              <p
                data-metric="enps-responses"
                className="mt-1 text-xl font-semibold tabular-nums"
              >
                {validResponses ?? noData}
              </p>
            </div>
          </div>
        </div>
      </section>

      <section
        aria-labelledby="overall-esi-heading"
        data-summary="esi"
        className={`${panel} border-blue-100 bg-gradient-to-br from-blue-50 via-sky-50/80 to-blue-50 text-slate-950 dark:border-blue-800/60 dark:from-blue-950/70 dark:via-sky-950/40 dark:to-blue-950/60 dark:text-blue-50`}
      >
        <div className="flex h-full flex-col gap-5">
          <div className="flex flex-wrap items-start gap-4">
            <div
              className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-blue-200 to-sky-100 text-blue-600 dark:from-blue-800/70 dark:to-sky-900/70 dark:text-blue-300"
              aria-hidden="true"
            >
              <Smile className="h-11 w-11" strokeWidth={1.9} />
            </div>
            <div className="min-w-0 flex-1 basis-40">
              <h2
                id="overall-esi-heading"
                className="flex items-center gap-2 text-base font-semibold tracking-tight"
              >
                Overall ESI Satisfaction{" "}
                <Info
                  className="h-3.5 w-3.5 shrink-0 opacity-60"
                  aria-hidden="true"
                />
              </h2>
              <p
                data-metric="esi-percentage"
                className={
                  !esiAvailable
                    ? "mt-3 text-lg font-semibold"
                    : `${largeValue} text-blue-600 dark:text-blue-400`
                }
              >
                {esiAvailable ? esiText : noData}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-blue-100/70">
                Average Satisfaction Index
              </p>
            </div>
            <div className="border-l border-blue-900/20 pl-4 dark:border-blue-200/20">
              <p className="text-xs font-medium">Total ESI responses</p>
              <p
                data-metric="esi-responses"
                className="mt-2 text-3xl font-semibold tabular-nums"
              >
                {summary?.esiResponses ?? (
                  <span className="text-sm">{noData}</span>
                )}
              </p>
            </div>
          </div>
          <div className="mt-auto flex flex-wrap items-center gap-4">
            <div
              role="progressbar"
              aria-label="Overall ESI satisfaction"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={esiAvailable ? esiValue! : undefined}
              aria-valuetext={esiAvailable ? esiText : noData}
              className="h-3.5 min-w-0 flex-1 basis-48 overflow-hidden rounded-full bg-slate-200 ring-2 ring-white/70 dark:bg-slate-700 dark:ring-white/5"
            >
              {esiAvailable && (
                <div
                  className="h-full rounded-full bg-gradient-to-r from-blue-600 to-blue-500"
                  style={{ width: `${Math.min(100, Math.max(0, esiValue!))}%` }}
                />
              )}
            </div>
            <div className="rounded-lg bg-blue-100/70 px-4 py-3 dark:bg-blue-800/20">
              <p className="text-[11px]">Response Rate</p>
              <p
                data-metric="response-rate"
                className="mt-1 text-xl font-semibold tabular-nums"
              >
                {reportableRate ? (
                  percentage(summary!.responseRate!)
                ) : (
                  <span className="text-sm">
                    {hasSurveyData ? "Not Calculable" : noData}
                  </span>
                )}
              </p>
              <p className="mt-1 text-[11px] text-slate-600 dark:text-blue-100/70">
                Actual respondents / eligible workforce
              </p>
              <p
                data-metric="respondent-workforce"
                className="mt-0.5 text-xs font-medium tabular-nums"
              >
                {summary?.uniqueRespondents ?? "Unknown"} /{" "}
                {summary?.eligibleWorkforce ?? "Unknown"}
              </p>
            </div>
          </div>
          {!reportableRate && hasSurveyData && (
            <p className="text-[11px] leading-relaxed text-slate-600 dark:text-blue-100/70">
              {!verifiedRespondents && (
                <>
                  {summary?.respondentBasis ??
                    "A unique respondent count cannot be verified from anonymous submissions or historical totals."}{" "}
                </>
              )}
              {!verifiedWorkforce && (
                <>
                  No verified eligible workforce is recorded for this survey
                  period. Current Employee Directory headcount is not used as a
                  historical survey denominator.
                </>
              )}
              {verifiedRespondents && verifiedWorkforce && (
                <>
                  {summary?.responseRateReason ??
                    "The respondent count and response rate have not been verified against the eligible survey population."}
                </>
              )}
            </p>
          )}
        </div>
      </section>
      {summary?.suppressedReason && (
        <p
          role="status"
          className="text-xs text-muted-foreground md:col-span-2"
        >
          {summary.suppressedReason}
        </p>
      )}
    </div>
  );
}
