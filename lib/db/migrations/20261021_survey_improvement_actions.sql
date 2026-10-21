-- PREPARED ONLY — approval is required before applying this migration.
-- Adds independent HR-authored actions. Does not alter existing tables or records.
BEGIN;
CREATE TABLE hrms_survey_improvement_actions (
  id serial PRIMARY KEY,
  round_id integer NOT NULL REFERENCES hrms_survey_rounds(id) ON DELETE RESTRICT,
  issue text NOT NULL,
  action text NOT NULL,
  owner text NOT NULL,
  target_date date,
  status text NOT NULL DEFAULT 'not_started',
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT hrms_survey_improvement_action_status_check CHECK (status IN ('not_started', 'in_progress', 'completed', 'on_hold')),
  CONSTRAINT hrms_survey_improvement_action_issue_check CHECK (length(trim(issue)) BETWEEN 1 AND 2000),
  CONSTRAINT hrms_survey_improvement_action_text_check CHECK (length(trim(action)) BETWEEN 1 AND 4000),
  CONSTRAINT hrms_survey_improvement_action_owner_check CHECK (length(trim(owner)) BETWEEN 1 AND 200)
);
CREATE INDEX hrms_survey_improvement_action_round_idx ON hrms_survey_improvement_actions(round_id);
COMMIT;
