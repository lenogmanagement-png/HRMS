-- Additive only: no defaults, backfill, or changes to employee assignments.
ALTER TABLE employees
  ADD COLUMN IF NOT EXISTS probation_months integer,
  ADD COLUMN IF NOT EXISTS edp_due_date date,
  ADD COLUMN IF NOT EXISTS edp_completed_date date;
