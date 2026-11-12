-- Reviewed development rollback only; never run automatically on production.
-- Restore expression protection before removing the generated-column index.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='120s';
LOCK TABLE public.employees IN SHARE ROW EXCLUSIVE MODE;
CREATE UNIQUE INDEX employees_nric_normalized_expression_rollback
ON public.employees (upper(regexp_replace(nric,'[[:space:]-]','','g')))
WHERE nric IS NOT NULL AND upper(regexp_replace(nric,'[[:space:]-]','','g'))<>'';
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_index WHERE indexrelid='public.employees_nric_normalized_expression_rollback'::regclass AND indisunique AND indisvalid AND indisready)
 THEN RAISE EXCEPTION 'Rollback expression index validation failed'; END IF;
END $$;
DROP INDEX public.employees_nric_normalized_unique;
ALTER INDEX public.employees_nric_normalized_expression_rollback RENAME TO employees_nric_normalized_unique;
ALTER TABLE public.employees DROP COLUMN nric_normalized;
COMMIT;
