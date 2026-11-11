-- ODOS contract names and their placement assignments (independent of locations).
CREATE TABLE IF NOT EXISTS external_contracts (
  id integer PRIMARY KEY,
  name text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS external_contract_placements (
  contract_id integer NOT NULL REFERENCES external_contracts(id) ON DELETE CASCADE,
  odos_manpower_id integer NOT NULL,
  PRIMARY KEY (contract_id, odos_manpower_id)
);
CREATE INDEX IF NOT EXISTS external_contract_placements_manpower_idx ON external_contract_placements(odos_manpower_id);
