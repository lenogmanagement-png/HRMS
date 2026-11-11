import { documentSubmissionDataSchema } from "@workspace/db/external-manpower";
import type {
  OdosImportResult,
  ExternalManpower,
  ExternalManpowerData,
  ExternalManpowerInput,
  ProjectLocation,
  ProjectLocationInput,
} from "@workspace/db/external-manpower";
export type {
  ExternalManpower,
  ExternalManpowerData,
  ExternalManpowerInput,
  ProjectLocation,
  ProjectLocationInput,
} from "@workspace/db/external-manpower";
const base = "/api/hr-administration/external";
export const externalManpowerQueryKey = ["external-manpower"] as const;
async function request<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const response = await fetch(base + path, {
    method,
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (response.status === 204) return undefined as T;
  const result = await response.json().catch(() => null);
  if (!response.ok)
    throw new Error(result?.error || `Request failed (${response.status}).`);
  return result as T;
}
export const fetchExternalManpower = () => request<ExternalManpowerData>("");
export const saveExternalManpower = (
  input: ExternalManpowerInput,
  existing?: ExternalManpower,
) =>
  existing
    ? request<ExternalManpower>(`/manpower/${existing.id}`, "PUT", {
        input,
        version: existing.version,
      })
    : request<ExternalManpower>("/manpower", "POST", input);
export const deleteExternalManpower = (p: ExternalManpower) =>
  request<void>(`/manpower/${p.id}?version=${p.version}`, "DELETE");
export const saveProjectLocation = (
  input: ProjectLocationInput,
  existing?: ProjectLocation,
) =>
  existing
    ? request<ProjectLocation>(`/locations/${existing.id}`, "PUT", {
        input,
        version: existing.version,
      })
    : request<ProjectLocation>("/locations", "POST", input);
export const deleteProjectLocation = (l: ProjectLocation) =>
  request<void>(`/locations/${l.id}?version=${l.version}`, "DELETE");

export interface OdosSyncStatus {
  configured: boolean;
  configError: string | null;
  pending: number;
  failing: number;
  lastDeliveredAt: string | null;
  lastError: string | null;
  nextRetryAt: string | null;
}
// Under the manpower key, so invalidating after a save refreshes it too.
export const odosSyncQueryKey = [...externalManpowerQueryKey, "odos-sync"];
export const fetchOdosSyncStatus = () => request<OdosSyncStatus>("/odos-sync");
/** A refusal that lists what to fix, e.g. the bad records in an import. */
export class ProblemsError extends Error {
  constructor(
    message: string,
    readonly problems: string[],
  ) {
    super(message);
  }
}
async function adminPost<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api/admin/odos-sync${path}`, {
    method: "POST",
    credentials: "include",
    ...(body === undefined
      ? {}
      : {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok)
    throw new ProblemsError(
      result?.error || `Request failed (${response.status}).`,
      Array.isArray(result?.problems) ? result.problems : [],
    );
  return result as T;
}
export const testOdosSync = () =>
  adminPost<{ ok: boolean; message: string }>("/test");
export const resendAllToOdos = () => adminPost<{ queued: number }>("/resend");
export const importOdosFile = (
  defaults: Pick<ExternalManpowerInput, "contractTerm" | "level">,
  records: unknown[],
) => adminPost<OdosImportResult>("/import", { defaults, records });

export const documentSubmissionQueryKey = [
  ...externalManpowerQueryKey,
  "document-submissions",
  "odos-contracts-v1",
] as const;
export const fetchDocumentSubmissions = async (from: string, to: string) => {
  const data = await request<unknown>(
    `/document-submissions?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
  );
  const parsed = documentSubmissionDataSchema.safeParse(data);
  if (!parsed.success) {
    throw new Error(
      "Contract details are being updated. Try again in a moment.",
    );
  }
  return parsed.data;
};
export const saveDocumentSubmission = (
  manpowerId: number,
  month: string,
  status: import("@workspace/db/external-manpower").SubmissionStatus,
  version: number,
) =>
  request<import("@workspace/db/external-manpower").DocumentSubmission>(
    `/document-submissions/${manpowerId}/${month}`,
    "PUT",
    { status, version },
  );
