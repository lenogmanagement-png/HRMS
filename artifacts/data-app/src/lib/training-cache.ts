import type { QueryClient } from "@tanstack/react-query";

const attendanceKeys = [
  "hrms-training-directory",
  "hrms-matrix",
  "hrms-sessions",
  "hrms-expiring",
  "hrms-training-summary",
  "hrms-dashboard",
  "hrms-training-analytics",
];

/** Only training-related queries are affected; inactive queries refresh when next opened. */
export function trainingInvalidations(
  path: string,
  init?: RequestInit,
): readonly (readonly unknown[])[] {
  path = path.split("?")[0];
  const method = (init?.method ?? "GET").toUpperCase();
  if (["GET", "HEAD"].includes(method)) return [];
  if (path.startsWith("/api/hrms/dashboard/training/")) return [["hrms-training-analytics"]];
  if (path === "/api/hrms/dashboard/targets") {
    let year: number | undefined;
    try {
      year = JSON.parse(String(init?.body)).year;
    } catch {
      /* Invalidate all years if unavailable. */
    }
    const suffix = Number.isInteger(year) ? [year] : [];
    return [
      ["hrms-targets", ...suffix],
      ["hrms-training-directory", ...suffix],
      ["hrms-dashboard"],
      ["hrms-training-analytics"],
    ];
  }
  if (/^\/api\/hrms\/training\/directory\/records\/\d+\/document$/.test(path))
    return [["hrms-training-directory"]];
  if (/^\/api\/hrms\/courses(?:\/\d+)?$/.test(path))
    return [...attendanceKeys, "hrms-courses"].map((key) => [key]);
  if (path === "/api/hrms/training/sessions" && method === "POST")
    return [["hrms-sessions"], ["hrms-training-summary"], ["hrms-dashboard"], ["hrms-training-analytics"]];
  if (
    /^\/api\/hrms\/training\/(?:sessions\/\d+(?:\/attendance)?|(?:directory\/)?records(?:\/\d+)?)$/.test(
      path,
    )
  )
    return attendanceKeys.map((key) => [key]);
  return [];
}

export function refreshTrainingCache(
  client: QueryClient,
  path: string,
  init?: RequestInit,
) {
  return Promise.all(
    trainingInvalidations(path, init).map((queryKey) =>
      client.invalidateQueries({ queryKey }),
    ),
  );
}

export function isTrainingRead(path: string) {
  return /^\/api\/hrms\/(?:training(?:\/|$)|courses(?:[/?]|$)|dashboard\/(?:targets|training)(?:[/?]|$))/.test(
    path,
  );
}
