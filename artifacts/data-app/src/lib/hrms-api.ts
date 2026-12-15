import { queryClient } from "./query-client";
import { refreshOrgChart } from "./org-chart-api";
import { refreshTrainingCache, isTrainingRead } from "./training-cache";
import type { SectionAnswers, SurveySectionScore } from "@workspace/db/survey-sections";
/**
 * Hand-written HRMS fetch client, matching the convention used by
 * hse-api.ts / auth-api.ts. Deliberately NOT routed through the Orval
 * codegen pipeline — regenerating that currently deletes fields (see
 * CLAUDE.md), so new modules stay hand-maintained until the spec is resynced.
 */

export type EmploymentType = "FTE" | "ICS" | "Intern";
export type Gender = "Male" | "Female";

/**
 * Mirrors the server lists in `lib/db/src/schema/employees.ts`. The data-app
 * has no dependency on `@workspace/db` (see the other `*-api.ts` clients), so
 * closed lists are restated here rather than imported. Keep the two in step:
 * the server rejects a value that is not on its own list.
 */
export const EDUCATION_LEVELS = [
  "No Certificate",
  "SPM",
  "STPM",
  "Certificate",
  "Diploma",
  "Advanced Diploma",
  "Bachelor's Degree",
  "Professional Certification",
  "Master's Degree",
  "Doctorate (PhD)",
] as const;
export type EducationLevel = (typeof EDUCATION_LEVELS)[number];

/** Engagements with a contracted term: join date and end date are required. */
export const FIXED_TERM_TYPES: EmploymentType[] = ["ICS", "Intern"];

/** Every Malaysian state and federal territory. */
export const MALAYSIAN_STATES = [
  "Johor",
  "Kedah",
  "Kelantan",
  "Melaka",
  "Negeri Sembilan",
  "Pahang",
  "Perak",
  "Perlis",
  "Pulau Pinang",
  "Sabah",
  "Sarawak",
  "Selangor",
  "Terengganu",
  "W.P. Kuala Lumpur",
  "W.P. Labuan",
  "W.P. Putrajaya",
] as const;

/**
 * Values written before the full state list existed. A record holding one of
 * these still selects the right option instead of showing an empty dropdown,
 * and saving the form migrates it to the canonical name.
 */
const LOCATION_ALIASES: Record<string, string> = {
  Labuan: "W.P. Labuan",
  "Kuala Lumpur": "W.P. Kuala Lumpur",
  Putrajaya: "W.P. Putrajaya",
  Penang: "Pulau Pinang",
  Malacca: "Melaka",
};

export function canonicalState(location: string | null | undefined): string {
  if (!location) return "";
  return LOCATION_ALIASES[location] ?? location;
}

export interface HrmsDepartment {
  id: number;
  name: string;
  sortOrder: number;
  active: number;
  /** Organisation chart: the leader this department reports to. */
  reportsToEmployeeId?: number | null;
}

export interface HrmsSubDepartment {
  id: number;
  departmentId: number;
  /** Parent department name — "Warehouse" alone is ambiguous across two. */
  departmentName: string | null;
  name: string;
  sortOrder: number;
  active: number;
}

export interface HrmsGrade {
  id: number;
  code: string;
  level: string | null;
  sortOrder: number;
}

export interface Employee {
  id: number;
  empCode: string;
  fullName: string;
  nric: string | null;
  dateOfBirth: string | null;
  gender: Gender | null;
  educationLevel: string | null;
  education: string | null;
  departmentId: number | null;
  departmentName: string | null;
  subDepartmentId: number | null;
  subDepartmentName: string | null;
  gradeId: number | null;
  gradeCode: string | null;
  gradeLevel: string | null;
  position: string | null;
  employmentType: EmploymentType;
  location: string | null;
  workBased: string | null;
  joinDate: string | null;
  probationMonths: number | null;
  edpDueDate: string | null;
  edpCompletedDate: string | null;
  /** Derived from the existing probation period and EDP completion fields. */
  probationStatus: "On Probation" | "Confirmed" | "Not Applicable" | "Not classified";
  edpApplicable: boolean;
  edpDeadline: string | null;
  edpReminderStartDate: string | null;
  edpDaysRemaining: number | null;
  edpStatus: "Pending" | "Due Soon" | "Overdue" | "Completed" | null;
  edpReminder: boolean;
  /** Scheduled end of the contracted term — not the date they left. */
  contractEndDate: string | null;
  exitDate: string | null;
  exitReason: string | null;
  /**
   * Why the engagement ended. Null on every exit recorded before the field
   * existed, which means `resignation` — read `countsAsAttrition` rather than
   * comparing this yourself.
   */
  exitType: ExitType | null;
  email: string | null;
  phone: string | null;
  photo: string | null;
  /** Derived server-side from dateOfBirth — never stored. */
  age: number | null;
  /** Derived server-side: true while exitDate is null. */
  active: boolean;
  /**
   * Derived server-side: whether this exit counts against attrition. False for
   * anyone still here, and for a contract that simply ran its course.
   */
  countsAsAttrition: boolean;
  /** Days until contractEndDate; negative once lapsed, null if open-ended. */
  contractDaysRemaining: number | null;
  createdAt: string;
  updatedAt: string;
}

