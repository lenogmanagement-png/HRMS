-- Additive only. No backfill: historical overall ratings cannot stand in for section answers.
ALTER TABLE hrms_survey_responses ADD COLUMN IF NOT EXISTS section_answers jsonb;
