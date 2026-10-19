-- Additive and opt-in. Does not alter or populate employees, attendance, certificates,
-- annual hour targets, session costs, or historical department assignments.
BEGIN;
CREATE TABLE IF NOT EXISTS hrms_training_budgets (
  id serial PRIMARY KEY,
  department_id integer NOT NULL REFERENCES hrms_departments(id),
  year integer NOT NULL CHECK (year BETWEEN 2024 AND 2100),
  amount numeric(14,2) NOT NULL CHECK (amount >= 0),
  updated_at timestamp NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS hrms_training_budget_department_year_idx ON hrms_training_budgets(department_id,year);
CREATE TABLE IF NOT EXISTS hrms_training_cost_allocations (
  id serial PRIMARY KEY,
  session_id integer NOT NULL REFERENCES hrms_training_sessions(id),
  department_id integer NOT NULL REFERENCES hrms_departments(id),
  amount numeric(14,2) NOT NULL CHECK (amount >= 0),
  updated_at timestamp NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS hrms_training_cost_session_department_idx ON hrms_training_cost_allocations(session_id,department_id);
COMMIT;
