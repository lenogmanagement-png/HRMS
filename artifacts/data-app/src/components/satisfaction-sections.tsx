import { CARD_SURFACE } from "./report-ui";
import { SATISFACTION_HEADING, SATISFACTION_BADGE } from "./satisfaction-ui";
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
    <div className="grid gap-3 xl:grid-cols-[5fr_4fr]">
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
          className={`${CARD_SURFACE} min-w-0 p-4 space-y-3`}
        >
          <div>
            <h2 id={`category-${category}`} className={`${SATISFACTION_HEADING} min-h-[34px]`}>
              <span className={SATISFACTION_BADGE}>
                {index + 2}
              </span>
              {category} Section Satisfaction
            </h2>
            <p className="mt-1 text-[10.5px] text-muted-foreground">
              {category === "eNPS"
                ? "Employee Net Promoter Score"
                : "Employee Satisfaction Index"}{" "}
              · Section satisfaction
            </p>
          </div>
          <div
            className={`grid grid-cols-2 gap-2 ${category === "eNPS" ? "sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-3 2xl:grid-cols-5" : "sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-2 2xl:grid-cols-4"}`}
          >
            {SURVEY_SECTIONS.filter((s) => s.category === category).map(
              (section) => {
                const score = scores?.find((s) => s.id === section.id);
                const percentage = score?.percentage ?? null;
                const available = !loading && !error && percentage !== null;
                return (
                  <article
                    key={section.id}
                    className="min-w-0 rounded-md bg-surface-raised p-3 flex flex-col items-center text-center"
                    data-section={section.id}
                  >
                    <h3 className="text-[11px] font-medium leading-snug min-h-12 flex items-start justify-center">
                      {section.title}
                    </h3>
                    <div
                      className="relative w-20 h-20 sm:w-24 sm:h-24 my-2"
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
                            stroke="hsl(var(--primary))"
                            strokeWidth="10"
                            pathLength="100"
                            strokeDasharray={`${percentage} ${100 - percentage}`}
                            strokeLinecap="butt"
                          />
                        )}
                      </svg>
                      <div className="absolute inset-0 flex flex-col items-center justify-center">
                        <span className="font-display text-[24px] font-bold leading-none tabular-nums">
                          {available ? `${percentage}%` : "—"}
                        </span>
                        <span className="text-[10px] text-muted-foreground">
                          Satisfaction %
                        </span>
                      </div>
                    </div>
                    <p className="text-[10.5px] leading-relaxed text-muted-foreground">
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