export type EmployeeInput = Partial<
  Omit<
    Employee,
    | "id"
    | "age"
    | "active"
    | "countsAsAttrition"
    | "contractDaysRemaining"
    | "probationMonths"
    | "edpDueDate"
    | "edpCompletedDate"
    | "edpApplicable"
    | "edpDeadline"
    | "edpDaysRemaining"
    | "edpStatus"
    | "edpReminder"
    | "createdAt"
    | "updatedAt"
    | "departmentName"
    | "subDepartmentName"
    | "gradeCode"
    | "gradeLevel"
  >
> & { empCode: string; fullName: string; employmentType: EmploymentType };

/**
 * Extra fields the employee PATCH accepts that do not live on the employee:
 * they describe the transition being recorded, not the person.
 */
export interface EmploymentChangeInput {
  /** Day the new arrangement takes effect. Defaults to today server-side. */
  effectiveDate?: string;
  changeReason?: string;
}

class HrmsApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: "include",
    ...(isTrainingRead(path) ? { cache: "no-store" as const } : {}),
    headers: { "content-type": "application/json" },
    ...init,
  });
  if (res.status === 204) {
    refreshOrgChart(path, init);
    void refreshTrainingCache(queryClient, path, init);
    return undefined as T;
  }
  const isJson = res.headers.get("content-type")?.includes("application/json");
  const body = isJson ? await res.json().catch(() => null) : null;
  if (!res.ok) {
    throw new HrmsApiError(
      res.status,
      body?.error || `Request failed (${res.status})`,
    );
  }
  void refreshTrainingCache(queryClient, path, init);
  refreshOrgChart(path, init);
  return body as T;
}

export function listDepartments(): Promise<HrmsDepartment[]> {
  return request<HrmsDepartment[]>("/api/hrms/departments");
}

/** @param departmentId narrow to one department's teams; omit for all. */
export function listSubDepartments(
  departmentId?: number,
): Promise<HrmsSubDepartment[]> {
  return request<HrmsSubDepartment[]>(
    `/api/hrms/sub-departments${departmentId ? `?departmentId=${departmentId}` : ""}`,
  );
}

