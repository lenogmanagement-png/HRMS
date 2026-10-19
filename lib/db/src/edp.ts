/** Date-only EDP rules, evaluated on read. No reminder state is stored. */
export type EdpStatus = "Pending" | "Due Soon" | "Overdue" | "Completed";
export type ProbationStatus = "On Probation" | "Confirmed" | "Not Applicable" | "Not classified";

export interface EdpEmployee {
  employmentType: string;
  probationMonths: number | null;
  joinDate: string | null;
  edpDueDate: string | null;
  edpCompletedDate: string | null;
  exitDate: string | null;
}

export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** UTC date-only arithmetic counts calendar days, including across DST and leap years. */
function addCalendarDays(joinDate: string | null, days: number): string | null {
  if (!isCalendarDate(joinDate)) return null;
  const date = new Date(`${joinDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function probationDeadline(joinDate: string | null): string | null {
  return addCalendarDays(joinDate, 90);
}

/** Malaysia's calendar date, independent of the server's local timezone. */
export function edpCalendarDate(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kuala_Lumpur", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(now);
}

export function edpDetails(employee: EdpEmployee, today = edpCalendarDate()) {
  // Reuse HR's explicit classification and completion fields; unknown records
  // must never become probation employees merely because their join date is recent.
  const isFte = employee.employmentType === "FTE";
  const edpApplicable = isFte && (Boolean(employee.edpCompletedDate) ||
    (employee.probationMonths != null && employee.probationMonths > 0));
  const probationStatus: ProbationStatus = !isFte ? "Not Applicable"
    : employee.edpCompletedDate ? "Confirmed"
    : edpApplicable ? "On Probation"
    : employee.probationMonths === 0 ? "Not Applicable"
    : "Not classified";
  // Retain recorded dates unchanged. The displayed deadline always follows the
  // required join + 90 rule, rather than a historical manual date override.
  const edpDeadline = probationDeadline(employee.joinDate);
  const edpReminderStartDate = addCalendarDays(employee.joinDate, 60);
  const edpDaysRemaining = edpDeadline && isCalendarDate(today)
    ? Math.round((Date.parse(`${edpDeadline}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000)
    : null;
  const edpStatus: EdpStatus | null = !edpApplicable ? null
    : employee.edpCompletedDate ? "Completed"
    : edpDaysRemaining != null && edpDaysRemaining < 0 ? "Overdue"
    : edpDaysRemaining != null && edpDaysRemaining <= 30 ? "Due Soon"
    : "Pending";
  return {
    probationStatus, edpApplicable, edpDeadline, edpReminderStartDate, edpDaysRemaining, edpStatus,
    edpReminder: !employee.exitDate && probationStatus === "On Probation" &&
      edpDaysRemaining != null && edpDaysRemaining >= 0 && edpDaysRemaining <= 30,
  };
}
