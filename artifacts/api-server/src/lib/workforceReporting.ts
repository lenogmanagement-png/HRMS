import { malaysiaDate, malaysiaToday } from "@workspace/db/calendar";
import { EDUCATION_LEVELS, EMPLOYMENT_TYPES } from "@workspace/db/schema";

/** Read-only workforce reporting. Directory dates define membership; effective
 * employment periods define historical classifications. Unversioned profile
 * fields are used in the past only when the directory row was unchanged then.
 */
export interface ReportingEmployee {
  id: number;
  fullName: string;
  joinDate: string | null;
  exitDate: string | null;
  exitType: string | null;
  employmentType: string;
  departmentId: number | null;
  gradeId: number | null;
  dateOfBirth: string | null;
  gender: string | null;
  education: string | null;
  educationLevel: string | null;
  location: string | null;
  workBased: string | null;
  updatedAt: Date | string;
}
export interface ReportingPeriod {
  employeeId: number;
  startDate: string;
  endDate: string | null;
  employmentType: string;
  departmentId: number | null;
  gradeId: number | null;
}
export interface ReportingInput {
  employees: ReportingEmployee[];
  periods: ReportingPeriod[];
  departments: { id: number; name: string }[];
  grades: {
    id: number;
    code: string;
    level: string | null;
    sortOrder: number;
  }[];
}
export interface WorkforceFilters {
  departmentId?: number;
  employmentType?: string;
  gradeId?: number;
}
const round = (n: number) => Math.round(n * 10) / 10;
const day = (s: string) => new Date(`${s}T00:00:00Z`).getTime();
const valid = (s: string | null): s is string =>
  !!s &&
  /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  Number.isFinite(day(s)) &&
  new Date(day(s)).toISOString().slice(0, 10) === s;
const dateOf = (v: Date | string) =>
  v instanceof Date ? malaysiaDate(v) : String(v).slice(0, 10);
const age = (dob: string, at: string) =>
  Number(at.slice(0, 4)) -
  Number(dob.slice(0, 4)) -
  (at.slice(5) < dob.slice(5) ? 1 : 0);

