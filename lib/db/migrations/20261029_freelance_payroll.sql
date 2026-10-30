CREATE TABLE IF NOT EXISTS freelance_manpower (
  id serial PRIMARY KEY, name text NOT NULL, nric text NOT NULL, bank_name text NOT NULL,
  bank_account text NOT NULL, position text NOT NULL, remark text NOT NULL,
  version integer NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS freelance_categories (
  id serial PRIMARY KEY, name text NOT NULL UNIQUE, department text NOT NULL,
  version integer NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS freelance_payroll (
  id serial PRIMARY KEY, manpower_id integer NOT NULL REFERENCES freelance_manpower(id),
  category_id integer NOT NULL REFERENCES freelance_categories(id), category_name text NOT NULL,
  details jsonb NOT NULL, year integer NOT NULL, subtotal numeric(14,2) NOT NULL,
  grand_total numeric(14,2) NOT NULL, source_key text,
  version integer NOT NULL DEFAULT 1,
  created_by integer REFERENCES users(id), updated_by integer REFERENCES users(id),
  approved_by integer REFERENCES users(id), approved_by_name text, approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
-- Negative net entries are legitimate corrections/reimbursements in the workbook.
ALTER TABLE freelance_payroll DROP CONSTRAINT IF EXISTS freelance_payroll_grand_total_check;
CREATE UNIQUE INDEX IF NOT EXISTS freelance_payroll_source_key_idx ON freelance_payroll(source_key);
CREATE INDEX IF NOT EXISTS freelance_payroll_year_idx ON freelance_payroll(year);
INSERT INTO freelance_categories(name, department) VALUES
 ('C24-001 PCMSB MTCE Services','Operation'),
 ('C24-006 PCFSSB Service Rotating','Project'),
 ('C25-008 PCMSB TNTS','Operation'), ('Project','Project'), ('Miscellaneous','NA'),
 ('C25-009 PCMSB Steam Trap Survey','Project'),
 ('C25-011 PCSB Supply and Servicing of Lifting Gear','Project'),
 ('C26-015 PCMSB Workshop Support Services','Operation'),
 ('C26-016 PCMSB Plant Operation Support Services','Operation')
ON CONFLICT(name) DO NOTHING;
