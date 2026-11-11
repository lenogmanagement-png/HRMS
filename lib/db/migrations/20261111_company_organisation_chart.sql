-- Additive only. No employee/account/history/payroll writes or imported assignments.
-- Run ONLY using the disposable-cluster harness or a separately verified dev target.
CREATE TABLE hrms_org_positions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), title text NOT NULL,
  department_id integer REFERENCES hrms_departments(id),
  sub_department_id integer REFERENCES hrms_sub_departments(id),
  parent_id uuid REFERENCES hrms_org_positions(id), display_order integer NOT NULL DEFAULT 0,
  capacity integer NOT NULL DEFAULT 1, status text NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT org_position_not_self CHECK(id <> parent_id),
  CONSTRAINT org_position_capacity CHECK(capacity BETWEEN 1 AND 1000),
  CONSTRAINT org_position_status CHECK(status IN ('active','retired'))
);
CREATE INDEX org_position_parent_idx ON hrms_org_positions(parent_id);
CREATE TABLE hrms_org_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), position_id uuid NOT NULL REFERENCES hrms_org_positions(id),
  employee_id integer NOT NULL REFERENCES employees(id), manager_employee_id integer REFERENCES employees(id),
  started_at timestamptz NOT NULL DEFAULT now(), ended_at timestamptz,
  CONSTRAINT org_assignment_not_self CHECK(employee_id <> manager_employee_id)
);
CREATE UNIQUE INDEX org_employee_current_assignment ON hrms_org_assignments(employee_id) WHERE ended_at IS NULL;
CREATE INDEX org_assignment_position_idx ON hrms_org_assignments(position_id);
CREATE TABLE hrms_org_change_sets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), title text NOT NULL, base_version integer NOT NULL,
  operations jsonb NOT NULL, status text NOT NULL DEFAULT 'draft',
  created_by integer NOT NULL REFERENCES users(id), reviewed_by integer REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(), reviewed_at timestamptz,
  CONSTRAINT org_change_status CHECK(status IN ('draft','approved','rejected'))
);
CREATE TABLE hrms_org_audit_events (
  id serial PRIMARY KEY, change_set_id uuid NOT NULL REFERENCES hrms_org_change_sets(id),
  actor_id integer NOT NULL REFERENCES users(id), action text NOT NULL,
  before jsonb NOT NULL, after jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
