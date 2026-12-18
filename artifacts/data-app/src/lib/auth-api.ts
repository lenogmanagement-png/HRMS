import { z } from "zod/v4";

export type CompanyType = "lenog" | "other";
export type Department =
  | "Operation"
  | "Finance"
  | "Project"
  | "Sales"
  | "Technical"
  | "Human Resource";
// Mirrors USER_ROLES in the API. "hr_super_admin" is not a scoped-down super
// admin: it confers HRMS with edit access, salary-band visibility, import and
// permanent delete, and nothing beyond that — not the Users page.
export type UserRole = "super_admin" | "hr_super_admin" | "user";

export type UserStatus = "pending" | "approved" | "rejected";
// Mirrors MODULE_KEYS in the API.
export type ModuleKey = "hrms" | "hr-administration";

export interface SubDepartment {
  id: number;
  department: string;
  name: string;
  createdAt: string;
}

export interface PublicUser {
  isManagement?: boolean;
  isPayrollHr?: boolean;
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
  // null = not created by an admin: the account arrived with the ODOS import
  // or was made at the person's first Lenog sign-in.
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

/**
 * Ends the session here. `redirectTo` is Lenog's sign-out page when Lenog
 * supports signing out from a connected system, so the Lenog session ends
 * too; null when it doesn't.
 */
export function logoutUser() {
  return request<{ ok: true; redirectTo: string | null }>("/api/auth/logout", {
    method: "POST",
  });
}

export function fetchCurrentUser() {
  return request<{ user: PublicUser }>("/api/auth/me");
}

// ─── Lenog single sign-on (public) ─────────────────────────────────────
// `enabled` is false until the server has the SSO_* secrets; `portalUrl` is
// where the Home button goes and may be set on its own.
export interface SsoConfig {
  enabled: boolean;
  portalUrl: string | null;
  previewCallbackMismatch?: boolean;
}

export function fetchSsoConfig() {
  return request<SsoConfig>("/api/auth/sso/config");
}

/** A full-page navigation target, not a fetch — the portal round trip is redirects. */
export function ssoStartUrl(returnTo = "/") {
  return `/api/auth/sso/start?returnTo=${encodeURIComponent(returnTo)}`;
}

// ─── Dev-preview login (public) ─────────────────────────────────────────
// A code-based way in that the server only serves outside production, for
// working in the Replit workspace where Lenog sign-in isn't configured.
// `enabled` false means the server isn't offering it, so the page says so
// rather than pretending there's a way in.
export interface DevLoginConfig {
  enabled: boolean;
  /** The dev super admin account a code-only sign-in lands on. */
  defaultEmail: string | null;
}

export function fetchDevLoginConfig() {
  return request<DevLoginConfig>("/api/auth/dev/config");
}

/** `email` signs in as that existing approved account instead of the dev one. */
export function devLogin(code: string, email?: string) {
  return request<{ user: PublicUser }>("/api/auth/dev/login", {
    method: "POST",
    body: JSON.stringify({ code, ...(email ? { email } : {}) }),
  });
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

// Deletes the user entirely, Lenog link included. If Lenog still grants them
// this system, their next sign-in starts a fresh account; to keep someone
// out, reject them instead.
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

export type UserProfileUpdate = Partial<
  Pick<PublicUser, "firstName" | "lastName" | "position" | "department">
>;

export function adminUpdateUserProfile(id: number, profile: UserProfileUpdate) {
  return request<PublicUser>(`/api/admin/users/${id}/profile`, {
    method: "PATCH",
    body: JSON.stringify(profile),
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

// ─── Lenog data connection (super admin) ───────────────────────────────
// Runs the HRMS → Lenog check on the server; the token never reaches here.
export type LenogConnectionCheck =
  | {
      ok: true;
      status: {
        issuer: string;
        system: { id: string; name: string };
        time: string;
      };
    }
  | {
      ok: false;
      stage: "config" | "token" | "status" | "network";
      httpStatus?: number;
      error: string;
      message: string;
    };

export function adminTestLenogConnection() {
  return request<LenogConnectionCheck>("/api/admin/lenog-integration/test", {
    method: "POST",
  });
}

export function adminGetSignature(id: number) {
  return request<{ image: string | null }>(`/api/admin/users/${id}/signature`);
}
export function adminSetSignature(id: number, image: string | null) {
  return request<{ image: string | null }>(`/api/admin/users/${id}/signature`, {
    method: "PATCH",
    body: JSON.stringify({ image }),
  });
}
export function adminSetPayrollSigning(
  id: number,
  isManagement: boolean,
  isPayrollHr: boolean,
) {
  return request<PublicUser>(`/api/admin/users/${id}/payroll-signing`, {
    method: "PATCH",
    body: JSON.stringify({ isManagement, isPayrollHr }),
  });
}

export const FTE_PAYROLL_DEPARTMENTS = [
  { key: "operation", name: "Operation Department" },
  { key: "hr", name: "Human Resource Department" },
  { key: "finance", name: "Finance Department" },
  { key: "project", name: "Project Department" },
  { key: "smt", name: "Sales, Marketing & Tendering Department" },
] as const;
const ftePermissionsSchema = z.object({
  mode: z.enum(["none", "view", "edit"]),
  initiator: z.boolean(),
  ceo: z.boolean(),
  reviewerDepartments: z.array(z.string()),
  revision: z.number().int().nonnegative(),
});
export type FtePermissions = z.infer<typeof ftePermissionsSchema>;
export type FteMode = FtePermissions["mode"];
const fteSeatsSchema = z.object({
  departments: z.array(
    z.object({
      key: z.string(),
      name: z.string(),
      reviewer: z.object({ id: z.number(), name: z.string() }).nullable(),
    }),
  ),
  ceos: z.array(z.object({ id: z.number(), name: z.string() })),
});
export type FteSeats = z.infer<typeof fteSeatsSchema>;
export type FteWorkflow = FteSeats & {
  initiator: boolean;
  ceo: boolean;
  reviewerDepartments: string[];
};
export function fetchFteAccess() {
  return request<{ mode: FteMode; workflow?: FteWorkflow }>(
    "/api/auth/fte-ics-access",
  );
}
export function openFteModule() {
  return request<{ mode: "view" | "edit"; workflow: FteWorkflow }>(
    "/api/fte-ics/session",
  );
}
export async function adminFtePermissions(id: number) {
  const response = await request<unknown>(`/api/admin/users/${id}/fte-ics`);
  const result = z
    .object({
      userId: z.literal(id),
      permissions: ftePermissionsSchema,
      legacyDepartments: z.array(z.string()),
    })
    .and(fteSeatsSchema)
    .safeParse(response);
  if (!result.success) throw new Error("Invalid FTE & ICS permissions response.");
  return result.data;
}

export async function saveFtePermissions(id: number, permissions: FtePermissions) {
  const response = await request<unknown>(`/api/admin/users/${id}/fte-ics`, {
    method: "PUT",
    body: JSON.stringify(permissions),
  });
  const result = z.object({
    userId: z.literal(id),
    permissions: ftePermissionsSchema,
  }).safeParse(response);
  const expected = { ...permissions, revision: permissions.revision + 1 };
  const order = (v: unknown) => (Array.isArray(v) ? [...v].sort() : v);
  if (!result.success || (Object.keys(expected) as (keyof FtePermissions)[]).some(
    key => JSON.stringify(order(result.data.permissions[key])) !== JSON.stringify(order(expected[key])),
  )) {
    throw new Error("The server did not confirm the saved permissions. Reopen this profile.");
  }
  return result.data;
}

export function adminCreateUser(
  profile: Pick<PublicUser, "firstName" | "lastName" | "email">,
) {
  return request<PublicUser>("/api/admin/users", {
    method: "POST",
    body: JSON.stringify(profile),
  });
}
