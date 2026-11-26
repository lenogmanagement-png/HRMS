CREATE TABLE IF NOT EXISTS freelance_payroll_groups (
  id serial PRIMARY KEY,
  category_id integer NOT NULL REFERENCES freelance_categories(id),
  reference text NOT NULL,
  reference_key text NOT NULL,
  year integer NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  month integer NOT NULL CHECK (month BETWEEN 1 AND 12),
  CONSTRAINT freelance_payroll_group_scope_key UNIQUE (category_id, reference_key, year, month)
);

ALTER TABLE freelance_payroll
  ADD COLUMN IF NOT EXISTS group_id integer REFERENCES freelance_payroll_groups(id);

CREATE INDEX IF NOT EXISTS freelance_payroll_group_idx
  ON freelance_payroll(group_id);
