BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL search_path=public,pg_catalog;
LOCK TABLE fte_ics_permissions IN SHARE ROW EXCLUSIVE MODE;
CREATE TABLE IF NOT EXISTS fte_ics_hod_departments (
  user_id integer NOT NULL REFERENCES fte_ics_permissions(user_id) ON DELETE CASCADE,
  department_id integer NOT NULL REFERENCES hrms_departments(id),
  PRIMARY KEY(user_id, department_id)
);
-- Preserve single-department grants, including during a rolling API release.
INSERT INTO fte_ics_hod_departments(user_id,department_id)
SELECT user_id, department_id FROM fte_ics_permissions WHERE hod
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.fte_ics_sync_primary_department()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF TG_OP='UPDATE' THEN
    IF NEW.hod AND (SELECT count(*) FROM public.fte_ics_hod_departments WHERE user_id=NEW.user_id)>1 THEN
      RAISE EXCEPTION 'Multi-department assignments require the updated permission editor';
    END IF;
    DELETE FROM public.fte_ics_hod_departments WHERE user_id=NEW.user_id;
  END IF;
  IF NEW.hod THEN
    INSERT INTO public.fte_ics_hod_departments VALUES (NEW.user_id,NEW.department_id);
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER fte_ics_sync_department
AFTER INSERT OR UPDATE OF department_id,hod ON fte_ics_permissions
FOR EACH ROW EXECUTE FUNCTION public.fte_ics_sync_primary_department();
COMMIT;
