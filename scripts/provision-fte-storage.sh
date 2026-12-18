#!/usr/bin/env bash
# Fresh production installation only. Run under the DBA identity with libpq
# settings (PGSERVICE or PG*). No passwords or logins created. Default rollback.
set -euo pipefail
cd "$(dirname "$0")/../artifacts/api-server/document-service"
case ${1:-} in
  --commit) finish=COMMIT ;;
  '') finish=ROLLBACK ;;
  *) exit 2 ;;
esac
{
cat <<'SQL'
BEGIN;
SET LOCAL lock_timeout='4s';
SET LOCAL statement_timeout='20s';
SET LOCAL search_path=pg_catalog;
DO $$ BEGIN
 IF to_regnamespace('fte_private') IS NOT NULL OR to_regclass('public.fte_ics_launch') IS NOT NULL
 OR to_regclass('public.fte_disposable_test') IS NOT NULL
 THEN RAISE EXCEPTION 'Requires fresh private storage on HRMS'; END IF;
END $$;
CREATE ROLE fte_owner NOLOGIN;
CREATE ROLE fte_workflow NOLOGIN;
CREATE ROLE fte_processor NOLOGIN;
CREATE ROLE fte_security NOLOGIN;
CREATE ROLE fte_launcher NOLOGIN;
GRANT fte_owner TO CURRENT_USER WITH SET TRUE;
SELECT current_database() AS target_db \gset
GRANT CREATE ON DATABASE :"target_db" TO fte_owner;
GRANT USAGE,CREATE ON SCHEMA public TO fte_owner;
GRANT USAGE ON SCHEMA public TO fte_workflow,fte_launcher;
GRANT SELECT ON public.fte_ics_permissions,public.fte_ics_hod_departments TO fte_owner;
GRANT SELECT(id,status,first_name,last_name,position,email) ON public.users TO fte_owner;
GRANT SELECT(id,name,active) ON public.hrms_departments TO fte_owner;
GRANT SELECT(user_id,token,expires_at,last_active_at) ON public.sessions TO fte_owner;
SET LOCAL ROLE fte_owner;
SQL
# Keep both existing migrations in this single transaction.
for file in install.sql workflow.sql; do
  sed '/^BEGIN;$/d; /^COMMIT;$/d' "$file"
done
cat <<'SQL'
CREATE TABLE public.fte_ics_security_reviews (
 release_sha256 text NOT NULL CHECK(release_sha256 ~ '^[0-9a-f]{64}$'),
 workspace_origin text NOT NULL, module_origin text NOT NULL,
 reviewer name NOT NULL DEFAULT session_user,
 evidence_ref text NOT NULL CHECK(length(trim(evidence_ref))>0),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 valid_until timestamptz NOT NULL CHECK(valid_until>recorded_at),
 revoked_at timestamptz,
 PRIMARY KEY(release_sha256,workspace_origin,module_origin,recorded_at)
);
REVOKE ALL ON public.fte_ics_security_reviews FROM PUBLIC;
GRANT SELECT,INSERT(release_sha256,workspace_origin,module_origin,evidence_ref,valid_until),UPDATE(revoked_at)
 ON public.fte_ics_security_reviews TO fte_security;
CREATE VIEW public.fte_ics_active_reviews AS SELECT release_sha256,workspace_origin,module_origin
 FROM public.fte_ics_security_reviews WHERE revoked_at IS NULL AND valid_until>clock_timestamp();
REVOKE ALL ON public.fte_ics_active_reviews FROM PUBLIC;
GRANT SELECT ON public.fte_ics_active_reviews TO fte_launcher,fte_workflow;
GRANT INSERT(digest,actor,session_digest) ON public.fte_ics_launch TO fte_launcher;
RESET ROLE;
REVOKE CREATE ON DATABASE :"target_db" FROM fte_owner;
REVOKE CREATE ON SCHEMA public FROM fte_owner;
REVOKE fte_owner FROM CURRENT_USER;
DO $$ BEGIN
 IF has_schema_privilege('fte_launcher','fte_private','USAGE')
 OR has_table_privilege('fte_launcher','public.fte_ics_launch','SELECT')
 OR has_table_privilege('fte_workflow','public.users','SELECT')
 OR has_table_privilege('fte_workflow','fte_private.objects','UPDATE')
 OR EXISTS (SELECT FROM pg_roles WHERE rolname IN ('fte_owner','fte_security','fte_workflow','fte_launcher','fte_processor') AND (rolcanlogin OR rolsuper OR rolcreaterole))
 THEN RAISE EXCEPTION 'Unexpected grants'; END IF;
END $$;
SELECT count(*) AS private_tables FROM pg_tables WHERE schemaname='fte_private';
SQL
echo "$finish;"
} | psql -d "${FTE_DBA_URL:?Set FTE_DBA_URL}" -Xq -v ON_ERROR_STOP=1
