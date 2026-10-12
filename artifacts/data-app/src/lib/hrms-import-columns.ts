import {
  parseDate,
  type ImportColumn,
} from "@/components/spreadsheet-import-dialog";
import type { UserRole } from "@/lib/auth-api";
import {
  EDUCATION_LEVELS,
  MALAYSIAN_STATES,
  canonicalState,
  EMPLOYMENT_CHANGE_REASONS,
  GRADE_LEVELS,
} from "@/lib/hrms-api";

/**
 * Column specs for every HRMS spreadsheet import, and the lookups that turn
 * the names people type into the ids the API wants.
 *
 * Kept together rather than beside each page for the same reason the HSE
 * specs are (`hse-import-columns.ts`): the templates stay consistent with one
 * another — same date handling, same required-field marking, same ordering
 * convention, since the dialog previews the first four columns and labels
 * failures by the first.
 *
 * The one thing that makes HRMS harder than HSE: almost every record here
 * points at another record by id — department, grade, employee, course,
 * survey round. A spreadsheet cannot carry ids, so it carries names and codes
 * and the page resolves them with the lookups below. That resolution
 * deliberately lives in the page rather than in the column spec, because it
 * needs the lists the page has already loaded.
 */

/**
 * Who may import. Deliberately narrower than who may create records by hand,
 * matching the rule the HSE importers follow: one click writes hundreds of
 * rows into the person master that HSE, the worker portal and the training
 * matrix all link to, so it stops at the two roles that can already be trusted
 * with the whole module.
 */
export function canImportHrms(role: UserRole | undefined): boolean {
  return role === "super_admin" || role === "hr_super_admin";
}

/* ── Cell parsers ──────────────────────────────────────────────────────── */

const norm = (v: string) => v.trim().toLowerCase().replace(/\s+/g, " ");

/**
 * A number, or null when the cell is blank or unreadable.
 *
 * Tolerates the thousands separators and currency prefixes people leave in
 * when they paste from another sheet. Returns null rather than 0 for junk —
 * 0 is a legitimate value and must not be manufactured.
 */
export const parseNumber = (v: string): number | null => {
  const raw = v.trim().replace(/[,\s]/g, "").replace(/^rm/i, "");
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
};

/** Same, kept as a string — numeric DB columns take a string, not a float. */
export const parseDecimal = (v: string): string | null => {
  const n = parseNumber(v);
  return n == null ? null : String(n);
};

/**
 * FTE / ICS / Intern from whatever the sheet calls them. Anything
 * unrecognised is passed through unchanged so the server rejects the row by
 * name — silently guessing an employment type would put someone in the wrong
 * headcount bucket and, for ICS, skip the contract-date requirement.
 */
export const parseEmploymentType = (v: string): string => {
  const s = norm(v);
  if (!s) return "";
  if (s === "fte" || s.includes("full") || s.includes("permanent")) return "FTE";
  if (s === "ics" || s.includes("contract")) return "ICS";
  if (s.includes("intern")) return "Intern";
  return v.trim();
};

export const parseGender = (v: string): string => {
  const s = norm(v);
  if (!s) return "";
  if (s === "m" || s.startsWith("male")) return "Male";
  if (s === "f" || s.startsWith("female")) return "Female";
  return v.trim();
};

/**
 * Snaps to the closed education-level list, accepting the short forms people
 * actually type ("degree", "phd", "master"). Unmatched text is passed through
 * and rejected by the server, which is better than filing someone under a
 * level they do not hold.
 */
export const parseEducationLevel = (v: string): string => {
  const s = norm(v);
  if (!s) return "";
  const exact = EDUCATION_LEVELS.find((l) => norm(l) === s);
  if (exact) return exact;
  if (s.includes("phd") || s.includes("doctor")) return "Doctorate (PhD)";
  if (s.includes("master")) return "Master's Degree";
  if (s.includes("advanced dip")) return "Advanced Diploma";
  if (s.includes("dip")) return "Diploma";
  if (s.includes("degree") || s.includes("bachelor")) return "Bachelor's Degree";
  if (s.includes("prof")) return "Professional Certification";
  if (s.includes("cert")) return "Certificate";
  return v.trim();
};

