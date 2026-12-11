/**
 * Company Organisation Chart: an invented structure built from the DEMO
 * workforce. The seed has no published chart (and the real reference chart
 * names real people), so each department gets a head reporting to a DEMO
 * chief executive, staff report to their head, and Operation has one open
 * place. The lesson covers looking things up, which is what most people use
 * the chart for; structure changes and approvals are HR admin work and are
 * not shown (`canAdmin` is false).
 */
import type { Json, Routes } from "../sandbox-kit";
import type { CapturedAnswers } from "./captured";

type Emp = Json & { id: number; fullName: string; position: string | null; departmentId: number | null };

/** Titles that make someone the head of their department, best first. */
const HEAD_TITLES = ["Head of Department", "General Manager", "Senior Manager"];

export function registerOrgChart(routes: Routes, cap: CapturedAnswers): void {
  const departments = cap.body<{ id: number; name: string }[]>("/api/hrms/departments");
  const subDepartments = cap.body<{ id: number; name: string }[]>("/api/hrms/sub-departments");
  const staff = cap.body<Emp[]>("/api/hrms/employees").filter((e) => !e.exitDate);
  const subName = (id: unknown) => subDepartments.find((s) => s.id === id)?.name ?? null;
  const occupant = (e: Emp, positionId: string, managerEmployeeId: number | null) => ({
    id: e.id,
    empCode: e.empCode,
    fullName: e.fullName,
    position: e.position,
    departmentId: e.departmentId,
    departmentName: e.departmentName ?? null,
    subDepartmentId: e.subDepartmentId ?? null,
    subDepartmentName: e.subDepartmentName ?? null,
    employmentType: e.employmentType,
    employmentStatus: "active",
    photo: null,
    assignmentId: `tut-${positionId}-${e.id}`,
    managerEmployeeId,
  });
  const positions: Json[] = [];
  const node = (p: Json & { id: string }, people: Json[]) => {
    const capacity = Math.max(Number(p.capacity ?? 1), people.length);
    positions.push({
      departmentId: null,
      subDepartmentId: null,
      parentId: null,
      displayOrder: positions.length,
      status: "active",
      departmentName: null,
      subDepartmentName: null,
      ...p,
      capacity,
      occupants: people,
      vacant: people.length === 0,
      openPlaces: capacity - people.length,
    });
  };

  const ceo: Emp = {
    id: 900990,
    empCode: "LEN-0000",
    fullName: "DEMO Rahman Hashim",
    position: "Chief Executive Officer",
    departmentId: null,
    employmentType: "FTE",
  };
  node({ id: "ceo", title: "Chief Executive Officer" }, [occupant(ceo, "ceo", null)]);

  for (const d of departments) {
    const people = staff.filter((e) => e.departmentId === d.id);
    const head =
      HEAD_TITLES.map((t) => people.find((e) => e.position === t)).find(Boolean) ?? people[0];
    const headId = `head-${d.id}`;
    const base = { departmentId: d.id, departmentName: d.name };
    node({ ...base, id: headId, title: `Head of ${d.name}`, parentId: "ceo" }, head ? [occupant(head, headId, ceo.id)] : []);
    // Everyone else, one position per job title, reporting to the head.
    const byTitle = new Map<string, Emp[]>();
    for (const e of people) if (e !== head) byTitle.set(e.position ?? "Staff", [...(byTitle.get(e.position ?? "Staff") ?? []), e]);
    for (const [title, group] of [...byTitle].sort(([a], [b]) => a.localeCompare(b))) {
      const id = `${d.id}-${title.toLowerCase().replace(/\W+/g, "-")}`;
      node(
        {
          ...base,
          id,
          title,
          parentId: headId,
          subDepartmentId: group[0].subDepartmentId ?? null,
          subDepartmentName: subName(group[0].subDepartmentId),
        },
        group.map((e) => occupant(e, id, head?.id ?? null)),
      );
    }
    if (d.name === "Operation")
      node({ ...base, id: `${d.id}-safety-officer`, title: "Safety Officer", parentId: headId, capacity: 1 }, []);
  }

  routes.get("/api/hrms/organisation-chart", () => ({
    ready: true,
    version: 1,
    canAdmin: false,
    positions,
    departments,
    generatedAt: new Date().toISOString(),
  }));
}
