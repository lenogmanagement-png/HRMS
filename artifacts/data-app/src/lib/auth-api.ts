export type CompanyType = "lenog" | "other";
export type Department =
  | "Operation"
  | "Finance"
  | "Project"
  | "Sales"
  | "Technical"
  | "Human Resource";
// Mirrors USER_ROLES in the API. The first two departmental super admins are
// not scoped-down super admins: "hr_super_admin" confers HRMS access and
// salary-band visibility, "hse_super_admin" confers HSE access and the right
// to delete UAUC reports. Nothing beyond that in either case.
//
// "dc_super_admin" (Document Control) is the one that genuinely is scoped
// down: it holds Contract Management and every super-admin action inside it,
// and nothing outside it. Gate contract-side UI on `isContractSuperAdmin`
// below rather than on `role === "super_admin"`, or the role will be able to
// call an endpoint the interface never offers it.
export type UserRole =
  | "super_admin"
  | "hr_super_admin"
  | "hse_super_admin"
  | "dc_super_admin"
  | "user";

/**
 * Mirror of `canAdministerContracts` on the server — may this user perform the
 * super-admin-only actions inside Contract Management (approve an MCS or a
 * claim, Discard All, delete an archived revision or a transmittal, remove
 * someone else's signature, override the editing lock)?
 *
 * The server is the boundary; this only decides what gets drawn. Anything
 * outside Contract Management keeps checking `role === "super_admin"`.
 */
export function isContractSuperAdmin(
  user?: { role?: string } | null,
): boolean {
  return user?.role === "super_admin" || user?.role === "dc_super_admin";
}
export type UserStatus = "pending" | "approved" | "rejected";
export type ModuleKey =
  | "contract_management"
  | "hse"
  | "system"
  | "hr_administration"
  | "hrms"
  | "oebt"
  | "facility_management";

export interface SubDepartment {
  id: number;
  department: string;
  name: string;
  createdAt: string;
}

export interface PublicUser {
  id: number;
  firstName: string;
  lastName: string;
  companyType: CompanyType;
  department: Department | null;
  subDepartment: string | null;
  companyName: string | null;
  position: string | null;
  email: string;
  alternativeEmail: string | null;
  phone: string;
  reportingManagerId: number | null;
  role: UserRole;
  status: UserStatus;
  // null = not yet managed by a super admin, treated as full access to every module.
  moduleAccess: ModuleKey[] | null;
  /** Granted modules the user may read but not change. Null/[] means none. */
  moduleViewOnly: ModuleKey[] | null;
  approvedBy: number | null;
  approvedAt: string | null;
  createdAt: string;
  // null = the account was self-registered, which is how every account is
  // made today; the profile page renders that rather than a blank.
  createdBy: number | null;
  updatedAt: string;
  updatedBy: number | null;
}

class AuthApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: "include",
    headers: { "content-type": "application/json" },
    ...init,
  });

  const isJson = res.headers.get("content-type")?.includes("application/json");
  const body = isJson ? await res.json().catch(() => null) : null;

  if (!res.ok) {
    throw new AuthApiError(
      res.status,
      body?.error || `Request failed (${res.status})`,
    );
  }
  return body as T;
}

export function logoutUser() {
  return request<{ ok: true }>("/api/auth/logout", { method: "POST" });
}

export function fetchCurrentUser() {
  return request<{ user: PublicUser }>("/api/auth/me");
}

// ─── Company portal single sign-on (public) ────────────────────────────
// `enabled` is false until the server has the SSO_* secrets; `portalUrl` is
// where the Home button goes and may be set on its own.
export interface SsoConfig {
  enabled: boolean;
  portalUrl: string | null;
}

export function fetchSsoConfig() {
  return request<SsoConfig>("/api/auth/sso/config");
}

/** A full-page navigation target, not a fetch — the portal round trip is redirects. */
export function ssoStartUrl(returnTo = "/") {
  return `/api/auth/sso/start?returnTo=${encodeURIComponent(returnTo)}`;
}

export function adminListUsers(status?: UserStatus | "all") {
  const qs =
    status && status !== "all" ? `?status=${encodeURIComponent(status)}` : "";
  return request<PublicUser[]>(`/api/admin/users${qs}`);
}

export function adminApproveUser(id: number) {
  return request<PublicUser>(`/api/admin/users/${id}/approve`, {
    method: "PATCH",
  });
}

export function adminRejectUser(id: number) {
  return request<PublicUser>(`/api/admin/users/${id}/reject`, {
    method: "PATCH",
  });
}

// Deletes the user entirely — the only way to free up their email for a
// fresh registration attempt. Rejecting alone changes status but leaves
// the row (and its unique email) in place.
export function adminDeleteUser(id: number) {
  return request<void>(`/api/admin/users/${id}`, {
    method: "DELETE",
  });
}

export function adminSetModuleAccess(
  id: number,
  moduleAccess: ModuleKey[],
  /** Omit to leave the existing read-only marks alone. */
  moduleViewOnly?: ModuleKey[],
) {
  return request<PublicUser>(`/api/admin/users/${id}/module-access`, {
    method: "PATCH",
    body: JSON.stringify({ moduleAccess, moduleViewOnly }),
  });
}

export function adminSetRole(id: number, role: UserRole) {
  return request<PublicUser>(`/api/admin/users/${id}/role`, {
    method: "PATCH",
    body: JSON.stringify({ role }),
  });
}

export function adminSetPosition(id: number, position: string) {
  return request<PublicUser>(`/api/admin/users/${id}/position`, {
    method: "PATCH",
    body: JSON.stringify({ position }),
  });
}

export function adminListSubDepartments() {
  return request<SubDepartment[]>("/api/admin/sub-departments");
}

export function adminAddSubDepartment(department: string, name: string) {
  return request<SubDepartment>("/api/admin/sub-departments", {
    method: "POST",
    body: JSON.stringify({ department, name }),
  });
}

export function adminDeleteSubDepartment(id: number) {
  return request<void>(`/api/admin/sub-departments/${id}`, {
    method: "DELETE",
  });
}

export { AuthApiError };
