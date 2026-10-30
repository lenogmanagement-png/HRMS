CREATE TABLE IF NOT EXISTS freelance_payroll_batches (
  id serial PRIMARY KEY,
  name text NOT NULL,
  records jsonb NOT NULL,
  total numeric(16,2) NOT NULL,
  created_by integer REFERENCES users(id),
  prepared_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE freelance_payroll ADD COLUMN IF NOT EXISTS batch_id integer
  REFERENCES freelance_payroll_batches(id);
CREATE INDEX IF NOT EXISTS freelance_payroll_batch_idx ON freelance_payroll(batch_id);