/**
 * Canonicalises a state name, including the pre-existing short forms
 * ("Labuan" → "W.P. Labuan").
 *
 * Unmatched values are kept as typed rather than dropped: `location` is a free
 * text column, and discarding a place nobody anticipated loses real data for
 * the sake of a tidier chart.
 */
export const parseState = (v: string): string => {
  const raw = v.trim();
  if (!raw) return "";
  const canonical = canonicalState(raw);
  const match = MALAYSIAN_STATES.find((st) => norm(st) === norm(canonical));
  return match ?? raw;
};

export const parseRecruitmentStatus = (v: string): string => {
  const s = norm(v);
  if (!s) return "";
  if (s.startsWith("complete")) return "completed";
  if (s.startsWith("not complete") || s.startsWith("incomplete"))
    return "not_completed";
  if (s.includes("hold")) return "on_hold";
  if (s.startsWith("cancel")) return "cancelled";
  if (s.startsWith("open")) return "open";
  return v.trim();
};

export const parseTrainingStatus = (v: string): string => {
  const s = norm(v);
  if (!s) return "";
  if (s === "c" || s.startsWith("complete")) return "completed";
  if (s === "i" || s.includes("progress")) return "in_progress";
  if (s === "p" || s.startsWith("plan")) return "planned";
  if (s === "n" || s.includes("not required") || s.includes("n/a"))
    return "not_required";
  return v.trim();
};

export const parseSessionStatus = (v: string): string => {
  const s = norm(v);
  if (!s) return "";
  if (s.startsWith("complete") || s.startsWith("held")) return "completed";
  if (s.startsWith("cancel")) return "cancelled";
  if (s.startsWith("plan") || s.startsWith("upcoming")) return "planned";
  return v.trim();
};

/* ── Name → id resolution ──────────────────────────────────────────────── */

export type Lookup = (
  value: string | null | undefined,
  opts?: { required?: boolean },
) => number | null;

/**
 * Build a resolver from a loaded list.
 *
 * Three failure modes are all reported rather than guessed at, because each
 * one silently corrupts a different thing if it isn't:
 *
 *  - **Not loaded.** The list request failed or is still in flight. Importing
 *    against an empty map would file every row under "not found".
 *  - **No match.** A typo, or a department that has not been created yet.
 *  - **Ambiguous.** Two rows share the alias — two employees with the same
 *    name is the ordinary case. The linking module already treats a name match
 *    as a suggestion a human confirms; an import gets no human, so it stops.
 *
 * Errors are thrown, not returned: the import dialog catches whatever
 * `createRow` throws and prints it against the offending row.
 *
 * @param aliasesOf every string that may identify the row — code first, since
 * it is the unambiguous one, then name.
 */
export function makeLookup<T extends { id: number }>(
  rows: T[] | undefined,
  aliasesOf: (row: T) => (string | null | undefined)[],
  what: string,
): Lookup {
  const byAlias = new Map<string, number[]>();
  for (const row of rows ?? []) {
    for (const alias of aliasesOf(row)) {
      const key = alias == null ? "" : norm(String(alias));
      if (!key) continue;
      const ids = byAlias.get(key);
      if (ids) {
        if (!ids.includes(row.id)) ids.push(row.id);
      } else {
        byAlias.set(key, [row.id]);
      }
    }
  }
  return (value, opts) => {
    const raw = (value ?? "").toString().trim();
    if (!raw) {
      if (opts?.required) throw new Error(`${what} is required`);
      return null;
    }
    if (rows == null) {
      throw new Error(
        `The ${what.toLowerCase()} list has not loaded, so "${raw}" cannot be matched. Close this dialog, let the page finish loading, and try again.`,
      );
    }
    const ids = byAlias.get(norm(raw));
    if (!ids || ids.length === 0) {
      throw new Error(`No ${what.toLowerCase()} matches "${raw}"`);
    }
    if (ids.length > 1) {
      throw new Error(
        `"${raw}" matches ${ids.length} different ${what.toLowerCase()} records — use the code instead so there is only one answer`,
      );
    }
    return ids[0];
  };
}

