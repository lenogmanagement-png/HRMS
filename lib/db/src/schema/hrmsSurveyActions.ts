import {
  pgTable,
  serial,
  integer,
  text,
  date,
  timestamp,
  index,
  check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { hrmsSurveyRoundsTable } from "./hrmsSurvey";

/** HR-authored actions only. No respondent or response identifiers are stored. */
export const hrmsSurveyActionsTable = pgTable(
  "hrms_survey_improvement_actions",
  {
    id: serial("id").primaryKey(),
    roundId: integer("round_id")
      .notNull()
      .references(() => hrmsSurveyRoundsTable.id, { onDelete: "restrict" }),
    issue: text("issue").notNull(),
    action: text("action").notNull(),
    owner: text("owner").notNull(),
    targetDate: date("target_date"),
    status: text("status").notNull().default("not_started"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => ({
    roundIdx: index("hrms_survey_improvement_action_round_idx").on(t.roundId),
    statusCheck: check(
      "hrms_survey_improvement_action_status_check",
      sql`${t.status} IN ('not_started', 'in_progress', 'completed', 'on_hold')`,
    ),
    issueCheck: check(
      "hrms_survey_improvement_action_issue_check",
      sql`length(trim(${t.issue})) BETWEEN 1 AND 2000`,
    ),
    actionCheck: check(
      "hrms_survey_improvement_action_text_check",
      sql`length(trim(${t.action})) BETWEEN 1 AND 4000`,
    ),
    ownerCheck: check(
      "hrms_survey_improvement_action_owner_check",
      sql`length(trim(${t.owner})) BETWEEN 1 AND 200`,
    ),
  }),
);
