import { SQL_TODAY } from "../lib/sqlCalendar";
import { trainingDepartmentId } from "../lib/trainingDepartments";
import { surveyParticipation } from "@workspace/db/survey-sections";
import { surveyEsiSql, surveyParticipationSql } from "../lib/surveyScores";
import { Router, type IRouter } from "express";
import { sql } from "drizzle-orm";
import { workforceYearReport } from "../lib/workforceReporting";
import {
  db,
  MIN_REPORTABLE_RESPONSES,
  employeesTable,
  employeeEmploymentHistoryTable,
  hrmsDepartmentsTable,
  hrmsGradesTable,
} from "@workspace/db";
import { requireModule } from "../middlewares/auth";
import { recruitmentRequestScope } from "../lib/recruitmentAccess";
import { recruitmentReferenceOrder } from "../lib/recruitment-order";
import { gradeByDepartmentQuery } from "../lib/grade-by-department";
import { workBaseCountsQuery } from "../lib/work-base-counts";
import { tablesReady } from "../lib/schemaReady";
import { limitConcurrency } from "../lib/concurrency";

const router: IRouter = Router();

router.use("/hrms/dashboard", requireModule("hrms"));

const rowsOf = (r: any) => (r.rows ?? r) as any[];

/**
 * How many dashboard queries may run at the same time for one request.
 *
 * The dashboard needs 33 independent queries. Run one after another,
 * each waits a full round trip to the database first. Run all at once, one
 * dashboard load would take every connection in the pool (10 by default) and
 * make every other user's request queue behind it. Four at a time keeps most
 * of the speedup and leaves the rest of the pool free.
 */
const DASHBOARD_QUERY_CONCURRENCY = 4;

