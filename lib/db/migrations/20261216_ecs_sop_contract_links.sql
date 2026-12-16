-- ECS payroll: link each ECS contract code (C26-015) to its ODOS master contract.
-- Additive and safe to rerun. Apply after 20261216_ecs_sop.sql.
CREATE TABLE IF NOT EXISTS ecs_sop_contract_links (
  contract_code text PRIMARY KEY,
  odos_contract_id integer NOT NULL,
  odos_label text NOT NULL,
  odos_ctr_number text,
  updated_by integer NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
