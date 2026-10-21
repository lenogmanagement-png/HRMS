import {
  pgTable,
  jsonb,
  serial,
  text,
  integer,
  numeric,
  date,
  timestamp,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { SECTION_QUESTIONS, type SectionAnswers } from "../survey-sections";
import { employeesTable } from "./employees";
import { hrmsDepartmentsTable } from "./hrmsReference";

/**
 * A survey campaign. The prototype's trend chart was a bare list of period
 * labels ("Dec 20", "Jun 22", "Sep 25") with hardcoded scores; each of those
 * points becomes a round here, with its scores computed from real responses.
 */
export const hrmsSurveyRoundsTable = pgTable("hrms_survey_rounds", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  // Short label used on the trend axis, e.g. "Sep 25".
  periodLabel: text("period_label").notNull(),
  startDate: date("start_date"),
  endDate: date("end_date"),
  status: text("status").notNull().default("draft"), // draft | open | closed
  notes: text("notes"),

  /**
   * Historical rounds that predate this system have a published ENP/ESI but
   * no surviving individual responses. Recording the aggregate here keeps
   * the trend line intact without inventing responses to attribute to real
   * people. Live rounds leave these NULL and compute from actual responses —
   * reads must prefer computed values and only fall back to these.
   */
  recordedNps: integer("recorded_nps"),
  recordedEsi: numeric("recorded_esi", { precision: 3, scale: 2 }),
  recordedRespondents: integer("recorded_respondents"),

  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/**
 * Legacy employee-linked responses are preserved. New responses are anonymous
 * and use Department plus an opaque response token.
 *
 * `employeeId` is nullable so a round can accept genuinely anonymous
 * responses. Because of that — and because people change department between
 * rounds — `departmentId` is captured here as a snapshot rather than read
 * through the employee. That is deliberate denormalisation: it is the one
 * place in HRMS where joining to the person is either impossible or
 * undesirable, and a historical breakdown must reflect where someone sat at
 * the time they answered, not where they sit now.
 */
export const hrmsSurveyResponsesTable = pgTable(
  "hrms_survey_responses",
  {
    id: serial("id").primaryKey(),
    roundId: integer("round_id")
      .notNull()
      .references(() => hrmsSurveyRoundsTable.id, { onDelete: "cascade" }),
    employeeId: integer("employee_id").references(() => employeesTable.id, {
      onDelete: "set null",
    }),
    departmentId: integer("department_id").references(
      () => hrmsDepartmentsTable.id,
    ),

    // Standard NPS question, 0–10. Promoter 9–10, passive 7–8, detractor 0–6.
    npsScore: integer("nps_score"),
    // Legacy 1–5 index; original questionnaire percentage ×0.05 (0–5).
    // Original report percentages are computed from sectionAnswers before rounding.
    esiScore: numeric("esi_score", { precision: 3, scale: 2 }),
    comment: text("comment"),
    // Optional question answers on the same response; legacy responses stay intact.
    sectionAnswers: jsonb("section_answers").$type<SectionAnswers>(),
    // Opaque stable source response ID for repeat-safe anonymous Excel imports.
    importKey: text("import_key"),

    submittedAt: timestamp("submitted_at").notNull().defaultNow(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => ({
    roundIdx: index("hrms_survey_round_idx").on(t.roundId),
    onePerImportKey: uniqueIndex("hrms_survey_round_import_key_idx").on(
      t.roundId,
      t.importKey,
    ),
    // One response per person per round. Anonymous rows (NULL employeeId)
    // are exempt, since NULLs do not collide in a unique index.
    onePerEmployee: uniqueIndex("hrms_survey_round_employee_idx").on(
      t.roundId,
      t.employeeId,
    ),
  }),
);

export const SURVEY_STATUSES = ["draft", "open", "closed"] as const;

/** Temporary HR-only validation state; never counted as survey responses. */
export const hrmsSurveyImportPreviewsTable = pgTable(
  "hrms_survey_import_previews",
  {
    token: text("token").primaryKey(),
    userId: integer("user_id").notNull(),
    roundId: integer("round_id")
      .notNull()
      .references(() => hrmsSurveyRoundsTable.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at").notNull(),
    rows: jsonb("rows")
      .$type<(typeof hrmsSurveyResponsesTable.$inferInsert)[]>()
      .notNull(),
    duplicates: integer("duplicates").notNull(),
    invalid: integer("invalid").notNull(),
    result: jsonb("result").$type<{
      imported: number;
      duplicates: number;
      invalid: number;
    }>(),
  },
  (t) => ({
    expiryIdx: index("hrms_survey_import_expiry_idx").on(t.expiresAt),
  }),
);

/**
 * Minimum responses before a department breakdown is reported. Below this a
 * "by department" score can identify individuals — with two responses in a
 * three-person department, the scores are effectively attributable. Callers
 * must suppress groups under this threshold rather than round them.
 */
export const MIN_REPORTABLE_RESPONSES = 4;

/** Promoters − detractors, as a percentage of all scored responses. */
export function calculateNps(scores: number[]): number | null {
  const valid = scores.filter((s) => Number.isFinite(s) && s >= 0 && s <= 10);
  if (valid.length === 0) return null;
  const promoters = valid.filter((s) => s >= 9).length;
  const detractors = valid.filter((s) => s <= 6).length;
  return Math.round(((promoters - detractors) / valid.length) * 100);
}

export function classifyNps(
  score: number,
): "promoter" | "passive" | "detractor" {
  if (score >= 9) return "promoter";
  if (score >= 7) return "passive";
  return "detractor";
}

export const insertHrmsSurveyRoundSchema = createInsertSchema(
  hrmsSurveyRoundsTable,
  {
    name: z.string().min(1, "Name is required"),
    periodLabel: z.string().min(1, "Period label is required"),
    status: z.enum(SURVEY_STATUSES),
  },
)
  .omit({ id: true, createdAt: true, updatedAt: true })
  .partial({
    startDate: true,
    endDate: true,
    notes: true,
    recordedNps: true,
    recordedEsi: true,
    recordedRespondents: true,
  });

export const insertHrmsSurveyResponseSchema = createInsertSchema(
  hrmsSurveyResponsesTable,
  {
    npsScore: z.number().int().min(0).max(10).nullable(),
    esiScore: z.union([z.string(), z.number()]).nullable(),
    sectionAnswers: z
      .record(z.string(), z.number().min(1).max(5))
      .refine(
        (answers) =>
          Object.entries(answers).every(
            ([id, v]) =>
              SECTION_QUESTIONS.some((q) => q.id === id) &&
              (!(id.startsWith("enps_q") || /^esi_[abcd]\d+$/.test(id)) ||
                [1, 3, 5].includes(v)),
          ),
        "Unknown section question",
      )
      .nullable(),
  },
)
  .omit({ id: true, createdAt: true, submittedAt: true, importKey: true })
  .partial({
    employeeId: true,
    departmentId: true,
    npsScore: true,
    esiScore: true,
    comment: true,
    sectionAnswers: true,
  });

export type HrmsSurveyRound = typeof hrmsSurveyRoundsTable.$inferSelect;
export type HrmsSurveyResponse = typeof hrmsSurveyResponsesTable.$inferSelect;