/**
 * Splits a comma or semicolon separated cell into trimmed values. Used for the
 * columns that hold a list, e.g. a course's required departments.
 */
export const splitList = (v: string): string[] =>
  v
    .split(/[;,]/)
    .map((s) => s.trim())
    .filter(Boolean);

/* ── Employees ─────────────────────────────────────────────────────────── */

export const EMPLOYEE_IMPORT_COLUMNS: readonly ImportColumn[] = [
  {
    key: "empCode",
    label: "Employee Code*",
    example: "LENOG-001",
    required: true,
  },
  {
    key: "fullName",
    label: "Full Name*",
    example: "Ahmad bin Ismail",
    required: true,
  },
  {
    key: "employmentType",
    label: "Employment Type (FTE/ICS/Intern)*",
    example: "FTE",
    required: true,
    parse: parseEmploymentType,
  },
  { key: "nric", label: "NRIC", example: "900101-12-5533" },
  {
    key: "dateOfBirth",
    label: "Date of Birth",
    example: "1990-01-01",
    parse: parseDate,
  },
  { key: "gender", label: "Gender", example: "Male", parse: parseGender },
  {
    key: "educationLevel",
    label: "Education Level",
    example: "Bachelor's Degree",
    parse: parseEducationLevel,
  },
  {
    key: "education",
    label: "Field of Study",
    example: "Mechanical Engineering",
  },
  { key: "department", label: "Department", example: "Operation" },
  { key: "subDepartment", label: "Sub-Department", example: "Warehouse" },
  { key: "grade", label: "Grade", example: "G9" },
  { key: "position", label: "Position", example: "OEBT Executive" },
  { key: "location", label: "State", example: "W.P. Labuan", parse: parseState },
  {
    key: "joinDate",
    label: "Join Date",
    example: "2024-03-01",
    parse: parseDate,
  },
  {
    // Required for ICS and Intern; ignored for FTE, which is permanent and has
    // no contracted end — the server clears the column for it either way.
    key: "contractEndDate",
    label: "Contract End Date (ICS/Intern only)",
    example: "2026-02-28",
    parse: parseDate,
  },
  { key: "email", label: "Email", example: "ahmad@lenog.com.my" },
  { key: "phone", label: "Phone", example: "012-3456789" },
];

/**
 * Historical employment periods.
 *
 * `End Date` is required even though the column is nullable in the database:
 * the period still in force lives on the employee record, and the API refuses
 * a second open period. This import is for the closed ones that came before —
 * the ICS term someone served before converting to FTE.
 */
export const EMPLOYMENT_PERIOD_IMPORT_COLUMNS: readonly ImportColumn[] = [
  {
    key: "employee",
    label: "Employee Code or NRIC*",
    example: "LENOG-001",
    required: true,
  },
  {
    key: "employmentType",
    label: "Employment Type*",
    example: "ICS",
    required: true,
    parse: parseEmploymentType,
  },
  {
    key: "startDate",
    label: "Start Date*",
    example: "2023-01-01",
    required: true,
    parse: parseDate,
  },
  {
    key: "endDate",
    label: "End Date*",
    example: "2023-12-31",
    required: true,
    parse: parseDate,
  },
  { key: "department", label: "Department", example: "Operation" },
  { key: "subDepartment", label: "Sub-Department", example: "Warehouse" },
  { key: "grade", label: "Grade", example: "G12" },
  { key: "position", label: "Position", example: "HSE Admin Non-Executive" },
  {
    key: "changeReason",
    label: `Reason (${EMPLOYMENT_CHANGE_REASONS.slice(0, 3).join(" / ")} …)`,
    example: "Joined",
  },
  { key: "remark", label: "Remark", example: "Initial contract term" },
];

/* ── Reference data ────────────────────────────────────────────────────── */