/** db.execute returning rows, with at most `limit` in flight per runner. */
function limitedQuery(limit: number) {
  const run = limitConcurrency(limit);
  return (q: Parameters<typeof db.execute>[0]): Promise<any[]> =>
    run(async () => rowsOf(await db.execute(q)));
}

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
  const surveyRoundId = asId(req.query["surveyRoundId"]);
  if (req.query["surveyRoundId"] !== undefined && surveyRoundId === null) {
    res.status(400).json({ error: "Invalid survey round id" });
    return;
  }
  // Only the Satisfaction panels use this selection; the historical trend stays intact.
  const surveyRoundWhere =
    surveyRoundId === null ? sql`` : sql`WHERE id = ${surveyRoundId}`;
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

  // This optional read-only response is consumed only by Main Summary and
  // Demographics. Overview and the other dashboard tabs keep their existing API.
  if (req.query["reportingYear"] !== undefined) {
    const year = Number(req.query["reportingYear"]);
    if (!Number.isInteger(year) || ![2024, 2025, 2026, 2027].includes(year)) {
      res.status(400).json({ error: "Invalid reporting year" });
      return;
    }
    const [employees, periods, departments, grades] = await Promise.all([
      db
        .select({
          id: employeesTable.id,
          fullName: employeesTable.fullName,
          joinDate: employeesTable.joinDate,
          exitDate: employeesTable.exitDate,
          exitType: employeesTable.exitType,
          employmentType: employeesTable.employmentType,
          departmentId: employeesTable.departmentId,
          gradeId: employeesTable.gradeId,
          dateOfBirth: employeesTable.dateOfBirth,
          gender: employeesTable.gender,
          education: employeesTable.education,
          educationLevel: employeesTable.educationLevel,
          location: employeesTable.location,
          workBased: employeesTable.workBased,
          updatedAt: employeesTable.updatedAt,
        })
        .from(employeesTable),
      db.select().from(employeeEmploymentHistoryTable),
      db.select().from(hrmsDepartmentsTable),
      db.select().from(hrmsGradesTable),
    ]);
    res.json(
      workforceYearReport({ employees, periods, departments, grades }, year, {
        departmentId: departmentId ?? undefined,
        employmentType: employmentType ?? undefined,
        gradeId: gradeId ?? undefined,
      }),
    );
    return;
  }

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
    if (departmentId != null)
      parts.push(sql` AND ${a}.department_id = ${departmentId}`);
    if (employmentType != null)
      parts.push(sql` AND ${a}.employment_type = ${employmentType}`);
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
  // These two only depend on who is asking, not on any query below, so they
  // are settled first and every dashboard query can start straight away.
  const [recruitmentScope, sevenStageReady] = await Promise.all([
    recruitmentRequestScope(req.user!, false, "r"),
    tablesReady("hrms_rrf_flows"),
  ]);
  const query = limitedQuery(DASHBOARD_QUERY_CONCURRENCY);

  const headlineQ = query(sql`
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
                         AND exit_date >= ${SQL_TODAY} - interval '12 months'
                     )::numeric
                     / NULLIF(count(*) FILTER (WHERE is_active AND is_workforce), 0)) * 100, 1)
             END                                                                  AS attrition_rate,
             ROUND(AVG(EXTRACT(YEAR FROM age(${SQL_TODAY}, date_of_birth)))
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
                     (COALESCE(exit_date, ${SQL_TODAY}) - join_date)::numeric / 365.25
                   ) FILTER (WHERE is_workforce AND join_date IS NOT NULL
                               AND COALESCE(exit_date, ${SQL_TODAY}) >= join_date), 1)
                                                                                  AS avg_tenure_years,
             count(*) FILTER (WHERE is_workforce AND join_date IS NOT NULL)::int  AS tenure_basis
      FROM w
    `);

  // ── Demographics ─────────────────────────────────────────────────────
  const byDepartmentQ = query(sql`
      SELECT COALESCE(d.name,'Unassigned') AS name, count(*)::int AS value
      FROM employees e LEFT JOIN hrms_departments d ON d.id = e.department_id
      WHERE e.exit_date IS NULL ${empFilter("e")}
      GROUP BY d.name ORDER BY count(*) DESC
    `);
  const byGenderQ = query(sql`
      SELECT COALESCE(gender,'Unspecified') AS name, count(*)::int AS value
      FROM employees e WHERE e.exit_date IS NULL ${empFilter("e")}
      GROUP BY gender ORDER BY count(*) DESC
    `);
  const byLocationQ = query(sql`
      SELECT COALESCE(location,'Unspecified') AS name, count(*)::int AS value
      FROM employees e WHERE e.exit_date IS NULL ${empFilter("e")}
      GROUP BY location ORDER BY count(*) DESC
    `);
  // Work base is manually recorded on the employee, independent of State.
  const byWorkBaseQ = query(workBaseCountsQuery(empFilter("e")));
  /**
   * Education LEVEL — the qualification tier, including No Certificate.
   *
   * Ordered by the tier itself rather than by count, because the categories
   * are ordinal: SPM → Diploma → Degree → Master's is a scale, and sorting it
   * by headcount destroys the only thing the reader is looking for. Employees
   * recorded before the field existed group under "Not recorded", which is
   * kept last so it never sits in the middle of the ladder.
   */
  const byEducationLevelQ = query(sql`
      WITH levels(name, ord) AS (
        VALUES ('No Certificate',0), ('SPM',1), ('STPM',2), ('Certificate',3), ('Diploma',4),
               ('Advanced Diploma',5), ('Bachelor''s Degree',6),
               ('Professional Certification',7), ('Master''s Degree',8),
               ('Doctorate (PhD)',9)
      )
      SELECT COALESCE(l.name, 'Not recorded') AS name,
             count(*)::int                    AS value,
             json_agg(json_build_object(
               'id', e.id,
               'fullName', e.full_name,
               'education', e.education
             ) ORDER BY e.full_name, e.id)     AS employees
      FROM employees e
      LEFT JOIN levels l ON l.name = e.education_level
      WHERE e.exit_date IS NULL ${empFilter("e")}
      GROUP BY l.name, l.ord
      ORDER BY l.ord NULLS LAST
    `);
  const byEducationQ = query(sql`
      SELECT COALESCE(education,'Unspecified') AS name, count(*)::int AS value
      FROM employees e WHERE e.exit_date IS NULL ${empFilter("e")}
      GROUP BY education ORDER BY count(*) DESC
    `);
  const byGradeQ = query(sql`
      SELECT COALESCE(g.code,'Unassigned') AS name, count(*)::int AS value
      FROM employees e LEFT JOIN hrms_grades g ON g.id = e.grade_id
      WHERE e.exit_date IS NULL ${empFilter("e")}
      GROUP BY g.code, g.sort_order ORDER BY MIN(g.sort_order) NULLS LAST
    `);
  // Age bands mirror the prototype's buckets.
  const byAgeBandQ = query(sql`
      SELECT band, employment_type, count(*)::int AS value FROM (
        SELECT employment_type,
               CASE
                 WHEN EXTRACT(YEAR FROM age(${SQL_TODAY}, date_of_birth)) < 25 THEN '20-24'
                 WHEN EXTRACT(YEAR FROM age(${SQL_TODAY}, date_of_birth)) < 30 THEN '25-29'
                 WHEN EXTRACT(YEAR FROM age(${SQL_TODAY}, date_of_birth)) < 35 THEN '30-34'
                 WHEN EXTRACT(YEAR FROM age(${SQL_TODAY}, date_of_birth)) < 40 THEN '35-39'
                 ELSE '40+'
               END AS band
        FROM employees e
        WHERE e.exit_date IS NULL AND e.date_of_birth IS NOT NULL ${empFilter("e")}
      ) t GROUP BY band, employment_type ORDER BY band
    `);

  // ── Headcount over time ──────────────────────────────────────────────
  // Cumulative active headcount at each year end, from join/exit dates.
  const headcountByYearQ = query(sql`
      WITH years AS (
        SELECT generate_series(
          COALESCE(EXTRACT(YEAR FROM MIN(join_date))::int, EXTRACT(YEAR FROM ${SQL_TODAY})::int),
          EXTRACT(YEAR FROM ${SQL_TODAY})::int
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
    `);
  const hiresByYearQ = query(sql`
      SELECT EXTRACT(YEAR FROM e.join_date)::int AS year, count(*)::int AS hires
      FROM employees e WHERE e.join_date IS NOT NULL ${empFilter("e")}
      GROUP BY 1 ORDER BY 1
    `);
  const exitsByYearQ = query(sql`
      SELECT EXTRACT(YEAR FROM e.exit_date)::int AS year, count(*)::int AS exits
      FROM employees e WHERE e.exit_date IS NOT NULL ${empFilter("e")}
      GROUP BY 1 ORDER BY 1
    `);
  /**
   * New hires per month for the last 24 months, split by employment type so
   * the bars stack — a month's total is the bar height, and the split says
   * whether growth came from permanent hiring or contract cover.
   *
   * Count each employee once, strictly in the month of their directory Join
   * Date, using their directory employment type. Employment-period starts
   * describe conversions, transfers and promotions, not new joiners, and must
   * not add hiring events. Historical hires include employees who later left.
   *
   * Every month in the window is emitted, including the empty ones. Grouping
   * the dates alone silently drops months with no hires, which closes the gaps
   * up and makes a quiet quarter look like continuous hiring.
   */
  const hiresByMonthQ = query(sql`
      WITH months AS (
        SELECT generate_series(
          date_trunc('month', ${SQL_TODAY}) - interval '23 months',
          date_trunc('month', ${SQL_TODAY}),
          interval '1 month'
        )::date AS m
      )
      SELECT to_char(months.m, 'Mon YY')                     AS month,
             months.m                                        AS sort_key,
             count(DISTINCT e.id) FILTER (WHERE e.employment_type='FTE')::int    AS fte,
             count(DISTINCT e.id) FILTER (WHERE e.employment_type='ICS')::int    AS ics,
             count(DISTINCT e.id)::int                        AS total
      FROM months
      LEFT JOIN employees e
        ON e.join_date IS NOT NULL
       AND date_trunc('month', e.join_date) = months.m
       AND e.employment_type IN ('FTE', 'ICS')
       ${empFilter("e")}
      GROUP BY months.m ORDER BY months.m
    `);

  /**
   * Onboarding per month by department, over the same 24-month window.
   *
   * Same data as `hiresByMonth`, cut by department instead of type — HR reads
   * the two together to see which teams the month's intake landed in.
   */
  const onboardingByDeptMonthQ = query(sql`
      WITH months AS (
        SELECT generate_series(
          date_trunc('month', ${SQL_TODAY}) - interval '23 months',
          date_trunc('month', ${SQL_TODAY}),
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
    `);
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
  const headcountByDeptMonthQ = query(sql`
      WITH months AS (
        SELECT generate_series(
          date_trunc('month', ${SQL_TODAY}) - interval '23 months',
          date_trunc('month', ${SQL_TODAY}),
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
    `);

  const headcountByDeptYearQ = query(sql`
      WITH years AS (
        SELECT generate_series(
          COALESCE(EXTRACT(YEAR FROM MIN(join_date))::int, EXTRACT(YEAR FROM ${SQL_TODAY})::int),
          EXTRACT(YEAR FROM ${SQL_TODAY})::int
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
    `);

  const onboardingByDeptYearQ = query(sql`
      SELECT EXTRACT(YEAR FROM e.join_date)::int AS year,
             COALESCE(d.name,'Unassigned') AS department,
             count(*)::int AS value
      FROM employees e LEFT JOIN hrms_departments d ON d.id = e.department_id
      WHERE e.join_date IS NOT NULL ${empFilter("e")}
      GROUP BY 1,2 ORDER BY 1,2
    `);

  // ── Hiring ───────────────────────────────────────────────────────────
  /**
   * Grouped on the selected status. Overdue requests remain in Open; timing
   * is reported separately in the requisition listing and overdue counter.
   */
  const recruitmentByStatusQ = query(sql`
      SELECT r.status AS name, count(*)::int AS value
      FROM hrms_recruitment_requests r
      WHERE true ${deptFilter("r")} AND ${recruitmentScope}
      GROUP BY 1
    `);
  const recruitmentByDepartmentQ = query(sql`
      SELECT COALESCE(d.name,'Unassigned') AS name, count(*)::int AS value
      FROM hrms_recruitment_requests r
      LEFT JOIN hrms_departments d ON d.id = r.department_id
      WHERE true ${deptFilter("r")} AND ${recruitmentScope}
      GROUP BY d.name ORDER BY count(*) DESC
    `);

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
  const completedByYearQ = query(sql`
      WITH filled AS (
        SELECT EXTRACT(YEAR FROM COALESCE(r.closed_date, r.requested_date))::int AS yr,
               r.headcount
        FROM hrms_recruitment_requests r
        WHERE r.status = 'completed'
          AND COALESCE(r.closed_date, r.requested_date) IS NOT NULL
          ${deptFilter("r")} AND ${recruitmentScope}
      ),
      years AS (
        SELECT generate_series(
          COALESCE((SELECT MIN(yr) FROM filled), EXTRACT(YEAR FROM ${SQL_TODAY})::int),
          -- Always run to this year, so the axis ends at "now" even when the
          -- last successful hire was a while ago.
          GREATEST(
            COALESCE((SELECT MAX(yr) FROM filled), EXTRACT(YEAR FROM ${SQL_TODAY})::int),
            EXTRACT(YEAR FROM ${SQL_TODAY})::int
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
    `);

  /**
   * Completed requisitions carrying neither a close nor a requested date.
   *
   * They cannot be placed on a year axis, so they are absent from the chart
   * above — which would otherwise quietly disagree with the Completed KPI
   * beside it. Returned so the client can say so rather than leaving the
   * reader to find the discrepancy.
   */
  const completedUndatedQ = query(sql`
      SELECT count(*)::int AS undated
      FROM hrms_recruitment_requests r
      WHERE r.status = 'completed'
        AND r.closed_date IS NULL
        AND r.requested_date IS NULL
        ${deptFilter("r")} AND ${recruitmentScope}
    `);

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
  const remainingHeads = sevenStageReady
    ? sql`CASE WHEN EXISTS(select 1 from hrms_rrf_flows wf where wf.rrf_id=r.id) THEN greatest(0,r.headcount-(select count(*)::int from hrms_recruitment_fulfilments ff where ff.rrf_id=r.id)-CASE WHEN (r.filled_employee_id is not null and not exists(select 1 from hrms_recruitment_fulfilments lf where lf.rrf_id=r.id and lf.employee_id=r.filled_employee_id)) or (r.filled_employee_id is null and r.filled_name is not null and r.filled_name <> '') THEN 1 ELSE 0 END) ELSE r.headcount END`
    : sql`r.headcount`;
  const openRequisitionsQ = query(sql`
      SELECT r.rrf_no, r.position, r.work_location, r.level, r.headcount, ${remainingHeads} AS remaining_headcount, r.status,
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
             (r.status = 'open'
              AND r.deadline IS NOT NULL
              AND r.deadline < ${SQL_TODAY})      AS delayed,
             CASE WHEN r.status = 'open'
                   AND r.deadline IS NOT NULL
                   AND r.deadline < ${SQL_TODAY}
                  THEN (${SQL_TODAY} - r.deadline)::int
             END                                  AS days_late,
             CASE WHEN r.requested_date IS NOT NULL
                  THEN (COALESCE(r.closed_date, ${SQL_TODAY}) - r.requested_date)::int
             END AS age_days
      FROM hrms_recruitment_requests r
      LEFT JOIN hrms_departments d ON d.id = r.department_id
      LEFT JOIN hrms_grades g      ON g.id = r.grade_id
      LEFT JOIN companies co       ON co.id = r.company_id
      LEFT JOIN employees e        ON e.id = r.filled_employee_id
      WHERE r.status <> 'completed' ${deptFilter("r")} AND ${recruitmentScope}
      ORDER BY ${sql.join(
        recruitmentReferenceOrder(sql`r.rrf_no`, sql`r.id`),
        sql`, `,
      )}
    `);

  function trainingEmpFilter(alias: string) {
    const a = sql.raw(alias);
    return sql`AND ${a}.exit_date IS NULL AND ${a}.employment_type <> 'Intern'
      ${departmentId == null ? sql`` : sql`AND ${trainingDepartmentId(sql`${a}.department_id`)} = ${trainingDepartmentId(sql`${departmentId}`)}`}
      ${employmentType == null ? sql`` : sql`AND ${a}.employment_type = ${employmentType}`}
      ${gradeId == null ? sql`` : sql`AND ${a}.grade_id = ${gradeId}`}`;
  }
  // ── Training ─────────────────────────────────────────────────────────
  const trainingByDepartmentQ = query(sql`
      SELECT COALESCE(d.name,'Unassigned') AS name,
             COALESCE(SUM(tr.hours) FILTER (WHERE tr.status='completed'),0)::int AS actual_hours,
             count(*) FILTER (WHERE tr.status='completed')::int   AS completed,
             count(*) FILTER (WHERE tr.status='planned')::int     AS planned,
             count(*) FILTER (WHERE tr.status='in_progress')::int AS in_progress
      FROM hrms_training_records tr
      JOIN employees e ON e.id = tr.employee_id AND e.exit_date IS NULL ${trainingEmpFilter("e")}
      LEFT JOIN hrms_departments d ON d.id = ${trainingDepartmentId(sql`e.department_id`)}
      GROUP BY d.name ORDER BY actual_hours DESC
    `);
  const trainingByCategoryQ = query(sql`
      SELECT COALESCE(c.category,'Uncategorised') AS name,
             count(*) FILTER (WHERE tr.status='completed')::int AS completed,
             COALESCE(SUM(tr.hours) FILTER (WHERE tr.status='completed'),0)::int AS hours
      FROM hrms_training_records tr
      JOIN employees e ON e.id = tr.employee_id AND e.exit_date IS NULL ${trainingEmpFilter("e")}
      LEFT JOIN hrms_courses c ON c.id = tr.course_id
      GROUP BY c.category ORDER BY hours DESC
    `);
  const trainingBudgetQ = query(sql`
      SELECT COALESCE(c.category,'Uncategorised') AS name,
             COALESCE(SUM(s.cost),0)::numeric   AS spent,
             COALESCE(SUM(s.budget),0)::numeric AS budget
      FROM hrms_training_sessions s
      LEFT JOIN hrms_courses c ON c.id = s.course_id
      GROUP BY c.category
    `);

  // Actual hours vs the department's target for the current year. Targets are
  // per employee, so the department target scales with its headcount.
  const trainingTargetsQ = query(sql`
      SELECT d.name                                            AS name,
             COALESCE(t.target_hours,0)::int                   AS target_per_head,
             (COALESCE(t.target_hours,0) * COALESCE(hc.headcount,0))::int AS target_hours,
             COALESCE(act.actual_hours,0)::int                 AS actual_hours
      FROM hrms_departments d
      LEFT JOIN hrms_training_targets t
             ON t.department_id = d.id
            AND t.year = EXTRACT(YEAR FROM ${SQL_TODAY})::int
      LEFT JOIN (
        SELECT ${trainingDepartmentId(sql`e.department_id`)} AS department_id, count(*)::int AS headcount
        FROM employees e WHERE e.exit_date IS NULL ${trainingEmpFilter("e")}
        GROUP BY ${trainingDepartmentId(sql`e.department_id`)}
      ) hc ON hc.department_id = d.id
      LEFT JOIN (
        SELECT ${trainingDepartmentId(sql`e.department_id`)} AS department_id,
               COALESCE(SUM(tr.hours),0)::int AS actual_hours
        FROM hrms_training_records tr
        JOIN employees e ON e.id = tr.employee_id AND e.exit_date IS NULL ${trainingEmpFilter("e")}
        WHERE tr.status = 'completed'
        GROUP BY ${trainingDepartmentId(sql`e.department_id`)}
      ) act ON act.department_id = d.id
      WHERE d.id = ${trainingDepartmentId(sql`d.id`)} ${departmentId == null ? sql`` : sql`AND d.id = ${trainingDepartmentId(sql`${departmentId}`)}`}
      ORDER BY d.sort_order
    `);

  // Keep the position-category stacks, with actual assigned grades for detail.
  const gradeByDepartmentQ = query(gradeByDepartmentQuery(empFilter));

  // Latest survey round, broken down by department, with the same
  // small-group suppression the survey API enforces.
  const satisfactionByDepartmentQ = query(sql`
      WITH latest AS (
        SELECT id FROM hrms_survey_rounds ${surveyRoundWhere} ORDER BY end_date DESC NULLS LAST LIMIT 1
      )
      SELECT d.name                                          AS department,
             count(*)::int                                   AS responses,
             count(*) FILTER (WHERE r.nps_score BETWEEN 0 AND 10)::int                         AS nps_responses,
             count(*) FILTER (WHERE r.nps_score BETWEEN 0 AND 10)::int AS valid_nps_responses,
             count(*) FILTER (WHERE r.esi_score BETWEEN 0 AND 5)::int AS valid_esi_responses,
             count(*) FILTER (WHERE r.nps_score BETWEEN 9 AND 10)::int    AS promoters,
             count(*) FILTER (WHERE r.nps_score BETWEEN 0 AND 6)::int    AS detractors,
             ${surveyEsiSql("r")}                                 AS avg_esi
      FROM hrms_survey_responses r
      JOIN latest l ON l.id = r.round_id
      LEFT JOIN hrms_departments d ON d.id = r.department_id
      WHERE true ${deptFilter("r")}
      GROUP BY d.name ORDER BY d.name
    `).then((rows) =>
    rows.map((r: any) => {
      const reportable = r.responses >= MIN_REPORTABLE_RESPONSES;
      return {
        department: r.department ?? "Unspecified",
        responses: reportable ? r.responses : null,
        reportable,
        nps:
          r.valid_nps_responses >= MIN_REPORTABLE_RESPONSES &&
          r.nps_responses > 0
            ? Math.round(((r.promoters - r.detractors) / r.nps_responses) * 100)
            : null,
        esiPercentage:
          r.valid_esi_responses >= MIN_REPORTABLE_RESPONSES && r.avg_esi != null
            ? Number((Number(r.avg_esi) * 20).toFixed(1))
            : null,
        esi:
          r.valid_esi_responses >= MIN_REPORTABLE_RESPONSES && r.avg_esi != null
            ? Number(Number(r.avg_esi).toFixed(2))
            : null,
      };
    }),
  );

  /**
   * Whole-company training totals, for the headline tiles.
   *
   * Deliberately not summed from `trainingByDepartment` on the client: that
   * set is grouped by department, so an employee with no department would be
   * counted under "Unassigned" but a *distinct participant* count cannot be
   * recovered from it at all. Exited staff are excluded throughout, so the
   * tiles agree with the headcount they are divided by.
   */
  const trainingSummaryQ = query(sql`
      SELECT
        (SELECT count(*)::int
           FROM hrms_training_sessions
          WHERE status = 'completed'
            AND session_date IS NOT NULL
            AND EXTRACT(YEAR FROM session_date) = EXTRACT(YEAR FROM ${SQL_TODAY})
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
    `);

  // Upcoming and recently-held training sessions for the dashboard lists.
  const plannedSessionsQ = query(sql`
      SELECT s.title, s.session_date, s.trainer, s.hours, s.budget,
             s.department_scope, c.name AS course_name
      FROM hrms_training_sessions s
      LEFT JOIN hrms_courses c ON c.id = s.course_id
      WHERE s.status = 'planned'
      ORDER BY s.session_date NULLS LAST LIMIT 10
    `);
  const recentSessionsQ = query(sql`
      SELECT s.title, s.session_date, s.trainer, s.hours, s.cost,
             c.category, c.name AS course_name,
             (SELECT count(*)::int FROM hrms_training_records tr WHERE tr.session_id = s.id) AS attendees
      FROM hrms_training_sessions s
      LEFT JOIN hrms_courses c ON c.id = s.course_id
      WHERE s.status = 'completed'
      ORDER BY s.session_date DESC NULLS LAST LIMIT 10
    `);

  // ── Satisfaction trend ───────────────────────────────────────────────
  const satisfactionTrendQ = query(sql`
      SELECT r.period_label AS period,
             CASE WHEN ${departmentId !== null}
                       AND count(*) FILTER (WHERE resp.nps_score BETWEEN 0 AND 10) < ${MIN_REPORTABLE_RESPONSES}
                  THEN NULL ELSE COALESCE(
               CASE WHEN count(*) FILTER (WHERE resp.nps_score BETWEEN 0 AND 10) > 0
                    THEN ROUND(((count(*) FILTER (WHERE resp.nps_score BETWEEN 9 AND 10)
                               - count(*) FILTER (WHERE resp.nps_score BETWEEN 0 AND 6))::numeric
                               / NULLIF(count(*) FILTER (WHERE resp.nps_score BETWEEN 0 AND 10),0)) * 100)
               END,
               r.recorded_nps
             ) END::int AS nps,
             CASE WHEN ${departmentId !== null}
                       AND count(*) FILTER (WHERE resp.esi_score BETWEEN 0 AND 5) < ${MIN_REPORTABLE_RESPONSES}
                  THEN NULL ELSE COALESCE(${surveyEsiSql("resp")}, r.recorded_esi) END::numeric AS esi,
             CASE WHEN count(resp.id) > 0 THEN 'computed' ELSE 'recorded' END AS source
      FROM hrms_survey_rounds r
      LEFT JOIN hrms_survey_responses resp
             ON resp.round_id = r.id ${deptFilter("resp")}
      GROUP BY r.id, r.period_label, r.recorded_nps, r.recorded_esi, r.end_date
      ORDER BY r.end_date
    `);

  /**
   * The selected round's summary. Department scores require the same number
   * of valid answers per measure as the section donuts. Promoter/detractor
   * counts follow NPS eligibility; small-group totals/rates are withheld too.
   * Company-wide historical aggregates are used only without a department filter.
   */
  const satisfactionLatestRowQ = query(sql`
      WITH latest AS (
        SELECT id, period_label, recorded_nps, recorded_esi, recorded_respondents
        FROM hrms_survey_rounds ${surveyRoundWhere} ORDER BY end_date DESC NULLS LAST LIMIT 1
      )
      SELECT ${surveyParticipationSql("r")}, l.period_label                                       AS period,
             count(r.id)::int                                     AS responses,
             count(*) FILTER (WHERE r.nps_score BETWEEN 0 AND 10)::int                              AS nps_responses,
             count(*) FILTER (WHERE r.nps_score BETWEEN 0 AND 10)::int AS valid_nps_responses,
             count(*) FILTER (WHERE r.esi_score BETWEEN 0 AND 5)::int AS valid_esi_responses,
             count(*) FILTER (WHERE r.nps_score BETWEEN 9 AND 10)::int        AS promoters,
             count(*) FILTER (WHERE r.nps_score BETWEEN 0 AND 6)::int        AS detractors,
             ${surveyEsiSql("r")}                                     AS avg_esi,
             l.recorded_nps, l.recorded_esi, l.recorded_respondents
      FROM latest l
      LEFT JOIN hrms_survey_responses r ON r.round_id = l.id ${deptFilter("r")}
      GROUP BY l.period_label, l.recorded_nps, l.recorded_esi, l.recorded_respondents
    `);

  // Every query above was started without waiting for the one before it;
  // collect them here. `query` caps how many run at once.
  const [
    [headline],
    byDepartment,
    byGender,
    byLocation,
    byWorkBase,
    byEducationLevel,
    byEducation,
    byGrade,
    byAgeBand,
    headcountByYear,
    hiresByYear,
    exitsByYear,
    hiresByMonth,
    onboardingByDeptMonth,
    headcountByDeptMonth,
    headcountByDeptYear,
    onboardingByDeptYear,
    recruitmentByStatus,
    recruitmentByDepartment,
    completedByYear,
    [{ undated: completedUndated = 0 } = {}],
    openRequisitions,
    trainingByDepartment,
    trainingByCategory,
    trainingBudget,
    trainingTargets,
    gradeByDepartment,
    satisfactionByDepartment,
    [trainingSummary],
    plannedSessions,
    recentSessions,
    satisfactionTrend,
    [satisfactionLatestRow],
  ] = await Promise.all([
    headlineQ,
    byDepartmentQ,
    byGenderQ,
    byLocationQ,
    byWorkBaseQ,
    byEducationLevelQ,
    byEducationQ,
    byGradeQ,
    byAgeBandQ,
    headcountByYearQ,
    hiresByYearQ,
    exitsByYearQ,
    hiresByMonthQ,
    onboardingByDeptMonthQ,
    headcountByDeptMonthQ,
    headcountByDeptYearQ,
    onboardingByDeptYearQ,
    recruitmentByStatusQ,
    recruitmentByDepartmentQ,
    completedByYearQ,
    completedUndatedQ,
    openRequisitionsQ,
    trainingByDepartmentQ,
    trainingByCategoryQ,
    trainingBudgetQ,
    trainingTargetsQ,
    gradeByDepartmentQ,
    satisfactionByDepartmentQ,
    trainingSummaryQ,
    plannedSessionsQ,
    recentSessionsQ,
    satisfactionTrendQ,
    satisfactionLatestRowQ,
  ]);

  const departmentSummary = departmentId !== null;
  const summaryReportable =
    !departmentSummary ||
    satisfactionLatestRow?.responses >= MIN_REPORTABLE_RESPONSES;
  const npsReportable =
    !departmentSummary ||
    satisfactionLatestRow?.valid_nps_responses >= MIN_REPORTABLE_RESPONSES;
  const esiReportable =
    !departmentSummary ||
    satisfactionLatestRow?.valid_esi_responses >= MIN_REPORTABLE_RESPONSES;
  const satisfactionLatest = satisfactionLatestRow
    ? {
        ...surveyParticipation(
          satisfactionLatestRow,
          departmentSummary ? MIN_REPORTABLE_RESPONSES : 0,
        ),
        period: satisfactionLatestRow.period as string,
        suppressedReason:
          departmentSummary &&
          (!summaryReportable || !npsReportable || !esiReportable)
            ? `Department scores and breakdowns require at least ${MIN_REPORTABLE_RESPONSES} valid responses per measure. Results below this threshold are withheld to protect respondent anonymity.`
            : null,
        // A round with no individual responses still has its recorded
        // respondent count, so the tile is not blank for historical rounds.
        responses: !summaryReportable
          ? null
          : satisfactionLatestRow.responses > 0
            ? satisfactionLatestRow.responses
            : departmentSummary
              ? 0
              : (satisfactionLatestRow.recorded_respondents ?? 0),
        computed: satisfactionLatestRow.responses > 0,
        nps: !npsReportable
          ? null
          : satisfactionLatestRow.nps_responses > 0
            ? Math.round(
                ((satisfactionLatestRow.promoters -
                  satisfactionLatestRow.detractors) /
                  satisfactionLatestRow.nps_responses) *
                  100,
              )
            : departmentSummary
              ? null
              : (satisfactionLatestRow.recorded_nps ?? null),
        esiPercentage: !esiReportable
          ? null
          : satisfactionLatestRow.avg_esi != null
            ? Number((Number(satisfactionLatestRow.avg_esi) * 20).toFixed(1))
            : !departmentSummary && satisfactionLatestRow.recorded_esi != null
              ? Number(
                  (Number(satisfactionLatestRow.recorded_esi) * 20).toFixed(1),
                )
              : null,
        esi: !esiReportable
          ? null
          : satisfactionLatestRow.avg_esi != null
            ? Number(Number(satisfactionLatestRow.avg_esi).toFixed(2))
            : !departmentSummary && satisfactionLatestRow.recorded_esi != null
              ? Number(satisfactionLatestRow.recorded_esi)
              : null,
        // Null rather than 0 when the breakdown is unavailable, so the client
        // can show "—" instead of claiming there were no promoters.
        promoters:
          npsReportable && satisfactionLatestRow.nps_responses > 0
            ? satisfactionLatestRow.promoters
            : null,
        passives:
          npsReportable && satisfactionLatestRow.nps_responses > 0
            ? satisfactionLatestRow.nps_responses -
              satisfactionLatestRow.promoters -
              satisfactionLatestRow.detractors
            : null,
        detractors:
          npsReportable && satisfactionLatestRow.nps_responses > 0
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
      byWorkBase,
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
           t.target_hours::int AS target_hours
    FROM hrms_departments d
    LEFT JOIN hrms_training_targets t
           ON t.department_id = d.id AND t.year = ${year}
    WHERE lower(btrim(d.name)) <> 'ceo'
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
  if (
    !Number.isInteger(targetHours) ||
    targetHours < 0 ||
    targetHours > 10000
  ) {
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
