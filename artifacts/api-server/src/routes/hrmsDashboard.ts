import { Router, type IRouter } from "express";
import { sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { requireModule } from "../middlewares/auth";

const router: IRouter = Router();

router.use("/hrms/dashboard", requireModule("hrms"));

const rowsOf = (r: any) => (r.rows ?? r) as any[];

/**
 * Every figure the HRMS dashboard shows, computed from live tables.
 *
 * The prototype hardcoded all of this — headcount trends, payroll totals and
 * training hours were literal arrays. Everything here is derived, so a single
 * employee edit moves every chart that depends on it and none of them can
 * disagree with each other.
 */
router.get("/hrms/dashboard", async (req, res): Promise<void> => {
  /**
   * Optional filters, mirroring the source report's sidebar: department,
   * employment type, position grade. Any combination, all optional.
   *
   * Only `department` exists on non-employee records, so the three do not
   * apply uniformly:
   *
   *  - Everything derived from `employees` honours all three.
   *  - Recruitment requests and survey responses carry a department but have
   *    no employment type or grade, so they honour department only.
   *  - Training sessions and their budgets belong to no one in particular —
   *    a session is scheduled, not staffed — so they honour nothing.
   *
   * `filtersApplied` is echoed back so the client can say which panels are
   * ignoring the filter rather than silently showing unfiltered numbers next
   * to filtered ones.
   */
  const asId = (v: unknown) => {
    const n = Number(v);
    return Number.isInteger(n) && n > 0 ? n : null;
  };
  const departmentId = asId(req.query["departmentId"]);
  const gradeId = asId(req.query["gradeId"]);
  const employmentTypeRaw = req.query["employmentType"];
  /**
   * Whitelisted rather than passed through: it reaches a WHERE clause, and an
   * unbounded string here is a filter on a column with a known domain.
   *
   * "Intern" is deliberately NOT offered. Interns are excluded from every
   * figure on this dashboard except their own headcount tile (see
   * `empFilter`), so filtering to them would return a page of empty charts —
   * which reads as "no data" rather than "excluded by design".
   */
  const employmentType =
    employmentTypeRaw === "FTE" || employmentTypeRaw === "ICS"
      ? employmentTypeRaw
      : null;

  const hasFilter =
    departmentId != null || gradeId != null || employmentType != null;

  /**
   * Filter predicate for a query's `employees` row, as trailing `AND ...`
   * clauses. `alias` is the table alias used by the calling query — passed
   * through `sql.raw` because an identifier cannot be a bound parameter. It
   * is never user input; every call site passes a literal.
   */
  function userFilter(alias: string) {
    const a = sql.raw(alias);
    const parts = [];
    if (departmentId != null) parts.push(sql` AND ${a}.department_id = ${departmentId}`);
    if (employmentType != null) parts.push(sql` AND ${a}.employment_type = ${employmentType}`);
    if (gradeId != null) parts.push(sql` AND ${a}.grade_id = ${gradeId}`);
    return parts.length ? sql.join(parts, sql``) : sql``;
  }

  /**
   * The predicate every chart on this dashboard runs under: the sidebar
   * filters, plus the standing exclusion of interns.
   *
   * An internship is a programme, not a job. Its intake arrives in cohorts on
   * an academic calendar and every one of them ends on schedule, so leaving
   * interns in moves headcount, tenure, age, hiring and attrition for reasons
   * that say nothing about the workforce those charts are measuring — a
   * finishing cohort reads as a wave of departures, and an arriving one as a
   * hiring spree. They are reported in one place instead: the Active Interns
   * tile, which is the only figure that uses `userFilter` directly.
   */
  function empFilter(alias: string) {
    return sql`${userFilter(alias)} AND ${sql.raw(alias)}.employment_type <> 'Intern'`;
  }

  /** Department-only predicate, for tables that have no employment type or grade. */
  function deptFilter(alias: string, column = "department_id") {
    if (departmentId == null) return sql``;
    return sql` AND ${sql.raw(alias)}.${sql.raw(column)} = ${departmentId}`;
  }

  /* ── Headline counts ──────────────────────────────────────────────────
   *
   * The one query on this route that runs under `userFilter` rather than
   * `empFilter`, because the Active Interns tile is the single place interns
   * are reported. Every other figure here restates the exclusion in its own
   * FILTER clause instead — `active` below is the shared definition of a head
   * that counts.
   */
  const [headline] = rowsOf(
    await db.execute(sql`
      WITH w AS (
        SELECT *,
               (exit_date IS NULL)                             AS is_active,
               (employment_type <> 'Intern')                   AS is_workforce,
               (exit_type IS DISTINCT FROM 'end_of_tenure')    AS is_attrition
        FROM employees e
        WHERE true ${userFilter("e")}
      )
      SELECT count(*) FILTER (WHERE is_active AND is_workforce)::int              AS total,
             count(*) FILTER (WHERE is_active AND employment_type='FTE')::int     AS fte,
             count(*) FILTER (WHERE is_active AND employment_type='ICS')::int     AS ics,
             count(*) FILTER (WHERE is_active AND employment_type='Intern')::int  AS intern,
             count(*) FILTER (WHERE NOT is_active AND is_workforce)::int          AS exited,
             -- The exits the rate below is actually built from, so the tile's
             -- caption cannot quote a number the rate did not use.
             count(*) FILTER (WHERE NOT is_active AND is_workforce AND is_attrition)::int
                                                                                  AS attrition_exited,
             -- Attrition: exits in the last 12 months over CURRENT active
             -- headcount. Not average headcount over the period — that would
             -- need a headcount series, and this denominator is the one the
             -- other tiles on the row are counting.
             --
             -- A contract reaching its agreed end date is not attrition, so
             -- end_of_tenure exits are out of the numerator; interns are out
             -- of both sides, because an internship ending on schedule is the
             -- same non-event at cohort scale.
             --
             -- Reported as NULL rather than 0 when there is no headcount to
             -- divide by, so an empty system does not read as "0% attrition".
             CASE WHEN count(*) FILTER (WHERE is_active AND is_workforce) > 0
                  THEN ROUND(
                    (count(*) FILTER (
                       WHERE is_workforce AND is_attrition
                         AND exit_date >= CURRENT_DATE - interval '12 months'
                     )::numeric
                     / NULLIF(count(*) FILTER (WHERE is_active AND is_workforce), 0)) * 100, 1)
             END                                                                  AS attrition_rate,
             ROUND(AVG(EXTRACT(YEAR FROM age(CURRENT_DATE, date_of_birth)))
                   FILTER (WHERE is_active AND is_workforce
                             AND date_of_birth IS NOT NULL), 1)                   AS avg_age,
             /*
              * Average length of service, in years.
              *
              * Measured from the join date to the day the engagement ended —
              * the exit date for anyone who has left, today for anyone still
              * here, which is the only endpoint an open-ended FTE contract
              * has. Past staff are included on purpose: leaving is what a
              * completed tenure IS, and averaging only the people still here
              * reports how long the survivors have stayed rather than how long
              * people stay.
              *
              * Anyone without a join date is skipped rather than counted as
              * zero, which would drag the average down for a missing field.
              */
             ROUND(AVG(
                     (COALESCE(exit_date, CURRENT_DATE) - join_date)::numeric / 365.25
                   ) FILTER (WHERE is_workforce AND join_date IS NOT NULL
                               AND COALESCE(exit_date, CURRENT_DATE) >= join_date), 1)
                                                                                  AS avg_tenure_years,
             count(*) FILTER (WHERE is_workforce AND join_date IS NOT NULL)::int  AS tenure_basis
      FROM w
    `),
  );

  // ── Demographics ─────────────────────────────────────────────────────
  const byDepartment = rowsOf(
    await db.execute(sql`
      SELECT COALESCE(d.name,'Unassigned') AS name, count(*)::int AS value
      FROM employees e LEFT JOIN hrms_departments d ON d.id = e.department_id
      WHERE e.exit_date IS NULL ${empFilter("e")}
      GROUP BY d.name ORDER BY count(*) DESC
    `),
  );
  const byGender = rowsOf(
    await db.execute(sql`
      SELECT COALESCE(gender,'Unspecified') AS name, count(*)::int AS value
      FROM employees e WHERE e.exit_date IS NULL ${empFilter("e")}
      GROUP BY gender ORDER BY count(*) DESC
    `),
  );
  const byLocation = rowsOf(
    await db.execute(sql`
      SELECT COALESCE(location,'Unspecified') AS name, count(*)::int AS value
      FROM employees e WHERE e.exit_date IS NULL ${empFilter("e")}
      GROUP BY location ORDER BY count(*) DESC
    `),
  );
  /**
   * Education LEVEL — the qualification tier, a closed list of nine values.
   *
   * Ordered by the tier itself rather than by count, because the categories
   * are ordinal: SPM → Diploma → Degree → Master's is a scale, and sorting it
   * by headcount destroys the only thing the reader is looking for. Employees
   * recorded before the field existed group under "Not recorded", which is
   * kept last so it never sits in the middle of the ladder.
   */
  const byEducationLevel = rowsOf(
    await db.execute(sql`
      WITH levels(name, ord) AS (
        VALUES ('SPM',1), ('STPM',2), ('Certificate',3), ('Diploma',4),
               ('Advanced Diploma',5), ('Bachelor''s Degree',6),
               ('Professional Certification',7), ('Master''s Degree',8),
               ('Doctorate (PhD)',9)
      )
      SELECT COALESCE(l.name, 'Not recorded') AS name,
             count(*)::int                    AS value
      FROM employees e
      LEFT JOIN levels l ON l.name = e.education_level
      WHERE e.exit_date IS NULL ${empFilter("e")}
      GROUP BY l.name, l.ord
      ORDER BY l.ord NULLS LAST
    `),
  );
  const byEducation = rowsOf(
    await db.execute(sql`
      SELECT COALESCE(education,'Unspecified') AS name, count(*)::int AS value
      FROM employees e WHERE e.exit_date IS NULL ${empFilter("e")}
      GROUP BY education ORDER BY count(*) DESC
    `),
  );
  const byGrade = rowsOf(
    await db.execute(sql`
      SELECT COALESCE(g.code,'Unassigned') AS name, count(*)::int AS value
      FROM employees e LEFT JOIN hrms_grades g ON g.id = e.grade_id
      WHERE e.exit_date IS NULL ${empFilter("e")}
      GROUP BY g.code, g.sort_order ORDER BY MIN(g.sort_order) NULLS LAST
    `),
  );
  // Age bands mirror the prototype's buckets.
  const byAgeBand = rowsOf(
    await db.execute(sql`
      SELECT band, employment_type, count(*)::int AS value FROM (
        SELECT employment_type,
               CASE
                 WHEN EXTRACT(YEAR FROM age(CURRENT_DATE, date_of_birth)) < 25 THEN '20-24'
                 WHEN EXTRACT(YEAR FROM age(CURRENT_DATE, date_of_birth)) < 30 THEN '25-29'
                 WHEN EXTRACT(YEAR FROM age(CURRENT_DATE, date_of_birth)) < 35 THEN '30-34'
                 WHEN EXTRACT(YEAR FROM age(CURRENT_DATE, date_of_birth)) < 40 THEN '35-39'
                 ELSE '40+'
               END AS band
        FROM employees e
        WHERE e.exit_date IS NULL AND e.date_of_birth IS NOT NULL ${empFilter("e")}
      ) t GROUP BY band, employment_type ORDER BY band
    `),
  );

  // ── Headcount over time ──────────────────────────────────────────────
  // Cumulative active headcount at each year end, from join/exit dates.
  const headcountByYear = rowsOf(
    await db.execute(sql`
      WITH years AS (
        SELECT generate_series(
          COALESCE(EXTRACT(YEAR FROM MIN(join_date))::int, EXTRACT(YEAR FROM CURRENT_DATE)::int),
          EXTRACT(YEAR FROM CURRENT_DATE)::int
        ) AS yr FROM employees
      )
      SELECT y.yr::int AS year,
             count(e.id)::int AS value
      FROM years y
      LEFT JOIN employees e
        ON e.join_date IS NOT NULL
       AND EXTRACT(YEAR FROM e.join_date) <= y.yr
       AND (e.exit_date IS NULL OR EXTRACT(YEAR FROM e.exit_date) > y.yr)
       ${empFilter("e")}
      GROUP BY y.yr ORDER BY y.yr
    `),
  );
  const hiresByYear = rowsOf(
    await db.execute(sql`
      SELECT EXTRACT(YEAR FROM e.join_date)::int AS year, count(*)::int AS hires
      FROM employees e WHERE e.join_date IS NOT NULL ${empFilter("e")}
      GROUP BY 1 ORDER BY 1
    `),
  );
  const exitsByYear = rowsOf(
    await db.execute(sql`
      SELECT EXTRACT(YEAR FROM e.exit_date)::int AS year, count(*)::int AS exits
      FROM employees e WHERE e.exit_date IS NOT NULL ${empFilter("e")}
      GROUP BY 1 ORDER BY 1
    `),
  );
  /**
   * New hires per month for the last 24 months, split by employment type so
   * the bars stack — a month's total is the bar height, and the split says
   * whether growth came from permanent hiring or contract cover.
   *
   * A hire here is the start of an *engagement period*, not only the day
   * someone first joined: an employment history row's `start_date` counts too,
   * so an ICS converting to FTE is a hire of an FTE that month. That is what
   * HR asked for — the conversion is a position filled, and it is invisible if
   * only `join_date` is counted.
   *
   * The two sources are deduplicated per person per date, because an
   * employee's first period starts on their join date and would otherwise be
   * counted twice. Where both exist the history row wins: it carries the type
   * in force at the time, while `employees.employment_type` is what the person
   * is *now* and would file an old intern period under FTE.
   *
   * Note this deliberately differs from `hiresByYear` below, which stays on
   * `join_date` alone: that series is paired with exits to show net headcount
   * growth, and a conversion adds nobody to the headcount.
   *
   * Every month in the window is emitted, including the empty ones. Grouping
   * the dates alone silently drops months with no hires, which closes the gaps
   * up and makes a quiet quarter look like continuous hiring.
   */
  const hiresByMonth = rowsOf(
    await db.execute(sql`
      WITH months AS (
        SELECT generate_series(
          date_trunc('month', CURRENT_DATE) - interval '23 months',
          date_trunc('month', CURRENT_DATE),
          interval '1 month'
        )::date AS m
      ),
      hire_events AS (
        SELECT DISTINCT ON (employee_id, hire_date)
               employee_id, hire_date, employment_type
        FROM (
          SELECT h.employee_id, h.start_date AS hire_date, h.employment_type, 1 AS pref
          FROM employee_employment_history h
          JOIN employees e ON e.id = h.employee_id
          WHERE h.start_date IS NOT NULL ${empFilter("e")}
          UNION ALL
          SELECT e.id, e.join_date, e.employment_type, 2
          FROM employees e
          WHERE e.join_date IS NOT NULL ${empFilter("e")}
        ) x
        ORDER BY employee_id, hire_date, pref
      )
      SELECT to_char(months.m, 'Mon YY')                     AS month,
             months.m                                        AS sort_key,
             count(v.employee_id) FILTER (WHERE v.employment_type='FTE')::int    AS fte,
             count(v.employee_id) FILTER (WHERE v.employment_type='ICS')::int    AS ics,
             count(v.employee_id)::int                        AS total
      FROM months
      -- The join filter above drops anyone who is an intern *today*; this
      -- drops the intern *period* of somebody who has since converted, which
      -- would otherwise put an internship start back on the hiring chart.
      LEFT JOIN hire_events v
        ON date_trunc('month', v.hire_date) = months.m
       AND v.employment_type <> 'Intern'
      GROUP BY months.m ORDER BY months.m
    `),
  );

  /**
   * Onboarding per month by department, over the same 24-month window.
   *
   * Same data as `hiresByMonth`, cut by department instead of type — HR reads
   * the two together to see which teams the month's intake landed in.
   */
  const onboardingByDeptMonth = rowsOf(
    await db.execute(sql`
      WITH months AS (
        SELECT generate_series(
          date_trunc('month', CURRENT_DATE) - interval '23 months',
          date_trunc('month', CURRENT_DATE),
          interval '1 month'
        )::date AS m
      )
      SELECT to_char(months.m, 'Mon YY')     AS month,
             months.m                        AS sort_key,
             d.name                          AS department,
             count(e.id)::int                AS value
      FROM months
      LEFT JOIN employees e
        ON e.join_date IS NOT NULL
       AND date_trunc('month', e.join_date) = months.m
       ${empFilter("e")}
      LEFT JOIN hrms_departments d ON d.id = e.department_id
      GROUP BY months.m, d.name ORDER BY months.m
    `),
  );
  /**
   * Headcount per department at the close of each month, and of each year.
   *
   * A **stock**, not a flow — this is how many people the department had
   * standing, not how many joined. `hiresByMonth` next to it is the flow; the
   * two answer different questions and were previously conflated by charting
   * onboarding and calling it department size.
   *
   * "Standing at the close of period P" is: joined on or before P ends, and
   * either still here or left after P began. Someone who joins and leaves
   * inside the same month is therefore counted in it, which is correct — they
   * were on the payroll during it.
   */
  const headcountByDeptMonth = rowsOf(
    await db.execute(sql`
      WITH months AS (
        SELECT generate_series(
          date_trunc('month', CURRENT_DATE) - interval '23 months',
          date_trunc('month', CURRENT_DATE),
          interval '1 month'
        )::date AS m
      )
      SELECT to_char(months.m, 'Mon YY')       AS period,
             months.m                          AS sort_key,
             COALESCE(d.name, 'Unassigned')    AS department,
             count(e.id)::int                  AS value
      FROM months
      JOIN employees e
        ON e.join_date IS NOT NULL
       AND e.join_date <= (months.m + interval '1 month' - interval '1 day')
       AND (e.exit_date IS NULL OR e.exit_date >= months.m)
       ${empFilter("e")}
      LEFT JOIN hrms_departments d ON d.id = e.department_id
      GROUP BY months.m, d.name
      ORDER BY months.m
    `),
  );

  const headcountByDeptYear = rowsOf(
    await db.execute(sql`
      WITH years AS (
        SELECT generate_series(
          COALESCE(EXTRACT(YEAR FROM MIN(join_date))::int, EXTRACT(YEAR FROM CURRENT_DATE)::int),
          EXTRACT(YEAR FROM CURRENT_DATE)::int
        ) AS yr FROM employees
      )
      SELECT y.yr::text                      AS period,
             y.yr                            AS sort_key,
             COALESCE(d.name, 'Unassigned')  AS department,
             count(e.id)::int                AS value
      FROM years y
      JOIN employees e
        ON e.join_date IS NOT NULL
       AND EXTRACT(YEAR FROM e.join_date) <= y.yr
       AND (e.exit_date IS NULL OR EXTRACT(YEAR FROM e.exit_date) >= y.yr)
       ${empFilter("e")}
      LEFT JOIN hrms_departments d ON d.id = e.department_id
      GROUP BY y.yr, d.name
      ORDER BY y.yr
    `),
  );

  const onboardingByDeptYear = rowsOf(
    await db.execute(sql`
      SELECT EXTRACT(YEAR FROM e.join_date)::int AS year,
             COALESCE(d.name,'Unassigned') AS department,
             count(*)::int AS value
      FROM employees e LEFT JOIN hrms_departments d ON d.id = e.department_id
      WHERE e.join_date IS NOT NULL ${empFilter("e")}
      GROUP BY 1,2 ORDER BY 1,2
    `),
  );

  // ── Hiring ───────────────────────────────────────────────────────────
  /**
   * Grouped on the DISPLAYED status, so a request past its deadline counts as
   * Delayed instead of being buried in Open. "Delayed" is derived here rather
   * than stored — the request is still open or on hold underneath — which is
   * why it is a CASE and not a column. Same expression as the one the
   * recruitment API applies row by row, so the chart and the table agree.
   */
  const recruitmentByStatus = rowsOf(
    await db.execute(sql`
      SELECT CASE
               WHEN r.status IN ('open','on_hold')
                AND r.deadline IS NOT NULL
                AND r.deadline < CURRENT_DATE THEN 'delayed'
               ELSE r.status
             END AS name,
             count(*)::int AS value
      FROM hrms_recruitment_requests r
      WHERE true ${deptFilter("r")}
      GROUP BY 1
    `),
  );
  const recruitmentByDepartment = rowsOf(
    await db.execute(sql`
      SELECT COALESCE(d.name,'Unassigned') AS name, count(*)::int AS value
      FROM hrms_recruitment_requests r
      LEFT JOIN hrms_departments d ON d.id = r.department_id
      WHERE true ${deptFilter("r")}
      GROUP BY d.name ORDER BY count(*) DESC
    `),
  );

  /**
   * Successful hires per year — completed requisitions, counted in heads.
   *
   * Heads rather than requisitions: one request may cover three positions, and
   * "we hired 3" is the answer HR wants from a hiring chart, not "we closed 1
   * requisition". `requests` carries the requisition count alongside, so the
   * table can show both and neither figure has to be inferred from the other.
   *
   * This is the *pipeline's* view of hiring and deliberately not the same
   * series as `hiresByYear` under Headcount, which counts employee join dates.
   * The two differ legitimately: a request filled in December by someone who
   * starts in January lands in different years, and a hire made without a
   * requisition appears only in the headcount series. Neither is wrong.
   *
   * Dated by `closed_date` — the day the position was actually filled —
   * falling back to `requested_date` for rows that predate the close-date
   * stamp. Completing a request now stamps the close date automatically, so
   * the fallback only reaches imported history.
   *
   * Every year in the span is emitted, including the empty ones: grouping the
   * dates alone silently drops a year with no hires, which closes the gap up
   * and draws a straight line through a year in which nothing happened.
   */
  const completedByYear = rowsOf(
    await db.execute(sql`
      WITH filled AS (
        SELECT EXTRACT(YEAR FROM COALESCE(r.closed_date, r.requested_date))::int AS yr,
               r.headcount
        FROM hrms_recruitment_requests r
        WHERE r.status = 'completed'
          AND COALESCE(r.closed_date, r.requested_date) IS NOT NULL
          ${deptFilter("r")}
      ),
      years AS (
        SELECT generate_series(
          COALESCE((SELECT MIN(yr) FROM filled), EXTRACT(YEAR FROM CURRENT_DATE)::int),
          -- Always run to this year, so the axis ends at "now" even when the
          -- last successful hire was a while ago.
          GREATEST(
            COALESCE((SELECT MAX(yr) FROM filled), EXTRACT(YEAR FROM CURRENT_DATE)::int),
            EXTRACT(YEAR FROM CURRENT_DATE)::int
          )
        ) AS yr
      )
      SELECT y.yr::int                          AS year,
             COALESCE(SUM(f.headcount), 0)::int AS hires,
             count(f.yr)::int                   AS requests
      FROM years y
      LEFT JOIN filled f ON f.yr = y.yr
      -- Nothing filled at all means no series, rather than a lone zero point
      -- for this year: the client shows "nothing completed yet", which is the
      -- honest reading, instead of drawing a chart of one nothing.
      WHERE EXISTS (SELECT 1 FROM filled)
      GROUP BY y.yr ORDER BY y.yr
    `),
  );

  /**
   * Completed requisitions carrying neither a close nor a requested date.
   *
   * They cannot be placed on a year axis, so they are absent from the chart
   * above — which would otherwise quietly disagree with the Completed KPI
   * beside it. Returned so the client can say so rather than leaving the
   * reader to find the discrepancy.
   */
  const [{ undated: completedUndated = 0 } = {}] = rowsOf(
    await db.execute(sql`
      SELECT count(*)::int AS undated
      FROM hrms_recruitment_requests r
      WHERE r.status = 'completed'
        AND r.closed_date IS NULL
        AND r.requested_date IS NULL
        ${deptFilter("r")}
    `),
  );

  /**
   * Every requisition that is not completed — what is still on HR's desk.
   *
   * The charts above count requisitions by status and department; a count does
   * not tell you *which* ones, and "3 on hold" is not actionable until you know
   * they are the QAQC Engineer, the Driver and the Sales Executive. Cancelled
   * rows are included because the request was to see everything that is not
   * completed, and the status column keeps them distinguishable from the ones
   * still moving.
   *
   * `age_days` runs from the requested date to today for anything still open,
   * and stops at the closed date for anything that is not — an on-hold request
   * raised eight months ago is the one worth looking at first.
   */
  const openRequisitions = rowsOf(
    await db.execute(sql`
      SELECT r.rrf_no, r.position, r.level, r.headcount, r.status,
             r.requested_date, r.deadline, r.closed_date, r.requested_by,
             r.remark,
             COALESCE(d.name, 'Unassigned') AS department,
             -- Which legal entity the head was raised for. The short code
             -- wins where there is one, matching what the recruitment
             -- register renders, so the two tables call it the same thing.
             COALESCE(NULLIF(co.code, ''), co.name) AS company,
             -- The grade asked for. The linked grade wins and the legacy
             -- free-text band is the fallback, matching what the recruitment
             -- register resolves so the two never disagree on a row.
             COALESCE(g.code, r.level)      AS grade,
             -- Who is down to fill it: the linked employee record if there is
             -- one, else the name typed at offer stage.
             COALESCE(e.full_name, r.filled_name) AS filled_by,
             (r.status IN ('open','on_hold')
              AND r.deadline IS NOT NULL
              AND r.deadline < CURRENT_DATE)      AS delayed,
             CASE WHEN r.status IN ('open','on_hold')
                   AND r.deadline IS NOT NULL
                   AND r.deadline < CURRENT_DATE
                  THEN (CURRENT_DATE - r.deadline)::int
             END                                  AS days_late,
             CASE WHEN r.requested_date IS NOT NULL
                  THEN (COALESCE(r.closed_date, CURRENT_DATE) - r.requested_date)::int
             END AS age_days
      FROM hrms_recruitment_requests r
      LEFT JOIN hrms_departments d ON d.id = r.department_id
      LEFT JOIN hrms_grades g      ON g.id = r.grade_id
      LEFT JOIN companies co       ON co.id = r.company_id
      LEFT JOIN employees e        ON e.id = r.filled_employee_id
      WHERE r.status <> 'completed' ${deptFilter("r")}
      ORDER BY
        -- Late first — a request that has blown its deadline is the one to
        -- read before any of the merely-open ones — then still-moving, held,
        -- and the closed-unfilled ones; oldest first inside each group.
        CASE WHEN r.status IN ('open','on_hold')
              AND r.deadline IS NOT NULL
              AND r.deadline < CURRENT_DATE THEN 0 ELSE 1 END,
        CASE r.status WHEN 'open' THEN 0 WHEN 'on_hold' THEN 1
                      WHEN 'not_completed' THEN 2 ELSE 3 END,
        r.requested_date NULLS LAST
    `),
  );

  // ── Training ─────────────────────────────────────────────────────────
  const trainingByDepartment = rowsOf(
    await db.execute(sql`
      SELECT COALESCE(d.name,'Unassigned') AS name,
             COALESCE(SUM(tr.hours) FILTER (WHERE tr.status='completed'),0)::int AS actual_hours,
             count(*) FILTER (WHERE tr.status='completed')::int   AS completed,
             count(*) FILTER (WHERE tr.status='planned')::int     AS planned,
             count(*) FILTER (WHERE tr.status='in_progress')::int AS in_progress
      FROM hrms_training_records tr
      JOIN employees e ON e.id = tr.employee_id AND e.exit_date IS NULL ${empFilter("e")}
      LEFT JOIN hrms_departments d ON d.id = e.department_id
      GROUP BY d.name ORDER BY actual_hours DESC
    `),
  );
  const trainingByCategory = rowsOf(
    await db.execute(sql`
      SELECT COALESCE(c.category,'Uncategorised') AS name,
             count(*) FILTER (WHERE tr.status='completed')::int AS completed,
             COALESCE(SUM(tr.hours) FILTER (WHERE tr.status='completed'),0)::int AS hours
      FROM hrms_training_records tr
      JOIN employees e ON e.id = tr.employee_id AND e.exit_date IS NULL ${empFilter("e")}
      LEFT JOIN hrms_courses c ON c.id = tr.course_id
      GROUP BY c.category ORDER BY hours DESC
    `),
  );
  const trainingBudget = rowsOf(
    await db.execute(sql`
      SELECT COALESCE(c.category,'Uncategorised') AS name,
             COALESCE(SUM(s.cost),0)::numeric   AS spent,
             COALESCE(SUM(s.budget),0)::numeric AS budget
      FROM hrms_training_sessions s
      LEFT JOIN hrms_courses c ON c.id = s.course_id
      GROUP BY c.category
    `),
  );

  // Actual hours vs the department's target for the current year. Targets are
  // per employee, so the department target scales with its headcount.
  const trainingTargets = rowsOf(
    await db.execute(sql`
      SELECT d.name                                            AS name,
             COALESCE(t.target_hours,0)::int                   AS target_per_head,
             (COALESCE(t.target_hours,0) * COALESCE(hc.headcount,0))::int AS target_hours,
             COALESCE(act.actual_hours,0)::int                 AS actual_hours
      FROM hrms_departments d
      LEFT JOIN hrms_training_targets t
             ON t.department_id = d.id
            AND t.year = EXTRACT(YEAR FROM CURRENT_DATE)::int
      LEFT JOIN (
        SELECT e.department_id, count(*)::int AS headcount
        FROM employees e WHERE e.exit_date IS NULL ${empFilter("e")}
        GROUP BY e.department_id
      ) hc ON hc.department_id = d.id
      LEFT JOIN (
        SELECT e.department_id,
               COALESCE(SUM(tr.hours),0)::int AS actual_hours
        FROM hrms_training_records tr
        JOIN employees e ON e.id = tr.employee_id AND e.exit_date IS NULL ${empFilter("e")}
        WHERE tr.status = 'completed'
        GROUP BY e.department_id
      ) act ON act.department_id = d.id
      WHERE true ${deptFilter("d", "id")}
      ORDER BY d.sort_order
    `),
  );

  // Grade mix per department, grouped by grade LEVEL rather than the 11
  // individual grade codes — 11 categorical series is well past the point a
  // reader can hold them apart, and level is the comparison that carries
  // meaning across departments.
  const gradeByDepartment = rowsOf(
    await db.execute(sql`
      SELECT COALESCE(d.name,'Unassigned') AS department,
             COALESCE(g.level,'Unassigned') AS level,
             count(*)::int AS value
      FROM employees e
      LEFT JOIN hrms_departments d ON d.id = e.department_id
      LEFT JOIN hrms_grades g      ON g.id = e.grade_id
      WHERE e.exit_date IS NULL ${empFilter("e")}
      GROUP BY d.name, g.level, d.id
      ORDER BY MIN(d.sort_order) NULLS LAST
    `),
  );

  // Latest survey round, broken down by department, with the same
  // small-group suppression the survey API enforces.
  const satisfactionByDepartment = rowsOf(
    await db.execute(sql`
      WITH latest AS (
        SELECT id FROM hrms_survey_rounds ORDER BY end_date DESC NULLS LAST LIMIT 1
      )
      SELECT d.name                                          AS department,
             count(*)::int                                   AS responses,
             count(r.nps_score)::int                         AS nps_responses,
             count(*) FILTER (WHERE r.nps_score >= 9)::int    AS promoters,
             count(*) FILTER (WHERE r.nps_score <= 6)::int    AS detractors,
             AVG(r.esi_score)                                 AS avg_esi
      FROM hrms_survey_responses r
      JOIN latest l ON l.id = r.round_id
      LEFT JOIN hrms_departments d ON d.id = r.department_id
      WHERE true ${deptFilter("r")}
      GROUP BY d.name ORDER BY d.name
    `),
  ).map((r: any) => {
    const reportable = r.responses >= 4;
    return {
      department: r.department,
      responses: r.responses,
      reportable,
      nps:
        reportable && r.nps_responses > 0
          ? Math.round(((r.promoters - r.detractors) / r.nps_responses) * 100)
          : null,
      esi:
        reportable && r.avg_esi != null
          ? Number(Number(r.avg_esi).toFixed(2))
          : null,
    };
  });

  /**
   * Whole-company training totals, for the headline tiles.
   *
   * Deliberately not summed from `trainingByDepartment` on the client: that
   * set is grouped by department, so an employee with no department would be
   * counted under "Unassigned" but a *distinct participant* count cannot be
   * recovered from it at all. Exited staff are excluded throughout, so the
   * tiles agree with the headcount they are divided by.
   */
  const [trainingSummary] = rowsOf(
    await db.execute(sql`
      SELECT
        (SELECT count(*)::int
           FROM hrms_training_sessions
          WHERE status = 'completed'
            AND session_date IS NOT NULL
            AND EXTRACT(YEAR FROM session_date) = EXTRACT(YEAR FROM CURRENT_DATE)
        ) AS sessions_this_year,
        (SELECT count(DISTINCT tr.employee_id)::int
           FROM hrms_training_records tr
           JOIN employees e ON e.id = tr.employee_id AND e.exit_date IS NULL ${empFilter("e")}
          WHERE tr.status = 'completed'
        ) AS employees_trained,
        (SELECT COALESCE(SUM(tr.hours), 0)::numeric
           FROM hrms_training_records tr
           JOIN employees e ON e.id = tr.employee_id AND e.exit_date IS NULL ${empFilter("e")}
          WHERE tr.status = 'completed'
        ) AS total_hours,
        -- "not_required" is an explicit exemption on the matrix, not an
        -- outstanding course, so it is not part of the completion denominator.
        (SELECT count(*)::int
           FROM hrms_training_records tr
           JOIN employees e ON e.id = tr.employee_id AND e.exit_date IS NULL ${empFilter("e")}
          WHERE tr.status <> 'not_required'
        ) AS assigned_records,
        (SELECT count(*)::int
           FROM hrms_training_records tr
           JOIN employees e ON e.id = tr.employee_id AND e.exit_date IS NULL ${empFilter("e")}
          WHERE tr.status = 'completed'
        ) AS completed_records
    `),
  );

  // Upcoming and recently-held training sessions for the dashboard lists.
  const plannedSessions = rowsOf(
    await db.execute(sql`
      SELECT s.title, s.session_date, s.trainer, s.hours, s.budget,
             s.department_scope, c.name AS course_name
      FROM hrms_training_sessions s
      LEFT JOIN hrms_courses c ON c.id = s.course_id
      WHERE s.status = 'planned'
      ORDER BY s.session_date NULLS LAST LIMIT 10
    `),
  );
  const recentSessions = rowsOf(
    await db.execute(sql`
      SELECT s.title, s.session_date, s.trainer, s.hours, s.cost,
             c.category, c.name AS course_name,
             (SELECT count(*)::int FROM hrms_training_records tr WHERE tr.session_id = s.id) AS attendees
      FROM hrms_training_sessions s
      LEFT JOIN hrms_courses c ON c.id = s.course_id
      WHERE s.status = 'completed'
      ORDER BY s.session_date DESC NULLS LAST LIMIT 10
    `),
  );

  // ── Satisfaction trend ───────────────────────────────────────────────
  const satisfactionTrend = rowsOf(
    await db.execute(sql`
      SELECT r.period_label AS period,
             COALESCE(
               CASE WHEN count(resp.nps_score) > 0
                    THEN ROUND(((count(*) FILTER (WHERE resp.nps_score >= 9)
                               - count(*) FILTER (WHERE resp.nps_score <= 6))::numeric
                               / NULLIF(count(resp.nps_score),0)) * 100)
               END,
               r.recorded_nps
             )::int AS nps,
             COALESCE(ROUND(AVG(resp.esi_score),2), r.recorded_esi)::numeric AS esi,
             CASE WHEN count(resp.id) > 0 THEN 'computed' ELSE 'recorded' END AS source
      FROM hrms_survey_rounds r
      LEFT JOIN hrms_survey_responses resp
             ON resp.round_id = r.id ${deptFilter("resp")}
      GROUP BY r.id, r.period_label, r.recorded_nps, r.recorded_esi, r.end_date
      ORDER BY r.end_date
    `),
  );

  /**
   * The latest survey round as a single company-wide row.
   *
   * Promoter and detractor counts are reported at company level only. The
   * per-department breakdown above suppresses groups under 4 responses
   * precisely so a team score cannot identify the people who gave it —
   * publishing "1 detractor in a 3-person department" would undo that.
   *
   * Falls back to the round's recorded aggregates when no individual
   * responses were captured, which is the case for rounds carried over from
   * the previous system.
   */
  const [satisfactionLatestRow] = rowsOf(
    await db.execute(sql`
      WITH latest AS (
        SELECT id, period_label, recorded_nps, recorded_esi, recorded_respondents
        FROM hrms_survey_rounds ORDER BY end_date DESC NULLS LAST LIMIT 1
      )
      SELECT l.period_label                                       AS period,
             count(r.id)::int                                     AS responses,
             count(r.nps_score)::int                              AS nps_responses,
             count(*) FILTER (WHERE r.nps_score >= 9)::int        AS promoters,
             count(*) FILTER (WHERE r.nps_score <= 6)::int        AS detractors,
             AVG(r.esi_score)                                     AS avg_esi,
             l.recorded_nps, l.recorded_esi, l.recorded_respondents
      FROM latest l
      LEFT JOIN hrms_survey_responses r ON r.round_id = l.id ${deptFilter("r")}
      GROUP BY l.period_label, l.recorded_nps, l.recorded_esi, l.recorded_respondents
    `),
  );

  const satisfactionLatest = satisfactionLatestRow
    ? {
        period: satisfactionLatestRow.period as string,
        // A round with no individual responses still has its recorded
        // respondent count, so the tile is not blank for historical rounds.
        responses:
          satisfactionLatestRow.responses > 0
            ? satisfactionLatestRow.responses
            : (satisfactionLatestRow.recorded_respondents ?? 0),
        computed: satisfactionLatestRow.responses > 0,
        nps:
          satisfactionLatestRow.nps_responses > 0
            ? Math.round(
                ((satisfactionLatestRow.promoters -
                  satisfactionLatestRow.detractors) /
                  satisfactionLatestRow.nps_responses) *
                  100,
              )
            : (satisfactionLatestRow.recorded_nps ?? null),
        esi:
          satisfactionLatestRow.avg_esi != null
            ? Number(Number(satisfactionLatestRow.avg_esi).toFixed(2))
            : satisfactionLatestRow.recorded_esi != null
              ? Number(satisfactionLatestRow.recorded_esi)
              : null,
        // Null rather than 0 when the breakdown is unavailable, so the client
        // can show "—" instead of claiming there were no promoters.
        promoters: satisfactionLatestRow.nps_responses > 0
          ? satisfactionLatestRow.promoters
          : null,
        detractors: satisfactionLatestRow.nps_responses > 0
          ? satisfactionLatestRow.detractors
          : null,
      }
    : null;

  res.json({
    /**
     * What the server actually applied. `unfiltered` names the panels that
     * could not honour the filter, so the client can label them instead of
     * showing unfiltered numbers beside filtered ones with no explanation.
     */
    filters: {
      departmentId,
      employmentType,
      gradeId,
      active: hasFilter,
      unfiltered: hasFilter
        ? [
            "Training budget by category",
            "Planned and recent training sessions",
            ...(employmentType != null || gradeId != null
              ? ["Hiring pipeline", "Satisfaction"]
              : []),
          ]
        : [],
    },
    headline,
    demographics: {
      byDepartment,
      byGender,
      byLocation,
      byEducation,
      byEducationLevel,
      byGrade,
      byAgeBand,
      gradeByDepartment,
    },
    headcount: {
      headcountByYear,
      hiresByYear,
      exitsByYear,
      onboardingByDeptYear,
      hiresByMonth,
      onboardingByDeptMonth,
      headcountByDeptMonth,
      headcountByDeptYear,
    },
    hiring: {
      byStatus: recruitmentByStatus,
      byDepartment: recruitmentByDepartment,
      completedByYear,
      completedUndated,
      openRequisitions,
    },
    training: {
      byDepartment: trainingByDepartment,
      byCategory: trainingByCategory,
      budget: trainingBudget,
      targets: trainingTargets,
      summary: trainingSummary,
      plannedSessions,
      recentSessions,
    },
    satisfaction: {
      trend: satisfactionTrend,
      byDepartment: satisfactionByDepartment,
      latest: satisfactionLatest,
    },
  });
});

// ─── Training targets (per department, per year) ───────────────────────

router.get("/hrms/dashboard/targets", async (req, res): Promise<void> => {
  const year = Number(req.query["year"] ?? new Date().getFullYear());
  const rows = await db.execute(sql`
    SELECT d.id            AS department_id,
           d.name          AS department,
           ${year}::int    AS year,
           COALESCE(t.target_hours, 0)::int AS target_hours
    FROM hrms_departments d
    LEFT JOIN hrms_training_targets t
           ON t.department_id = d.id AND t.year = ${year}
    ORDER BY d.sort_order, d.name
  `);
  res.json(rowsOf(rows));
});

/** Upsert — a department/year pair has exactly one target. */
router.put("/hrms/dashboard/targets", async (req, res): Promise<void> => {
  const departmentId = Number(req.body?.departmentId);
  const year = Number(req.body?.year);
  const targetHours = Number(req.body?.targetHours);
  if (!Number.isInteger(departmentId) || !Number.isInteger(year)) {
    res.status(400).json({ error: "departmentId and year must be integers" });
    return;
  }
  if (!Number.isInteger(targetHours) || targetHours < 0 || targetHours > 10000) {
    res.status(400).json({ error: "targetHours must be between 0 and 10000" });
    return;
  }
  await db.execute(sql`
    INSERT INTO hrms_training_targets (department_id, year, target_hours)
    VALUES (${departmentId}, ${year}, ${targetHours})
    ON CONFLICT (department_id, year)
    DO UPDATE SET target_hours = EXCLUDED.target_hours, updated_at = now()
  `);
  res.json({ ok: true, departmentId, year, targetHours });
});

export default router;
