#!/usr/bin/env bash
# Fill this project's database with made-up HRMS data, so the app has something
# to show in the development preview.
#
#   scripts/seed-dev-data.sh [--replace]
#
# Everything it writes is invented: names are generated from two word lists,
# emails all end in @example.test (a reserved TLD that cannot be delivered to),
# and the NRIC numbers carry "88" where a real one carries a birth-state code,
# so none of them can collide with a real identity number. Nothing here is
# derived from live data.
#
# DEVELOPMENT ONLY, AND DESTRUCTIVE WITH --replace. It refuses to run when
# NODE_ENV=production, prints the database it is about to write to, and will
# not touch a database that already holds HRMS rows unless --replace is given —
# which TRUNCATES the HRMS tables listed in wipe_tables below. Read that list
# before using it. `users`, `sso_identities` and `sessions` are never cleared,
# so your own sign-in survives.
set -euo pipefail

MODE="${1:-}"
if [ -n "$MODE" ] && [ "$MODE" != "--replace" ]; then
  echo "usage: scripts/seed-dev-data.sh [--replace]" >&2
  exit 1
fi

if [ "${NODE_ENV:-}" = "production" ]; then
  echo "Refusing to run with NODE_ENV=production. This writes invented data." >&2
  exit 1
fi

URL="${APP_DATABASE_URL:-${DATABASE_URL:-}}"
if [ -z "$URL" ]; then
  echo "No database: set APP_DATABASE_URL or DATABASE_URL." >&2
  exit 1
fi

# Say which database, by name and host only — never echo the URL, it carries
# the password. An operator who sees the wrong host here can still stop.
psql "$URL" -Atc "select 'Target: ' || current_database() || ' on ' || coalesce(inet_server_addr()::text, 'local socket')"

# Tables --replace clears. Deliberately excludes users, sso_identities and
# sessions: a seed has no business deleting accounts or signing anyone out.
wipe_tables="hrms_survey_responses hrms_survey_rounds hrms_training_records \
hrms_training_sessions hrms_training_targets hrms_courses \
hrms_recruitment_requests employee_employment_history employees \
hrms_sub_departments hrms_grades hrms_departments companies"

existing=$(psql "$URL" -Atc "select count(*) from employees")
if [ "$existing" != "0" ] && [ "$MODE" != "--replace" ]; then
  echo "Refusing to seed: employees already holds $existing rows." >&2
  echo "Re-run with --replace to TRUNCATE the HRMS tables first." >&2
  exit 1
fi

if [ "$MODE" = "--replace" ]; then
  echo "Clearing HRMS tables ..."
  # shellcheck disable=SC2086
  psql "$URL" -v ON_ERROR_STOP=1 -q -c \
    "truncate $(echo $wipe_tables | tr ' ' ',') restart identity cascade"
fi

echo "Seeding ..."
psql "$URL" -v ON_ERROR_STOP=1 -q <<'SQL'
-- One transaction for the whole seed: the temp word lists below live only
-- inside it (psql autocommits each statement otherwise, and ON COMMIT DROP
-- would take them away before the next INSERT), and a failure half way
-- through leaves no partially-populated database behind.
BEGIN;

-- Fixed seed: every run produces the same workforce, so a number you noticed
-- yesterday is still there today and a screenshot stays reproducible. In a DO
-- block only to keep setseed's result row out of the script's output.
DO $$ BEGIN PERFORM setseed(0.42); END $$;

-- ── Companies ────────────────────────────────────────────────────────────
INSERT INTO companies (name, code, registration_no, sort_order) VALUES
  ('Lenog Energy Sdn Bhd',            'LESB', '200101012345', 1),
  ('Lenog Marine Services Sdn Bhd',   'LMSB', '200501067890', 2),
  ('Lenog Technical Resources Sdn Bhd','LTRS','201203054321', 3),
  -- One retired entity, so the register's Active/Retired toggle and the
  -- "drops out of the picker" rule are both visible without editing anything.
  ('Lenog Ventures Sdn Bhd',          'LVSB', '199807011111', 4);
UPDATE companies SET active = 0 WHERE code = 'LVSB';

