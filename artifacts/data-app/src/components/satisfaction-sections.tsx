import {
  SURVEY_SECTIONS,
  type SurveySectionScore,
} from "@workspace/db/survey-sections";
import { useChartPalette } from "@/lib/chart-palette";

export function SatisfactionSections({
  scores,
  loading,
  error,
  retry,
}: {
  scores?: SurveySectionScore[];
  loading: boolean;
  error: boolean;
  retry: () => void;
}) {
  const palette = useChartPalette();
  return (
    <div className="space-y-5">
      {error && (
        <div role="alert" className="rounded-lg border p-3 text-sm">
          Could not load section scores.{" "}
          <button className="underline" onClick={retry}>
            Try again
          </button>
        </div>
      )}
      {(["eNPS", "ESI"] as const).map((category, index) => (
        <section
          key={category}
          aria-labelledby={`category-${category}`}
          className="space-y-3"
        >
          <div>
            <h2 id={`category-${category}`} className="text-base font-semibold">
              {category}
            </h2>
            <p className="text-xs text-muted-foreground">
              {category === "eNPS"
                ? "Employee Net Promoter Score"
                : "Employee Satisfaction Index"}{" "}
              · Section satisfaction
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
            {SURVEY_SECTIONS.filter((s) => s.category === category).map(
              (section) => {
                const score = scores?.find((s) => s.id === section.id);
                const percentage = score?.percentage ?? null;
                const available = !loading && !error && percentage !== null;
                return (
                  <article
                    key={section.id}
                    className="bg-card border rounded-lg p-4 flex flex-col items-center text-center"
                    data-section={section.id}
                  >
                    <h3 className="text-sm font-semibold self-start text-left min-h-10">
                      {section.title}
                    </h3>
                    <div
                      className="relative w-36 h-36 my-2"
                      role="img"
                      aria-label={`${section.title}: ${available ? `${percentage}% satisfaction` : loading ? "Loading" : error ? "Unavailable" : "No responses"}`}
                    >
                      <svg
                        viewBox="0 0 120 120"
                        className="w-full h-full -rotate-90"
                        aria-hidden="true"
                      >
                        <circle
                          cx="60"
                          cy="60"
                          r="50"
                          fill="none"
                          stroke="hsl(var(--border))"
                          strokeWidth="10"
                        />
                        {available && (
                          <circle
                            cx="60"
                            cy="60"
                            r="50"
                            fill="none"
                            stroke={palette[index]}
                            strokeWidth="10"
                            pathLength="100"
                            strokeDasharray={`${percentage} ${100 - percentage}`}
                            strokeLinecap="butt"
                          />
                        )}
                      </svg>
                      <div className="absolute inset-0 flex flex-col items-center justify-center">
                        <span className="text-2xl font-bold tabular-nums">
                          {available ? `${percentage}%` : "—"}
                        </span>
                        <span className="text-[10px] text-muted-foreground">
                          Satisfaction %
                        </span>
                      </div>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {loading
                        ? "Loading section responses…"
                        : error
                          ? "Section scores unavailable"
                          : available
                            ? `${score!.respondents} respondent${score!.respondents === 1 ? "" : "s"} · ${score!.answers} answer${score!.answers === 1 ? "" : "s"}`
                            : "No data available."}
                    </p>
                    {score?.suppressedReason && (
                      <p className="text-xs text-muted-foreground mt-1">
                        {score.suppressedReason}
                      </p>
                    )}
                  </article>
                );
              },
            )}
          </div>
        </section>
      ))}
      <p className="text-xs text-muted-foreground">
        Satisfaction % is the average recorded rating as a percentage of its
        maximum: NPS advocacy ratings ÷ 10, section satisfaction ratings ÷ 5.
        The traditional eNPS score is (promoters − detractors) ÷ NPS responses ×
        100; it is separate from Advocacy satisfaction %. Historical overall
        scores are not used to fill missing section answers.
      </p>
    </div>
  );
}
