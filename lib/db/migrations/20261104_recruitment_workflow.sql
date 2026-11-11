-- Additive only. Review before applying. Existing HRMS rows are untouched.
BEGIN;
CREATE TABLE IF NOT EXISTS "hrms_recruitment_acceptances" (
  "id" serial PRIMARY KEY NOT NULL,
  "application_id" integer NOT NULL,
  "data" jsonb NOT NULL,
  "actor_id" integer NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "offer_id" integer NOT NULL,
  "decision" text NOT NULL
);
CREATE TABLE IF NOT EXISTS "hrms_recruitment_administration_events" (
  "id" serial PRIMARY KEY NOT NULL,
  "company_id" integer NOT NULL,
  "actor_id" integer NOT NULL,
  "action" text NOT NULL,
  "entity_id" integer NOT NULL,
  "data" jsonb NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS "hrms_recruitment_applications" (
  "id" serial PRIMARY KEY NOT NULL,
  "candidate_id" integer NOT NULL,
  "rrf_id" integer,
  "unlinked_reason" text,
  "company_id" integer NOT NULL,
  "department_id" integer NOT NULL,
  "position" text NOT NULL,
  "source" text NOT NULL,
  "stage" integer NOT NULL DEFAULT 1,
  "status" text NOT NULL DEFAULT 'draft',
  "approval_status" text NOT NULL DEFAULT 'none',
  "outcome" text,
  "assigned_user_id" integer NOT NULL,
  "hod_id" integer,
  "employee_id" integer,
  "version" integer NOT NULL DEFAULT 1,
  "created_by" integer NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "completed_at" timestamp with time zone,
  CONSTRAINT "recruitment_stage_range" CHECK ("stage" BETWEEN 1 AND 11)
);
CREATE TABLE IF NOT EXISTS "hrms_recruitment_approvals" (
  "id" serial PRIMARY KEY NOT NULL,
  "application_id" integer NOT NULL,
  "data" jsonb NOT NULL,
  "actor_id" integer NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "recommendation_id" integer,
  "offer_id" integer,
  "decision" text NOT NULL
);
CREATE TABLE IF NOT EXISTS "hrms_recruitment_assessments" (
  "id" serial PRIMARY KEY NOT NULL,
  "application_id" integer NOT NULL,
  "data" jsonb NOT NULL,
  "actor_id" integer NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS "hrms_recruitment_role_assignments" (
  "id" serial PRIMARY KEY NOT NULL,
  "user_id" integer NOT NULL,
  "company_id" integer NOT NULL,
  "department_id" integer,
  "responsibility" text NOT NULL,
  "sensitive" boolean NOT NULL DEFAULT false,
  "active" boolean NOT NULL DEFAULT true,
  "created_by" integer NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS "hrms_recruitment_audit_events" (
  "id" serial PRIMARY KEY NOT NULL,
  "application_id" integer NOT NULL,
  "data" jsonb NOT NULL,
  "actor_id" integer NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "action" text NOT NULL,
  "from_stage" integer NOT NULL,
  "to_stage" integer NOT NULL,
  "request_key" text NOT NULL
);
CREATE TABLE IF NOT EXISTS "hrms_recruitment_candidates" (
  "id" serial PRIMARY KEY NOT NULL,
  "full_name" text NOT NULL,
  "email" text NOT NULL,
  "phone" text NOT NULL,
  "created_by" integer NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS "hrms_recruitment_communications" (
  "id" serial PRIMARY KEY NOT NULL,
  "application_id" integer NOT NULL,
  "data" jsonb NOT NULL,
  "actor_id" integer NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "kind" text NOT NULL,
  "status" text NOT NULL DEFAULT 'pending',
  "recipient_id" integer,
  "acknowledged_at" timestamp with time zone
);
CREATE TABLE IF NOT EXISTS "hrms_recruitment_documents" (
  "id" serial PRIMARY KEY NOT NULL,
  "application_id" integer NOT NULL,
  "kind" text NOT NULL,
  "version" integer NOT NULL,
  "file_name" text NOT NULL,
  "mime_type" text NOT NULL,
  "size" integer NOT NULL,
  "data" text NOT NULL,
  "sha256" text NOT NULL,
  "uploaded_by" integer NOT NULL,
  "verified_by" integer,
  "verified_at" timestamp with time zone,
  "remarks" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS "hrms_recruitment_employee_companies" (
  "id" serial PRIMARY KEY NOT NULL,
  "employee_id" integer NOT NULL,
  "company_id" integer NOT NULL,
  "application_id" integer NOT NULL UNIQUE,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS "hrms_recruitment_evaluations" (
  "id" serial PRIMARY KEY NOT NULL,
  "application_id" integer NOT NULL,
  "data" jsonb NOT NULL,
  "actor_id" integer NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "interview_id" integer NOT NULL
);
CREATE TABLE IF NOT EXISTS "hrms_recruitment_fulfilments" (
  "id" serial PRIMARY KEY NOT NULL,
  "rrf_id" integer NOT NULL,
  "application_id" integer NOT NULL UNIQUE,
  "employee_id" integer NOT NULL,
  "accepted_at" timestamp with time zone NOT NULL,
  "joined_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS "hrms_recruitment_hod_reviews" (
  "id" serial PRIMARY KEY NOT NULL,
  "application_id" integer NOT NULL,
  "data" jsonb NOT NULL,
  "actor_id" integer NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS "hrms_recruitment_interviewers" (
  "id" serial PRIMARY KEY NOT NULL,
  "interview_id" integer NOT NULL,
  "user_id" integer NOT NULL
);
CREATE TABLE IF NOT EXISTS "hrms_recruitment_interviews" (
  "id" serial PRIMARY KEY NOT NULL,
  "application_id" integer NOT NULL,
  "data" jsonb NOT NULL,
  "actor_id" integer NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "scheduled_at" timestamp with time zone NOT NULL,
  "duration" integer NOT NULL DEFAULT 60,
  "status" text NOT NULL DEFAULT 'proposed'
);
CREATE TABLE IF NOT EXISTS "hrms_recruitment_offers" (
  "id" serial PRIMARY KEY NOT NULL,
  "application_id" integer NOT NULL,
  "data" jsonb NOT NULL,
  "actor_id" integer NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "version" integer NOT NULL,
  "recommendation_id" integer NOT NULL,
  "status" text NOT NULL DEFAULT 'draft',
  "signatory_id" integer NOT NULL,
  "document_id" integer NOT NULL,
  "expires_on" date,
  "issued_at" timestamp with time zone
);
CREATE TABLE IF NOT EXISTS "hrms_recruitment_recommendations" (
  "id" serial PRIMARY KEY NOT NULL,
  "application_id" integer NOT NULL,
  "data" jsonb NOT NULL,
  "actor_id" integer NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "version" integer NOT NULL,
  "status" text NOT NULL DEFAULT 'draft',
  "ceo_id" integer NOT NULL
);
CREATE TABLE IF NOT EXISTS "hrms_recruitment_requirements" (
  "id" serial PRIMARY KEY NOT NULL,
  "application_id" integer NOT NULL,
  "kind" text NOT NULL,
  "required" boolean NOT NULL,
  "status" text NOT NULL DEFAULT 'missing',
  "document_id" integer,
  "verified_by" integer,
  "verified_at" timestamp with time zone,
  "remarks" text
);
CREATE TABLE IF NOT EXISTS "hrms_recruitment_screenings" (
  "id" serial PRIMARY KEY NOT NULL,
  "application_id" integer NOT NULL,
  "data" jsonb NOT NULL,
  "actor_id" integer NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS "hrms_recruitment_onboarding_tasks" (
  "id" serial PRIMARY KEY NOT NULL,
  "application_id" integer NOT NULL,
  "category" text NOT NULL,
  "title" text NOT NULL,
  "department_id" integer NOT NULL,
  "assigned_user_id" integer NOT NULL,
  "due_date" date NOT NULL,
  "required" boolean NOT NULL,
  "evidence_required" boolean NOT NULL,
  "status" text NOT NULL DEFAULT 'not_started',
  "completed_at" timestamp with time zone,
  "remarks" text,
  "document_id" integer
);
CREATE TABLE IF NOT EXISTS "hrms_recruitment_templates" (
  "id" serial PRIMARY KEY NOT NULL,
  "company_id" integer NOT NULL,
  "kind" text NOT NULL,
  "employment_type" text,
  "name" text NOT NULL,
  "data" jsonb NOT NULL,
  "created_by" integer NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
ALTER TABLE "hrms_recruitment_acceptances" ADD CONSTRAINT "hrms_recruitment_acceptances_application_id_hrms_recruitment_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "hrms_recruitment_applications" ("id");
ALTER TABLE "hrms_recruitment_acceptances" ADD CONSTRAINT "hrms_recruitment_acceptances_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "users" ("id");
ALTER TABLE "hrms_recruitment_acceptances" ADD CONSTRAINT "hrms_recruitment_acceptances_offer_id_hrms_recruitment_offers_id_fk" FOREIGN KEY ("offer_id") REFERENCES "hrms_recruitment_offers" ("id");
ALTER TABLE "hrms_recruitment_administration_events" ADD CONSTRAINT "hrms_recruitment_administration_events_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "companies" ("id");
ALTER TABLE "hrms_recruitment_administration_events" ADD CONSTRAINT "hrms_recruitment_administration_events_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "users" ("id");
ALTER TABLE "hrms_recruitment_applications" ADD CONSTRAINT "hrms_recruitment_applications_candidate_id_hrms_recruitment_candidates_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "hrms_recruitment_candidates" ("id");
ALTER TABLE "hrms_recruitment_applications" ADD CONSTRAINT "hrms_recruitment_applications_rrf_id_hrms_recruitment_requests_id_fk" FOREIGN KEY ("rrf_id") REFERENCES "hrms_recruitment_requests" ("id");
ALTER TABLE "hrms_recruitment_applications" ADD CONSTRAINT "hrms_recruitment_applications_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "companies" ("id");
ALTER TABLE "hrms_recruitment_applications" ADD CONSTRAINT "hrms_recruitment_applications_department_id_hrms_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "hrms_departments" ("id");
ALTER TABLE "hrms_recruitment_applications" ADD CONSTRAINT "hrms_recruitment_applications_assigned_user_id_users_id_fk" FOREIGN KEY ("assigned_user_id") REFERENCES "users" ("id");
ALTER TABLE "hrms_recruitment_applications" ADD CONSTRAINT "hrms_recruitment_applications_hod_id_users_id_fk" FOREIGN KEY ("hod_id") REFERENCES "users" ("id");
ALTER TABLE "hrms_recruitment_applications" ADD CONSTRAINT "hrms_recruitment_applications_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "employees" ("id");
ALTER TABLE "hrms_recruitment_applications" ADD CONSTRAINT "hrms_recruitment_applications_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "users" ("id");
CREATE INDEX IF NOT EXISTS "recruitment_application_scope_idx" ON "hrms_recruitment_applications" ("company_id","department_id","stage");
CREATE INDEX IF NOT EXISTS "recruitment_application_candidate_idx" ON "hrms_recruitment_applications" ("candidate_id");
CREATE INDEX IF NOT EXISTS "recruitment_application_rrf_idx" ON "hrms_recruitment_applications" ("rrf_id");
ALTER TABLE "hrms_recruitment_approvals" ADD CONSTRAINT "hrms_recruitment_approvals_application_id_hrms_recruitment_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "hrms_recruitment_applications" ("id");
ALTER TABLE "hrms_recruitment_approvals" ADD CONSTRAINT "hrms_recruitment_approvals_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "users" ("id");
ALTER TABLE "hrms_recruitment_approvals" ADD CONSTRAINT "hrms_recruitment_approvals_recommendation_id_hrms_recruitment_recommendations_id_fk" FOREIGN KEY ("recommendation_id") REFERENCES "hrms_recruitment_recommendations" ("id");
ALTER TABLE "hrms_recruitment_approvals" ADD CONSTRAINT "hrms_recruitment_approvals_offer_id_hrms_recruitment_offers_id_fk" FOREIGN KEY ("offer_id") REFERENCES "hrms_recruitment_offers" ("id");
ALTER TABLE "hrms_recruitment_assessments" ADD CONSTRAINT "hrms_recruitment_assessments_application_id_hrms_recruitment_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "hrms_recruitment_applications" ("id");
ALTER TABLE "hrms_recruitment_assessments" ADD CONSTRAINT "hrms_recruitment_assessments_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "users" ("id");
ALTER TABLE "hrms_recruitment_role_assignments" ADD CONSTRAINT "hrms_recruitment_role_assignments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "users" ("id");
ALTER TABLE "hrms_recruitment_role_assignments" ADD CONSTRAINT "hrms_recruitment_role_assignments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "companies" ("id");
ALTER TABLE "hrms_recruitment_role_assignments" ADD CONSTRAINT "hrms_recruitment_role_assignments_department_id_hrms_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "hrms_departments" ("id");
ALTER TABLE "hrms_recruitment_role_assignments" ADD CONSTRAINT "hrms_recruitment_role_assignments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "users" ("id");
CREATE INDEX IF NOT EXISTS "recruitment_assignment_scope_idx" ON "hrms_recruitment_role_assignments" ("user_id","company_id","department_id");
ALTER TABLE "hrms_recruitment_audit_events" ADD CONSTRAINT "hrms_recruitment_audit_events_application_id_hrms_recruitment_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "hrms_recruitment_applications" ("id");
ALTER TABLE "hrms_recruitment_audit_events" ADD CONSTRAINT "hrms_recruitment_audit_events_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "users" ("id");
CREATE UNIQUE INDEX IF NOT EXISTS "recruitment_action_idempotency" ON "hrms_recruitment_audit_events" ("application_id","request_key");
CREATE INDEX IF NOT EXISTS "recruitment_audit_application_idx" ON "hrms_recruitment_audit_events" ("application_id");
ALTER TABLE "hrms_recruitment_candidates" ADD CONSTRAINT "hrms_recruitment_candidates_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "users" ("id");
ALTER TABLE "hrms_recruitment_communications" ADD CONSTRAINT "hrms_recruitment_communications_application_id_hrms_recruitment_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "hrms_recruitment_applications" ("id");
ALTER TABLE "hrms_recruitment_communications" ADD CONSTRAINT "hrms_recruitment_communications_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "users" ("id");
ALTER TABLE "hrms_recruitment_communications" ADD CONSTRAINT "hrms_recruitment_communications_recipient_id_users_id_fk" FOREIGN KEY ("recipient_id") REFERENCES "users" ("id");
ALTER TABLE "hrms_recruitment_documents" ADD CONSTRAINT "hrms_recruitment_documents_application_id_hrms_recruitment_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "hrms_recruitment_applications" ("id");
ALTER TABLE "hrms_recruitment_documents" ADD CONSTRAINT "hrms_recruitment_documents_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "users" ("id");
ALTER TABLE "hrms_recruitment_documents" ADD CONSTRAINT "hrms_recruitment_documents_verified_by_users_id_fk" FOREIGN KEY ("verified_by") REFERENCES "users" ("id");
CREATE UNIQUE INDEX IF NOT EXISTS "recruitment_document_version_idx" ON "hrms_recruitment_documents" ("application_id","kind","version");
ALTER TABLE "hrms_recruitment_employee_companies" ADD CONSTRAINT "hrms_recruitment_employee_companies_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "employees" ("id");
ALTER TABLE "hrms_recruitment_employee_companies" ADD CONSTRAINT "hrms_recruitment_employee_companies_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "companies" ("id");
ALTER TABLE "hrms_recruitment_employee_companies" ADD CONSTRAINT "hrms_recruitment_employee_companies_application_id_hrms_recruitment_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "hrms_recruitment_applications" ("id");
ALTER TABLE "hrms_recruitment_evaluations" ADD CONSTRAINT "hrms_recruitment_evaluations_application_id_hrms_recruitment_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "hrms_recruitment_applications" ("id");
ALTER TABLE "hrms_recruitment_evaluations" ADD CONSTRAINT "hrms_recruitment_evaluations_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "users" ("id");
ALTER TABLE "hrms_recruitment_evaluations" ADD CONSTRAINT "hrms_recruitment_evaluations_interview_id_hrms_recruitment_interviews_id_fk" FOREIGN KEY ("interview_id") REFERENCES "hrms_recruitment_interviews" ("id");
CREATE UNIQUE INDEX IF NOT EXISTS "recruitment_evaluation_once" ON "hrms_recruitment_evaluations" ("interview_id","actor_id");
ALTER TABLE "hrms_recruitment_fulfilments" ADD CONSTRAINT "hrms_recruitment_fulfilments_rrf_id_hrms_recruitment_requests_id_fk" FOREIGN KEY ("rrf_id") REFERENCES "hrms_recruitment_requests" ("id");
ALTER TABLE "hrms_recruitment_fulfilments" ADD CONSTRAINT "hrms_recruitment_fulfilments_application_id_hrms_recruitment_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "hrms_recruitment_applications" ("id");
ALTER TABLE "hrms_recruitment_fulfilments" ADD CONSTRAINT "hrms_recruitment_fulfilments_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "employees" ("id");
CREATE UNIQUE INDEX IF NOT EXISTS "recruitment_fulfilment_employee" ON "hrms_recruitment_fulfilments" ("rrf_id","employee_id");
ALTER TABLE "hrms_recruitment_hod_reviews" ADD CONSTRAINT "hrms_recruitment_hod_reviews_application_id_hrms_recruitment_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "hrms_recruitment_applications" ("id");
ALTER TABLE "hrms_recruitment_hod_reviews" ADD CONSTRAINT "hrms_recruitment_hod_reviews_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "users" ("id");
ALTER TABLE "hrms_recruitment_interviewers" ADD CONSTRAINT "hrms_recruitment_interviewers_interview_id_hrms_recruitment_interviews_id_fk" FOREIGN KEY ("interview_id") REFERENCES "hrms_recruitment_interviews" ("id");
ALTER TABLE "hrms_recruitment_interviewers" ADD CONSTRAINT "hrms_recruitment_interviewers_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "users" ("id");
CREATE UNIQUE INDEX IF NOT EXISTS "recruitment_interviewer_unique" ON "hrms_recruitment_interviewers" ("interview_id","user_id");
ALTER TABLE "hrms_recruitment_interviews" ADD CONSTRAINT "hrms_recruitment_interviews_application_id_hrms_recruitment_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "hrms_recruitment_applications" ("id");
ALTER TABLE "hrms_recruitment_interviews" ADD CONSTRAINT "hrms_recruitment_interviews_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "users" ("id");
ALTER TABLE "hrms_recruitment_offers" ADD CONSTRAINT "hrms_recruitment_offers_application_id_hrms_recruitment_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "hrms_recruitment_applications" ("id");
ALTER TABLE "hrms_recruitment_offers" ADD CONSTRAINT "hrms_recruitment_offers_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "users" ("id");
ALTER TABLE "hrms_recruitment_offers" ADD CONSTRAINT "hrms_recruitment_offers_recommendation_id_hrms_recruitment_recommendations_id_fk" FOREIGN KEY ("recommendation_id") REFERENCES "hrms_recruitment_recommendations" ("id");
ALTER TABLE "hrms_recruitment_offers" ADD CONSTRAINT "hrms_recruitment_offers_signatory_id_users_id_fk" FOREIGN KEY ("signatory_id") REFERENCES "users" ("id");
ALTER TABLE "hrms_recruitment_offers" ADD CONSTRAINT "hrms_recruitment_offers_document_id_hrms_recruitment_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "hrms_recruitment_documents" ("id");
CREATE UNIQUE INDEX IF NOT EXISTS "recruitment_offer_version" ON "hrms_recruitment_offers" ("application_id","version");
ALTER TABLE "hrms_recruitment_recommendations" ADD CONSTRAINT "hrms_recruitment_recommendations_application_id_hrms_recruitment_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "hrms_recruitment_applications" ("id");
ALTER TABLE "hrms_recruitment_recommendations" ADD CONSTRAINT "hrms_recruitment_recommendations_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "users" ("id");
ALTER TABLE "hrms_recruitment_recommendations" ADD CONSTRAINT "hrms_recruitment_recommendations_ceo_id_users_id_fk" FOREIGN KEY ("ceo_id") REFERENCES "users" ("id");
CREATE UNIQUE INDEX IF NOT EXISTS "recruitment_recommendation_version" ON "hrms_recruitment_recommendations" ("application_id","version");
ALTER TABLE "hrms_recruitment_requirements" ADD CONSTRAINT "hrms_recruitment_requirements_application_id_hrms_recruitment_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "hrms_recruitment_applications" ("id");
ALTER TABLE "hrms_recruitment_requirements" ADD CONSTRAINT "hrms_recruitment_requirements_document_id_hrms_recruitment_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "hrms_recruitment_documents" ("id");
ALTER TABLE "hrms_recruitment_requirements" ADD CONSTRAINT "hrms_recruitment_requirements_verified_by_users_id_fk" FOREIGN KEY ("verified_by") REFERENCES "users" ("id");
CREATE UNIQUE INDEX IF NOT EXISTS "recruitment_requirement_kind" ON "hrms_recruitment_requirements" ("application_id","kind");
ALTER TABLE "hrms_recruitment_screenings" ADD CONSTRAINT "hrms_recruitment_screenings_application_id_hrms_recruitment_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "hrms_recruitment_applications" ("id");
ALTER TABLE "hrms_recruitment_screenings" ADD CONSTRAINT "hrms_recruitment_screenings_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "users" ("id");
ALTER TABLE "hrms_recruitment_onboarding_tasks" ADD CONSTRAINT "hrms_recruitment_onboarding_tasks_application_id_hrms_recruitment_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "hrms_recruitment_applications" ("id");
ALTER TABLE "hrms_recruitment_onboarding_tasks" ADD CONSTRAINT "hrms_recruitment_onboarding_tasks_department_id_hrms_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "hrms_departments" ("id");
ALTER TABLE "hrms_recruitment_onboarding_tasks" ADD CONSTRAINT "hrms_recruitment_onboarding_tasks_assigned_user_id_users_id_fk" FOREIGN KEY ("assigned_user_id") REFERENCES "users" ("id");
ALTER TABLE "hrms_recruitment_onboarding_tasks" ADD CONSTRAINT "hrms_recruitment_onboarding_tasks_document_id_hrms_recruitment_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "hrms_recruitment_documents" ("id");
ALTER TABLE "hrms_recruitment_templates" ADD CONSTRAINT "hrms_recruitment_templates_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "companies" ("id");
ALTER TABLE "hrms_recruitment_templates" ADD CONSTRAINT "hrms_recruitment_templates_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "users" ("id");
CREATE FUNCTION hrms_recruitment_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Recruitment history is immutable'; END $$;
CREATE TRIGGER recruitment_immutable BEFORE UPDATE OR DELETE ON hrms_recruitment_audit_events FOR EACH ROW EXECUTE FUNCTION hrms_recruitment_immutable();
CREATE TRIGGER recruitment_immutable BEFORE UPDATE OR DELETE ON hrms_recruitment_approvals FOR EACH ROW EXECUTE FUNCTION hrms_recruitment_immutable();
CREATE TRIGGER recruitment_immutable BEFORE UPDATE OR DELETE ON hrms_recruitment_screenings FOR EACH ROW EXECUTE FUNCTION hrms_recruitment_immutable();
CREATE TRIGGER recruitment_immutable BEFORE UPDATE OR DELETE ON hrms_recruitment_hod_reviews FOR EACH ROW EXECUTE FUNCTION hrms_recruitment_immutable();
CREATE TRIGGER recruitment_immutable BEFORE UPDATE OR DELETE ON hrms_recruitment_evaluations FOR EACH ROW EXECUTE FUNCTION hrms_recruitment_immutable();
CREATE TRIGGER recruitment_immutable BEFORE UPDATE OR DELETE ON hrms_recruitment_assessments FOR EACH ROW EXECUTE FUNCTION hrms_recruitment_immutable();
CREATE TRIGGER recruitment_immutable BEFORE UPDATE OR DELETE ON hrms_recruitment_acceptances FOR EACH ROW EXECUTE FUNCTION hrms_recruitment_immutable();
CREATE TRIGGER recruitment_immutable BEFORE UPDATE OR DELETE ON hrms_recruitment_templates FOR EACH ROW EXECUTE FUNCTION hrms_recruitment_immutable();
CREATE FUNCTION hrms_recruitment_approved_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF OLD.status IN ('approved','issued') THEN RAISE EXCEPTION 'Approved content is immutable'; END IF; RETURN NEW; END $$;
CREATE TRIGGER recruitment_recommendation_immutable BEFORE UPDATE OR DELETE ON hrms_recruitment_recommendations FOR EACH ROW EXECUTE FUNCTION hrms_recruitment_approved_immutable();
-- Keep document bytes, version identifiers and approved offer content immutable.
CREATE TRIGGER recruitment_administration_immutable BEFORE UPDATE OR DELETE ON hrms_recruitment_administration_events FOR EACH ROW EXECUTE FUNCTION hrms_recruitment_immutable();
CREATE FUNCTION hrms_recruitment_document_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Recruitment documents are retained'; END IF;
 IF NEW.application_id IS DISTINCT FROM OLD.application_id OR NEW.kind IS DISTINCT FROM OLD.kind OR NEW.version IS DISTINCT FROM OLD.version OR NEW.data IS DISTINCT FROM OLD.data OR NEW.sha256 IS DISTINCT FROM OLD.sha256 OR NEW.file_name IS DISTINCT FROM OLD.file_name OR NEW.mime_type IS DISTINCT FROM OLD.mime_type OR NEW.size IS DISTINCT FROM OLD.size OR NEW.uploaded_by IS DISTINCT FROM OLD.uploaded_by THEN RAISE EXCEPTION 'Document content is immutable; upload a new version'; END IF;
 RETURN NEW; END $$;
CREATE TRIGGER recruitment_document_immutable BEFORE UPDATE OR DELETE ON hrms_recruitment_documents FOR EACH ROW EXECUTE FUNCTION hrms_recruitment_document_immutable();
CREATE FUNCTION hrms_recruitment_offer_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Offer versions are retained'; END IF;
 IF NEW.data IS DISTINCT FROM OLD.data OR NEW.document_id IS DISTINCT FROM OLD.document_id OR NEW.recommendation_id IS DISTINCT FROM OLD.recommendation_id OR NEW.signatory_id IS DISTINCT FROM OLD.signatory_id OR NEW.application_id IS DISTINCT FROM OLD.application_id OR NEW.version IS DISTINCT FROM OLD.version OR NEW.expires_on IS DISTINCT FROM OLD.expires_on THEN RAISE EXCEPTION 'Offer content is immutable; create a revised version'; END IF;
 RETURN NEW; END $$;
CREATE TRIGGER recruitment_offer_immutable BEFORE UPDATE OR DELETE ON hrms_recruitment_offers FOR EACH ROW EXECUTE FUNCTION hrms_recruitment_offer_immutable();
CREATE FUNCTION hrms_recruitment_rrf_safeguard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE accepted integer; legacy integer; BEGIN
 IF EXISTS (SELECT 1 FROM hrms_recruitment_applications WHERE rrf_id=OLD.id) THEN
  IF NEW.company_id IS DISTINCT FROM OLD.company_id OR NEW.department_id IS DISTINCT FROM OLD.department_id THEN RAISE EXCEPTION 'RRF company and department are in use by candidate applications'; END IF;
  SELECT count(DISTINCT a.id)::integer INTO accepted FROM hrms_recruitment_applications a JOIN hrms_recruitment_acceptances c ON c.application_id=a.id WHERE a.rrf_id=OLD.id AND c.decision='accepted';
  legacy := CASE WHEN NEW.filled_employee_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM hrms_recruitment_fulfilments WHERE rrf_id=OLD.id AND employee_id=NEW.filled_employee_id) THEN 1 WHEN NEW.filled_employee_id IS NULL AND NEW.filled_name IS NOT NULL THEN 1 ELSE 0 END;
  IF NEW.headcount < accepted+legacy THEN RAISE EXCEPTION 'RRF headcount is below accepted hires and legacy fulfilment'; END IF;
 END IF; RETURN NEW; END $$;
CREATE TRIGGER recruitment_rrf_safeguard BEFORE UPDATE OF company_id,department_id,headcount,filled_employee_id,filled_name ON hrms_recruitment_requests FOR EACH ROW EXECUTE FUNCTION hrms_recruitment_rrf_safeguard();
ALTER TABLE hrms_recruitment_applications ADD CONSTRAINT recruitment_rrf_or_authorisation CHECK (rrf_id IS NOT NULL OR (unlinked_reason IS NOT NULL AND length(trim(unlinked_reason)) > 0));
ALTER TABLE hrms_recruitment_applications ADD CONSTRAINT recruitment_terminal_outcome CHECK (outcome IS NULL OR outcome IN ('not_shortlisted','not_selected_for_interview','kiv','unsuccessful','declined','withdrawn','completed'));
ALTER TABLE hrms_recruitment_approvals ADD CONSTRAINT recruitment_approval_target CHECK ((recommendation_id IS NOT NULL)::integer + (offer_id IS NOT NULL)::integer = 1);
CREATE UNIQUE INDEX recruitment_active_assignment_unique ON hrms_recruitment_role_assignments(user_id,company_id,coalesce(department_id,0),responsibility) WHERE active;
CREATE INDEX recruitment_screening_app_idx ON hrms_recruitment_screenings(application_id);
CREATE INDEX recruitment_hod_app_idx ON hrms_recruitment_hod_reviews(application_id);
CREATE INDEX recruitment_task_assignee_due_idx ON hrms_recruitment_onboarding_tasks(assigned_user_id,due_date);
CREATE INDEX recruitment_task_application_idx ON hrms_recruitment_onboarding_tasks(application_id);
CREATE INDEX recruitment_communication_recipient_idx ON hrms_recruitment_communications(recipient_id,acknowledged_at);
COMMIT;
