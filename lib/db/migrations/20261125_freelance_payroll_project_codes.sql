ALTER TABLE freelance_categories
  ADD COLUMN IF NOT EXISTS is_project boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS project_codes text[] NOT NULL DEFAULT '{}';

UPDATE freelance_categories SET is_project = true
WHERE lower(btrim(name)) = 'project' AND NOT is_project;

CREATE TABLE IF NOT EXISTS freelance_project_codes (
  key text PRIMARY KEY,
  code text NOT NULL
);

-- Historical imports retained the shared workbook cell as the reference.
-- Backfill only recognized project identifiers on rows originally imported as Project.
UPDATE freelance_payroll
SET details = jsonb_set(details, '{projectCode}', to_jsonb(btrim(details->>'reference')))
WHERE CASE WHEN lower(btrim(category_name)) = 'project'
  AND source_key ~ '^[0-9a-f]{64}$'
  AND NOT (details ? 'projectCode')
  THEN btrim(details->>'reference') ~* '^p[0-9]{2}-[0-9]+$'
  ELSE false END;

INSERT INTO freelance_project_codes (key, code)
SELECT DISTINCT ON (lower(details->>'projectCode'))
  lower(details->>'projectCode'), details->>'projectCode'
FROM freelance_payroll
WHERE details->>'projectCode' IS NOT NULL
ORDER BY lower(details->>'projectCode'), id
ON CONFLICT (key) DO NOTHING;
