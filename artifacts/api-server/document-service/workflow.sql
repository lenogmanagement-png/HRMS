-- After install.sql, as the separate payroll schema owner. Provision fte_workflow
-- as an independent login. Keep both service roles out of the HRMS web process.
BEGIN;
SET LOCAL lock_timeout='4s';
SET LOCAL search_path=fte_private,pg_catalog;

CREATE TABLE IF NOT EXISTS public.fte_ics_launch (
  digest text PRIMARY KEY, actor integer NOT NULL, session_digest text NOT NULL,
  expires timestamptz NOT NULL DEFAULT (clock_timestamp()+interval '60 seconds')
);
REVOKE ALL ON public.fte_ics_launch FROM PUBLIC;
-- Grant INSERT(digest,actor,session_digest) to the specific HRMS login separately.
GRANT SELECT,DELETE ON public.fte_ics_launch TO fte_workflow;
CREATE OR REPLACE VIEW active_sessions AS
 SELECT user_id AS actor, encode(sha256(convert_to(token,'UTF8')),'hex') AS digest
 FROM public.sessions WHERE expires_at>clock_timestamp() AND last_active_at>clock_timestamp()-interval '12 hours';
-- Append fields to preserve column positions when upgrading an existing workspace.
CREATE OR REPLACE VIEW eligibility AS
SELECT p.user_id AS "userId", p.access_mode AS mode, p.initiator, p.hod, p.ceo,
       p.department_id AS "departmentId", p.revision,
       ARRAY(SELECT d.department_id FROM public.fte_ics_hod_departments d
             WHERE d.user_id=p.user_id ORDER BY d.department_id) AS "departmentIds"
FROM public.fte_ics_permissions p JOIN public.users u ON p.user_id=u.id
WHERE u.status='approved' AND u.id > 0 AND p.access_mode IN ('view','edit');
CREATE OR REPLACE VIEW directory AS
 SELECT e."userId",e.mode,e.initiator,e.hod,e.ceo,e."departmentId",e.revision,
        trim(u.first_name||' '||u.last_name) AS name,e."departmentIds",u.position
 FROM eligibility e JOIN public.users u ON u.id=e."userId";
CREATE OR REPLACE VIEW departments AS SELECT id,name FROM public.hrms_departments WHERE active=1;

