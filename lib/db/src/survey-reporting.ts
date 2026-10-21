/** Reporting conventions shared by sidebar and dashboard. No employee identity is returned. */
export function formatEsiPercentage(
  percentage: number | null | undefined,
  index?: number | null,
) {
  const value = percentage ?? (index == null ? null : index * 20);
  return value == null || !Number.isFinite(value)
    ? "—"
    : `${Math.round(value * 10) / 10}%`;
}
export function surveyFindings(
  scores: readonly {
    id: string;
    category: string;
    title: string;
    percentage: number | null;
  }[],
) {
  // Compare like questionnaires; never rank eNPS and ESI on the same list.
  return (["eNPS", "ESI"] as const).map((category) => {
    const available = scores.filter(
      (s) => s.category === category && s.percentage !== null,
    );
    const sorted = [...available].sort((a, b) => b.percentage! - a.percentage!);
    const comparable =
      sorted.length >= 2 && sorted[0].percentage !== sorted.at(-1)!.percentage;
    return {
      category,
      available: available.length,
      highest: comparable ? sorted[0] : null,
      lowest: comparable ? sorted.at(-1)! : null,
      reason:
        sorted.length < 2
          ? "At least two category scores are needed for comparison."
          : !comparable
            ? "Available category scores are tied."
            : null,
    };
  });
}
export function surveyParticipation(
  a: {
    responses: number;
    nps_responses: number;
    esi_responses: number;
    unique_respondents: number | null;
  },
  minimum = 0,
) {
  const visible = (n: number) => (n >= minimum ? n : null);
  return {
    enpsResponses: visible(a.nps_responses),
    esiResponses: visible(a.esi_responses),
    uniqueRespondents:
      a.unique_respondents == null ? null : visible(a.unique_respondents),
    responseRate: null,
    eligibleWorkforce: null,
    responseRateReason:
      "No verified eligible-workforce denominator is recorded for this survey round.",
    respondentBasis:
      a.unique_respondents == null
        ? "Anonymous questionnaire submissions cannot establish unique employees."
        : "Distinct legacy respondents; no identities are exposed.",
  };
}
export function respondentDisplay(
  summary:
    | {
        uniqueRespondents?: number | null;
        enpsResponses?: number | null;
        esiResponses?: number | null;
      }
    | null
    | undefined,
) {
  if (summary?.uniqueRespondents != null)
    return String(summary.uniqueRespondents);
  if (summary?.enpsResponses == null && summary?.esiResponses == null)
    return "—";
  return `${summary?.enpsResponses ?? "—"} eNPS / ${summary?.esiResponses ?? "—"} ESI`;
}
