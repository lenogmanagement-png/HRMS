import { malaysiaToday } from "@workspace/db/calendar";
export interface DirectoryRecord {
  id: number;
  sessionId: number | null;
  status: string;
  completedDate: string | null;
  sessionStatus: string | null;
  sessionDate: string | null;
  hours: string | null;
  certificateRequired: boolean;
  certificateReceived: boolean;
  trainingName: string;
}

function isTrainingDate(value: string | null): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

/** Read-time HR review flags; never change stored dates or attendance. */
export function trainingDateReview(record: DirectoryRecord): string | null {
  if (record.sessionId === null) return null;
  if (!isTrainingDate(record.sessionDate))
    return "HR review: official session date is missing or invalid. Excluded from annual totals until verified.";
  if (
    (record.completedDate !== null || record.status === "completed") &&
    record.completedDate !== record.sessionDate
  )
    return "HR review: attendance date differs from the official session date. Annual totals use the official session date.";
  return null;
}

function reportingDate(record: DirectoryRecord) {
  // Individual/external training has no official session; retain its recorded date.
  return record.sessionId === null ? record.completedDate : record.sessionDate;
}
export function selectTrainingAttendance(
  history: DirectoryRecord[],
  year: number,
  today = malaysiaToday(),
) {
  const attended = history.filter(
    (r) =>
      r.status === "completed" &&
      (!r.sessionId || r.sessionStatus === "completed"),
  );
  // Select attendance across ALL years before applying the reporting year.
  // The route orders completedDate DESC, id DESC: preserve Step 1's first
  // completed row per session, including its hours and certificate flags.
  // Distinct sessions (including repeat courses) and unlinked individual rows
  // remain independent. No stored history or documents are changed.
  const sessions = new Map<number, number>();
  const deduplicated = attended.filter((r) => {
    if (!r.sessionId) return true;
    if (sessions.has(r.sessionId)) return false;
    sessions.set(r.sessionId, r.id);
    return true;
  });
  // Linked attendance belongs exclusively to the official session's year.
  // Missing/invalid session dates are excluded; never fall back to attendance
  // dates, even if historical duplicates agree. Hours and certificates share
  // this same selection. Annual Targets are looked up for this year by the route.
  const unique = deduplicated.filter((r) => {
    const date = reportingDate(r);
    return isTrainingDate(date) && date <= today && date.startsWith(`${year}-`);
  });
  return unique;
}

export function trainingKpiProgress(
  completedHours: number,
  target: number | null,
) {
  return target === null
    ? null
    : completedHours >= target
      ? 100
      : Math.min(99.99, Math.round((completedHours / target) * 10000) / 100);
}

export function summarizeTraining(
  history: DirectoryRecord[],
  year: number,
  target: number | null,
  today = malaysiaToday(),
) {
  const unique = selectTrainingAttendance(history, year, today);
  const completedHours =
    Math.round(unique.reduce((sum, r) => sum + Number(r.hours ?? 0), 0) * 100) /
    100;
  const required = unique.filter((r) => r.certificateRequired);
  return {
    completedHours,
    dateReviewCount: history.filter((r) => trainingDateReview(r) !== null)
      .length,
    latestTrainingDate:
      unique
        .map((r) => reportingDate(r)!)
        .sort()
        .at(-1) ?? null,
    trainingAttended: [...new Set(unique.map((r) => r.trainingName))],
    certificateStatus: (required.length === 0
      ? "Not Applicable"
      : required.every((r) => r.certificateReceived)
        ? "Yes"
        : "No") as "Yes" | "No" | "Not Applicable",
    remainingHours:
      target === null
        ? null
        : Math.max(0, Math.round((target - completedHours) * 100) / 100),
    progress: trainingKpiProgress(completedHours, target),
    kpiStatus: (target === null
      ? "Not set"
      : completedHours >= target
        ? "Complete"
        : "Incomplete") as "Not set" | "Complete" | "Incomplete",
  };
}
export function validateTrainingDocument(
  bytes: unknown,
  name: unknown,
  mime: unknown,
) {
  const fail = (error: string) => ({ ok: false as const, error });
  if (
    !Buffer.isBuffer(bytes) ||
    bytes.length === 0 ||
    bytes.length > 5 * 1024 * 1024
  )
    return fail("Upload a non-empty file of at most 5 MB");
  if (
    typeof name !== "string" ||
    name.length > 200 ||
    /[\x00-\x1f/\\]/.test(name)
  )
    return fail("Invalid file name");
  const types: Record<string, { ext: RegExp; magic: number[] }> = {
    "application/pdf": {
      ext: /\.pdf$/i,
      magic: [0x25, 0x50, 0x44, 0x46, 0x2d],
    },
    "image/jpeg": { ext: /\.jpe?g$/i, magic: [0xff, 0xd8, 0xff] },
    "image/png": {
      ext: /\.png$/i,
      magic: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    },
  };
  const type = typeof mime === "string" ? types[mime] : null;
  if (
    !type ||
    !type.ext.test(name) ||
    !type.magic.every((b, i) => bytes[i] === b)
  )
    return fail("Only matching PDF, JPEG and PNG files are supported");
  return {
    ok: true as const,
    document: {
      fileName: name,
      mimeType: mime as string,
      size: bytes.length,
      data: bytes.toString("base64"),
    },
  };
}