export function workforceYearReport(
  input: ReportingInput,
  year: number,
  filters: WorkforceFilters = {},
  today = malaysiaToday(),
) {
  const future = year > Number(today.slice(0, 4));
  const cutoff = future
    ? null
    : year === Number(today.slice(0, 4))
      ? today
      : `${year}-12-31`;
  const unavailable = new Set<string>();
  const partial = new Set<string>();
  function coverage(key: string, complete: boolean, hasData: boolean) {
    if (complete) return;
    (hasData ? partial : unavailable).add(key);
  }
  const departmentName = (id: number | null) =>
    input.departments.find((d) => d.id === id)?.name ?? "Unassigned";
  const uniqueEmployees = [
    ...new Map(input.employees.map((e) => [e.id, e])).values(),
  ];
  const periods = new Map<number, ReportingPeriod[]>();
  for (const p of input.periods) {
    if (
      !valid(p.startDate) ||
      (p.endDate && (!valid(p.endDate) || p.endDate < p.startDate))
    )
      continue;
    const own = periods.get(p.employeeId) ?? [];
    own.push(p);
    periods.set(p.employeeId, own);
  }
  function classification(e: ReportingEmployee, at: string) {
    // The directory owns today's classification, including when older
    // timeline entries overlap it. Historical dates use the effective rows.
    const validType = (row: ReportingEmployee | ReportingPeriod) =>
      (EMPLOYMENT_TYPES as readonly string[]).includes(row.employmentType);
    if (at === today) return validType(e) ? e : null;
    const own = periods.get(e.id) ?? [];
    const matching = own.filter(
      (p) => p.startDate <= at && (!p.endDate || p.endDate >= at),
    );
    const choices = [
      ...new Map(
        matching.map((p) => [
          JSON.stringify([p.employmentType, p.departmentId, p.gradeId]),
          p,
        ]),
      ).values(),
    ];
    if (choices.length === 1) return validType(choices[0]) ? choices[0] : null;
    if (choices.length > 1 || own.length > 0) return null;
    // A row unchanged since the cutoff can confirm the recorded assignment.
    if (valid(dateOf(e.updatedAt)) && dateOf(e.updatedAt) <= at)
      return validType(e) ? e : null;
    return null;
  }
  function matches(c: ReturnType<typeof classification>) {
    if (!c) return null;
    return (
      (!filters.departmentId || c.departmentId === filters.departmentId) &&
      (!filters.employmentType ||
        c.employmentType === filters.employmentType) &&
      (!filters.gradeId || c.gradeId === filters.gradeId)
    );
  }
  function membership(e: ReportingEmployee, at: string): boolean | null {
    if (valid(e.exitDate) && e.exitDate <= at) return false;
    const own = periods.get(e.id) ?? [];
    if (own.some((p) => p.startDate <= at && (!p.endDate || p.endDate >= at)))
      return true;
    if (
      own.some((p) => p.endDate && p.endDate < at) &&
      own.some((p) => p.startDate > at)
    )
      return false; // known gap / later rehire
    if (valid(e.joinDate)) return e.joinDate <= at;
    return null;
  }
  function snapshot(at: string) {
    let complete = true;
    const rows: {
      employee: ReportingEmployee;
      classification: NonNullable<ReturnType<typeof classification>>;
    }[] = [];
    for (const employee of uniqueEmployees) {
      const active = membership(employee, at);
      if (active === false) continue;
      const c = classification(employee, at),
        match = matches(c);
      if (match === false) continue;
      if (active === null || match === null) {
        complete = false;
        continue;
      }
      rows.push({ employee, classification: c! });
    }
    return { rows, complete };
  }
  const snap = cutoff ? snapshot(cutoff) : { rows: [], complete: false };
  coverage("headline", snap.complete, snap.rows.length > 0);
  const workforce = snap.rows.filter(
    (r) =>
      r.classification.employmentType === "FTE" ||
      r.classification.employmentType === "ICS",
  );
  const counts = (values: (string | null)[]) => {
    const map = new Map<string, number>();
    for (const value of values) {
      const name = value?.trim() || "Unspecified";
      map.set(name, (map.get(name) ?? 0) + 1);
    }
    return [...map]
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
  };
  const profileKnown = (e: ReportingEmployee) =>
    cutoff === today ||
    (cutoff !== null &&
      valid(dateOf(e.updatedAt)) &&
      dateOf(e.updatedAt) <= cutoff);
  const knownProfiles = workforce.filter((r) => profileKnown(r.employee));
  const ages = workforce.flatMap((r) =>
    valid(r.employee.dateOfBirth) &&
    cutoff &&
    age(r.employee.dateOfBirth, cutoff) >= 0 &&
    age(r.employee.dateOfBirth, cutoff) < 150
      ? [age(r.employee.dateOfBirth, cutoff)]
      : [],
  );
  const agesComplete = snap.complete && ages.length === workforce.length;
  coverage("age", agesComplete, ages.length > 0);
  coverage("byAgeBand", agesComplete, ages.length > 0);
  // Tenure is measured for the selected workforce at its snapshot date. The
  // directory join date is not replaced by a transfer or conversion start.
  const tenures = workforce.flatMap((r) =>
    valid(r.employee.joinDate) && cutoff && r.employee.joinDate <= cutoff
      ? [(day(cutoff) - day(r.employee.joinDate)) / 86400000 / 365.25]
      : [],
  );
  coverage(
    "tenure",
    snap.complete && tenures.length === workforce.length,
    tenures.length > 0,
  );
  const events = (
    kind: "hire" | "exit",
    eventYear = year,
    eventCutoff = cutoff,
  ) => {
    const rows: {
      employee: ReportingEmployee;
      date: string;
      classification: NonNullable<ReturnType<typeof classification>>;
    }[] = [];
    let complete = true;
    let hasUnverifiedBreaks = false;
    if (!eventCutoff) return { rows, complete: false, hasUnverifiedBreaks };
    for (const e of uniqueEmployees) {
      const date = kind === "hire" ? e.joinDate : e.exitDate;
      // Gaps establish breaks, but without an exit record their reason is
      // unknown. Apply this rule to every annual tooltip as well as the KPI.
      if (kind === "exit") {
        const own = (periods.get(e.id) ?? [])
          .slice()
          .sort((a, b) => a.startDate.localeCompare(b.startDate));
        let end = own[0]?.endDate;
        for (const next of own.slice(1)) {
          if (!end) break; // An open period covers the rest of the timeline.
          if (
            end >= `${eventYear}-01-01` &&
            end <= eventCutoff &&
            day(next.startDate) - day(end) > 86400000 &&
            e.exitDate !== end
          ) {
            const previous = classification(e, end);
            if (
              previous?.employmentType !== "Intern" &&
              matches(previous) !== false
            )
              hasUnverifiedBreaks = true;
          }
          if (!next.endDate || next.endDate > end) end = next.endDate;
        }
      }

      // A later rehire can replace the directory join date. Earlier period
      // starts are not silently assumed to be hires (they may be transfers).
      if (
        kind === "hire" &&
        (periods.get(e.id) ?? []).some(
          (p) =>
            p.startDate < (e.joinDate ?? "9999") &&
            p.startDate >= `${eventYear}-01-01` &&
            p.startDate <= eventCutoff &&
            matches(classification(e, p.startDate)) !== false,
        )
      )
        complete = false;
      if (!valid(date)) {
        // Missing hire dates cannot be silently treated as zero annual hires.
        if (
          kind === "hire" &&
          classification(e, eventCutoff)?.employmentType !== "Intern" &&
          matches(classification(e, eventCutoff)) !== false
        )
          complete = false;
        continue;
      }
      if (date < `${eventYear}-01-01` || date > eventCutoff) continue;
      const c = classification(e, date),
        match = matches(c);
      if (match === false) continue;
      if (!c) {
        complete = false;
        continue;
      }
      if (c.employmentType === "Intern") continue;
      rows.push({ employee: e, date, classification: c });
    }
    return { rows, complete, hasUnverifiedBreaks };
  };
  const hires = events("hire"),
    exits = events("exit");
  coverage("hiresByMonth", hires.complete, hires.rows.length > 0);
  if (!exits.complete || !snap.complete) unavailable.add("attrition");
  else if (exits.hasUnverifiedBreaks)
    coverage("attrition", false, workforce.length > 0);
  const attrition = exits.rows.filter(
    (r) => r.employee.exitType !== "end_of_tenure",
  ).length;
  const byAgeBand = counts(
    workforce.flatMap((r) =>
      valid(r.employee.dateOfBirth) &&
      cutoff &&
      age(r.employee.dateOfBirth, cutoff) >= 0 &&
      age(r.employee.dateOfBirth, cutoff) < 150
        ? [
            `${age(r.employee.dateOfBirth, cutoff) < 25 ? "20-24" : age(r.employee.dateOfBirth, cutoff) < 30 ? "25-29" : age(r.employee.dateOfBirth, cutoff) < 35 ? "30-34" : age(r.employee.dateOfBirth, cutoff) < 40 ? "35-39" : "40+"}|${r.classification.employmentType}`,
          ]
        : [],
    ),
  ).map((r) => ({
    band: r.name.split("|")[0],
    employment_type: r.name.split("|")[1],
    value: r.value,
  }));
  const educationLevel = (e: ReportingEmployee) =>
    (EDUCATION_LEVELS as readonly string[]).includes(e.educationLevel ?? "")
      ? e.educationLevel!
      : "Not recorded";
  const byEducationLevel = counts(
    knownProfiles.map((r) => educationLevel(r.employee)),
  )
    .sort((a, b) => {
      const rank = (name: string) => {
        const index = (EDUCATION_LEVELS as readonly string[]).indexOf(name);
        return index < 0 ? EDUCATION_LEVELS.length : index;
      };
      return rank(a.name) - rank(b.name);
    })
    .map((r) => ({
      ...r,
      employees: knownProfiles
        .filter((e) => educationLevel(e.employee) === r.name)
        .map((e) => ({
          id: e.employee.id,
          fullName: e.employee.fullName,
          education: e.employee.education,
        })),
    }));
  const gradeByDepartment: {
    department: string;
    level: string;
    value: number;
    grades: { code: string | null; value: number }[];
  }[] = [];
  for (const row of workforce) {
    const grade = input.grades.find((g) => g.id === row.classification.gradeId);
    const department = departmentName(row.classification.departmentId),
      level = grade?.level ?? "Unassigned";
    let group = gradeByDepartment.find(
      (g) => g.department === department && g.level === level,
    );
    if (!group) {
      group = { department, level, value: 0, grades: [] };
      gradeByDepartment.push(group);
    }
    group.value++;
    const code = grade?.code ?? null;
    let detail = group.grades.find((g) => g.code === code);
    if (!detail) {
      detail = { code, value: 0 };
      group.grades.push(detail);
    }
    detail.value++;
  }
  const demographics = {
    byDepartment: counts(
      workforce.map((r) => departmentName(r.classification.departmentId)),
    ),
    byGender: counts(knownProfiles.map((r) => r.employee.gender)),
    byLocation: counts(knownProfiles.map((r) => r.employee.location)),
    byWorkBase: counts(knownProfiles.map((r) => r.employee.workBased)),
    byEducation: counts(knownProfiles.map((r) => r.employee.education)),
    byEducationLevel,
    byGrade: counts(
      workforce.map(
        (r) =>
          input.grades.find((g) => g.id === r.classification.gradeId)?.code ??
          "Unassigned",
      ),
    ).sort(
      (a, b) =>
        (input.grades.find((g) => g.code === a.name)?.sortOrder ?? Infinity) -
        (input.grades.find((g) => g.code === b.name)?.sortOrder ?? Infinity),
    ),
    byAgeBand,
    gradeByDepartment,
    byEmploymentType: counts(
      workforce.map((r) => r.classification.employmentType),
    ),
  };
  for (const key of [
    "byGender",
    "byLocation",
    "byWorkBase",
    "byEducation",
    "byEducationLevel",
  ])
    coverage(
      key,
      snap.complete && knownProfiles.length === workforce.length,
      knownProfiles.length > 0,
    );
  for (const key of [
    "byDepartment",
    "byGrade",
    "gradeByDepartment",
    "byEmploymentType",
  ])
    coverage(key, snap.complete, workforce.length > 0);
  // Null department / grade means explicitly unassigned, unlike absent history.
  const months = cutoff
    ? Array.from(
        { length: Number(cutoff.slice(5, 7)) },
        (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`,
      )
    : [];
  const monthLabel = (m: string) =>
    new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-GB", {
      month: "short",
      year: "2-digit",
      timeZone: "UTC",
    });
  const hiresByMonth = months.map((m) => {
    const rows = hires.rows.filter((r) => r.date.startsWith(m));
    return {
      month: monthLabel(m),
      fte: rows.filter((r) => r.classification.employmentType === "FTE").length,
      ics: rows.filter((r) => r.classification.employmentType === "ICS").length,
      total: rows.length,
    };
  });
  const headcountByDeptMonth: {
    period: string;
    department: string;
    value: number;
  }[] = [];
  let monthlyComplete = true;
  for (const m of months) {
    const end = new Date(Date.UTC(year, Number(m.slice(5, 7)), 0))
      .toISOString()
      .slice(0, 10);
    const at = end > cutoff! ? cutoff! : end,
      s = snapshot(at);
    monthlyComplete &&= s.complete;
    if (
      !s.complete &&
      !s.rows.some((r) => r.classification.employmentType !== "Intern")
    )
      continue;
    const values = counts(
      s.rows
        .filter((r) => r.classification.employmentType !== "Intern")
        .map((r) => departmentName(r.classification.departmentId)),
    );
    // Explicit zero department rows preserve quiet months without inventing a
    // snapshot when membership or classification cannot be reconstructed.
    const names = new Set([
      ...values.map((r) => r.name),
      ...demographics.byDepartment.map((r) => r.name),
    ]);
    for (const department of names)
      headcountByDeptMonth.push({
        period: monthLabel(m),
        department,
        value: values.find((r) => r.name === department)?.value ?? 0,
      });
  }
  coverage(
    "headcountByDeptMonth",
    monthlyComplete,
    headcountByDeptMonth.length > 0,
  );
  const headcountByYear: { year: number; value: number; complete: boolean }[] =
    [];
  const hiresByYear: { year: number; hires: number }[] = [];
  const exitsByYear: { year: number; exits: number }[] = [];
  const headcountByDeptYear: {
    period: string;
    department: string;
    value: number;
  }[] = [];
  // Annual growth retains recorded snapshots through the selected reporting
  // year, and never adds a future or unknown year as a zero point.
  const knownStarts = uniqueEmployees
    .flatMap((e) => (valid(e.joinDate) ? [Number(e.joinDate.slice(0, 4))] : []))
    .concat(
      input.periods
        .filter((p) => valid(p.startDate))
        .map((p) => Number(p.startDate.slice(0, 4))),
    );
  const first = knownStarts.reduce(
    (earliest, start) => Math.min(earliest, start),
    year,
  );
  let annualComplete = true;
  if (cutoff)
    for (let y = first; y <= year; y++) {
      const s = snapshot(y === year ? cutoff : `${y}-12-31`);
      annualComplete &&= s.complete;
      const rows = s.rows.filter(
        (r) => r.classification.employmentType !== "Intern",
      );
      if (s.complete || rows.length > 0)
        headcountByYear.push({
          year: y,
          value: rows.length,
          complete: s.complete,
        });
      const annualHires = events("hire", y, y === year ? cutoff : `${y}-12-31`);
      const annualExits = events("exit", y, y === year ? cutoff : `${y}-12-31`);
      if (annualHires.complete)
        hiresByYear.push({ year: y, hires: annualHires.rows.length });
      if (annualExits.complete && !annualExits.hasUnverifiedBreaks)
        exitsByYear.push({ year: y, exits: annualExits.rows.length });
      for (const v of counts(
        rows.map((r) => departmentName(r.classification.departmentId)),
      ))
        headcountByDeptYear.push({
          period: String(y),
          department: v.name,
          value: v.value,
        });
    }
  coverage("headcountByYear", annualComplete, headcountByYear.length > 0);
  coverage(
    "headcountByDeptYear",
    annualComplete,
    headcountByDeptYear.length > 0,
  );
  if (future)
    for (const key of [
      "headline",
      "age",
      "tenure",
      "attrition",
      ...Object.keys(demographics),
      "headcountByYear",
      "hiresByMonth",
      "headcountByDeptMonth",
      "headcountByDeptYear",
    ])
      unavailable.add(key);
  for (const key of Object.keys(demographics) as (keyof typeof demographics)[])
    if (unavailable.has(key)) demographics[key] = [];
  const headline = {
    total: !unavailable.has("headline") ? workforce.length : null,
    fte: !unavailable.has("headline")
      ? workforce.filter((r) => r.classification.employmentType === "FTE")
          .length
      : null,
    ics: !unavailable.has("headline")
      ? workforce.filter((r) => r.classification.employmentType === "ICS")
          .length
      : null,
    intern: !unavailable.has("headline")
      ? snap.rows.filter((r) => r.classification.employmentType === "Intern")
          .length
      : null,
    exited: exits.complete ? exits.rows.length : null,
    attrition_exited: exits.complete ? attrition : null,
    attrition_rate:
      !unavailable.has("attrition") && workforce.length
        ? String(round((attrition / workforce.length) * 100))
        : null,
    avg_age:
      !unavailable.has("age") && ages.length
        ? String(round(ages.reduce((a, b) => a + b, 0) / ages.length))
        : null,
    avg_tenure_years:
      !unavailable.has("tenure") && tenures.length
        ? String(round(tenures.reduce((a, b) => a + b, 0) / tenures.length))
        : null,
    tenure_basis: tenures.length,
  };
  return {
    headline,
    demographics,
    headcount: {
      headcountByYear: unavailable.has("headcountByYear")
        ? []
        : headcountByYear,
      hiresByYear,
      exitsByYear,
      onboardingByDeptYear: [] as {
        year: number;
        department: string;
        value: number;
      }[],
      hiresByMonth: unavailable.has("hiresByMonth") ? [] : hiresByMonth,
      onboardingByDeptMonth: [] as {
        month: string;
        department: string | null;
        value: number;
      }[],
      headcountByDeptMonth: unavailable.has("headcountByDeptMonth")
        ? []
        : headcountByDeptMonth,
      headcountByDeptYear: unavailable.has("headcountByDeptYear")
        ? []
        : headcountByDeptYear,
    },
    reporting: {
      year,
      cutoff,
      future,
      unavailable: [...unavailable],
      partial: [...partial],
      notes:
        "Completed years use December 31. The current year uses today's date and directory classification. Historical assignments use effective employment records. Historical profile values require a directory record unchanged since the cutoff. Partial results use only verified records. Annual hires use recorded joining dates. Attrition divides recorded resignations by complete snapshot headcount. Gaps without a recorded exit leave the rate partial.",
    },
  };
}
export type WorkforceYearReport = ReturnType<typeof workforceYearReport>;
