CREATE INDEX IF NOT EXISTS freelance_payroll_manpower_idx
  ON freelance_payroll (manpower_id);

CREATE TABLE IF NOT EXISTS freelance_payroll_payslips (
  payroll_id integer NOT NULL,
  version integer NOT NULL,
  fingerprint text NOT NULL,
  pdf bytea NOT NULL,
  generated_by integer REFERENCES users (id) ON DELETE SET NULL,
  generated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (payroll_id, version)
);
