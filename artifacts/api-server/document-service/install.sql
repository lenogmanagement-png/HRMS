-- Run as a dedicated owner, never the web application role.
-- fte_processor is a separate, non-owner role provisioned by the operator.
BEGIN;
CREATE SCHEMA fte_private;
REVOKE ALL ON SCHEMA fte_private FROM PUBLIC;
SET LOCAL search_path = fte_private, pg_catalog;

-- The service never gets session tokens, passwords, email addresses or role exemptions.
CREATE VIEW eligibility AS
SELECT p.user_id AS "userId", p.access_mode AS mode, p.initiator, p.hod, p.ceo,
       p.department_id AS "departmentId", p.revision,
       ARRAY(SELECT d.department_id FROM public.fte_ics_hod_departments d
             WHERE d.user_id=p.user_id ORDER BY d.department_id) AS "departmentIds"
FROM public.fte_ics_permissions p JOIN public.users u ON p.user_id=u.id
WHERE u.status='approved' AND u.id > 0 AND p.access_mode IN ('view','edit');

-- Written only by the independent payroll workflow authority. No PDFs or totals.
CREATE TABLE batches (
  id uuid PRIMARY KEY,
  month text NOT NULL,
  status text NOT NULL CHECK(status IN ('pending','approved','rejected')),
  approver_id integer NOT NULL,
  departments integer[] NOT NULL
);
CREATE TABLE summaries (
  id uuid NOT NULL,
  version integer NOT NULL CHECK(version>0),
  state jsonb NOT NULL,
  batch_id uuid REFERENCES batches(id),
  PRIMARY KEY (id,version),
  CHECK (state ?& ARRAY['id','version','month','departmentId','initiatorId','pdfId','sourceFileId','status']
     AND state->>'id'=id::text AND (state->>'version')::integer=version)
);
CREATE INDEX ON summaries(batch_id);
CREATE TABLE objects (
  file_id uuid PRIMARY KEY,
  summary_id uuid NOT NULL,
  version integer NOT NULL,
  kind text NOT NULL CHECK(kind IN ('source','summary')),
  uploader integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  ciphertext bytea NOT NULL CHECK(octet_length(ciphertext) BETWEEN 1 AND 16777216),
  nonce bytea NOT NULL CHECK(octet_length(nonce)=12),
  tag bytea NOT NULL CHECK(octet_length(tag)=16),
  wrapped text NOT NULL CHECK(wrapped LIKE 'vault:v%:%'),
  FOREIGN KEY(summary_id,version) REFERENCES summaries(id,version),
  UNIQUE(summary_id,version,kind)
);
CREATE TABLE audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  actor_id integer,
  event text NOT NULL,
  summary_id uuid,
  version integer,
  kind text,
  fingerprint text,
  database_login name NOT NULL DEFAULT session_user
);

-- Optional support access. The operator must grant EXECUTE to a named
-- individual login. The function returns no routing details or stored bytes.
CREATE FUNCTION inspect_metadata(target uuid, target_version integer)
RETURNS TABLE(kind text,created_at timestamptz) LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,fte_private AS $$
BEGIN
  INSERT INTO audit(event,summary_id,version) VALUES ('metadata.inspect',target,target_version);
  RETURN QUERY SELECT o.kind,o.created_at FROM objects o
    WHERE o.summary_id=target AND o.version=target_version;
END $$;
REVOKE ALL ON FUNCTION inspect_metadata(uuid,integer) FROM PUBLIC;

-- Record committed reviews / approvals even when an independent writer publishes them.
CREATE FUNCTION record_state() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,fte_private AS $$
DECLARE mark text;
BEGIN
  INSERT INTO audit(event,summary_id,version)
    VALUES ('routing.' || lower(TG_OP),NEW.id,NEW.version);
  FOREACH mark IN ARRAY ARRAY['prepared','reviewed','signed'] LOOP
    IF NEW.state->mark->>'userId' IS NOT NULL AND
       (TG_OP='INSERT' OR OLD.state->mark IS DISTINCT FROM NEW.state->mark) THEN
      INSERT INTO audit(actor_id,event,summary_id,version)
      VALUES ((NEW.state->mark->>'userId')::integer,mark,NEW.id,NEW.version);
    END IF;
  END LOOP;
  IF NEW.state->>'status'='approved' AND (TG_OP='INSERT' OR OLD.state->>'status' IS DISTINCT FROM 'approved') THEN
    INSERT INTO audit(actor_id,event,summary_id,version)
    VALUES ((NEW.state->'signed'->>'userId')::integer,'approved',NEW.id,NEW.version);
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION record_state() FROM PUBLIC;
CREATE TRIGGER record_state AFTER INSERT OR UPDATE ON summaries FOR EACH ROW EXECUTE FUNCTION record_state();

REVOKE ALL ON ALL TABLES IN SCHEMA fte_private FROM PUBLIC;
GRANT USAGE ON SCHEMA fte_private TO fte_processor;
GRANT SELECT ON eligibility, summaries, batches, objects TO fte_processor;
GRANT INSERT ON objects,audit TO fte_processor;
COMMIT;