export const DEPARTMENT_IMPORT_COLUMNS: readonly ImportColumn[] = [
  { key: "name", label: "Department Name*", example: "Operation", required: true },
  {
    key: "sortOrder",
    label: "Sort Order",
    example: "10",
    parse: parseNumber,
  },
];

export const SUB_DEPARTMENT_IMPORT_COLUMNS: readonly ImportColumn[] = [
  {
    key: "department",
    label: "Department*",
    example: "Operation",
    required: true,
  },
  {
    key: "name",
    label: "Sub-Department Name*",
    example: "Warehouse",
    required: true,
  },
  { key: "sortOrder", label: "Sort Order", example: "10", parse: parseNumber },
];

export const GRADE_IMPORT_COLUMNS: readonly ImportColumn[] = [
  { key: "code", label: "Grade Code*", example: "G9", required: true },
  {
    key: "level",
    label: `Level (${GRADE_LEVELS.join(" / ")})`,
    example: "Executive",
  },
  { key: "sortOrder", label: "Sort Order", example: "10", parse: parseNumber },
];

/**
 * Exits, for recording resignations in bulk.
 *
 * This does not create anyone — it records an exit against employees who are
 * already in the directory, so the row is matched by code or NRIC and a name
 * that matches nobody is reported rather than silently adding a person.
 */
/**
 * Carries no exit-type column on purpose: the import is launched from one of
 * the two exit registers, and every row it writes lands in that register's
 * scope. A column here could file a row on the other screen, which would look
 * like the import silently dropping it.
 */
export const EXIT_IMPORT_COLUMNS: readonly ImportColumn[] = [
  {
    key: "employee",
    label: "Employee Code or NRIC*",
    example: "LENOG-001",
    required: true,
  },
  {
    key: "exitDate",
    label: "Exit Date*",
    example: "2026-06-30",
    required: true,
    parse: parseDate,
  },
  {
    key: "exitReason",
    label: "Reason",
    example: "Resignation — better offer",
  },
];

/* ── Recruitment ───────────────────────────────────────────────────────── */

export const RECRUITMENT_IMPORT_COLUMNS: readonly ImportColumn[] = [
  { key: "rrfNo", label: "RRF Number*", example: "HR-RRF-027", required: true },
  { key: "workLocation", label: "Work Location", example: "W.P. Labuan" },
  {
    key: "position",
    label: "Position*",
    example: "QAQC Engineer",
    required: true,
  },
  {
    key: "status",
    label: "Status (Open/Completed/On Hold/Not Completed/Cancelled)*",
    example: "Completed",
    required: true,
    parse: parseRecruitmentStatus,
  },
  // Matched by name against the System company register. A name that matches
  // nothing fails the row rather than registering a new entity — creating a
  // legal entity is an administrative act, not a side effect of an import.
  { key: "company", label: "Company", example: "Lenog Sdn Bhd" },
  { key: "department", label: "Department", example: "Engineering" },
  // Matched by code against `hrms_grades`, the same list the employee record
  // picks from. The old free-text "Level" column is gone: a request and the
  // person eventually hired for it should be comparable without matching on
  // two different vocabularies.
  { key: "grade", label: "Grade", example: "G9" },
  { key: "headcount", label: "Headcount", example: "1", parse: parseNumber },
  {
    key: "requestedDate",
    label: "Requested Date",
    example: "2025-01-14",
    parse: parseDate,
  },
  // The date the position is meant to be filled by. A request past this and
  // still open has an Overdue indicator — derived on read, so importing the date
  // is all it takes.
  {
    key: "deadline",
    label: "Deadline",
    example: "2025-02-28",
    parse: parseDate,
  },
  {
    key: "closedDate",
    label: "Closed Date",
    example: "2025-03-02",
    parse: parseDate,
  },
  {
    key: "filledName",
    label: "Filled By (name)",
    example: "Ahmad bin Ismail",
  },
  { key: "requestedBy", label: "Requested By", example: "Head of Engineering" },
  { key: "remark", label: "Remark", example: "" },
];

/* ── Training ──────────────────────────────────────────────────────────── */