export function createSubDepartment(input: {
  departmentId: number;
  name: string;
  sortOrder?: number;
  active?: number;
}): Promise<HrmsSubDepartment> {
  return request<HrmsSubDepartment>("/api/hrms/sub-departments", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateSubDepartment(
  id: number,
  input: Partial<{ name: string; departmentId: number; sortOrder: number; active: number }>,
): Promise<HrmsSubDepartment> {
  return request<HrmsSubDepartment>(`/api/hrms/sub-departments/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function listGrades(): Promise<HrmsGrade[]> {
  return request<HrmsGrade[]>("/api/hrms/grades");
}

export function listEmployees(includeExited = false): Promise<Employee[]> {
  return request<Employee[]>(
    `/api/hrms/employees${includeExited ? "?includeExited=true" : ""}`,
  );
}

export function getEmployee(id: number): Promise<Employee> {
  return request<Employee>(`/api/hrms/employees/${id}`);
}

export function createEmployee(input: EmployeeInput): Promise<Employee> {
  return request<Employee>("/api/hrms/employees", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateEmployee(
  id: number,
  input: Partial<EmployeeInput> & EmploymentChangeInput,
): Promise<Employee> {
  return request<Employee>(`/api/hrms/employees/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function updateEmployeeEdp(id: number, input: {
  classification?: "pending" | "confirmed" | "not_applicable";
  notApplicableApproved?: boolean;
  probationMonths?: number | null;
  edpDueDate?: string | null;
  edpCompletedDate?: string | null;
}): Promise<Employee> {
  return request<Employee>(`/api/hrms/employees/${id}/edp`, {
    method: "PATCH", body: JSON.stringify(input),
  });
}

export function updateEmployeeWorkBased(id: number, workBased: string | null): Promise<Employee> {
  return request<Employee>(`/api/hrms/employees/${id}/work-based`, {
    method: "PATCH", body: JSON.stringify({ workBased }),
  });
}

export interface ExitedEmployee extends Employee {
  /** Whole months from join to exit; null when the join date was never set. */
  tenureMonths: number | null;
}

export interface AttritionReport {
  /** The scope the server applied; null when the whole register was asked for. */
  exitType: ExitType | null;
  rows: ExitedEmployee[];
  summary: {
    /** Whole-register figures — NOT scoped, so both exit screens agree. */
    totalExits: number;
    /** Exits that count against attrition — everything but end-of-tenure. */
    attritionExits: number;
    /** Contracts that simply ran their course. Not attrition. */
    tenureEndExits: number;
    exitsLast12Months: number;
    attritionLast12Months: number;
    /** Exits matching the requested scope — the rows actually returned. */
    scopedExits: number;
    scopedLast12Months: number;
    /** Active non-intern headcount — the attrition denominator. */
    activeHeadcount: number;
    /**
     * Attrition exits in the last 12 months over current active headcount.
     * End-of-tenure exits and interns are out of it on both sides.
     */
    attritionRate: number | null;
    /**
     * Average tenure at the point of leaving, over the rows in scope with
     * interns excluded. Attrition exits only when no scope was requested.
     */
    avgTenureMonths: number | null;
  };
  /** All three breakdowns are scoped the same way `rows` is. */
  byYear: { year: number; value: number }[];
  byDepartment: { name: string; value: number }[];
  byReason: { name: string; value: number }[];
}

/**
 * The exit register, optionally narrowed to one kind of exit.
 *
 * Scoping is a server concern rather than a filter on `rows`: the summary
 * tiles and the year/department/reason breakdowns have to be computed over the
 * same set the table shows, and filtering here would leave every figure above
 * the table counting the other half too.
 */
export function getExitRegister(exitType?: ExitType): Promise<AttritionReport> {
  return request<AttritionReport>(
    `/api/hrms/attrition${exitType ? `?exitType=${exitType}` : ""}`,
  );
}

/** Clear an exit — they did not leave after all, or they came back. */
export function reinstateEmployee(id: number): Promise<{ ok: boolean }> {
  return request(`/api/hrms/employees/${id}/reinstate`, { method: "POST" });
}

/** Tenure as "2y 4m", or a dash when the join date was never recorded. */
export function formatTenure(months: number | null): string {
  if (months == null) return "—";
  const y = Math.floor(months / 12);
  const m = months % 12;
  if (y === 0) return `${m}m`;
  return m === 0 ? `${y}y` : `${y}y ${m}m`;
}

/** What a permanent delete would destroy or unlink. */
export interface DeleteImpact {
  employee: { id: number; empCode: string; fullName: string };
  /** Rows that go with the employee — these cascade. */
  destroyed: { employmentPeriods: number; trainingRecords: number };
  /** Rows that survive with their `employee_id` set to null. */
  unlinked: {
    hseManpower: number;
    manpowerUsers: number;
    manpower: number;
    ppeIssuances: number;
    surveyResponses: number;
    recruitmentRequests: number;
  };
}

export function getDeleteImpact(id: number): Promise<DeleteImpact> {
  return request<DeleteImpact>(`/api/hrms/employees/${id}/delete-impact`);
}

/**
 * Destroy the record outright. Not the ordinary way to remove someone —
 * `exitEmployee` is — and not reversible. `confirm` must be the employee's own
 * code; the server rejects anything else.
 */
export function deleteEmployeePermanently(
  id: number,
  confirm: string,
): Promise<{ ok: boolean; empCode: string; fullName: string }> {
  return request(
    `/api/hrms/employees/${id}/permanent?confirm=${encodeURIComponent(confirm)}`,
    { method: "DELETE" },
  );
}

/**
 * How an engagement ended.
 *
 *  - `resignation` — the person left. Counts as attrition.
 *  - `end_of_tenure` — the contract reached its agreed end and was not
 *    renewed. They are out of headcount exactly as a resignation is, but the
 *    company did not lose anybody it was trying to keep, so it does not count
 *    against attrition.
 */
export const EXIT_TYPES = ["resignation", "end_of_tenure"] as const;
export type ExitType = (typeof EXIT_TYPES)[number];

export const EXIT_TYPE_LABEL: Record<ExitType, string> = {
  resignation: "Resigned",
  end_of_tenure: "End of Tenure",
};

/**
 * Records an exit date rather than deleting — history must survive.
 *
 * `exitType` defaults to `resignation` server-side when omitted, which is what
 * every call written before the field meant.
 */
export function exitEmployee(
  id: number,
  exitDate?: string,
  exitReason?: string,
  exitType?: ExitType,
): Promise<{ ok: boolean; exitDate: string; exitType: ExitType }> {
  return request(`/api/hrms/employees/${id}`, {
    method: "DELETE",
    body: JSON.stringify({ exitDate, exitReason, exitType }),
  });
}

export interface LinkCandidate {
  employee_id: number;
  emp_code: string;
  full_name: string;
  manpower_user_id: number | null;
  manpower_user_name: string | null;
  hse_manpower_id: number | null;
  hse_manpower_name: string | null;
}

export function listLinkCandidates(): Promise<LinkCandidate[]> {
  return request<LinkCandidate[]>("/api/hrms/employees/link/candidates");
}

export function listMissingNric(): Promise<
  { id: number; empCode: string; fullName: string }[]
> {
  return request("/api/hrms/employees/link/missing-nric");
}

// ─── Reference data (departments & grades) ─────────────────────────────

export function createDepartment(
  input: { name: string; sortOrder?: number; active?: number },
): Promise<HrmsDepartment> {
  return request<HrmsDepartment>("/api/hrms/departments", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateDepartment(
  id: number,
  input: Partial<{
    name: string;
    sortOrder: number;
    active: number;
    reportsToEmployeeId: number | null;
  }>,
): Promise<HrmsDepartment> {
  return request<HrmsDepartment>(`/api/hrms/departments/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function createGrade(
  input: { code: string; level?: string | null; sortOrder?: number },
): Promise<HrmsGrade> {
  return request<HrmsGrade>("/api/hrms/grades", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateGrade(
  id: number,
  input: Partial<{ code: string; level: string | null; sortOrder: number }>,
): Promise<HrmsGrade> {
  return request<HrmsGrade>(`/api/hrms/grades/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

/**
 * Suggested grade levels, offered as autocomplete — the field itself is free
 * text and accepts anything typed into it.
 *
 * These are the values already stored in `hrms_grades.level`, not the
 * recruitment request levels, which say "Top Management" where this says
 * "Management". The two lists were introduced separately and neither derives
 * from the other, which is most of why this is not a closed list: one built
 * from the recruitment wording would have shown every G1–G5 row as blank.
 */
export const GRADE_LEVELS = [
  "Management",
  "Executive",
  "Non Executive",
] as const;

// ─── Employment history ────────────────────────────────────────────────

export const EMPLOYMENT_CHANGE_REASONS = [
  "Joined",
  "Converted from Intern",
  "Converted from ICS",
  "Contract renewal",
  "Promotion",
  "Transfer",
  "Grade change",
  "Exit",
] as const;

export interface EmploymentPeriod {
  /** Null only on a synthesised period — there is no row to edit. */
  id: number | null;
  employeeId: number;
  employmentType: EmploymentType;
  /** The staff number carried during this period; a conversion reissues it. */
  empCode: string | null;
  departmentId: number | null;
  departmentName: string | null;
  subDepartmentId: number | null;
  subDepartmentName: string | null;
  gradeId: number | null;
  gradeCode: string | null;
  position: string | null;
  startDate: string | null;
  endDate: string | null;
  changeReason: string | null;
  remark: string | null;
  /** True when inferred from the employee row because no history was recorded. */
  synthetic: boolean;
  /** Whether the signed-in user may rewrite this period — HR super admins only. */
  editable: boolean;
}

export interface EmploymentPeriodInput {
  employmentType: EmploymentType;
  startDate: string;
  endDate?: string | null;
  empCode?: string | null;
  departmentId?: number | null;
  subDepartmentId?: number | null;
  gradeId?: number | null;
  position?: string | null;
  changeReason?: string | null;
  remark?: string | null;
}

export function listEmploymentHistory(
  employeeId: number,
): Promise<EmploymentPeriod[]> {
  return request<EmploymentPeriod[]>(
    `/api/hrms/employees/${employeeId}/history`,
  );
}

export function createEmploymentPeriod(
  employeeId: number,
  input: EmploymentPeriodInput,
): Promise<EmploymentPeriod> {
  return request<EmploymentPeriod>(
    `/api/hrms/employees/${employeeId}/history`,
    { method: "POST", body: JSON.stringify(input) },
  );
}

/** Rewrite a recorded period. HR super admins only — the server enforces it. */
export function updateEmploymentPeriod(
  historyId: number,
  input: Partial<EmploymentPeriodInput>,
): Promise<EmploymentPeriod> {
  return request<EmploymentPeriod>(`/api/hrms/employees/history/${historyId}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function deleteEmploymentPeriod(
  historyId: number,
): Promise<{ ok: boolean }> {
  return request(`/api/hrms/employees/history/${historyId}`, {
    method: "DELETE",
  });
}

// ─── Training ──────────────────────────────────────────────────────────

export type TrainingStatus =
  | "completed"
  | "in_progress"
  | "planned"
  | "not_required";
export type SessionStatus = "planned" | "completed" | "cancelled";

export const TRAINING_STATUS_CODE: Record<TrainingStatus, string> = {
  completed: "C",
  in_progress: "I",
  planned: "P",
  not_required: "N",
};
export const TRAINING_STATUS_LABEL: Record<TrainingStatus, string> = {
  completed: "Completed",
  in_progress: "In Progress",
  planned: "Planned",
  not_required: "Not Required",
};

export interface HrmsCourse {
  id: number;
  code: string;
  name: string;
  shortName: string | null;
  category: string | null;
  hours: number | null;
  requiredDepartmentIds: number[] | null;
  hseCertificateKey: string | null;
  validityMonths: number | null;
  active: number;
}

export interface TrainingSession {
  id: number;
  courseId: number | null;
  courseName: string | null;
  courseCategory: string | null;
  title: string;
  sessionDate: string | null;
  status: SessionStatus;
  trainer: string | null;
  hours: string | null;
  cost: string | null;
  budget: string | null;
  departmentScope: string | null;
  notes: string | null;
  attendeeCount: number;
}

export interface MatrixCell {
  courseId: number;
  status: TrainingStatus | null;
  completedDate: string | null;
  expiryDate: string | null;
  /** Course applies to this employee's department. */
  required: boolean;
  /** Required but not yet completed — a genuine training gap. */
  gap: boolean;
}

export interface MatrixRow {
  employeeId: number;
  empCode: string;
  fullName: string;
  departmentName: string | null;
  position: string | null;
  cells: MatrixCell[];
}

export interface ExpiringCertificate {
  employee_id: number;
  emp_code: string;
  full_name: string;
  nric: string | null;
  department_name: string | null;
  course_code: string;
  course_name: string;
  hse_certificate_key: string | null;
  completed_date: string | null;
  expiry_date: string;
  days_remaining: number;
}

export function listCourses(): Promise<HrmsCourse[]> {
  return request<HrmsCourse[]>("/api/hrms/courses");
}

export function createCourse(input: Partial<HrmsCourse>): Promise<HrmsCourse> {
  return request<HrmsCourse>("/api/hrms/courses", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateCourse(
  id: number,
  input: Partial<HrmsCourse>,
): Promise<HrmsCourse> {
  return request<HrmsCourse>(`/api/hrms/courses/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function listSessions(status?: SessionStatus): Promise<TrainingSession[]> {
  return request<TrainingSession[]>(
    `/api/hrms/training/sessions${status ? `?status=${status}` : ""}`,
  );
}

export function createSession(
  input: Partial<TrainingSession>,
): Promise<TrainingSession> {
  return request<TrainingSession>("/api/hrms/training/sessions", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateSession(
  id: number,
  input: Partial<TrainingSession>,
): Promise<TrainingSession> {
  return request<TrainingSession>(`/api/hrms/training/sessions/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

/** Attendees are employee ids — never names — so hours land on a real person. */
export function recordAttendance(
  sessionId: number,
  employeeIds: number[],
): Promise<{ added: number; alreadyRecordedEmployeeIds?: number[] }> {
  return request(`/api/hrms/training/sessions/${sessionId}/attendance`, {
    method: "POST",
    body: JSON.stringify({ employeeIds }),
  });
}

export interface TrainingRecordInput {
  employeeId: number;
  courseId: number;
  status: TrainingStatus;
  sessionId?: number | null;
  completedDate?: string | null;
  /** Omit to let the server derive it from the course's validity period. */
  expiryDate?: string | null;
  hours?: string | number | null;
  remark?: string | null;
}

export function createTrainingRecord(
  input: TrainingRecordInput,
): Promise<unknown> {
  return request("/api/hrms/training/records", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function getMatrix(): Promise<{
  courses: HrmsCourse[];
  rows: MatrixRow[];
}> {
  return request("/api/hrms/training/matrix");
}

export function listExpiring(days = 90): Promise<ExpiringCertificate[]> {
  return request<ExpiringCertificate[]>(
    `/api/hrms/training/expiring?days=${days}`,
  );
}

export function getTrainingSummary(): Promise<{
  byDepartment: {
    department: string | null;
    completed: number;
    in_progress: number;
    planned: number;
    actual_hours: number;
  }[];
  byCategory: { category: string | null; spent: string; budget: string }[];
}> {
  return request("/api/hrms/training/summary");
}

// ─── Recruitment ───────────────────────────────────────────────────────

export type RecruitmentStatus =
  | "open"
  | "completed"
  | "on_hold"
  | "not_completed"
  | "cancelled";

/**
 * Displayed status matches the selected status, regardless of deadline.
 */
export type RecruitmentDisplayStatus = RecruitmentStatus;

/** Display labels; the DB stores the underscored form. */
export const RECRUITMENT_STATUS_LABEL: Record<RecruitmentDisplayStatus, string> = {
  open: "Open",
  completed: "Completed",
  on_hold: "On Hold",
  not_completed: "Not Completed",
  cancelled: "Cancelled",
};

export const RECRUITMENT_LEVELS = [
  "Top Management",
  "Executive",
  "Non Executive",
] as const;

/** Contract or permanent — what kind of head is being asked for. */
export const RECRUITMENT_EMPLOYMENT_TYPES = ["Contract", "Permanent"] as const;
export type RecruitmentEmploymentType =
  (typeof RECRUITMENT_EMPLOYMENT_TYPES)[number];

export interface RecruitmentRequest {
  workflow?:{rrfId:number;stage:number;status:string}|null;
  fulfilments?: { applicationId: number; employeeId: number; employeeName: string; employeeCode: string; joinedAt: string }[];
  id: number;
  rrfNo: string;
  position: string;
  /** Intended work location; null until supplied for an existing request. */
  workLocation: string | null;
  /** The legal entity the head is raised for; null on pre-register requests. */
  companyId: number | null;
  companyName: string | null;
  companyCode: string | null;
  /** Server-resolved: the company's short code, else its registered name. */
  companyLabel: string | null;
  departmentId: number | null;
  departmentName: string | null;
  gradeId: number | null;
  gradeCode: string | null;
  /** @deprecated The broad band recruitment used before grades — read `gradeLabel`. */
  level: string | null;
  /** Server-resolved: the linked grade code, else the legacy free-text level. */
  gradeLabel: string | null;
  /** "Contract" | "Permanent"; null on requests raised before the field. */
  employmentType: string | null;
  headcount: number;
  requestedDate: string | null;
  /** The date the position is meant to be filled by; null when none was set. */
  deadline: string | null;
  /** The selected status, independent of deadline timing. */
  status: RecruitmentStatus;
  closedDate: string | null;
  filledEmployeeId: number | null;
  filledEmployeeName: string | null;
  filledEmployeeCode: string | null;
  /** Typed name, used until the person exists in the directory. */
  filledName: string | null;
  /** Server-resolved: the linked employee's name, else the typed one. */
  filledByName: string | null;
  /** True when `filledByName` came from a linked employee record. */
  filledByLinked: boolean;
  requestedBy: string | null;
  remark: string | null;
  /** Derived server-side from requestedDate → closedDate. */
  daysToFill: number | null;
  /** Legacy field name for the overdue indicator: past its deadline and open. */
  delayed: boolean;
  /** Matches the selected status, even when overdue. */
  displayStatus: RecruitmentDisplayStatus;
  /** Derived server-side: whole days past the deadline, null when not late. */
  daysLate: number | null;
}

/**
 * Status filters include all requests with that status. Overdue is independent.
 */
export function listRequests(
  status?: RecruitmentDisplayStatus,
  workLocation?: string,
  overdue?: boolean,
): Promise<RecruitmentRequest[]> {
  const params = new URLSearchParams();
  if (status) params.set("status", status);
  if (overdue !== undefined) params.set("overdue", String(overdue));
  if (workLocation !== undefined) params.set("workLocation", workLocation);
  return request<RecruitmentRequest[]>(
    `/api/hrms/recruitment/requests${params.size ? `?${params}` : ""}`,
  );
}

export function createRequest(
  input: Partial<RecruitmentRequest>,
): Promise<RecruitmentRequest> {
  return request<RecruitmentRequest>("/api/hrms/recruitment/requests", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateRequest(
  id: number,
  input: Partial<RecruitmentRequest>,
): Promise<RecruitmentRequest> {
  return request<RecruitmentRequest>(`/api/hrms/recruitment/requests/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function deleteRequest(id: number): Promise<{ ok: boolean }> {
  return request(`/api/hrms/recruitment/requests/${id}`, { method: "DELETE" });
}

export function getRecruitmentSummary(): Promise<{
  /** Counted by selected status; overdue requests are included in Open. */
  byStatus: { status: RecruitmentDisplayStatus; count: number }[];
  byDepartment: { department: string | null; count: number }[];
  byLevel: { level: string | null; count: number }[];
  avgDaysToFill: number | null;
  /** Open requests past their deadline; on-hold requests are excluded. */
  delayed: number;
}> {
  return request("/api/hrms/recruitment/summary");
}

export function getUnlinkedRequests(): Promise<{
  completedWithoutEmployee: {
    id: number;
    rrfNo: string;
    position: string;
    departmentName: string | null;
    requestedDate: string | null;
  }[];
}> {
  return request("/api/hrms/recruitment/unlinked");
}

// ─── Satisfaction surveys ──────────────────────────────────────────────

export type SurveyStatus = "draft" | "open" | "closed";

/** Server refuses to report a department breakdown below this many responses. */
export const MIN_REPORTABLE_RESPONSES = 4;

export interface SurveyRound {
  enpsResponses?: number | null;
  esiResponses?: number | null;
  uniqueRespondents?: number | null;
  eligibleWorkforce?: number | null;
  responseRateReason?: string;
  respondentBasis?: string;

  esiPercentage?: number | null;
  id: number;
  name: string;
  periodLabel: string;
  startDate: string | null;
  endDate: string | null;
  status: SurveyStatus;
  notes: string | null;
  recordedNps: number | null;
  recordedEsi: string | null;
  recordedRespondents: number | null;
  responses: number;
  promoters: number;
  passives: number;
  detractors: number;
  nps: number | null;
  esi: number | null;
  /** "computed" from real responses, or "recorded" historical aggregate. */
  source: "computed" | "recorded";
  responseRate: number | null;
}

export interface DepartmentScore {
  esiPercentage?: number | null;
  department: string | null;
  responses: number | null;
  reportable: boolean;
  suppressedReason: string | null;
  nps: number | null;
  esi: number | null;
}

export function listSurveyRounds(): Promise<SurveyRound[]> {
  return request<SurveyRound[]>("/api/hrms/survey/rounds");
}

export function createSurveyRound(
  input: Partial<SurveyRound>,
): Promise<SurveyRound> {
  return request<SurveyRound>("/api/hrms/survey/rounds", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateSurveyRound(
  id: number,
  input: Partial<SurveyRound>,
): Promise<SurveyRound> {
  return request<SurveyRound>(`/api/hrms/survey/rounds/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function getRoundSections(id: number, departmentId?: number): Promise<SurveySectionScore[]> {
  const query = departmentId === undefined ? "" : `?departmentId=${departmentId}`;
  return request(`/api/hrms/survey/rounds/${id}/sections${query}`);
}

export function submitResponse(input: {
  roundId: number;
  responseId?: string;
  departmentId?: number | null;
  employeeId?: number | null;
  sectionAnswers?: SectionAnswers | null;
  npsScore?: number | null;
  esiScore?: number | null;
  comment?: string | null;
}): Promise<unknown> {
  return request("/api/hrms/survey/responses", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function getRoundByDepartment(id: number): Promise<DepartmentScore[]> {
  return request<DepartmentScore[]>(
    `/api/hrms/survey/rounds/${id}/by-department`,
  );
}

export function getOutstanding(
  id: number,
): Promise<{ id: number; emp_code: string; full_name: string; department_name: string | null }[]> {
  return request(`/api/hrms/survey/rounds/${id}/outstanding`);
}

export function getRoundComments(id: number): Promise<string[]> {
  return request<string[]>(`/api/hrms/survey/rounds/${id}/comments`);
}

// ─── Cross-module linking ──────────────────────────────────────────────

export type LinkTarget = "hse_manpower" | "manpower_users" | "manpower";

export const LINK_TARGET_LABEL: Record<LinkTarget, string> = {
  hse_manpower: "HSE Manpower Registry",
  manpower_users: "Worker Portal Account",
  manpower: "Contract Manpower",
};

export interface LinkSuggestion {
  target: LinkTarget;
  target_id: number;
  target_name: string | null;
  employee_id: number;
  emp_code: string;
  full_name: string;
  /** "nric" is an exact match; "name" is only a suggestion. */
  matched_on: "nric" | "name";
  confidence: number;
}

export interface LinkStatus {
  employees: number;
  employees_without_nric: number;
  hse_total: number;
  hse_linked: number;
  hse_without_nric: number;
  mu_total: number;
  mu_linked: number;
  mp_total: number;
  mp_linked: number;
}

export function listLinkSuggestions(): Promise<LinkSuggestion[]> {
  return request<LinkSuggestion[]>("/api/hrms/linking/suggestions");
}

export function getLinkStatus(): Promise<LinkStatus> {
  return request<LinkStatus>("/api/hrms/linking/status");
}

export function applyLink(
  target: LinkTarget,
  targetId: number,
  employeeId: number | null,
): Promise<{ ok: boolean }> {
  return request("/api/hrms/linking/apply", {
    method: "POST",
    body: JSON.stringify({ target, targetId, employeeId }),
  });
}

export interface HseCertificateComparison {
  hse_manpower_id: number;
  hse_name: string;
  employee_id: number;
  employee_name: string;
  certificate_key: string;
  course_name: string;
  training_completed: string | null;
  training_expiry: string | null;
}

export function listHseCertificateComparison(): Promise<HseCertificateComparison[]> {
  return request<HseCertificateComparison[]>("/api/hrms/linking/hse-certificates");
}

// ─── Training targets (per department, per year) ───────────────────────

export interface TrainingTarget {
  department_id: number;
  department: string;
  year: number;
  target_hours: number | null;
}

export function listTrainingTargets(year?: number): Promise<TrainingTarget[]> {
  return request<TrainingTarget[]>(
    `/api/hrms/dashboard/targets${year ? `?year=${year}` : ""}`,
  );
}

export function setTrainingTarget(
  departmentId: number,
  year: number,
  targetHours: number,
): Promise<{ ok: boolean }> {
  return request("/api/hrms/dashboard/targets", {
    method: "PUT",
    body: JSON.stringify({ departmentId, year, targetHours }),
  });
}

export interface DirectoryTrainingRecord {
  historicalDepartmentName?: string | null;
  outsideEmployment?: boolean;
  trainingPrice?: string | null;
  potentialDuplicateRecordIds?: number[];
  sessionDate: string | null; dateReview: string | null;
  id: number; employeeId: number; courseId: number | null; trainingName: string;
  completedDate: string | null; hours: string | null; status: string; sessionId: number | null;
  certificateRequired: boolean; certificateReceived: boolean; fileName: string | null;
}
export interface TrainingDirectoryEmployee {
  employmentStatus?: "Active" | "Resigned" | "Exited";
  effectiveExitDate?: string | null;
  classificationBasis?: string;
  potentialDuplicateCount?: number;
  dateReviewCount: number;
  id: number; empCode: string; fullName: string; departmentName: string | null; position: string | null;
  requiredHours: number | null; completedHours: number; progress: number | null; remainingHours: number | null;
  latestTrainingDate: string | null; trainingAttended: string[];
  certificateStatus: "Yes" | "No" | "Not Applicable"; kpiStatus: "Complete" | "Incomplete" | "Not set";
  history: DirectoryTrainingRecord[];
}
export interface DirectoryTrainingInput {
  trainingPrice?: string | null;
  employeeId: number; courseId: number | null; trainingName: string; completedDate: string; hours: number;
  certificateRequired: boolean; certificateReceived: boolean;
}
export function getTrainingDirectory(year: number, signal?: AbortSignal) {
  return request<{ year: number; canEdit: boolean; priceStorageReady?: boolean; employees: TrainingDirectoryEmployee[] }>(`/api/hrms/training/directory?year=${year}`, { signal });
}
export function saveDirectoryTraining(input: DirectoryTrainingInput, id?: number) {
  return request<{ id: number }>(`/api/hrms/training/directory/records${id ? `/${id}` : ""}`, {
    method: id ? "PATCH" : "POST", body: JSON.stringify(input),
  });
}
export function removeDirectoryTraining(id: number) {
  return request(`/api/hrms/training/directory/records/${id}`, { method: "DELETE", body: JSON.stringify({ confirm: true }) });
}
export function trainingDocumentUrl(id: number, download = false) {
  return `/api/hrms/training/directory/records/${id}/document${download ? "?download=1" : ""}`;
}
export async function uploadTrainingDocument(id: number, file: File) {
  return request(`${trainingDocumentUrl(id)}?name=${encodeURIComponent(file.name)}&type=${encodeURIComponent(file.type)}`, {
    method: "PUT", headers: { "content-type": "application/octet-stream" }, body: file,
  });
}

export type AnnualTrainingReport = ReturnType<typeof import("../../../api-server/src/lib/trainingAnalytics").annualTrainingAnalytics> & {
  trend: ({year:number} & ReturnType<typeof import("../../../api-server/src/lib/trainingAnalytics").annualTrainingAnalytics>["summary"])[];
  storageReady:boolean;canManageBudgets:boolean;departmentOptions:{id:number;name:string}[];
};
export function getAnnualTraining(year:number, filters:{departmentId?:number;employmentType?:string;gradeId?:number;employmentStatus?:"Active"|"Resigned"}, signal?:AbortSignal):Promise<AnnualTrainingReport> {
  const qs=new URLSearchParams({year:String(year)});
  for(const [key,value] of Object.entries(filters))if(value!==undefined)qs.set(key,String(value));
  return request(`/api/hrms/dashboard/training?${qs}`,{signal});
}
export function saveAnnualTrainingBudget(departmentId:number,year:number,amount:string) {
  return request('/api/hrms/dashboard/training/budgets',{method:'PUT',body:JSON.stringify({departmentId,year,amount})});
}
export function saveTrainingCostAllocation(sessionId:number,departmentId:number,amount:string) {
  return request(`/api/hrms/dashboard/training/sessions/${sessionId}/allocations`,{method:'PUT',body:JSON.stringify({departmentId,amount})});
}

export interface SurveyImportPreview {
  esiPercentage?: number | null;
  token: string; roundId: number; expiresAt: string; total: number; valid: number;
  duplicates: number; invalid: number; nps: number | null; esi: number | null;
  issues: { row: number; status: "invalid" | "duplicate"; message: string }[];
  sections: SurveySectionScore[];
}
export function previewSurveyImport(roundId: number, rows: unknown[]) {
  return request<SurveyImportPreview>("/api/hrms/survey/import/preview", { method: "POST", body: JSON.stringify({ roundId, rows }) });
}
export function confirmSurveyImport(token: string) {
  return request<{ imported: number; duplicates: number; invalid: number }>("/api/hrms/survey/import/confirm", { method: "POST", body: JSON.stringify({ token }) });
}

export function cancelSurveyImportPreview(token: string) {
  return request<{ cancelled: boolean }>(`/api/hrms/survey/import/preview/${encodeURIComponent(token)}`, { method: "DELETE" });
}

// Survey improvement actions are independent of confidential survey responses.
export const SURVEY_ACTION_STATUSES = {
  not_started: "Not Started",
  in_progress: "In Progress",
  completed: "Completed",
  on_hold: "On Hold",
} as const;
export type SurveyActionStatus = keyof typeof SURVEY_ACTION_STATUSES;
export interface SurveyActionInput {
  issue: string;
  action: string;
  owner: string;
  targetDate: string | null;
  status: SurveyActionStatus;
}
export interface SurveyAction extends SurveyActionInput {
  id: number;
  roundId: number;
  createdAt: string;
  updatedAt: string;
}
export function listSurveyActions(roundId: number, signal?: AbortSignal) {
  return request<{ storageReady: boolean; canManage: boolean; actions: SurveyAction[] }>(`/api/hrms/survey/rounds/${roundId}/actions`, {signal});
}
export function saveSurveyAction(roundId: number, input: SurveyActionInput, id?: number) {
  return request<SurveyAction>(`/api/hrms/survey/rounds/${roundId}/actions${id === undefined ? "" : `/${id}`}`, {method: id === undefined ? "POST" : "PUT", body: JSON.stringify(input)});
}
export function deleteSurveyAction(roundId: number, id: number) {
  return request<void>(`/api/hrms/survey/rounds/${roundId}/actions/${id}`, {method: "DELETE"});
}
