/** A session identifies attendance. Course/date alone cannot identify a delivery. */
interface AttendanceIdentity {
  id?: number;
  employeeId: number;
  sessionId?: number | null;
  courseId?: number | null;
  completedDate?: string | null;
  trainingName?: string | null;
}

export function sameTrainingDetails(
  a: AttendanceIdentity,
  b: AttendanceIdentity,
) {
  return (
    a.employeeId === b.employeeId &&
    !!a.completedDate &&
    a.completedDate === b.completedDate &&
    ((a.courseId != null && a.courseId === b.courseId) ||
      (!!a.trainingName &&
        !!b.trainingName &&
        a.trainingName.toLowerCase() === b.trainingName.toLowerCase()))
  );
}

export function duplicateAttendance(
  a: AttendanceIdentity,
  b: AttendanceIdentity,
) {
  if (a.employeeId !== b.employeeId) return false;
  if (a.sessionId != null || b.sessionId != null)
    return a.sessionId != null && a.sessionId === b.sessionId;
  // No session identity is available: retain the manual-entry safeguard.
  return sameTrainingDetails(a, b);
}

/** Advisory only. Never relink, merge, remove, or exclude matching history. */
export function potentialDuplicateIds<T extends AttendanceIdentity>(
  record: T,
  history: T[],
) {
  return history
    .filter(
      (other) =>
        other.id !== record.id &&
        record.sessionId !== other.sessionId &&
        sameTrainingDetails(record, other),
    )
    .map((other) => other.id!);
}
