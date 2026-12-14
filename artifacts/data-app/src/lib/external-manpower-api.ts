import { documentSubmissionDataSchema } from "@workspace/db/external-manpower";
import type {
  OdosImportResult,
  ManpowerEvent,
  TerminationReason,
  ExternalManpower,
  ExternalManpowerData,
  ExternalManpowerInput,
  ProjectLocation,
  ProjectLocationInput,
} from "@workspace/db/external-manpower";
export type {
  ManpowerEvent,
  TerminationReason,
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
    throw new ApiError(
      result?.error || `Request failed (${response.status}).`,
      response.status,
      typeof result?.code === "string" ? result.code : null,
      typeof result?.matchId === "number" ? result.matchId : null,
    );
  return result as T;
}

/** A refused request, with the server's reason code when it sent one. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null,
    readonly matchId: number | null,
  ) {
    super(message);
  }
}
export const fetchExternalManpower = () => request<ExternalManpowerData>("");
export const saveExternalManpower = (
  input: ExternalManpowerInput,
  existing?: ExternalManpower,
  allowDuplicateIc = false,
) =>
  existing
    ? request<ExternalManpower>(`/manpower/${existing.id}`, "PUT", {
        input,
        version: existing.version,
      })
    : request<ExternalManpower>(
        `/manpower${allowDuplicateIc ? "?allowDuplicateIc=1" : ""}`,
        "POST",
        input,
      );
/** Super admins only, for a record created by mistake. */
export const deleteExternalManpower = (p: ExternalManpower, reason: string) =>
  request<void>(`/manpower/${p.id}`, "DELETE", { version: p.version, reason });

export interface TerminationInput {
  lastWorkingDay: string;
  reason: TerminationReason;
  note: string;
}
/** Terminate one or many people with the same date and reason. */
export const terminateManpower = (
  people: Pick<ExternalManpower, "id" | "version">[],
  input: TerminationInput,
) =>
  request<{ manpower: ExternalManpower[] }>("/manpower/terminate", "POST", {
    people: people.map((p) => ({ id: p.id, version: p.version })),
    ...input,
  });
export const editTermination = (p: ExternalManpower, input: TerminationInput) =>
  request<ExternalManpower>(`/manpower/${p.id}/termination`, "PUT", {
    version: p.version,
    ...input,
  });
export const undoTermination = (p: ExternalManpower, reason: string) =>
  request<ExternalManpower>(`/manpower/${p.id}/termination/undo`, "POST", {
    version: p.version,
    reason,
  });
export const rehireManpower = (
  p: ExternalManpower,
  input: { startDate: string; contractEndDate: string | null; note: string },
) =>
  request<ExternalManpower>(`/manpower/${p.id}/rehire`, "POST", {
    version: p.version,
    ...input,
  });
export const fetchManpowerHistory = (id: number) =>
  request<ManpowerEvent[]>(`/manpower/${id}/history`);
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
