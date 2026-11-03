-- Existing checked boxes represent Approved; only Approved completes a month.
ALTER TABLE external_document_submissions ADD COLUMN IF NOT EXISTS status text;
UPDATE external_document_submissions
SET status = CASE WHEN received THEN 'Approved' ELSE 'Not Available' END
WHERE status IS NULL;
ALTER TABLE external_document_submissions ALTER COLUMN status SET DEFAULT 'Not Available';
ALTER TABLE external_document_submissions ALTER COLUMN status SET NOT NULL;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'external_document_submissions'::regclass AND conname = 'external_document_submissions_status_check') THEN
    ALTER TABLE external_document_submissions ADD CONSTRAINT external_document_submissions_status_check
      CHECK (status IN ('Not Available', 'Pending', 'Received', 'Returned', 'Approved'));
  END IF;
END $$;