export const COURSE_IMPORT_COLUMNS: readonly ImportColumn[] = [
  { key: "code", label: "Course Code*", example: "C01", required: true },
  {
    key: "name",
    label: "Course Name*",
    example: "Working at Height",
    required: true,
  },
  { key: "shortName", label: "Short Name", example: "WAH" },
  { key: "category", label: "Category", example: "Safety" },
  { key: "hours", label: "Hours", example: "8", parse: parseNumber },
  {
    key: "validityMonths",
    label: "Validity (months)",
    example: "24",
    parse: parseNumber,
  },
  {
    key: "requiredDepartments",
    label: "Required Departments (comma separated)",
    example: "Operation, Project",
  },
  {
    key: "hseCertificateKey",
    label: "HSE Certificate Key",
    example: "wahValidity",
  },
];

export const SESSION_IMPORT_COLUMNS: readonly ImportColumn[] = [
  {
    key: "title",
    label: "Session Title*",
    example: "Working at Height — Batch 1",
    required: true,
  },
  {
    key: "status",
    label: "Status (Planned/Completed/Cancelled)*",
    example: "Completed",
    required: true,
    parse: parseSessionStatus,
  },
  { key: "course", label: "Course Code or Name", example: "C01" },
  {
    key: "sessionDate",
    label: "Session Date",
    example: "2026-02-14",
    parse: parseDate,
  },
  { key: "trainer", label: "Trainer", example: "NIOSH" },
  { key: "hours", label: "Hours", example: "8", parse: parseDecimal },
  { key: "cost", label: "Actual Cost", example: "3500", parse: parseDecimal },
  { key: "budget", label: "Budget", example: "4000", parse: parseDecimal },
  { key: "departmentScope", label: "Scope", example: "All Staff" },
  { key: "notes", label: "Notes", example: "" },
];

/**
 * The competency matrix, one row per employee × course.
 *
 * `Expiry Date` is optional on purpose — left blank the server derives it from
 * the course's validity period, which is the right answer for anything trained
 * in-house. Fill it in only for an externally-issued certificate that carries
 * its own date.
 */
export const TRAINING_RECORD_IMPORT_COLUMNS: readonly ImportColumn[] = [
  {
    key: "employee",
    label: "Employee Code or NRIC*",
    example: "LENOG-001",
    required: true,
  },
  {
    key: "course",
    label: "Course Code or Name*",
    example: "C01",
    required: true,
  },
  {
    key: "status",
    label: "Status (Completed/In Progress/Planned/Not Required)*",
    example: "Completed",
    required: true,
    parse: parseTrainingStatus,
  },
  {
    key: "completedDate",
    label: "Completed Date",
    example: "2026-02-14",
    parse: parseDate,
  },
  {
    key: "expiryDate",
    label: "Expiry Date (blank = derive from course)",
    example: "",
    parse: parseDate,
  },
  { key: "hours", label: "Hours", example: "8", parse: parseDecimal },
  { key: "remark", label: "Remark", example: "" },
];

/* ── Survey ────────────────────────────────────────────────────────────── */

/**
 * Survey responses.
 *
 * The round is a column rather than being taken from the page's selection, so
 * one file can carry a whole year's rounds — and so the file says which round
 * it belongs to rather than depending on what happened to be on screen. The
 * server only accepts responses into an **open** round, and refuses a second
 * response from the same employee, so both of those surface per row.
 */
export const SURVEY_RESPONSE_IMPORT_COLUMNS: readonly ImportColumn[] = [
  {
    key: "round",
    label: "Survey Round (name or period)*",
    example: "2026 H1",
    required: true,
  },
  { key: "employee", label: "Employee Code or NRIC", example: "LENOG-001" },
  {
    key: "npsScore",
    label: "ENP Score (0-10)",
    example: "9",
    parse: parseNumber,
  },
  {
    key: "esiScore",
    label: "ESI Score (1-5)",
    example: "4.2",
    parse: parseNumber,
  },
  { key: "comment", label: "Comment", example: "" },
];
