ALTER TABLE freelance_payroll_batches
  ADD COLUMN IF NOT EXISTS approved_by integer REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS approved_by_name text,
  ADD COLUMN IF NOT EXISTS approved_at timestamptz;
-- Entry-level historical approvals do not approve a batch.
