export interface DirectoryRecord {
  id: number;
  sessionId: number | null;
  status: string;
  completedDate: string | null;
  sessionStatus: string | null;
  hours: string | null;
  certificateRequired: boolean;
  certificateReceived: boolean;
  trainingName: string;
}
export function summarizeTraining(
  history: DirectoryRecord[],
  year: number,
  target: number | null,
  today = new Date().toISOString().slice(0, 10),
) {
  const attended = history.filter(
    (r) =>
      r.status === "completed" &&
      r.completedDate &&
      r.completedDate <= today &&
      r.completedDate.startsWith(`${year}-`) &&
      (!r.sessionId || r.sessionStatus === "completed"),
  );
  // Historical duplicate attendance rows remain intact, but contribute hours once.
  const sessions = new Map<number, number>();
  const unique = attended.filter((r) => {
    if (!r.sessionId) return true;
    if (sessions.has(r.sessionId)) return false;
    sessions.set(r.sessionId, r.id);
    return true;
  });
  const completedHours =
    Math.round(unique.reduce((sum, r) => sum + Number(r.hours ?? 0), 0) * 100) /
    100;
  const required = attended.filter((r) => r.certificateRequired);
  return {
    completedHours,
    latestTrainingDate:
      unique
        .map((r) => r.completedDate!)
        .sort()
        .at(-1) ?? null,
    trainingAttended: [...new Set(unique.map((r) => r.trainingName))],
    certificateStatus:
      required.length === 0
        ? "Not Applicable"
        : required.every((r) => r.certificateReceived)
          ? "Yes"
          : "No",
    remainingHours:
      target === null
        ? null
        : Math.max(0, Math.round((target - completedHours) * 100) / 100),
    progress:
      target === null
        ? null
        : target === 0
          ? 100
          : Math.min(100, Math.round((completedHours / target) * 100)),
    kpiStatus:
      target === null
        ? "Not set"
        : completedHours >= target
          ? "Complete"
          : "Incomplete",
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
