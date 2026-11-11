import { recruitmentAdminHeaders } from "./recruitment-admin-mode";
import { refreshOrgChart } from "./org-chart-api";
export const recruitmentBase =
  `${import.meta.env.BASE_URL}api/hrms/recruitment`.replace(/\/+/g, "/");
export async function recruitmentApi(
  path: string,
  body?: unknown,
  method?: string,
): Promise<any> {
  const res = await fetch(recruitmentBase + path, {
    credentials: "include",
    method: method ?? (body === undefined ? "GET" : "POST"),
    headers: {
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(path.startsWith("/rrf-workflow") ? recruitmentAdminHeaders() : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const result = await res.json();
  if (!res.ok) throw new Error(result.error ?? "Recruitment request failed");
  refreshOrgChart("/api/hrms/recruitment" + path, { method: method ?? (body === undefined ? "GET" : "POST") });
  return result;
}
export async function uploadRecruitmentFile(
  id: number,
  kind: string,
  file: File,
  taskId?: number,
) {
  const res = await fetch(
    `${recruitmentBase}/applications/${id}/documents?kind=${encodeURIComponent(kind)}${taskId ? `&taskId=${taskId}` : ""}`,
    {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": file.type || "application/octet-stream",
        "X-File-Name": encodeURIComponent(file.name),
      },
      body: file,
    },
  );
  const result = await res.json();
  if (!res.ok) throw new Error(result.error);
  return result;
}