CREATE TABLE IF NOT EXISTS cycles(
 id uuid PRIMARY KEY, month text NOT NULL, previous uuid UNIQUE REFERENCES cycles,
 roster integer[] NOT NULL CHECK(cardinality(roster)>0), approver integer NOT NULL,
 owner_id integer NOT NULL, batch uuid UNIQUE REFERENCES batches,
 status text NOT NULL CHECK(status IN ('open','pending','approved','rejected')),
 reason text, decided_at timestamptz, created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE IF NOT EXISTS stamp_master(company text PRIMARY KEY CHECK(company IN ('Lenog Sdn Bhd','Lenog Plant Services')), current_id uuid);
INSERT INTO stamp_master(company) VALUES ('Lenog Sdn Bhd'),('Lenog Plant Services') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS stamp_versions(id uuid PRIMARY KEY, company text NOT NULL REFERENCES stamp_master, actor integer NOT NULL, created_at timestamptz DEFAULT now(), x int,y int,size int,ciphertext bytea,nonce bytea,tag bytea,wrapped text);
CREATE TABLE IF NOT EXISTS packages(batch uuid REFERENCES batches,stage text,ciphertext bytea NOT NULL,nonce bytea NOT NULL,tag bytea NOT NULL,wrapped text NOT NULL,PRIMARY KEY(batch,stage));
GRANT SELECT,INSERT ON stamp_versions,packages TO fte_workflow;
GRANT SELECT,UPDATE(current_id) ON stamp_master TO fte_workflow;
ALTER TABLE cycles ADD COLUMN IF NOT EXISTS company text NOT NULL DEFAULT 'Lenog Sdn Bhd' REFERENCES stamp_master;
ALTER TABLE cycles ALTER COLUMN company DROP DEFAULT;
DROP INDEX IF EXISTS one_live_cycle;
CREATE UNIQUE INDEX IF NOT EXISTS one_company_cycle ON cycles(company,month) WHERE status<>'rejected';
ALTER TABLE summaries ADD COLUMN IF NOT EXISTS cycle_id uuid REFERENCES cycles;
CREATE TABLE IF NOT EXISTS forms(
 id uuid NOT NULL, version integer NOT NULL, cycle_id uuid NOT NULL REFERENCES cycles,
 department integer NOT NULL, current_version boolean NOT NULL DEFAULT true,
 revision integer NOT NULL DEFAULT 1, details jsonb NOT NULL, PRIMARY KEY(id,version),
 FOREIGN KEY(id,version) REFERENCES summaries(id,version)
);
CREATE UNIQUE INDEX IF NOT EXISTS active_department ON forms(cycle_id,department) WHERE current_version;
-- Immutable generated renditions. Original uploads remain in objects.
CREATE TABLE IF NOT EXISTS renditions(
 file_id uuid PRIMARY KEY, summary_id uuid NOT NULL, version integer NOT NULL,
 stage text NOT NULL, ciphertext bytea NOT NULL, nonce bytea NOT NULL, tag bytea NOT NULL,
 wrapped text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(summary_id,version) REFERENCES forms(id,version)
);
CREATE TABLE IF NOT EXISTS notices(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, recipient integer NOT NULL,
 cycle_id uuid NOT NULL REFERENCES cycles, summary_id uuid, event text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE IF NOT EXISTS costing(
 month text NOT NULL, department integer NOT NULL, cents bigint NOT NULL CHECK(cents>=0),
 batch uuid NOT NULL REFERENCES batches, summary_id uuid NOT NULL, version integer NOT NULL,
 posted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(month,department), FOREIGN KEY(summary_id,version) REFERENCES forms(id,version)
);
ALTER TABLE costing ADD COLUMN IF NOT EXISTS company text NOT NULL DEFAULT 'Lenog Sdn Bhd' REFERENCES stamp_master;
ALTER TABLE costing ALTER COLUMN company DROP DEFAULT;
DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_constraint WHERE conname='company_costing_pk' AND conrelid='costing'::regclass) THEN
 ALTER TABLE costing DROP CONSTRAINT costing_pkey, ADD CONSTRAINT company_costing_pk PRIMARY KEY(company,month,department);
END IF; END $$;
CREATE OR REPLACE VIEW hroc_monthly_costing AS
 SELECT c.* FROM costing c JOIN batches b ON b.id=c.batch
 JOIN summaries s ON s.id=c.summary_id AND s.version=c.version AND s.batch_id=b.id
 WHERE b.status='approved' AND s.state->>'status'='approved' AND s.state->>'archivedAt' IS NOT NULL;
REVOKE ALL ON ALL TABLES IN SCHEMA fte_private FROM PUBLIC;
GRANT USAGE ON SCHEMA fte_private TO fte_workflow;
GRANT SELECT ON active_sessions,directory,departments,eligibility,hroc_monthly_costing TO fte_workflow;
GRANT SELECT,INSERT,UPDATE ON cycles,forms,summaries,batches TO fte_workflow;
GRANT SELECT,INSERT ON objects,renditions,notices,costing,audit TO fte_workflow;
-- The legacy native transfer service must never inject bytes into managed drafts.
CREATE OR REPLACE FUNCTION protect_workflow_objects() RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,fte_private AS $$
BEGIN
 IF current_user<>'fte_workflow' AND EXISTS(SELECT 1 FROM summaries WHERE id=NEW.summary_id AND version=NEW.version AND cycle_id IS NOT NULL)
 THEN RAISE EXCEPTION 'Managed payroll document'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS protect_managed ON objects;
CREATE TRIGGER protect_managed BEFORE INSERT ON objects FOR EACH ROW EXECUTE FUNCTION protect_workflow_objects();
CREATE TABLE IF NOT EXISTS verifications(
 summary_id uuid NOT NULL, version integer NOT NULL, actor integer NOT NULL,
 reason text NOT NULL, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(summary_id,version) REFERENCES forms(id,version)
);
GRANT INSERT ON verifications TO fte_workflow;
-- Only new notifications enter the outbox. Never replay historical notices on upgrade.
CREATE TABLE IF NOT EXISTS mail_queue(
 notice bigint PRIMARY KEY REFERENCES notices(id), attempts integer NOT NULL DEFAULT 0,
 due timestamptz DEFAULT clock_timestamp(), sent_at timestamptz
);
CREATE OR REPLACE FUNCTION enqueue_notice() RETURNS trigger LANGUAGE plpgsql
 SECURITY DEFINER SET search_path=pg_catalog,fte_private AS $$
BEGIN
 INSERT INTO fte_private.mail_queue(notice) VALUES(NEW.id);
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER queue_notice AFTER INSERT ON notices
 FOR EACH ROW EXECUTE FUNCTION enqueue_notice();
CREATE OR REPLACE VIEW notification_targets AS
 SELECT n.id,u.email,n.event,c.company,c.month,coalesce(n.summary_id,c.batch) AS reference,
 (SELECT details->>'department' FROM forms WHERE id=n.summary_id AND current_version) AS department FROM notices n JOIN public.users u ON u.id=n.recipient
 JOIN eligibility e ON e."userId"=n.recipient JOIN cycles c ON c.id=n.cycle_id
 WHERE (e.initiator AND c.owner_id=n.recipient)
 OR (e.ceo AND c.approver=n.recipient AND c.batch IS NOT NULL)
 OR (e.hod AND EXISTS(SELECT 1 FROM forms f JOIN summaries s USING(id,version)
 WHERE f.cycle_id=c.id AND f.current_version AND f.department=ANY(e."departmentIds")
 AND (n.summary_id IS NULL OR n.summary_id=f.id)
 AND s.state->>'reviewerId'=n.recipient::text));
GRANT SELECT ON notification_targets,mail_queue TO fte_workflow;
GRANT UPDATE(attempts,due,sent_at) ON mail_queue TO fte_workflow;
COMMIT;
