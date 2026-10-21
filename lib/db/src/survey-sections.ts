import { ORIGINAL_QUESTIONS } from "./survey-questionnaire";
export {
  ORIGINAL_QUESTIONS,
  agreementPercentage,
} from "./survey-questionnaire";
/** Stable question IDs are persisted on the existing response, never inferred from comments. */
export interface SurveySectionDefinition {
  id: string;
  category: "eNPS" | "ESI";
  title: string;
  questions: readonly { id: string; label: string; source?: "npsScore" }[];
}
const LEGACY_SECTIONS: readonly SurveySectionDefinition[] = [
  {
    id: "enps-culture",
    category: "eNPS",
    title: "Culture & Environment",
    questions: [
      {
        id: "enps_culture_v1",
        label: "I feel included and supported by our company culture.",
      },
    ],
  },
  {
    id: "enps-teamwork",
    category: "eNPS",
    title: "Leadership & Teamwork",
    questions: [
      {
        id: "enps_teamwork_v1",
        label: "Our leaders and teams collaborate effectively.",
      },
    ],
  },
  {
    id: "enps-growth",
    category: "eNPS",
    title: "Growth & Development",
    questions: [
      {
        id: "enps_growth_v1",
        label: "I have opportunities to learn and grow here.",
      },
    ],
  },
  {
    id: "enps-rewards",
    category: "eNPS",
    title: "Rewards & Well-being",
    questions: [
      {
        id: "enps_rewards_v1",
        label: "My rewards and well-being are supported at work.",
      },
    ],
  },
  {
    id: "enps-advocacy",
    category: "eNPS",
    title: "Advocacy & Company Promotion",
    questions: [
      {
        id: "npsScore",
        label:
          "How likely are you to recommend this company as a place to work?",
        source: "npsScore",
      },
    ],
  },
  {
    id: "esi-leadership",
    category: "ESI",
    title: "Leadership & Management",
    questions: [
      {
        id: "esi_leadership_v1",
        label: "I am satisfied with the guidance and support from management.",
      },
    ],
  },
  {
    id: "esi-environment",
    category: "ESI",
    title: "Work Environment",
    questions: [
      {
        id: "esi_environment_v1",
        label: "I am satisfied with my working environment and resources.",
      },
    ],
  },
  {
    id: "esi-client",
    category: "ESI",
    title: "Client & Service Delivery",
    questions: [
      {
        id: "esi_client_v1",
        label:
          "I am satisfied with our ability to deliver quality service to clients.",
      },
    ],
  },
  {
    id: "esi-role",
    category: "ESI",
    title: "Job Satisfaction & Role",
    questions: [
      {
        id: "esi_role_v1",
        label: "I am satisfied with my role and responsibilities.",
      },
    ],
  },
];

export const SURVEY_SECTIONS: readonly SurveySectionDefinition[] =
  LEGACY_SECTIONS.map((section) => ({
    ...section,
    questions: [
      ...section.questions,
      ...ORIGINAL_QUESTIONS.filter((q) => q.section === section.id),
    ],
  }));

export type SectionAnswers = Record<string, number>;
export const SECTION_QUESTIONS = SURVEY_SECTIONS.flatMap(
  (s) => s.questions,
).filter((q) => q.id !== "npsScore");
export interface SectionResponse {
  npsScore: number | null;
  sectionAnswers?: SectionAnswers | null;
}

/** Original questionnaire: percentage Agree among valid agreement answers.
 * Legacy questions retain their rating/max convention. These percentages
 * describe satisfaction, not the signed promoters-minus-detractors summary score.
 * Missing/invalid answers never become zero or borrow an overall/historical score.
 */
export function calculateSurveySections(
  responses: SectionResponse[],
  minimumRespondents = 0,
) {
  return SURVEY_SECTIONS.map((section) => {
    const ratings: number[] = [];
    let respondents = 0;
    const originals = ORIGINAL_QUESTIONS.filter(
      (q) => q.section === section.id,
    );
    const hasOriginal = responses.some((r) =>
      originals.some((q) => r.sectionAnswers?.[q.id] !== undefined),
    );
    const questions = (
      hasOriginal
        ? originals
        : section.questions.filter((q) => !originals.some((o) => o.id === q.id))
    ).filter((q) => q.id !== "npsScore");
    for (const response of responses) {
      let answered = false;
      for (const question of questions) {
        const nps = question.id === "npsScore";
        const value = nps
          ? response.npsScore
          : response.sectionAnswers?.[question.id];
        if (
          typeof value !== "number" ||
          !Number.isFinite(value) ||
          value < (nps ? 0 : 1) ||
          value > (nps ? 10 : 5)
        )
          continue;
        if (hasOriginal && ![1, 3, 5].includes(value)) continue;
        ratings.push(
          hasOriginal
            ? value === 5
              ? 100
              : 0
            : (value / (nps ? 10 : 5)) * 100,
        );
        answered = true;
      }
      if (answered) respondents++;
    }
    const reportable = respondents >= minimumRespondents;
    return {
      reportable,
      dataStatus: !reportable
        ? ("withheld" as const)
        : ratings.length
          ? ("available" as const)
          : ("missing-questions" as const),
      missingReason: ratings.length
        ? null
        : "No valid question-level answers are stored for this category. Overall scores cannot supply category answers.",
      suppressedReason:
        !reportable && respondents > 0
          ? `Fewer than ${minimumRespondents} responses — scores withheld to protect respondent anonymity.`
          : null,
      id: section.id,
      category: section.category,
      title: section.title,
      percentage:
        reportable && ratings.length
          ? Math.round(
              (ratings.reduce((a, b) => a + b, 0) / ratings.length) * 10,
            ) / 10
          : null,
      answers: ratings.length,
      respondents,
    };
  });
}
export type SurveySectionScore = Omit<
  ReturnType<typeof calculateSurveySections>[number],
  "answers" | "respondents"
> & {
  answers: number | null;
  respondents: number | null;
};
export {
  formatEsiPercentage,
  surveyFindings,
  surveyParticipation,
  respondentDisplay,
} from "./survey-reporting";
