import {
  SURVEY_SECTIONS,
  type SurveySectionScore,
} from "@workspace/db/survey-sections";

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
  return (
    <div className="grid gap-4 xl:grid-cols-[5fr_4fr]">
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
          className="min-w-0 rounded-xl border bg-card p-3 space-y-3"
        >
          <div>
            <h2 id={`category-${category}`} className="text-base font-semibold">
              <span className="mr-2 inline-flex h-6 w-6 items-center justify-center rounded-full bg-emerald-700 text-xs text-white">
                {index + 2}
              </span>
              {category} Section Satisfaction
            </h2>
            <p className="text-xs text-muted-foreground">
              {category === "eNPS"
                ? "Employee Net Promoter Score"
                : "Employee Satisfaction Index"}{" "}
              · Section satisfaction
            </p>
          </div>
          <div
            className={`grid grid-cols-1 sm:grid-cols-2 gap-2 ${category === "eNPS" ? "2xl:grid-cols-5" : "2xl:grid-cols-4"}`}
          >
            {SURVEY_SECTIONS.filter((s) => s.category === category).map(
              (section) => {
                const score = scores?.find((s) => s.id === section.id);
                const percentage = score?.percentage ?? null;
                const available = !loading && !error && percentage !== null;
                return (
                  <article
                    key={section.id}
                    className="bg-card border rounded-lg p-2 flex flex-col items-center text-center"
                    data-section={section.id}
                  >
                    <h3 className="text-xs font-semibold min-h-16 flex items-start justify-center">
                      {section.title}
                    </h3>
                    <div
                      className="relative w-24 h-24 my-2"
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
                            stroke="#159565"
                            strokeWidth="10"
                            pathLength="100"
                            strokeDasharray={`${percentage} ${100 - percentage}`}
                            strokeLinecap="butt"
                          />
                        )}
                      </svg>
                      <div className="absolute inset-0 flex flex-col items-center justify-center">
                        <span className="text-lg font-bold tabular-nums">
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
                            ? `${score!.respondents} submission${score!.respondents === 1 ? "" : "s"} · ${score!.answers} answer${score!.answers === 1 ? "" : "s"}`
                            : (score?.missingReason ??
                              "No valid question-level answers are stored for this category.")}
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
      <p className="text-[10px] text-muted-foreground xl:col-span-2">
        Original questionnaire category scores use percentage Agree among valid
        Agree / Neutral / Disagree answers (pending HR scoring confirmation).
        Legacy sections retain their recorded rating/max basis and are used only
        where original question data is absent. eNPS recommendation is scored
        separately. Missing history is never filled.
      </p>
    </div>
  );
}
