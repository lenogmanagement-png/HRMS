BEGIN;
CREATE TABLE IF NOT EXISTS fte_ics_permissions (
  user_id integer PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  access_mode text NOT NULL CHECK (access_mode IN ('none','view','edit')),
  initiator boolean NOT NULL DEFAULT false,
  hod boolean NOT NULL DEFAULT false,
  ceo boolean NOT NULL DEFAULT false,
  department_id integer REFERENCES hrms_departments(id),
  revision integer NOT NULL DEFAULT 1,
  CHECK (hod = (department_id IS NOT NULL)),
  CHECK (access_mode <> 'none' OR NOT (initiator OR hod OR ceo))
);

-- Retain actor and subject IDs even when an account is removed.
CREATE TABLE IF NOT EXISTS fte_ics_audit (
  id bigserial PRIMARY KEY,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  actor_id integer NOT NULL,
  event text NOT NULL,
  subject_id integer,
  resource_id text,
  details jsonb
);
COMMIT;
