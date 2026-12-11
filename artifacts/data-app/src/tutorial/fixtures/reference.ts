/**
 * Reference Lists: companies, departments, sub-departments and grades, as
 * in-memory copies of the captured lists. Every form's drop-downs read them,
 * so a value added in a lesson shows up across the app straight away.
 */
import { Collection, created, notFound, ok, type Json, type Routes } from "../sandbox-kit";
import type { CapturedAnswers } from "./captured";

type Row = Json & { id: number };

/** list, create and update for one reference list. */
function list(routes: Routes, base: string, store: Collection<Row>, filter?: (r: Row, q: URLSearchParams) => boolean) {
  routes.get(base, (req) => store.rows.filter((r) => (filter ? filter(r, req.query) : true)));
  routes.add("POST", base, (req) => created(store.create(req.body ?? {})));
  for (const method of ["PATCH", "PUT"]) {
    routes.add(method, `${base}/:id`, (req, m) => {
      const row = store.find(m[1]);
      return row ? ok(store.update(row, req.body ?? {})) : notFound();
    });
  }
}

export function registerReference(routes: Routes, cap: CapturedAnswers): void {
  const departments = new Collection<Row>(cap.body<Row[]>("/api/hrms/departments"), {
    newestFirst: false,
    defaults: () => ({ active: 1 }),
  });
  const grades = new Collection<Row>(cap.body<Row[]>("/api/hrms/grades"), {
    newestFirst: false,
    defaults: () => ({ active: 1 }),
  });
  const subDepartments = new Collection<Row>(cap.body<Row[]>("/api/hrms/sub-departments"), {
    newestFirst: false,
    defaults: () => ({ active: 1 }),
    derive: (row) => ({
      departmentId: Number(row.departmentId),
      departmentName: departments.find(Number(row.departmentId))?.name ?? null,
    }),
  });
  const companies = new Collection<Row>(
    cap.find({ path: "/api/companies", query: new URLSearchParams({ includeInactive: "true" }) }) as Row[],
    { newestFirst: false, defaults: () => ({ active: 1 }) },
  );

  list(routes, "/api/hrms/departments", departments);
  list(routes, "/api/hrms/grades", grades);
  list(routes, "/api/hrms/sub-departments", subDepartments, (r, q) =>
    q.get("departmentId") ? String(r.departmentId) === q.get("departmentId") : true,
  );
  list(routes, "/api/companies", companies, (r, q) => q.get("includeInactive") === "true" || !!r.active);
  routes.add("DELETE", "/api/companies/:id", (_req, m) => {
    // Every captured company is named by staff or recruitment records.
    const row = companies.find(m[1]);
    if (!row) return notFound("Company");
    if (Number(row.id) < 990000)
      return { status: 409, body: { error: `${String(row.name)} is named by existing records. Set it Retired instead.` } };
    companies.remove(row.id);
    return ok({ ok: true });
  });
}