-- ── Departments, teams, grades ───────────────────────────────────────────
-- The same six departments the Lenog sign-in recognises, so an account
-- created at sign-in lands in one that exists here.
INSERT INTO hrms_departments (name, sort_order) VALUES
  ('Operation', 1), ('Finance', 2), ('Project', 3),
  ('Sales', 4), ('Technical', 5), ('Human Resource', 6);

INSERT INTO hrms_sub_departments (department_id, name, sort_order)
SELECT d.id, s.name, s.sort_order
FROM (VALUES
  ('Operation',      'Offshore Crew', 1),
  ('Operation',      'Logistics',     2),
  ('Technical',      'Maintenance',   1),
  ('Technical',      'QAQC',          2),
  ('Project',        'Planning',      1),
  ('Human Resource', 'Payroll',       1)
) AS s(dept, name, sort_order)
JOIN hrms_departments d ON d.name = s.dept;

-- monthly_band is the salary figure only super admins and HR super admins may
-- read; seeded so the redaction path has something to redact.
INSERT INTO hrms_grades (code, level, monthly_band, sort_order) VALUES
  ('G13', 'Management',    18000, 1),
  ('G12', 'Management',    15000, 2),
  ('G10', 'Executive',      9500, 3),
  ('G9',  'Executive',      8000, 4),
  ('G7',  'Executive',      6000, 5),
  ('G5',  'Non Executive',  4200, 6),
  ('G3',  'Non Executive',  3000, 7),
  ('G1',  'Non Executive',  2200, 8);

-- ── Employees ────────────────────────────────────────────────────────────
-- 78 people over 2018–2026. Built from two word lists rather than a list of
-- 78 literal names: the mix stays easy to change, and nobody can mistake a
-- generated pair for a real person's record.
CREATE TEMP TABLE firsts(i int, n text) ON COMMIT DROP;
INSERT INTO firsts(i, n) VALUES
  (0,'Amir'),(1,'Siti'),(2,'Rajesh'),(3,'Mei Ling'),(4,'Hafiz'),(5,'Nurul'),
  (6,'Kumar'),(7,'Wei Jie'),(8,'Faizal'),(9,'Aishah'),(10,'Daniel'),
  (11,'Priya'),(12,'Zulkifli'),(13,'Hui Shan'),(14,'Ahmad'),(15,'Farah'),
  (16,'Suresh'),(17,'Jun Hao'),(18,'Rosli'),(19,'Kavitha'),(20,'Ismail'),
  (21,'Chee Keong'),(22,'Noraini'),(23,'Vignesh'),(24,'Syafiq'),(25,'Li Wen');

CREATE TEMP TABLE lasts(i int, n text) ON COMMIT DROP;
INSERT INTO lasts(i, n) VALUES
  (0,'bin Abdullah'),(1,'binti Hassan'),(2,'Subramaniam'),(3,'Tan'),
  (4,'bin Osman'),(5,'binti Ibrahim'),(6,'Krishnan'),(7,'Lim'),
  (8,'bin Yusof'),(9,'binti Rahman'),(10,'Wong'),(11,'Nair'),
  (12,'bin Salleh'),(13,'Chan'),(14,'binti Omar'),(15,'Pillai'),(16,'Lee');

