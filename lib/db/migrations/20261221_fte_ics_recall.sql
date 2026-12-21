-- FTE & ICS payroll: HR may recall a company report from the CEO before a
-- decision. The round is then closed as 'recalled'. The check only widens:
-- every existing row ('approved', 'rejected' or NULL) still passes.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL search_path=public,pg_catalog;
ALTER TABLE fte_ics_ceo_rounds DROP CONSTRAINT IF EXISTS fte_ics_ceo_rounds_decision_check;
ALTER TABLE fte_ics_ceo_rounds ADD CONSTRAINT fte_ics_ceo_rounds_decision_check
  CHECK (decision IN ('approved','rejected','recalled'));
COMMIT;
