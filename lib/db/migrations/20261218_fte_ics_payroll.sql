-- FTE & ICS payroll review and approval inside HRMS. Additive: new tables,
-- functions and triggers only. Nothing existing is changed or dropped.
-- Run once in the Development Database and the Production Database SQL
-- consoles before publishing. Safe to run again.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- One reviewer per payroll department: the primary key keeps it to one.
CREATE TABLE IF NOT EXISTS fte_ics_reviewers (
  department text PRIMARY KEY
    CONSTRAINT fte_ics_reviewers_department_check
    CHECK (department IN ('operation','hr','finance','project','smt')),
  user_id integer NOT NULL
    CONSTRAINT fte_ics_reviewers_user_id_users_id_fk REFERENCES users(id) ON DELETE CASCADE,
  assigned_by integer NOT NULL,
  assigned_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS fte_ics_cycles (
  id serial PRIMARY KEY,
  reference text NOT NULL CONSTRAINT fte_ics_cycles_reference_unique UNIQUE,
  company text NOT NULL CONSTRAINT fte_ics_cycles_company_check CHECK (company IN ('LSB','LPS')),
  period text NOT NULL CONSTRAINT fte_ics_cycles_period_check CHECK (period ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'),
  status text NOT NULL DEFAULT 'preparing'
    CONSTRAINT fte_ics_cycles_status_check CHECK (status IN ('preparing','with_ceo','approved')),
  round integer NOT NULL DEFAULT 0,
  lock_version integer NOT NULL DEFAULT 1,
  created_by integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  approved_at timestamptz,
  CONSTRAINT fte_ics_cycles_company_period UNIQUE (company, period)
);

CREATE TABLE IF NOT EXISTS fte_ics_departments (
  id serial PRIMARY KEY,
  cycle_id integer NOT NULL
    CONSTRAINT fte_ics_departments_cycle_id_fte_ics_cycles_id_fk REFERENCES fte_ics_cycles(id),
  department text NOT NULL
    CONSTRAINT fte_ics_departments_department_check
    CHECK (department IN ('operation','hr','finance','project','smt')),
  status text NOT NULL DEFAULT 'draft'
    CONSTRAINT fte_ics_departments_status_check
    CHECK (status IN ('draft','with_reviewer','returned','reviewed','not_applicable')),
  draft jsonb NOT NULL,
  version integer NOT NULL DEFAULT 0,
  return_reason text,
  returned_by text,
  lock_version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fte_ics_departments_cycle_department UNIQUE (cycle_id, department)
);

CREATE TABLE IF NOT EXISTS fte_ics_dept_versions (
  department_id integer NOT NULL
    CONSTRAINT fte_ics_dept_versions_department_id_fte_ics_departments_id_fk REFERENCES fte_ics_departments(id),
  version integer NOT NULL,
  parts jsonb NOT NULL,
  totals jsonb NOT NULL,
  submitted_by integer NOT NULL,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  reviewer_id integer,
  reviewed_at timestamptz,
  review_note text,
  CONSTRAINT fte_ics_dept_versions_department_id_version_pk PRIMARY KEY (department_id, version)
);

CREATE TABLE IF NOT EXISTS fte_ics_files (
  id serial PRIMARY KEY,
  cycle_id integer NOT NULL
    CONSTRAINT fte_ics_files_cycle_id_fte_ics_cycles_id_fk REFERENCES fte_ics_cycles(id),
  department text NOT NULL,
  file_name text NOT NULL,
  size integer NOT NULL,
  sha256 text NOT NULL,
  key_id text NOT NULL,
  iv bytea NOT NULL,
  tag bytea NOT NULL,
  content bytea NOT NULL,
  uploaded_by integer NOT NULL,
  uploaded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fte_ics_files_cycle_idx
  ON fte_ics_files (cycle_id, department);

CREATE TABLE IF NOT EXISTS fte_ics_ceo_rounds (
  cycle_id integer NOT NULL
    CONSTRAINT fte_ics_ceo_rounds_cycle_id_fte_ics_cycles_id_fk REFERENCES fte_ics_cycles(id),
  round integer NOT NULL,
  rows jsonb NOT NULL,
  totals jsonb NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now(),
  decision text CONSTRAINT fte_ics_ceo_rounds_decision_check CHECK (decision IN ('approved','rejected')),
  decided_by integer,
  decided_at timestamptz,
  reason text,
  returned_departments jsonb,
  pdf_key_id text,
  pdf_iv bytea,
  pdf_tag bytea,
  pdf bytea,
  CONSTRAINT fte_ics_ceo_rounds_cycle_id_round_pk PRIMARY KEY (cycle_id, round)
);

CREATE TABLE IF NOT EXISTS fte_ics_events (
  id serial PRIMARY KEY,
  cycle_id integer NOT NULL,
  department text,
  action text NOT NULL,
  actor_id integer NOT NULL,
  actor_name text NOT NULL,
  comment text NOT NULL DEFAULT '',
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fte_ics_events_cycle_idx
  ON fte_ics_events (cycle_id, id);

-- Every employee line of an approved company report.
CREATE TABLE IF NOT EXISTS fte_ics_approved_lines (
  id serial PRIMARY KEY,
  cycle_id integer NOT NULL
    CONSTRAINT fte_ics_approved_lines_cycle_id_fte_ics_cycles_id_fk REFERENCES fte_ics_cycles(id),
  round integer NOT NULL,
  reference text NOT NULL,
  company text NOT NULL,
  period text NOT NULL,
  department text NOT NULL,
  code text NOT NULL,
  name text NOT NULL,
  employee_id integer,
  figures jsonb NOT NULL,
  addition_items jsonb NOT NULL,
  deduction_items jsonb NOT NULL,
  nett_sen bigint NOT NULL,
  total_cost_sen bigint NOT NULL,
  approved_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS fte_ics_approved_lines_period_idx
  ON fte_ics_approved_lines (period, company);
CREATE INDEX IF NOT EXISTS fte_ics_approved_lines_code_idx
  ON fte_ics_approved_lines (code);

-- Guards. Payroll records are never deleted; events and files never change;
-- a reviewed version and a decided CEO round are frozen.
CREATE OR REPLACE FUNCTION fte_ics_append_only() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'FTE & ICS payroll records cannot be changed or deleted (%).', TG_TABLE_NAME;
END $$;

CREATE OR REPLACE FUNCTION fte_ics_no_delete() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'FTE & ICS payroll records cannot be deleted (%).', TG_TABLE_NAME;
END $$;

CREATE OR REPLACE FUNCTION fte_ics_version_frozen() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.reviewed_at IS NOT NULL
     OR NEW.parts IS DISTINCT FROM OLD.parts
     OR NEW.totals IS DISTINCT FROM OLD.totals
     OR NEW.submitted_by IS DISTINCT FROM OLD.submitted_by
     OR NEW.submitted_at IS DISTINCT FROM OLD.submitted_at
     OR NEW.department_id IS DISTINCT FROM OLD.department_id
     OR NEW.version IS DISTINCT FROM OLD.version THEN
    RAISE EXCEPTION 'A sent FTE & ICS department version cannot be changed.';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION fte_ics_round_frozen() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.decision IS NOT NULL
     OR NEW.rows IS DISTINCT FROM OLD.rows
     OR NEW.totals IS DISTINCT FROM OLD.totals
     OR NEW.sent_at IS DISTINCT FROM OLD.sent_at THEN
    RAISE EXCEPTION 'A CEO round that was sent or decided cannot be changed.';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE TRIGGER fte_ics_events_append_only
  BEFORE UPDATE OR DELETE ON fte_ics_events
  FOR EACH ROW EXECUTE FUNCTION fte_ics_append_only();
CREATE OR REPLACE TRIGGER fte_ics_files_append_only
  BEFORE UPDATE OR DELETE ON fte_ics_files
  FOR EACH ROW EXECUTE FUNCTION fte_ics_append_only();
CREATE OR REPLACE TRIGGER fte_ics_approved_lines_append_only
  BEFORE UPDATE OR DELETE ON fte_ics_approved_lines
  FOR EACH ROW EXECUTE FUNCTION fte_ics_append_only();
CREATE OR REPLACE TRIGGER fte_ics_versions_frozen
  BEFORE UPDATE ON fte_ics_dept_versions
  FOR EACH ROW EXECUTE FUNCTION fte_ics_version_frozen();
CREATE OR REPLACE TRIGGER fte_ics_versions_kept
  BEFORE DELETE ON fte_ics_dept_versions
  FOR EACH ROW EXECUTE FUNCTION fte_ics_no_delete();
CREATE OR REPLACE TRIGGER fte_ics_rounds_frozen
  BEFORE UPDATE ON fte_ics_ceo_rounds
  FOR EACH ROW EXECUTE FUNCTION fte_ics_round_frozen();
CREATE OR REPLACE TRIGGER fte_ics_rounds_kept
  BEFORE DELETE ON fte_ics_ceo_rounds
  FOR EACH ROW EXECUTE FUNCTION fte_ics_no_delete();
CREATE OR REPLACE TRIGGER fte_ics_cycles_kept
  BEFORE DELETE ON fte_ics_cycles
  FOR EACH ROW EXECUTE FUNCTION fte_ics_no_delete();
CREATE OR REPLACE TRIGGER fte_ics_departments_kept
  BEFORE DELETE ON fte_ics_departments
  FOR EACH ROW EXECUTE FUNCTION fte_ics_no_delete();
COMMIT;
