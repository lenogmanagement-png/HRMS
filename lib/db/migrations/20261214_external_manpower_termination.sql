-- Termination instead of delete for the External Manpower Database. Additive.
ALTER TABLE external_manpower ADD COLUMN IF NOT EXISTS last_working_day date;
ALTER TABLE external_manpower ADD COLUMN IF NOT EXISTS termination_reason text;
ALTER TABLE external_manpower ADD COLUMN IF NOT EXISTS termination_note text NOT NULL DEFAULT '';
ALTER TABLE external_manpower ADD COLUMN IF NOT EXISTS terminated_by integer REFERENCES users(id);
ALTER TABLE external_manpower ADD COLUMN IF NOT EXISTS terminated_at timestamptz;
ALTER TABLE external_manpower ADD COLUMN IF NOT EXISTS rehired_on date;

-- Append only history. No foreign key to the person, so a deleted record's
-- history stays readable.
CREATE TABLE IF NOT EXISTS external_manpower_events (
  id serial PRIMARY KEY,
  manpower_id integer NOT NULL,
  person_name text NOT NULL,
  action text NOT NULL,
  reason text NOT NULL DEFAULT '',
  note text NOT NULL DEFAULT '',
  before jsonb,
  after jsonb,
  actor_id integer,
  actor_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS external_manpower_events_person_idx
  ON external_manpower_events (manpower_id, created_at);

CREATE OR REPLACE FUNCTION external_manpower_events_append_only() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'External manpower history is append only';
END $$;
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgname = 'external_manpower_events_append_only'
  ) THEN
    CREATE TRIGGER external_manpower_events_append_only
      BEFORE UPDATE OR DELETE ON external_manpower_events
      FOR EACH ROW EXECUTE FUNCTION external_manpower_events_append_only();
  END IF;
END $$;
