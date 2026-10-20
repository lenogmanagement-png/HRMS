-- Additive only. Existing responses and rounds are retained without backfills.
BEGIN;
ALTER TABLE hrms_survey_responses ADD COLUMN IF NOT EXISTS import_key text;
CREATE UNIQUE INDEX IF NOT EXISTS hrms_survey_round_import_key_idx
  ON hrms_survey_responses (round_id, import_key);
CREATE TABLE IF NOT EXISTS hrms_survey_import_previews (
  token text PRIMARY KEY,
  user_id integer NOT NULL,
  round_id integer NOT NULL REFERENCES hrms_survey_rounds(id) ON DELETE CASCADE,
  expires_at timestamp NOT NULL,
  rows jsonb NOT NULL,
  duplicates integer NOT NULL,
  invalid integer NOT NULL,
  result jsonb
);
CREATE INDEX IF NOT EXISTS hrms_survey_import_expiry_idx
  ON hrms_survey_import_previews(expires_at);
COMMIT;
