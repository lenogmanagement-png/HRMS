import { queryClient } from "./query-client";
import type {
  OrgChart,
  OrgAdminData,
  OrgChangeSet,
  OrgOperation,
  OrgMatchOptions,
  OrgMatchReport,
} from "@workspace/db/org-chart";
export type {
  OrgChart,
  OrgNode,
  OrgPosition,
  OrgEmployee,
  OrgOperation,
  OrgAdminData,
  OrgMatchOptions,
  OrgMatchReport,
  OrgTitleMapping,
} from "@workspace/db/org-chart";
const base = "/api/hrms/organisation-chart";
async function request<T>(
  path: string,
  init?: RequestInit,
  invalidate = true,
): Promise<T> {
  const res = await fetch(base + path, {
    credentials: "include",
    cache: "no-store",
    headers: { "content-type": "application/json" },
    ...init,
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error || "Organisation request failed");
  if (invalidate && init?.method && init.method !== "GET")
    await queryClient.invalidateQueries({
      queryKey: ["hrms-organisation-chart"],
    });
  return body;
}
export const fetchOrgChart = () => request<OrgChart>("");
export const fetchOrgReferencePreview = () =>
  request<OrgChart>("/reference-preview");
export const fetchOrgAdmin = () => request<OrgAdminData>("/admin");
export const fetchOrgMatchingPreview = (options: OrgMatchOptions = {}) =>
  request<OrgMatchReport>(
    "/admin/matching/preview",
    { method: "POST", body: JSON.stringify({ options }) },
    false,
  );
export const createOrgMatchingDraft = (
  options: OrgMatchOptions,
  fingerprint: string,
  employeeIds?: number[],
) =>
  request<OrgChangeSet>("/admin/matching/draft", {
    method: "POST",
    body: JSON.stringify({
      options,
      fingerprint,
      confirmed: true,
      employeeIds,
    }),
  });
export type OrgReference = {
  source: string;
  warning: string;
  departments: string[];
  nodes: {
    key: string;
    parentKey: string | null;
    department: string | null;
    title: string;
    referenceOccupant: string;
  }[];
};
export const fetchOrgReference = () =>
  request<OrgReference>("/admin/reference");
export const fetchOrgAudit = () =>
  request<
    {
      id: number;
      actorId: number;
      action: string;
      changeSetId: string;
      before: unknown;
      after: unknown;
      createdAt: string;
    }[]
  >("/admin/audit");
export const proposeOrgChange = (
  title: string,
  baseVersion: number,
  operations: OrgOperation[],
) =>
  request<OrgChangeSet>("/admin/changes", {
    method: "POST",
    body: JSON.stringify({ title, baseVersion, operations }),
  });
export const reviewOrgChange = (id: string, action: "approve" | "reject") =>
  request<{ ok: true }>(`/admin/changes/${id}/${action}`, {
    method: "POST",
    body: "{}",
  });

/** Successful source writes invalidate only the chart, including inactive queries.
 * No polling, employee copies, or external sync. GETs and failures do nothing. */
export function refreshOrgChart(path: string, init?: RequestInit) {
  const method = (init?.method ?? "GET").toUpperCase();
  if (
    !["GET", "HEAD", "OPTIONS"].includes(method) &&
    /^\/api\/hrms\/(employees|departments|sub-departments|recruitment)(\/|\?|$)/.test(
      path,
    )
  )
    void queryClient.invalidateQueries({
      queryKey: ["hrms-organisation-chart"],
    });
}

/** Uses exact reference parent keys and excludes PDF occupant hints. */
export function referenceStructurePreview(reference: OrgReference): OrgChart {
  const departments = reference.departments.map((name, i) => ({
    id: -(i + 1),
    name,
  }));
  return {
    ready: true,
    version: 0,
    canAdmin: false,
    generatedAt: new Date().toISOString(),
    departments,
    positions: reference.nodes.map((node, displayOrder) => ({
      id: `reference:${node.key}`,
      parentId: node.parentKey ? `reference:${node.parentKey}` : null,
      title: node.title,
      departmentId:
        departments.find((d) => d.name === node.department)?.id ?? null,
      departmentName: node.department,
      subDepartmentId: null,
      subDepartmentName: null,
      displayOrder,
      status: "active",
      capacity: 1,
      occupants: [],
      vacant: true,
      openPlaces: 1,
    })),
  };
}
