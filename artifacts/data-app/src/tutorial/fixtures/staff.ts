/**
 * Staff records: the Employee Directory, its history and the two exit
 * registers, as in-memory copies of the captured lists so adding, editing and
 * recording an exit behave as they do on the real server.
 */
import { Collection, created, notFound, ok, todayIso, type Json, type Routes, type SandboxContext } from "../sandbox-kit";
import type { CapturedAnswers } from "./captured";

type Row = Json & { id: number };

function ageFrom(dob: unknown): number | null {
  if (typeof dob !== "string" || !dob) return null;
  const d = new Date(`${dob}T00:00:00`);
  const now = new Date();
  let age = now.getFullYear() - d.getFullYear();
  if (now < new Date(now.getFullYear(), d.getMonth(), d.getDate())) age--;
  return age;
}

function daysUntil(date: unknown): number | null {
  if (typeof date !== "string" || !date) return null;
  return Math.round((new Date(`${date}T00:00:00Z`).getTime() - new Date(`${todayIso()}T00:00:00Z`).getTime()) / 86400000);
}

function monthsBetween(from: unknown, to: unknown): number | null {
  if (typeof from !== "string" || typeof to !== "string") return null;
  const a = new Date(`${from}T00:00:00Z`);
  const b = new Date(`${to}T00:00:00Z`);
  return (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth()) - (b.getUTCDate() < a.getUTCDate() ? 1 : 0);
}

const toNum = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));

export function registerStaff(routes: Routes, _ctx: SandboxContext, cap: CapturedAnswers): void {
  const departments = cap.body<Row[]>("/api/hrms/departments");
  const subDepartments = cap.body<Row[]>("/api/hrms/sub-departments");
  const grades = cap.body<Row[]>("/api/hrms/grades");
  const byId = (list: Row[], id: unknown) => list.find((r) => r.id === toNum(id));
  const blank: Json = {};
  const sample = cap.body<Row[]>("/api/hrms/employees")[0] ?? {};
  for (const k of Object.keys(sample)) blank[k] = null;

  /** The fields the real server works out from the ones a screen sends. */
  const derive = (row: Row): Json => ({
    departmentId: toNum(row.departmentId),
    subDepartmentId: toNum(row.subDepartmentId),
    gradeId: toNum(row.gradeId),
    departmentName: byId(departments, row.departmentId)?.name ?? null,
    subDepartmentName: byId(subDepartments, row.subDepartmentId)?.name ?? null,
    gradeCode: byId(grades, row.gradeId)?.code ?? null,
    gradeLevel: byId(grades, row.gradeId)?.level ?? null,
    age: ageFrom(row.dateOfBirth),
    contractDaysRemaining: daysUntil(row.contractEndDate),
    active: !row.exitDate,
    countsAsAttrition: row.exitType === "resignation",
  });

  const employees = new Collection<Row>(cap.body<Row[]>("/api/hrms/employees"), {
    firstNewId: 990001,
    newestFirst: false,
    defaults: () => ({ ...blank, probationStatus: "Not classified", edpApplicable: false, photo: null }),
    derive,
  });
  // Everyone who has left, kept with their exit so both registers can list them.
  const exited: Row[] = [];
  for (const scope of ["resignation", "end_of_tenure"]) {
    const reg = cap.find({ path: "/api/hrms/attrition", query: new URLSearchParams({ exitType: scope }) }) as { rows?: Row[] } | undefined;
    for (const r of reg?.rows ?? []) if (!exited.some((e) => e.id === r.id)) exited.push(r);
  }

  const exitedAtStart = exited.length;

  routes.get("/api/hrms/employees", (req) =>
    req.query.get("includeExited") === "true" ? [...employees.rows, ...exited] : employees.rows,
  );
  routes.get("/api/hrms/employees/:id", (_req, m) => employees.find(m[1]) ?? exited.find((e) => String(e.id) === m[1]) ?? null);
  routes.add("POST", "/api/hrms/employees", (req) => {
    const body = req.body ?? {};
    if (employees.rows.some((e) => e.empCode === body.empCode))
      return { status: 409, body: { error: `Employee code ${String(body.empCode)} is already in use` } };
    return created(employees.create(body));
  });
  for (const method of ["PATCH", "PUT"]) {
    routes.add(method, "/api/hrms/employees/:id", (req, m) => {
      const row = employees.find(m[1]);
      return row ? ok(employees.update(row, req.body ?? {})) : notFound("Employee");
    });
  }
  routes.add("PATCH", "/api/hrms/employees/:id/work-based", (req, m) => {
    const row = employees.find(m[1]);
    return row ? ok(employees.update(row, { workBased: req.body?.workBased ?? null })) : notFound("Employee");
  });
  // Recording an exit keeps the row (history must survive), out of the directory.
  routes.add("DELETE", "/api/hrms/employees/:id", (req, m) => {
    const row = employees.find(m[1]);
    if (!row) return notFound("Employee");
    const exitType = (req.body?.exitType as string) ?? "resignation";
    const exitDate = (req.body?.exitDate as string) ?? todayIso();
    Object.assign(row, { exitDate, exitType, exitReason: req.body?.exitReason ?? null });
    Object.assign(row, derive(row));
    employees.remove(row.id);
    exited.unshift(row);
    return ok({ ok: true, exitDate, exitType });
  });
  routes.get("/api/hrms/employees/:id/history", (_req, m) => {
    const e = employees.find(m[1]) ?? exited.find((x) => String(x.id) === m[1]);
    if (!e) return [];
    return [
      {
        id: null,
        employeeId: e.id,
        employmentType: e.employmentType,
        empCode: e.empCode,
        departmentId: e.departmentId,
        departmentName: e.departmentName,
        subDepartmentId: e.subDepartmentId,
        subDepartmentName: e.subDepartmentName,
        gradeId: e.gradeId,
        gradeCode: e.gradeCode,
        position: e.position,
        startDate: e.joinDate,
        endDate: e.exitDate ?? null,
        changeReason: null,
        remark: null,
        synthetic: true,
        editable: false,
      },
    ];
  });

  // The exit registers: the captured figures, plus anyone who left during the lesson.
  routes.get("/api/hrms/attrition", (req) => {
    const scope = req.query.get("exitType") ?? "resignation";
    const base = cap.find({ path: "/api/hrms/attrition", query: new URLSearchParams({ exitType: scope }) }) as Json & {
      rows: Row[];
      summary: Json;
    };
    const known = new Set(base.rows.map((r) => r.id));
    const added = exited.filter((r) => r.exitType === scope && !known.has(r.id));
    const n = added.length;
    const s = base.summary as Record<string, number>;
    return {
      ...base,
      rows: [...added.map((r) => ({ ...r, tenureMonths: monthsBetween(r.joinDate, r.exitDate) })), ...base.rows],
      summary: {
        ...s,
        totalExits: s.totalExits + exited.length - exitedAtStart,
        scopedExits: s.scopedExits + n,
        scopedLast12Months: s.scopedLast12Months + n,
        exitsLast12Months: s.exitsLast12Months + exited.length - exitedAtStart,
        attritionLast12Months: s.attritionLast12Months + (scope === "resignation" ? n : 0),
        attritionExits: s.attritionExits + (scope === "resignation" ? n : 0),
        tenureEndExits: s.tenureEndExits + (scope === "end_of_tenure" ? n : 0),
      },
    };
  });
}