INSERT INTO employees (
  emp_code, full_name, nric, date_of_birth, gender, education_level, education,
  department_id, sub_department_id, grade_id, position, employment_type,
  location, join_date, contract_end_date, exit_date, exit_reason, exit_type,
  email, phone
)
SELECT
  'LEN-' || lpad(s::text, 4, '0'),
  f.n || ' ' || l.n,
  -- Synthetic by construction: "88" sits where a real NRIC carries its
  -- birth-state code, and no state uses it.
  to_char(dob, 'YYMMDD') || '-88-' || lpad(s::text, 4, '0'),
  dob,
  CASE WHEN s % 5 IN (1, 3) THEN 'Female' ELSE 'Male' END,
  edu.level,
  edu.field,
  dept.id,
  sub.id,
  grade.id,
  pos.title,
  etype,
  st.name,
  joined,
  -- A contracted term is mandatory for ICS and Intern, meaningless for FTE.
  CASE WHEN etype <> 'FTE' THEN joined + ((300 + s * 7) || ' days')::interval END::date,
  exited,
  CASE WHEN exited IS NOT NULL THEN
    CASE WHEN s % 3 = 0 THEN 'Better offer elsewhere'
         WHEN s % 3 = 1 THEN 'Relocating'
         ELSE 'Contract term completed' END
  END,
  -- Only resignation counts against attrition; end_of_tenure is a term that
  -- simply ran out. Seeding both makes the Attrition screen's split real.
  CASE WHEN exited IS NOT NULL THEN
    CASE WHEN etype = 'FTE' THEN 'resignation' ELSE 'end_of_tenure' END
  END,
  lower(replace(replace(f.n, ' ', '.'), '''', '')) || '.' || s || '@example.test',
  '01' || (s % 9) || '-' || lpad(((s * 37) % 10000)::text, 4, '0') || lpad(((s * 91) % 1000)::text, 3, '0')
FROM generate_series(1, 78) AS s
CROSS JOIN LATERAL (SELECT
  -- Ages 22–57, spread so the age-band chart has every band populated.
  (DATE '1968-01-01' + ((s * 613) % 12800 || ' days')::interval)::date AS dob,
  -- Spread wide enough to reach the current year: at 2900 days the newest
  -- hire landed in December of last year, and every "this year" figure on the
  -- dashboard came out empty.
  (DATE '2018-01-15' + ((s * 331) % 3180 || ' days')::interval)::date  AS joined,
  CASE WHEN s % 7 = 0 THEN 'ICS' WHEN s % 23 = 0 THEN 'Intern' ELSE 'FTE' END AS etype
) AS base
CROSS JOIN LATERAL (SELECT
  -- Roughly one in six has left. Keyed on s mod 13, deliberately coprime with
  -- the mod 6 the department pick uses: on mod 6 the two lined up exactly, so
  -- every Technical hire also exited and that department came out all but
  -- empty. Any shared modulus between two "random" choices does this.
  CASE WHEN s % 13 IN (2, 5) THEN (joined + ((400 + (s * 53) % 1600) || ' days')::interval)::date END AS exited
) AS ex
JOIN firsts f ON f.i = s % 26
JOIN lasts  l ON l.i = s % 17
-- OFFSET, not ORDER BY: `(s * 17) % 6` is one value per employee, so as an
-- ORDER BY key it sorts nothing and LIMIT 1 hands back the same department
-- every time. As an OFFSET it walks the list, which is the intent.
CROSS JOIN LATERAL (
  SELECT id, name FROM hrms_departments ORDER BY sort_order, id
  OFFSET ((s * 17) % 6) LIMIT 1
) AS dept
-- LEFT, so an employee in a department with no teams defined (Finance,
-- Sales) keeps their row with a null team rather than being dropped from the
-- seed entirely — which is what CROSS JOIN LATERAL would do.
LEFT JOIN LATERAL (
  SELECT id FROM hrms_sub_departments WHERE department_id = dept.id
  ORDER BY sort_order, id OFFSET ((s * 11) % 2) LIMIT 1
) AS sub ON true
CROSS JOIN LATERAL (
  SELECT id, level FROM hrms_grades ORDER BY sort_order, id
  OFFSET ((s * 13) % 8) LIMIT 1
) AS grade
CROSS JOIN LATERAL (
  SELECT CASE grade.level
    WHEN 'Management'    THEN (ARRAY['General Manager','Senior Manager','Head of Department'])[1 + s % 3]
    WHEN 'Executive'     THEN (ARRAY['Project Engineer','QAQC Engineer','Executive','Senior Executive','Planner'])[1 + s % 5]
    ELSE (ARRAY['Technician','Driver','Storekeeper','Clerk','Rigger'])[1 + s % 5]
  END AS title
) AS pos
CROSS JOIN LATERAL (
  SELECT (ARRAY['SPM','STPM','Certificate','Diploma','Advanced Diploma',
                'Bachelor''s Degree','Professional Certification',
                'Master''s Degree','Doctorate (PhD)'])[1 + s % 9] AS level,
         (ARRAY['Mechanical Engineering','Accountancy','Business Administration',
                'Electrical Engineering','Occupational Safety','Human Resource Management',
                'Marine Engineering','Information Technology'])[1 + s % 8] AS field
) AS edu
CROSS JOIN LATERAL (
  SELECT (ARRAY['Johor','Selangor','Sarawak','Sabah','W.P. Kuala Lumpur',
                'Pulau Pinang','Terengganu','Pahang'])[1 + s % 8] AS name
) AS st
-- A record cannot be exited before it starts, and an exit in the future is
-- not an exit — both would quietly corrupt tenure and attrition.
WHERE joined <= CURRENT_DATE;

UPDATE employees SET exit_date = NULL, exit_reason = NULL, exit_type = NULL
WHERE exit_date IS NOT NULL AND (exit_date > CURRENT_DATE OR exit_date <= join_date);

-- ── Employment history ───────────────────────────────────────────────────
-- Every employee's current period, starting on their join date, plus a prior
-- period for one in five so the history timeline on a record is not a single
-- row and the "hires" series picks up a conversion.
INSERT INTO employee_employment_history (
  employee_id, employment_type, emp_code, department_id, sub_department_id,
  grade_id, position, start_date, end_date, change_reason
)
SELECT e.id, e.employment_type, e.emp_code, e.department_id, e.sub_department_id,
       e.grade_id, e.position, e.join_date, e.exit_date,
       CASE WHEN e.exit_date IS NOT NULL THEN 'Exit' ELSE 'Joined' END
FROM employees e;

INSERT INTO employee_employment_history (
  employee_id, employment_type, emp_code, department_id, sub_department_id,
  grade_id, position, start_date, end_date, change_reason, remark
)
SELECT e.id, 'ICS', e.emp_code, e.department_id, e.sub_department_id,
       -- A rung below their current grade: the earlier period is the one they
       -- were promoted out of.
       (SELECT id FROM hrms_grades WHERE sort_order > g.sort_order ORDER BY sort_order LIMIT 1),
       'Assistant ' || e.position,
       (e.join_date - interval '18 months')::date,
       (e.join_date - interval '1 day')::date,
       'Converted from ICS',
       'Seeded prior engagement'
FROM employees e
JOIN hrms_grades g ON g.id = e.grade_id
WHERE e.id % 5 = 0
  AND e.employment_type = 'FTE'
  AND (e.join_date - interval '18 months')::date > DATE '2016-01-01';

-- ── Recruitment requests ─────────────────────────────────────────────────
-- 2022 to today, so "Successful Hires per Year" has several years to draw and
-- the status chart has every state, with overdue requests included in Open.
INSERT INTO hrms_recruitment_requests (
  rrf_no, position, company_id, department_id, grade_id, employment_type,
  headcount, requested_date, deadline, status, closed_date, filled_name,
  requested_by, remark
)
SELECT
  'RRF-' || to_char(req, 'YYYY') || '-' || lpad(s::text, 3, '0'),
  pos.title,
  co.id,
  dept.id,
  grade.id,
  CASE WHEN s % 4 = 0 THEN 'Contract' ELSE 'Permanent' END,
  1 + (s % 3),
  req,
  (req + ((45 + (s % 60)) || ' days')::interval)::date,
  stat.status,
  CASE WHEN stat.status = 'completed'
       -- Dateless on purpose for one of them: a completed requisition with no
       -- date cannot sit on a year axis, and the chart footnotes it rather
       -- than quietly disagreeing with the Completed KPI.
       AND s <> 9
       THEN (req + ((30 + (s % 90)) || ' days')::interval)::date END,
  CASE WHEN stat.status = 'completed' THEN f.n || ' ' || l.n END,
  (ARRAY['Operations Manager','Finance Manager','Project Director','HR Manager'])[1 + s % 4],
  CASE WHEN stat.status = 'on_hold' THEN 'Budget review pending'
       WHEN stat.status = 'cancelled' THEN 'Requirement withdrawn' END
FROM generate_series(1, 34) AS s
CROSS JOIN LATERAL (SELECT
  (DATE '2022-02-01' + ((s * 47) % 1600 || ' days')::interval)::date AS req
) AS d
CROSS JOIN LATERAL (SELECT
  CASE
    -- Everything older than a year is settled; recent ones are still moving,
    -- and a couple sit past their deadline to exercise the overdue indicator.
    WHEN req < CURRENT_DATE - interval '12 months' THEN
      CASE WHEN s % 9 = 4 THEN 'cancelled' ELSE 'completed' END
    WHEN s % 5 = 1 THEN 'on_hold'
    WHEN s % 5 = 2 THEN 'completed'
    WHEN s % 7 = 3 THEN 'not_completed'
    ELSE 'open'
  END AS status
) AS stat
JOIN firsts f ON f.i = (s * 3) % 26
JOIN lasts  l ON l.i = (s * 5) % 17
CROSS JOIN LATERAL (
  SELECT id FROM companies WHERE active = 1 ORDER BY sort_order, id
  OFFSET ((s * 7) % 3) LIMIT 1
) AS co
CROSS JOIN LATERAL (
  SELECT id FROM hrms_departments ORDER BY sort_order, id
  OFFSET ((s * 19) % 6) LIMIT 1
) AS dept
CROSS JOIN LATERAL (
  SELECT id, level FROM hrms_grades ORDER BY sort_order, id
  OFFSET ((s * 23) % 8) LIMIT 1
) AS grade
CROSS JOIN LATERAL (
  SELECT CASE grade.level
    WHEN 'Management' THEN (ARRAY['Senior Manager','Head of Operations'])[1 + s % 2]
    WHEN 'Executive'  THEN (ARRAY['Project Engineer','QAQC Engineer','Sales Executive','Planner'])[1 + s % 4]
    ELSE (ARRAY['Technician','Driver','Storekeeper','Rigger'])[1 + s % 4]
  END AS title
) AS pos
WHERE req <= CURRENT_DATE;

-- Make sure every status the recruitment screen can show is actually present.
-- The arithmetic above distributes them unevenly and left `not_completed`
-- empty, which would read as "that state doesn't exist" rather than "no
-- request is in it" — and the dashboard's status chart is one of the things
-- this data exists to exercise.
UPDATE hrms_recruitment_requests
SET status = 'not_completed', closed_date = NULL, filled_name = NULL
WHERE id IN (
  SELECT id FROM hrms_recruitment_requests
  WHERE status = 'completed'
    -- Not from the current year: taking the two most recent emptied this
    -- year's point on the hires-per-year chart, which read as "we hired
    -- nobody in 2026" rather than as a status being demonstrated.
    AND EXTRACT(YEAR FROM COALESCE(closed_date, requested_date))
        < EXTRACT(YEAR FROM CURRENT_DATE)
  ORDER BY requested_date DESC LIMIT 2
);

-- One completed requisition with no date at all. The chart dates a hire by
-- its close date and falls back to the requested date, so a row needs both
-- missing to be genuinely unplaceable — which is the case the chart's
-- footnote exists for, and it should be visible at least once.
UPDATE hrms_recruitment_requests
SET requested_date = NULL, closed_date = NULL, deadline = NULL,
    remark = 'Imported without dates'
WHERE id = (
  SELECT id FROM hrms_recruitment_requests
  WHERE status = 'completed' ORDER BY requested_date LIMIT 1
);

-- Link the completed ones to a real employee record where the dates allow it,
-- since filled_employee_id is the link that stops a joiner being typed twice.
UPDATE hrms_recruitment_requests r
SET filled_employee_id = e.id, filled_name = NULL
FROM employees e
WHERE r.status = 'completed'
  AND r.closed_date IS NOT NULL
  AND e.department_id = r.department_id
  AND e.exit_date IS NULL
  AND e.join_date BETWEEN r.closed_date - interval '60 days'
                      AND r.closed_date + interval '120 days'
  AND e.id = (
    SELECT min(e2.id) FROM employees e2
    WHERE e2.department_id = r.department_id AND e2.exit_date IS NULL
      AND e2.join_date BETWEEN r.closed_date - interval '60 days'
                           AND r.closed_date + interval '120 days'
  );

-- ── Training ─────────────────────────────────────────────────────────────
INSERT INTO hrms_courses (code, name, short_name, category, hours, validity_months) VALUES
  ('SF-01', 'Basic Occupational Safety & Health',   'BOSH',     'Safety',     16, 24),
  ('SF-02', 'Working at Height',                    'WAH',      'Safety',      8, 24),
  ('SF-03', 'Confined Space Entry',                 'CSE',      'Safety',     16, 12),
  ('SF-04', 'First Aid & CPR',                      'First Aid','Safety',      8, 36),
  ('TC-01', 'Rigging & Slinging',                   'Rigging',  'Technical',  24, 36),
  ('TC-02', 'Welding Inspection Fundamentals',      'WIF',      'Technical',  32, NULL),
  ('LD-01', 'Supervisory Skills',                   'Supervise','Leadership', 16, NULL),
  ('LD-02', 'Performance Conversations',            'Perf Conv','Leadership',  8, NULL),
  ('CP-01', 'Anti-Bribery & Corruption',            'ABC',      'Compliance',  4, 12),
  ('CP-02', 'Personal Data Protection Act',         'PDPA',     'Compliance',  4, 24);

INSERT INTO hrms_training_sessions (
  course_id, title, session_date, status, trainer, hours, cost, budget, department_scope
)
SELECT c.id,
       c.name || ' — ' || to_char(d.sd, 'Mon YYYY'),
       d.sd,
       CASE WHEN d.sd > CURRENT_DATE THEN 'planned'
            WHEN s % 11 = 0 THEN 'cancelled'
            ELSE 'completed' END,
       (ARRAY['NIOSH Malaysia','In-house','Veritas Training','SIRIM'])[1 + s % 4],
       c.hours,
       -- Cancelled sessions cost nothing; a planned one has a budget but no
       -- spend yet, which is what makes the budget-vs-actual chart readable.
       CASE WHEN d.sd <= CURRENT_DATE AND s % 11 <> 0
            THEN (800 + (s % 7) * 450)::numeric END,
       (1000 + (s % 7) * 500)::numeric,
       CASE WHEN s % 3 = 0 THEN 'All' ELSE dept.name END
FROM generate_series(1, 22) AS s
CROSS JOIN LATERAL (SELECT
  (DATE '2024-03-01' + ((s * 73) % 1000 || ' days')::interval)::date AS sd
) AS d
CROSS JOIN LATERAL (
  SELECT id, name, hours FROM hrms_courses ORDER BY id
  OFFSET ((s * 13) % 10) LIMIT 1
) AS c
CROSS JOIN LATERAL (
  SELECT name FROM hrms_departments ORDER BY sort_order, id
  OFFSET ((s * 29) % 6) LIMIT 1
) AS dept;

-- One training record per employee per course for a subset, so the competency
-- matrix is populated without every cell being filled.
INSERT INTO hrms_training_records (
  employee_id, course_id, session_id, status, completed_date, expiry_date, hours
)
SELECT e.id, c.id, NULL,
       st.status,
       CASE WHEN st.status = 'completed' THEN cd END,
       CASE WHEN st.status = 'completed' AND c.validity_months IS NOT NULL
            THEN (cd + (c.validity_months || ' months')::interval)::date END,
       CASE WHEN st.status = 'completed' THEN c.hours::numeric END
FROM employees e
JOIN hrms_courses c ON (e.id + c.id) % 3 <> 2
CROSS JOIN LATERAL (SELECT
  (e.join_date + (((e.id * c.id * 37) % 900) || ' days')::interval)::date AS cd
) AS dates
CROSS JOIN LATERAL (SELECT
  CASE
    WHEN cd > CURRENT_DATE THEN 'planned'
    WHEN (e.id + c.id) % 7 = 0 THEN 'in_progress'
    WHEN (e.id + c.id) % 11 = 0 THEN 'not_required'
    ELSE 'completed'
  END AS status
) AS st
WHERE e.exit_date IS NULL;

INSERT INTO hrms_training_targets (department_id, year, target_hours)
SELECT d.id, y.yr, 120 + (d.id * 40) % 280
FROM hrms_departments d
CROSS JOIN (
  SELECT EXTRACT(YEAR FROM CURRENT_DATE)::int - 1 AS yr
  UNION ALL SELECT EXTRACT(YEAR FROM CURRENT_DATE)::int
) AS y;

-- ── Employee satisfaction ────────────────────────────────────────────────
-- Four rounds: three closed, and one still collecting. Dated relative to
-- today rather than hardcoded, so the open round is genuinely open whenever
-- the seed is run — a round marked open whose end date has long passed reads
-- as stale data rather than as work in progress.
INSERT INTO hrms_survey_rounds (name, period_label, start_date, end_date, status, notes)
SELECT 'Employee Satisfaction Survey ' || lbl, lbl, sd, ed, status, notes
FROM (VALUES
  (1, (CURRENT_DATE - interval '22 months')::date, 'closed', NULL),
  (2, (CURRENT_DATE - interval '14 months')::date, 'closed', NULL),
  (3, (CURRENT_DATE - interval '6 months')::date,  'closed', NULL),
  (4, (CURRENT_DATE - interval '10 days')::date,   'open',   'Collection in progress')
) AS r(n, sd, status, notes)
CROSS JOIN LATERAL (SELECT
  (sd + interval '21 days')::date AS ed,
  'Q' || EXTRACT(QUARTER FROM sd)::int || ' ' || EXTRACT(YEAR FROM sd)::int AS lbl
) AS derived;

-- Responses only for closed rounds, and only from people employed at the
-- time — a response from someone who had already left would be impossible.
-- Scores drift upward across rounds so the ENP/ESI trend line has a direction.
INSERT INTO hrms_survey_responses (
  round_id, employee_id, department_id, nps_score, esi_score, comment, submitted_at
)
SELECT r.id, e.id, e.department_id,
       -- 0–10. Mostly promoters and passives, with enough detractors to keep
       -- the ENP short of a number nobody would believe.
       LEAST(10, GREATEST(0, 5 + ((e.id * 7 + r.id * 3) % 6) + r.id / 2)),
       LEAST(5.00, GREATEST(1.00,
         ROUND((3.2 + ((e.id * 11 + r.id * 5) % 15) / 10.0 + r.id * 0.08)::numeric, 2))),
       CASE WHEN (e.id + r.id) % 9 = 0
            THEN (ARRAY['More training opportunities, please.',
                        'Workload is manageable.',
                        'Would like clearer career paths.',
                        'Good team, responsive supervisor.'])[1 + (e.id % 4)] END,
       (r.start_date + ((e.id % 20) || ' days')::interval)
FROM hrms_survey_rounds r
JOIN employees e
  ON e.join_date <= r.start_date
 AND (e.exit_date IS NULL OR e.exit_date > r.start_date)
-- The open round gets responses too, at about half the rate: it is mid-
-- collection, and an open round with nothing in it leaves every tile on the
-- Satisfaction tab reading "—", which looks like a broken screen rather than
-- a survey still running.
WHERE (e.id * 3 + r.id) % (CASE WHEN r.status = 'open' THEN 2 ELSE 4 END) <> 0
  -- About three in four respond to a closed round; a 100% response rate would
  -- make the Response Rate tile meaningless.
  AND r.status IN ('closed', 'open');

-- ── Demo accounts ────────────────────────────────────────────────────────
-- Insert-only, and never removed by --replace. @example.test cannot receive
-- mail, and the password hash is not a valid scrypt string, so none of these
-- can be signed into except through dev login's "Sign in as".
INSERT INTO users (
  first_name, last_name, company_type, department, email, phone,
  password_hash, role, status, approved_at, module_access, module_view_only
) VALUES
  ('Hana','Rahim','lenog','Human Resource','hr.super@example.test','',
   'seed-no-login','hr_super_admin','approved', now(), ARRAY['hrms'], NULL),
  ('Marcus','Teoh','lenog','Operation','viewer@example.test','',
   'seed-no-login','user','approved', now(), ARRAY['hrms'], ARRAY['hrms']),
  ('Devi','Shanmugam','lenog','Finance','editor@example.test','',
   'seed-no-login','user','approved', now(), ARRAY['hrms'], NULL)
ON CONFLICT (email) DO NOTHING;

COMMIT;
SQL

echo "Row counts:"
for t in companies hrms_departments hrms_sub_departments hrms_grades employees \
         employee_employment_history hrms_recruitment_requests hrms_courses \
         hrms_training_sessions hrms_training_records hrms_training_targets \
         hrms_survey_rounds hrms_survey_responses users; do
  printf "  %-30s %s\n" "$t" "$(psql "$URL" -Atc "select count(*) from public.\"$t\"")"
done
echo
echo "Done. Demo accounts for dev login's \"Sign in as\":"
echo "  hr.super@example.test  (hr_super_admin — sees salary bands)"
echo "  editor@example.test    (user, HRMS edit)"
echo "  viewer@example.test    (user, HRMS view-only)"
