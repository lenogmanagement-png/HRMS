-- Additive only; do not infer an employee's work base from their state.
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS work_based text;
