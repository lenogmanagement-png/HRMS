-- ECS payroll: one ECS contract code (C26-015) may be linked to more than one
-- ODOS master contract; each worker's month then goes to the one picked for them.
-- Additive and safe to rerun. Apply after 20261216_ecs_sop_contract_links.sql.
ALTER TABLE ecs_sop_contract_links ADD COLUMN IF NOT EXISTS others jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE ecs_sop_worker_months ADD COLUMN IF NOT EXISTS odos_contract_id integer;
