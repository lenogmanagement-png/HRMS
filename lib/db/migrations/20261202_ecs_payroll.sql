BEGIN;
CREATE TABLE IF NOT EXISTS ecs_payroll_contracts (
  number text PRIMARY KEY, name text NOT NULL, project_code text NOT NULL,
  active boolean NOT NULL DEFAULT true, defaults jsonb NOT NULL, version integer NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS ecs_payroll_manpower (
  staff_id text PRIMARY KEY, profile jsonb NOT NULL, effective_from date NOT NULL,
  version integer NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS ecs_payroll_assignments (
  staff_id text NOT NULL REFERENCES ecs_payroll_manpower(staff_id),
  effective_from date NOT NULL, effective_until date,
  contract_number text NOT NULL REFERENCES ecs_payroll_contracts(number),
  profile jsonb NOT NULL, PRIMARY KEY (staff_id, effective_from),
  CONSTRAINT ecs_payroll_assignment_range CHECK (effective_until IS NULL OR effective_until > effective_from)
);
CREATE INDEX IF NOT EXISTS ecs_payroll_assignment_contract_idx ON ecs_payroll_assignments(contract_number, effective_from);
CREATE TABLE IF NOT EXISTS ecs_payroll_cycles (
  id serial PRIMARY KEY, contract_number text NOT NULL REFERENCES ecs_payroll_contracts(number),
  contract_name text NOT NULL, project_code text NOT NULL, period text NOT NULL,
  config jsonb NOT NULL, state jsonb NOT NULL, version integer NOT NULL DEFAULT 1,
  created_by integer NOT NULL, approved_version integer,
  CONSTRAINT ecs_payroll_contract_period_unique UNIQUE (contract_number, period)
);
CREATE INDEX IF NOT EXISTS ecs_payroll_cycle_period_idx ON ecs_payroll_cycles(period);
CREATE TABLE IF NOT EXISTS ecs_payroll_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cycle_id integer NOT NULL REFERENCES ecs_payroll_cycles(id), name text NOT NULL,
  scope text NOT NULL, content bytea NOT NULL, uploaded_by integer NOT NULL, uploaded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ecs_payroll_document_cycle_idx ON ecs_payroll_documents(cycle_id);
CREATE TABLE IF NOT EXISTS ecs_payroll_audit (
  id serial PRIMARY KEY, cycle_id integer REFERENCES ecs_payroll_cycles(id), actor_id integer NOT NULL,
  actor_name text NOT NULL, action text NOT NULL, subject text NOT NULL,
  old_value jsonb, new_value jsonb, reason text NOT NULL DEFAULT '', at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ecs_payroll_audit_cycle_idx ON ecs_payroll_audit(cycle_id, id);
CREATE TABLE IF NOT EXISTS ecs_payroll_notifications (
  id serial PRIMARY KEY, cycle_id integer NOT NULL REFERENCES ecs_payroll_cycles(id), recipient_id integer NOT NULL,
  message text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), read_at timestamptz
);
CREATE INDEX IF NOT EXISTS ecs_payroll_notification_recipient_idx ON ecs_payroll_notifications(recipient_id, id);
CREATE TABLE IF NOT EXISTS ecs_payroll_import_previews (
  actor_id integer PRIMARY KEY, token uuid NOT NULL, fingerprint text NOT NULL, expires_at timestamptz NOT NULL
);
COMMIT;
