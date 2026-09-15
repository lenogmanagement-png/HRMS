/**
 * The company register — the group's legal entities.
 *
 * Its own client rather than a corner of `hrms-api.ts`, because the register
 * is not an HRMS thing: it is managed under System, and a recruitment request
 * is simply the first record to point at it. Contracts, offer letters and
 * payroll all name a company too, and each of those should import from here
 * rather than growing a second copy of the list.
 *
 * Hand-written fetch client, same shape as the other `*-api.ts` modules — see
 * the note at the top of `hrms-api.ts` for why nothing here is codegen'd.
 */

export interface Company {
  id: number;
  /** The registered legal name. Unique. */
  name: string;
  /** Short form for tables and badges; readers fall back to `name`. */
  code: string | null;
  registrationNo: string | null;
  /** 1 while in use, 0 once retired. Retired entities stay on old records. */
  active: number;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export type CompanyInput = Partial<
  Omit<Company, "id" | "createdAt" | "updatedAt">
>;

class CompaniesApiError extends Error {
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
    throw new CompaniesApiError(
      res.status,
      body?.error || `Request failed (${res.status})`,
    );
  }
  return body as T;
}

/**
 * Active companies by default — that is what a picker should offer, since a
 * retired entity must not be attachable to a new record. The register screen
 * passes `true` because it has to show retired rows in order to bring one back.
 */
export function listCompanies(includeInactive = false) {
  return request<Company[]>(
    `/api/companies${includeInactive ? "?includeInactive=true" : ""}`,
  );
}

export function createCompany(input: CompanyInput) {
  return request<Company>("/api/companies", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateCompany(id: number, input: CompanyInput) {
  return request<Company>(`/api/companies/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

/**
 * Only succeeds while nothing references the company; the server answers 409
 * naming what is in the way, and the caller should surface that message rather
 * than a generic failure. Retiring (`active: 0`) is the path for one that has
 * been used.
 */
export function deleteCompany(id: number) {
  return request<{ ok: boolean }>(`/api/companies/${id}`, { method: "DELETE" });
}

/** What to show for a company: the short code where there is one, else the name. */
export function companyLabel(company: Company | null | undefined): string | null {
  if (!company) return null;
  return company.code || company.name;
}
