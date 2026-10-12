-- Additive only: no default or backfill; existing requests keep a NULL location.
ALTER TABLE public.hrms_recruitment_requests
  ADD COLUMN IF NOT EXISTS work_location text;
