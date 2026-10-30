-- External Administration: project locations and the external manpower master table.
CREATE TABLE IF NOT EXISTS project_locations (
  id serial PRIMARY KEY, name text NOT NULL UNIQUE, remark text NOT NULL DEFAULT '',
  version integer NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS external_manpower (
  id serial PRIMARY KEY, name text NOT NULL,
  project_location_id integer REFERENCES project_locations(id) ON DELETE RESTRICT,
  contract_pic text NOT NULL DEFAULT '', contract_term text NOT NULL,
  ic_number text NOT NULL DEFAULT '', age integer, phone text NOT NULL DEFAULT '',
  position text NOT NULL DEFAULT '', level text NOT NULL,
  basic_salary numeric(12,2) NOT NULL DEFAULT 0, basic_epf numeric(12,2) NOT NULL DEFAULT 0,
  basic_socso numeric(12,2) NOT NULL DEFAULT 0, basic_eis numeric(12,2) NOT NULL DEFAULT 0,
  other_allowances numeric(12,2) NOT NULL DEFAULT 0,
  contract_start_date date, contract_end_date date, remark text NOT NULL DEFAULT '',
  version integer NOT NULL DEFAULT 1,
  created_by integer REFERENCES users(id), updated_by integer REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS external_manpower_location_idx ON external_manpower(project_location_id);
CREATE INDEX IF NOT EXISTS external_manpower_updated_idx ON external_manpower(updated_at);
