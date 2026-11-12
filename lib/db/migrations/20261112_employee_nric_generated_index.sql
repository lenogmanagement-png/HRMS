-- Forward migration: equivalent NRIC protection without an expression index.
-- Development only until the actual production binding, complete Publish diff,
-- maintenance window and recoverable production backup are separately approved.
-- Original values and the independent raw-NRIC unique constraint are untouched.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';
LOCK TABLE public.employees IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS nric_normalized text
  GENERATED ALWAYS AS (NULLIF(upper(regexp_replace(nric,'[[:space:]-]','','g')),'')) STORED;
DO $$
DECLARE expression text;
BEGIN
  SELECT pg_get_expr(d.adbin,d.adrelid) INTO expression
  FROM pg_attribute a JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
  WHERE a.attrelid='public.employees'::regclass AND a.attname='nric_normalized'
    AND a.attgenerated='s' AND a.atttypid='text'::regtype AND NOT a.attnotnull;
  IF expression IS DISTINCT FROM 'NULLIF(upper(regexp_replace(nric, ''[[:space:]-]''::text, ''''::text, ''g''::text)), ''''::text)' THEN
    RAISE EXCEPTION 'Unexpected normalized NRIC column definition; no index changed';
  END IF;
  IF (SELECT attcollation FROM pg_attribute WHERE attrelid='public.employees'::regclass AND attname='nric') IS DISTINCT FROM
     (SELECT attcollation FROM pg_attribute WHERE attrelid='public.employees'::regclass AND attname='nric_normalized') THEN
    RAISE EXCEPTION 'Original and generated NRIC collations differ; equivalence cannot be guaranteed';
  END IF;
  IF EXISTS(SELECT 1 FROM public.employees WHERE nric_normalized IS DISTINCT FROM NULLIF(upper(regexp_replace(nric,'[[:space:]-]','','g')),'')) THEN
    RAISE EXCEPTION 'Normalized NRIC equivalence check failed';
  END IF;
  IF EXISTS(SELECT 1 FROM pg_index WHERE indexrelid=to_regclass('public.employees_nric_normalized_unique') AND indrelid<>'public.employees'::regclass) THEN
    RAISE EXCEPTION 'Existing index belongs to an unexpected table';
  END IF;
END $$;
-- Both protections coexist until this new index has been built and validated.
CREATE UNIQUE INDEX IF NOT EXISTS employees_nric_normalized_column_unique
  ON public.employees (nric_normalized);
DO $$ BEGIN
  IF NOT EXISTS(
    SELECT 1 FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=i.indkey[0]
    WHERE i.indexrelid='public.employees_nric_normalized_column_unique'::regclass
      AND i.indrelid='public.employees'::regclass AND i.indisvalid AND i.indisready
      AND i.indisunique AND NOT i.indnullsnotdistinct AND i.indnkeyatts=1 AND i.indnatts=1
      AND i.indexprs IS NULL AND i.indpred IS NULL AND a.attname='nric_normalized'
      AND i.indcollation[0]=a.attcollation
      AND i.indclass[0]=(SELECT oid FROM pg_opclass WHERE opcname='text_ops' AND opcnamespace='pg_catalog'::regnamespace AND opcdefault AND opcmethod=(SELECT oid FROM pg_am WHERE amname='btree'))
  ) THEN RAISE EXCEPTION 'Replacement index is not valid equivalent uniqueness protection'; END IF;
END $$;
DROP INDEX IF EXISTS public.employees_nric_normalized_unique;
ALTER INDEX public.employees_nric_normalized_column_unique RENAME TO employees_nric_normalized_unique;
COMMIT;
