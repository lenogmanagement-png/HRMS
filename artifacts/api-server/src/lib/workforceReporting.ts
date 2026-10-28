import { EDUCATION_LEVELS } from "@workspace/db/schema";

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
  v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10);
const age = (dob: string, at: string) =>
  Number(at.slice(0, 4)) -
  Number(dob.slice(0, 4)) -
  (at.slice(5) < dob.slice(5) ? 1 : 0);

export function workforceYearReport(
  input: ReportingInput,
  year: number,
  filters: WorkforceFilters = {},
  today = new Date().toISOString().slice(0, 10),
) {
  const future = year > Number(today.slice(0, 4));
  const cutoff = future
    ? null
    : year === Number(today.slice(0, 4))
      ? today
      : `${year}-12-31`;
  const unavailable = new Set<string>();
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
    if (choices.length === 1)
      return ["FTE", "ICS", "Intern"].includes(choices[0].employmentType)
        ? choices[0]
        : null;
    if (choices.length > 1 || (own.length > 0 && at !== today)) return null;
    // A current record or a row unchanged since the cutoff is evidence. A
    // present-day classification alone is never historical evidence.
    if (
      at === today ||
      (valid(dateOf(e.updatedAt)) && dateOf(e.updatedAt) <= at)
    )
      return ["FTE", "ICS", "Intern"].includes(e.employmentType) ? e : null;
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
    if (at === today) return true; // current directory membership is known even without a join date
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
  if (!snap.complete) unavailable.add("headline");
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
  const allProfiles = workforce.every((r) => profileKnown(r.employee));
  const ages = workforce.flatMap((r) =>
    valid(r.employee.dateOfBirth) &&
    cutoff &&
    age(r.employee.dateOfBirth, cutoff) >= 0 &&
    age(r.employee.dateOfBirth, cutoff) < 150
      ? [age(r.employee.dateOfBirth, cutoff)]
      : [],
  );
  if (ages.length !== workforce.length) {
    unavailable.add("age");
    unavailable.add("byAgeBand");
  }
  // Tenure is measured for the selected workforce at its snapshot date. The
  // directory join date is not replaced by a transfer or conversion start.
  const tenures = workforce.flatMap((r) =>
    valid(r.employee.joinDate) && cutoff && r.employee.joinDate <= cutoff
      ? [(day(cutoff) - day(r.employee.joinDate)) / 86400000 / 365.25]
      : [],
  );
  if (tenures.length !== workforce.length) unavailable.add("tenure");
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
    if (!eventCutoff) return { rows, complete: false };
    for (const e of uniqueEmployees) {
      const date = kind === "hire" ? e.joinDate : e.exitDate;
      // Gaps establish breaks, but without an exit record their reason is
      // unknown. Apply this rule to every annual tooltip as well as the KPI.
      if (kind === "exit") {
        const own = (periods.get(e.id) ?? [])
          .slice()
          .sort((a, b) => a.startDate.localeCompare(b.startDate));
        for (let i = 1; i < own.length; i++) {
          const end = own[i - 1].endDate;
          if (
            end &&
            end >= `${eventYear}-01-01` &&
            end <= eventCutoff &&
            day(own[i].startDate) - day(end) > 86400000 &&
            e.exitDate !== end &&
            matches(classification(e, end)) !== false
          )
            complete = false;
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
    return { rows, complete };
  };
  const hires = events("hire"),
    exits = events("exit");
  if (!hires.complete) unavailable.add("hiresByMonth");
  if (!exits.complete) unavailable.add("attrition");
  const attrition = exits.rows.filter(
    (r) => r.employee.exitType !== "end_of_tenure",
  ).length;
  const byAgeBand = counts(
    workforce.flatMap((r) =>
      valid(r.employee.dateOfBirth) && cutoff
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
  const byEducationLevel = counts(
    workforce.map((r) => r.employee.educationLevel),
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
      employees: workforce
        .filter(
          (e) =>
            (e.employee.educationLevel?.trim() || "Unspecified") === r.name,
        )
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
    byGender: counts(workforce.map((r) => r.employee.gender)),
    byLocation: counts(workforce.map((r) => r.employee.location)),
    byWorkBase: counts(workforce.map((r) => r.employee.workBased)),
    byEducation: counts(workforce.map((r) => r.employee.education)),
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
  if (!allProfiles)
    for (const key of [
      "byGender",
      "byLocation",
      "byWorkBase",
      "byEducation",
      "byEducationLevel",
    ])
      unavailable.add(key);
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
  for (const m of months) {
    const end = new Date(Date.UTC(year, Number(m.slice(5, 7)), 0))
      .toISOString()
      .slice(0, 10);
    const at = end > cutoff! ? cutoff! : end,
      s = snapshot(at);
    if (!s.complete) unavailable.add("headcountByDeptMonth");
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
  const headcountByYear: { year: number; value: number }[] = [];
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
  const first = Math.min(year, ...knownStarts);
  if (cutoff)
    for (let y = first; y <= year; y++) {
      const s = snapshot(y === year ? cutoff : `${y}-12-31`);
      if (!s.complete) {
        unavailable.add("headcountByYear");
        unavailable.add("headcountByDeptYear");
        continue;
      }
      const rows = s.rows.filter(
        (r) => r.classification.employmentType !== "Intern",
      );
      headcountByYear.push({ year: y, value: rows.length });
      const annualHires = events("hire", y, y === year ? cutoff : `${y}-12-31`);
      const annualExits = events("exit", y, y === year ? cutoff : `${y}-12-31`);
      if (annualHires.complete)
        hiresByYear.push({ year: y, hires: annualHires.rows.length });
      if (annualExits.complete)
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
  if (!snap.complete) {
    for (const key of Object.keys(demographics)) unavailable.add(key);
    for (const key of ["age", "tenure", "attrition"]) unavailable.add(key);
  }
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
    total: snap.complete ? workforce.length : null,
    fte: snap.complete
      ? workforce.filter((r) => r.classification.employmentType === "FTE")
          .length
      : null,
    ics: snap.complete
      ? workforce.filter((r) => r.classification.employmentType === "ICS")
          .length
      : null,
    intern: snap.complete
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
      hiresByMonth: hires.complete ? hiresByMonth : [],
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
      notes:
        "Year-end workforce snapshots; current year to date. Employment history supplies period classifications. Historical profile fields require a directory row unchanged since the reporting date. Unknown or conflicting history is withheld. Annual hires use recorded joining dates, not transfers or conversions. Attrition excludes interns and end-of-tenure exits and uses snapshot headcount as its denominator.",
    },
  };
}
export type WorkforceYearReport = ReturnType<typeof workforceYearReport>;
