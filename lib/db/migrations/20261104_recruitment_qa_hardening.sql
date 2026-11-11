-- Additive QA hardening. Review existing normalised-identity conflicts before applying.
-- No identities are rewritten or removed. This transaction refuses conflicting
-- legacy identities; reconcile them through approved HR procedures first.
-- CREATE INDEX can block writes: use an administrator-approved maintenance window.
-- Read-only preflight (returns counts, not identity values):
-- SELECT count(*) AS conflicting_identity_groups FROM (
--   SELECT upper(regexp_replace(nric,'[[:space:]-]','','g'))
--   FROM employees WHERE nric IS NOT NULL
--     AND upper(regexp_replace(nric,'[[:space:]-]','','g')) <> ''
--   GROUP BY 1 HAVING count(*) > 1
-- ) conflicts;
BEGIN;
CREATE UNIQUE INDEX IF NOT EXISTS employees_nric_normalized_unique
ON employees (upper(regexp_replace(nric,'[[:space:]-]','','g')))
WHERE nric IS NOT NULL
  AND upper(regexp_replace(nric,'[[:space:]-]','','g')) <> '';
-- Old files remain intact and nullable. HR must upload/verify a fresh signed
-- letter for an unaccepted offer when no version association exists.
ALTER TABLE hrms_recruitment_documents ADD COLUMN IF NOT EXISTS offer_id integer
  REFERENCES hrms_recruitment_offers(id);
CREATE INDEX IF NOT EXISTS recruitment_document_offer_idx ON hrms_recruitment_documents(offer_id);
CREATE OR REPLACE FUNCTION hrms_recruitment_document_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Recruitment documents are retained'; END IF;
 IF NEW.application_id IS DISTINCT FROM OLD.application_id OR NEW.offer_id IS DISTINCT FROM OLD.offer_id OR NEW.kind IS DISTINCT FROM OLD.kind OR NEW.version IS DISTINCT FROM OLD.version OR NEW.data IS DISTINCT FROM OLD.data OR NEW.sha256 IS DISTINCT FROM OLD.sha256 OR NEW.file_name IS DISTINCT FROM OLD.file_name OR NEW.mime_type IS DISTINCT FROM OLD.mime_type OR NEW.size IS DISTINCT FROM OLD.size OR NEW.uploaded_by IS DISTINCT FROM OLD.uploaded_by OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN RAISE EXCEPTION 'Document content and offer association are immutable; upload a new version'; END IF;
 RETURN NEW; END $$;
COMMIT;
