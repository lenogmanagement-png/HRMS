-- Links from the one-time ODOS import: the ODOS placement ids each person came from.
ALTER TABLE external_manpower ADD COLUMN IF NOT EXISTS odos_manpower_ids integer[] NOT NULL DEFAULT '{}';
CREATE INDEX IF NOT EXISTS external_manpower_odos_ids_idx ON external_manpower USING gin (odos_manpower_ids);
