-- Backward compatible; preserve all existing courses, attendance and competency rows.
BEGIN;
ALTER TABLE hrms_training_records
  ALTER COLUMN course_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS training_name text,
  ADD COLUMN IF NOT EXISTS certificate_required boolean,
  ADD COLUMN IF NOT EXISTS certificate_received boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS hrms_training_employee_session_idx
  ON hrms_training_records(employee_id, session_id);
CREATE TABLE IF NOT EXISTS hrms_training_documents (
  record_id integer PRIMARY KEY REFERENCES hrms_training_records(id) ON DELETE CASCADE,
  file_name text NOT NULL,
  mime_type text NOT NULL CHECK (mime_type IN ('application/pdf', 'image/jpeg', 'image/png')),
  size integer NOT NULL CHECK (size > 0 AND size <= 5242880),
  data text NOT NULL,
  updated_at timestamp NOT NULL DEFAULT now()
);
COMMIT;
