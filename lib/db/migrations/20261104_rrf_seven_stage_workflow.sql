-- Additive only. No old RRF/application data or roles are rewritten.
BEGIN;
ALTER TABLE hrms_recruitment_applications ADD COLUMN IF NOT EXISTS process_version integer NOT NULL DEFAULT 1;
CREATE TABLE IF NOT EXISTS hrms_rrf_flows (
 id serial PRIMARY KEY, rrf_id integer NOT NULL UNIQUE REFERENCES hrms_recruitment_requests(id), requester_id integer NOT NULL REFERENCES users(id), approver_id integer NOT NULL REFERENCES users(id),
 stage integer NOT NULL DEFAULT 2 CHECK(stage BETWEEN 2 AND 7), status text NOT NULL DEFAULT 'pending_approval', version integer NOT NULL DEFAULT 1,
 approval_round integer NOT NULL DEFAULT 1, hr_acknowledged_by integer REFERENCES users(id),created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS hrms_rrf_candidate_flows (
 id serial PRIMARY KEY, flow_id integer NOT NULL REFERENCES hrms_rrf_flows(id), application_id integer NOT NULL UNIQUE REFERENCES hrms_recruitment_applications(id),
 stage integer NOT NULL DEFAULT 3 CHECK(stage BETWEEN 3 AND 7),status text NOT NULL DEFAULT 'documents',version integer NOT NULL DEFAULT 1,staff_data jsonb,created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS rrf_candidate_flow_idx ON hrms_rrf_candidate_flows(flow_id);
CREATE TABLE IF NOT EXISTS hrms_rrf_recommendations (
 id serial PRIMARY KEY,candidate_flow_id integer NOT NULL REFERENCES hrms_rrf_candidate_flows(id),version integer NOT NULL,result text NOT NULL,data jsonb NOT NULL,
 reviewer_id integer NOT NULL REFERENCES users(id),created_by integer NOT NULL REFERENCES users(id),created_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS rrf_recommendation_version ON hrms_rrf_recommendations(candidate_flow_id,version);
CREATE TABLE IF NOT EXISTS hrms_rrf_signatures (
 id serial PRIMARY KEY,flow_id integer NOT NULL REFERENCES hrms_rrf_flows(id),recommendation_id integer REFERENCES hrms_rrf_recommendations(id),round integer NOT NULL,slot text NOT NULL,
 actor_id integer NOT NULL REFERENCES users(id),snapshot jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS rrf_signature_once ON hrms_rrf_signatures(flow_id,coalesce(recommendation_id,0),round,slot);
CREATE TABLE IF NOT EXISTS hrms_rrf_checklists (
 id serial PRIMARY KEY,company_id integer NOT NULL REFERENCES companies(id),department_id integer REFERENCES hrms_departments(id), classification text NOT NULL CHECK(classification IN ('FTE','ICS')),
 name text NOT NULL,items jsonb NOT NULL,active boolean NOT NULL DEFAULT true,created_by integer NOT NULL REFERENCES users(id),created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE hrms_rrf_checklists ADD COLUMN IF NOT EXISTS archived_by integer REFERENCES users(id);
ALTER TABLE hrms_rrf_checklists ADD COLUMN IF NOT EXISTS archived_at timestamptz;
CREATE TABLE IF NOT EXISTS hrms_rrf_events (
 id serial PRIMARY KEY,flow_id integer NOT NULL REFERENCES hrms_rrf_flows(id),candidate_flow_id integer REFERENCES hrms_rrf_candidate_flows(id),actor_id integer NOT NULL REFERENCES users(id),
 action text NOT NULL,request_key text NOT NULL,input_hash text NOT NULL,data jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS rrf_event_request_key ON hrms_rrf_events(flow_id,request_key);
CREATE INDEX IF NOT EXISTS rrf_events_flow_idx ON hrms_rrf_events(flow_id);
CREATE TABLE IF NOT EXISTS hrms_rrf_reports (
 id serial PRIMARY KEY,candidate_flow_id integer NOT NULL UNIQUE REFERENCES hrms_rrf_candidate_flows(id),employee_id integer NOT NULL REFERENCES employees(id),snapshot jsonb NOT NULL,created_by integer NOT NULL REFERENCES users(id),created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS hrms_rrf_notifications (
 id serial PRIMARY KEY,flow_id integer NOT NULL REFERENCES hrms_rrf_flows(id),recipient_id integer NOT NULL REFERENCES users(id),message text NOT NULL,read boolean NOT NULL DEFAULT false,created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS rrf_notifications_recipient_idx ON hrms_rrf_notifications(recipient_id,read);
CREATE OR REPLACE FUNCTION hrms_rrf_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Recruitment evidence is immutable'; END $$;
DO $$ DECLARE t text; BEGIN FOREACH t IN ARRAY ARRAY['hrms_rrf_recommendations','hrms_rrf_signatures','hrms_rrf_events','hrms_rrf_reports'] LOOP
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgname=t||'_immutable') THEN EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION hrms_rrf_immutable()',t||'_immutable',t); END IF;
END LOOP; END $$;
COMMIT;
