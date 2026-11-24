ALTER TABLE freelance_payroll_batches
  ADD COLUMN IF NOT EXISTS source_batch_id integer REFERENCES freelance_payroll_batches(id);

CREATE INDEX IF NOT EXISTS freelance_payroll_batch_source_idx
  ON freelance_payroll_batches(source_batch_id);
