/** Date-only EDP rules, evaluated on read. No reminder state is stored. */
export type EdpStatus = "Pending" | "Due Soon" | "Overdue" | "Completed";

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

/** Add calendar months, clamping to the target month's last day. */
export function probationDeadline(joinDate: string | null): string | null {
  if (!isCalendarDate(joinDate)) return null;
  const start = new Date(`${joinDate}T00:00:00Z`);
  const target = new Date(start);
  target.setUTCDate(1);
  target.setUTCMonth(target.getUTCMonth() + 3);
  const lastDay = new Date(target);
  lastDay.setUTCMonth(lastDay.getUTCMonth() + 1, 0);
  target.setUTCDate(Math.min(start.getUTCDate(), lastDay.getUTCDate()));
  return target.toISOString().slice(0, 10);
}

export function edpDetails(employee: EdpEmployee, today = new Date().toISOString().slice(0, 10)) {
  const edpApplicable = employee.employmentType !== "Intern" && employee.probationMonths === 3;
  const edpDeadline = edpApplicable
    ? employee.edpDueDate ?? probationDeadline(employee.joinDate)
    : null;
  const edpDaysRemaining = edpDeadline
    ? Math.round((Date.parse(`${edpDeadline}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000)
    : null;
  const edpStatus: EdpStatus | null = !edpApplicable ? null
    : employee.edpCompletedDate ? "Completed"
    : edpDaysRemaining != null && edpDaysRemaining < 0 ? "Overdue"
    : edpDaysRemaining != null && edpDaysRemaining <= 30 ? "Due Soon"
    : "Pending";
  return {
    edpApplicable, edpDeadline, edpDaysRemaining, edpStatus,
    edpReminder: !employee.exitDate && (edpStatus === "Due Soon" || edpStatus === "Overdue"),
  };
}
