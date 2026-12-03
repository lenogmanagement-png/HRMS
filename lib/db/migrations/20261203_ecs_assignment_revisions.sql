BEGIN;

ALTER TABLE ecs_payroll_assignments
  ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS superseded boolean NOT NULL DEFAULT false;

DO $$
DECLARE
  old_primary_key text;
BEGIN
  SELECT conname INTO old_primary_key
  FROM pg_constraint
  WHERE conrelid = 'ecs_payroll_assignments'::regclass
    AND contype = 'p'
    AND cardinality(conkey) = 2;

  IF old_primary_key IS NOT NULL THEN
    EXECUTE format('ALTER TABLE ecs_payroll_assignments DROP CONSTRAINT %I', old_primary_key);
    ALTER TABLE ecs_payroll_assignments ADD CONSTRAINT ecs_payroll_assignments_pkey
      PRIMARY KEY (staff_id, effective_from, revision);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS ecs_payroll_assignment_current_date_idx
  ON ecs_payroll_assignments(staff_id, effective_from) WHERE NOT superseded;

COMMIT;
