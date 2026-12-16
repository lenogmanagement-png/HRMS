-- ECS payroll document review and approval (SOP). Additive: new tables only.
-- Run once in the Production Database SQL console before publishing. Safe to
-- run again.

CREATE TABLE IF NOT EXISTS ecs_sop_signatories (
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL,
  added_by integer NOT NULL,
  added_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ecs_sop_signatories_pkey PRIMARY KEY (user_id, role)
);

CREATE TABLE IF NOT EXISTS ecs_sop_people (
  code text PRIMARY KEY,
  manpower_id integer NOT NULL REFERENCES external_manpower(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ecs_sop_uploads (
  id serial PRIMARY KEY,
  file_name text NOT NULL,
  content bytea NOT NULL,
  sha256 text NOT NULL,
  period text NOT NULL,
  phase text NOT NULL,
  report jsonb NOT NULL,
  uploaded_by integer NOT NULL,
  uploaded_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ecs_sop_submissions (
  id serial PRIMARY KEY,
  reference text NOT NULL UNIQUE,
  period text NOT NULL,
  phase text NOT NULL,
  contract_code text NOT NULL,
  contract_name text NOT NULL,
  status text NOT NULL DEFAULT 'draft',
  initiator_id integer NOT NULL,
  reviewer_id integer,
  approver_id integer,
  current_version integer NOT NULL DEFAULT 1,
  linked_from_id integer,
  lock_version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ecs_sop_submissions_period_idx
  ON ecs_sop_submissions (period, contract_code, phase);
CREATE INDEX IF NOT EXISTS ecs_sop_submissions_status_idx
  ON ecs_sop_submissions (status);

CREATE TABLE IF NOT EXISTS ecs_sop_versions (
  submission_id integer NOT NULL REFERENCES ecs_sop_submissions(id) ON DELETE CASCADE,
  version integer NOT NULL,
  upload_id integer NOT NULL REFERENCES ecs_sop_uploads(id),
  lines jsonb NOT NULL,
  totals jsonb NOT NULL,
  total_pax integer NOT NULL,
  total_nett_sen bigint NOT NULL,
  prepared_by integer,
  prepared_at timestamptz,
  reviewer_id integer,
  approver_id integer,
  submitted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ecs_sop_versions_pkey PRIMARY KEY (submission_id, version)
);

CREATE TABLE IF NOT EXISTS ecs_sop_events (
  id serial PRIMARY KEY,
  submission_id integer NOT NULL,
  version integer NOT NULL,
  action text NOT NULL,
  actor_id integer NOT NULL,
  actor_name text NOT NULL,
  comment text NOT NULL DEFAULT '',
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ecs_sop_events_submission_idx
  ON ecs_sop_events (submission_id, id);

CREATE TABLE IF NOT EXISTS ecs_sop_access_log (
  id serial PRIMARY KEY,
  submission_id integer NOT NULL,
  user_id integer NOT NULL,
  action text NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ecs_sop_access_submission_idx
  ON ecs_sop_access_log (submission_id, id);

CREATE TABLE IF NOT EXISTS ecs_sop_final_pdfs (
  submission_id integer PRIMARY KEY REFERENCES ecs_sop_submissions(id),
  content bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ecs_sop_counters (
  year integer PRIMARY KEY,
  seq integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS ecs_sop_worker_months (
  id serial PRIMARY KEY,
  manpower_id integer NOT NULL REFERENCES external_manpower(id),
  period text NOT NULL,
  code text NOT NULL,
  contract_code text NOT NULL,
  status text NOT NULL,
  basic_submission_id integer NOT NULL,
  ot_submission_id integer NOT NULL,
  figures jsonb NOT NULL,
  hash text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ecs_sop_worker_month_unique UNIQUE (manpower_id, period)
);

-- Submitted versions, events, the access log and final PDFs never change.
-- The API installs the same guards at start (lib/ecsSopGuards.ts) in case the
-- tables were created by drizzle-kit push instead.
CREATE OR REPLACE FUNCTION ecs_sop_append_only() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'ECS payroll approval records cannot be changed (%).', TG_TABLE_NAME;
END $$;

CREATE OR REPLACE FUNCTION ecs_sop_version_frozen() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.submitted_at IS NOT NULL THEN
    RAISE EXCEPTION 'A submitted ECS payroll version cannot be changed.';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION ecs_sop_submission_kept() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'draft' OR EXISTS (
    SELECT 1 FROM ecs_sop_versions v
    WHERE v.submission_id = OLD.id AND v.submitted_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Only an unsubmitted ECS payroll draft can be deleted.';
  END IF;
  RETURN OLD;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ecs_sop_versions_frozen') THEN
    CREATE TRIGGER ecs_sop_versions_frozen BEFORE UPDATE OR DELETE ON ecs_sop_versions
      FOR EACH ROW EXECUTE FUNCTION ecs_sop_version_frozen();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ecs_sop_events_append_only') THEN
    CREATE TRIGGER ecs_sop_events_append_only BEFORE UPDATE OR DELETE ON ecs_sop_events
      FOR EACH ROW EXECUTE FUNCTION ecs_sop_append_only();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ecs_sop_access_append_only') THEN
    CREATE TRIGGER ecs_sop_access_append_only BEFORE UPDATE OR DELETE ON ecs_sop_access_log
      FOR EACH ROW EXECUTE FUNCTION ecs_sop_append_only();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ecs_sop_final_pdfs_append_only') THEN
    CREATE TRIGGER ecs_sop_final_pdfs_append_only BEFORE UPDATE OR DELETE ON ecs_sop_final_pdfs
      FOR EACH ROW EXECUTE FUNCTION ecs_sop_append_only();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ecs_sop_submissions_kept') THEN
    CREATE TRIGGER ecs_sop_submissions_kept BEFORE DELETE ON ecs_sop_submissions
      FOR EACH ROW EXECUTE FUNCTION ecs_sop_submission_kept();
  END IF;
END $$;
