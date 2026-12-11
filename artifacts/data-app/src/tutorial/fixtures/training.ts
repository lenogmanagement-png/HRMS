/**
 * Training & Competency: sessions as an in-memory list, and attendance that
 * updates both the session's head count and the competency matrix, as the
 * real server does.
 */
import { Collection, created, notFound, ok, todayIso, type Json, type Routes } from "../sandbox-kit";
import type { CapturedAnswers } from "./captured";

type Row = Json & { id: number };
interface Cell {
  courseId: number;
  status: string | null;
  completedDate: string | null;
  expiryDate: string | null;
  required: boolean;
  gap: boolean;
}

export function registerTraining(routes: Routes, cap: CapturedAnswers): void {
  const courses = cap.body<Row[]>("/api/hrms/courses");
  const matrix = cap.body<{ courses: Row[]; rows: (Json & { employeeId: number; cells: Cell[] })[] }>("/api/hrms/training/matrix");
  const sessions = new Collection<Row>(cap.body<Row[]>("/api/hrms/training/sessions"), {
    defaults: () => ({ attendeeCount: 0, notes: null, departmentScope: null }),
    derive: (row) => {
      const course = courses.find((c) => c.id === Number(row.courseId));
      return {
        courseId: row.courseId == null ? null : Number(row.courseId),
        courseName: course?.name ?? null,
        courseCategory: course?.category ?? null,
      };
    },
  });
  const attendees = new Map<number, Set<number>>();

  routes.get("/api/hrms/training/sessions", (req) =>
    sessions.rows.filter((s) => !req.query.get("status") || s.status === req.query.get("status")),
  );
  routes.add("POST", "/api/hrms/training/sessions", (req) => created(sessions.create(req.body ?? {})));
  routes.add("PATCH", "/api/hrms/training/sessions/:id", (req, m) => {
    const row = sessions.find(m[1]);
    return row ? ok(sessions.update(row, req.body ?? {})) : notFound("Session");
  });
  routes.add("POST", "/api/hrms/training/sessions/:id/attendance", (req, m) => {
    const session = sessions.find(m[1]);
    if (!session) return notFound("Session");
    const ids = ((req.body?.employeeIds as unknown[]) ?? []).map(Number);
    const seen = attendees.get(session.id) ?? new Set<number>();
    const already = ids.filter((id) => seen.has(id));
    const fresh = ids.filter((id) => !seen.has(id));
    fresh.forEach((id) => seen.add(id));
    attendees.set(session.id, seen);
    session.attendeeCount = Number(session.attendeeCount ?? 0) + fresh.length;
    const done = session.status === "completed";
    for (const id of fresh) {
      const cell = matrix.rows.find((r) => r.employeeId === id)?.cells.find((c) => c.courseId === session.courseId);
      if (cell) {
        cell.status = done ? "completed" : "planned";
        cell.completedDate = done ? String(session.sessionDate ?? todayIso()) : null;
        cell.gap = false;
      }
    }
    return ok({ added: fresh.length, alreadyRecordedEmployeeIds: already });
  });
  routes.get("/api/hrms/training/matrix", () => matrix);
}
