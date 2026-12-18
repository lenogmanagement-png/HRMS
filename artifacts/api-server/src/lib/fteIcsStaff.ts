import { eq, inArray } from "drizzle-orm";
import {
  db,
  employeesTable,
  fteIcsCycles,
  fteIcsDepartments,
  fteIcsDeptVersions,
  hrmsDepartmentsTable,
} from "@workspace/db";
import {
  FTE_COMPANIES,
  fteDepartmentName,
  type FteCompany,
  type FteDraft,
  type FteLine,
  type FteParts,
} from "@workspace/db/fte-ics";

/* The payroll individual tracker (Jason, 18 Dec 2026): who is paid in a
   month, checked against the Employee Directory. Warnings only; nothing here
   stops a payroll.
   A payroll line matches a directory employee by staff code (LENOG001 and
   LENOG-001 are the same), otherwise by name. The directory has no company,
   so "not included" is checked across both companies' payroll for the month. */

export const codeKey = (code: string) => {
  const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const m = /^([A-Z]+)0*(\d+)$/.exec(clean);
  return m ? `${m[1]}${m[2]}` : clean;
};
export const nameKey = (name: string) =>
  name
    .toUpperCase()
    .replace(/\b(BIN|BINTI|BT|BTE|A\/L|A\/P|AL|AP)\b/g, " ")
    .replace(/[^A-Z0-9]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

export interface DirectoryPerson {
  id: number;
  code: string;
  name: string;
  type: string;
  department: string | null;
  joinDate: string | null;
  exitDate: string | null;
}

export async function loadDirectory(): Promise<DirectoryPerson[]> {
  const rows = await db
    .select({
      id: employeesTable.id,
      code: employeesTable.empCode,
      name: employeesTable.fullName,
      type: employeesTable.employmentType,
      department: hrmsDepartmentsTable.name,
      joinDate: employeesTable.joinDate,
      exitDate: employeesTable.exitDate,
    })
    .from(employeesTable)
    .leftJoin(hrmsDepartmentsTable, eq(hrmsDepartmentsTable.id, employeesTable.departmentId));
  return rows.map((r) => ({
    ...r,
    joinDate: r.joinDate ? String(r.joinDate) : null,
    exitDate: r.exitDate ? String(r.exitDate) : null,
  }));
}

const monthBounds = (period: string) => {
  const [y, m] = period.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { first: `${period}-01`, last: `${period}-${String(last).padStart(2, "0")}` };
};

/** On the payroll this month by the directory: FTE or ICS, joined by month end, not left before it began. */
export function activeIn(p: DirectoryPerson, period: string) {
  const { first, last } = monthBounds(period);
  return (
    (p.type === "FTE" || p.type === "ICS") &&
    (!p.joinDate || p.joinDate <= last) &&
    (!p.exitDate || p.exitDate >= first)
  );
}

export interface Match {
  person: DirectoryPerson | null;
  how: "code" | "name" | null;
}

export function matcher(directory: DirectoryPerson[]) {
  const byCode = new Map(directory.map((p) => [codeKey(p.code), p]));
  const byName = new Map<string, DirectoryPerson[]>();
  for (const p of directory) {
    const k = nameKey(p.name);
    byName.set(k, [...(byName.get(k) ?? []), p]);
  }
  return (line: Pick<FteLine, "code" | "name">): Match => {
    const c = byCode.get(codeKey(line.code));
    if (c) return { person: c, how: "code" };
    const n = byName.get(nameKey(line.name));
    if (n?.length === 1) return { person: n[0], how: "name" };
    return { person: null, how: null };
  };
}

/** Warnings about one employee line against the directory. */
export function lineNotes(line: Pick<FteLine, "code" | "name">, m: Match, period: string): string[] {
  const out: string[] = [];
  if (!m.person) out.push("Not in the Employee Directory.");
  else {
    if (m.how === "name")
      out.push(`Matched by name only: the directory code is ${m.person.code}, the payroll code is ${line.code}.`);
    if (m.person.type === "Intern") out.push("Listed as an Intern in the directory.");
    const { first, last } = monthBounds(period);
    if (m.person.exitDate && m.person.exitDate < first)
      out.push(`Left on ${m.person.exitDate} by the directory, before this month.`);
    if (m.person.joinDate && m.person.joinDate > last)
      out.push(`Joins on ${m.person.joinDate} by the directory, after this month.`);
  }
  return out;
}

export type PaidStatus = "approved" | "with_ceo" | "reviewed" | "with_reviewer" | "with_hr";

interface PaidLine {
  cycleId: number;
  reference: string;
  company: FteCompany;
  companyName: string;
  department: string;
  departmentName: string;
  status: PaidStatus;
  code: string;
  name: string;
  nettSen: number;
}

/** Every employee line in this month's payroll so far, both companies, with its stage. */
async function paidLines(period: string): Promise<PaidLine[]> {
  const cycles = await db.select().from(fteIcsCycles).where(eq(fteIcsCycles.period, period));
  if (!cycles.length) return [];
  const depts = await db
    .select()
    .from(fteIcsDepartments)
    .where(inArray(fteIcsDepartments.cycleId, cycles.map((c) => c.id)));
  const versions = depts.length
    ? await db
        .select()
        .from(fteIcsDeptVersions)
        .where(inArray(fteIcsDeptVersions.departmentId, depts.map((d) => d.id)))
    : [];
  const out: PaidLine[] = [];
  for (const d of depts) {
    const c = cycles.find((x) => x.id === d.cycleId)!;
    const v = versions.find((x) => x.departmentId === d.id && x.version === d.version);
    const editing = d.status === "draft" || d.status === "returned";
    const source: FteParts | FteDraft | undefined = editing ? d.draft : v?.parts;
    if (!source || !source.applicable || !source.import) continue;
    const status: PaidStatus =
      c.status === "approved"
        ? "approved"
        : c.status === "with_ceo"
          ? "with_ceo"
          : editing
            ? "with_hr"
            : d.status === "reviewed"
              ? "reviewed"
              : "with_reviewer";
    for (const l of source.import.lines)
      out.push({
        cycleId: c.id,
        reference: c.reference,
        company: c.company as FteCompany,
        companyName: FTE_COMPANIES[c.company as FteCompany] ?? c.company,
        department: d.department,
        departmentName: fteDepartmentName(d.department),
        status,
        code: l.code,
        name: l.name,
        nettSen: l.figures.nett,
      });
  }
  return out;
}

export interface TrackerRow {
  key: string;
  employeeId: number | null;
  code: string;
  name: string;
  directoryType: string | null;
  directoryDepartment: string | null;
  payments: Omit<PaidLine, "code" | "name">[];
  state: "paid" | "in_progress" | "not_included" | "not_in_directory";
  notes: string[];
}

/** The tracker for one month: everyone paid, and everyone the directory expected. */
export async function monthTracker(period: string): Promise<TrackerRow[]> {
  const directory = await loadDirectory();
  const match = matcher(directory);
  const lines = await paidLines(period);
  const rows = new Map<string, TrackerRow>();
  for (const l of lines) {
    const m = match(l);
    const key = m.person ? `e${m.person.id}` : `c${codeKey(l.code)}`;
    const row =
      rows.get(key) ??
      ({
        key,
        employeeId: m.person?.id ?? null,
        code: m.person?.code ?? l.code,
        name: m.person?.name ?? l.name,
        directoryType: m.person?.type ?? null,
        directoryDepartment: m.person?.department ?? null,
        payments: [],
        state: "in_progress",
        notes: lineNotes(l, m, period),
      } satisfies TrackerRow);
    const { code: _c, name: _n, ...payment } = l;
    row.payments.push(payment);
    rows.set(key, row);
  }
  for (const row of rows.values()) {
    row.state = !row.employeeId
      ? "not_in_directory"
      : row.payments.some((p) => p.status === "approved")
        ? "paid"
        : "in_progress";
    if (row.payments.length > 1)
      row.notes.push(
        `Appears ${row.payments.length} times: ${row.payments.map((p) => `${p.company} ${p.departmentName}`).join(", ")}.`,
      );
  }
  for (const p of directory) {
    if (!activeIn(p, period) || rows.has(`e${p.id}`)) continue;
    rows.set(`e${p.id}`, {
      key: `e${p.id}`,
      employeeId: p.id,
      code: p.code,
      name: p.name,
      directoryType: p.type,
      directoryDepartment: p.department,
      payments: [],
      state: "not_included",
      notes: ["Active in the Employee Directory this month, but not in any FTE & ICS payroll file yet."],
    });
  }
  const order = { not_included: 0, not_in_directory: 1, in_progress: 2, paid: 3 };
  return [...rows.values()].sort(
    (a, b) => order[a.state] - order[b.state] || a.name.localeCompare(b.name),
  );
}
