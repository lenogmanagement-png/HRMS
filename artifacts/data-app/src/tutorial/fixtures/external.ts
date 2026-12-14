/**
 * External Administration: the external manpower register, project
 * locations and the monthly document submission tracker. The real server
 * sends manpower changes to ODOS; here nothing leaves the browser.
 *
 * Contract dates are moved by however long it has been since the data was
 * captured, so "Expiring Soon" and the tracker's months look the same in any
 * month the lesson is taken.
 */
import { Collection, created, noContent, notFound, ok, todayIso, type Json, type Routes } from "../sandbox-kit";
import { submissionApplicable, submissionMonths, monthKey } from "@workspace/db/external-manpower";
import type { CapturedAnswers } from "./captured";

type Row = Json & { id: number };
const BASE = "/api/hr-administration/external";
/** The day `data/captured.json` was taken. */
const CAPTURED_ON = "2026-12-11";

function shiftDate(date: unknown, days: number): unknown {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function registerExternal(routes: Routes, cap: CapturedAnswers): void {
  const shift = Math.round((Date.parse(`${todayIso()}T00:00:00Z`) - Date.parse(`${CAPTURED_ON}T00:00:00Z`)) / 86400000);
  const data = cap.body<{ manpower: Row[]; locations: Row[] }>(BASE);
  for (const p of data.manpower) {
    p.contractStartDate = shiftDate(p.contractStartDate, shift);
    p.contractEndDate = shiftDate(p.contractEndDate, shift);
  }
  const bump = (row: Row): Json => ({ version: Number(row.version ?? 0) + 1 });
  // Captured before termination existed: everyone starts employed.
  for (const p of data.manpower) {
    p.lastWorkingDay ??= null;
    p.terminationReason ??= null;
    p.terminationNote ??= "";
    p.terminatedAt ??= null;
    p.rehiredOn ??= null;
  }
  const manpower = new Collection<Row>(data.manpower, {
    defaults: () => ({
      odosManpowerIds: [],
      version: 1,
      lastWorkingDay: null,
      terminationReason: null,
      terminationNote: "",
      terminatedAt: null,
      rehiredOn: null,
    }),
  });
  const history: Json[] = [];
  const locations = new Collection<Row>(data.locations, { newestFirst: false, defaults: () => ({ version: 1 }) });
  // The ODOS contracts the tracker groups people by. ODOS sends these on the
  // real system; here three invented ones, one per main location.
  const contracts = [
    { id: 900101, name: "DEMO Kerteh Yard Maintenance", location: 900001 },
    { id: 900102, name: "DEMO Bintulu Terminal Support", location: 900002 },
    { id: 900103, name: "DEMO Labuan Base Logistics", location: 900003 },
  ];
  const contractIdsOf = (p: Row) => contracts.filter((c) => c.location === Number(p.projectLocationId)).map((c) => c.id);
  // Submissions keyed "<manpowerId>:<month>".
  const submissions = new Map<string, Json>();

  const money = (b: Json) => {
    const out: Json = { ...b };
    for (const k of ["basicSalary", "basicEpf", "basicSocso", "basicEis", "otherAllowances"])
      if (k in out) out[k] = Number(out[k] ?? 0).toFixed(2);
    return out;
  };

  // Shown as connected and up to date, as on a healthy live system; in a
  // lesson nothing is actually sent.
  routes.get(`${BASE}/odos-sync`, () => ({
    configured: true,
    configError: null,
    pending: 0,
    failing: 0,
    lastDeliveredAt: new Date(Date.now() - 5 * 60000).toISOString(),
    lastError: null,
    nextRetryAt: null,
  }));
  routes.get(BASE, () => ({ manpower: manpower.rows, locations: locations.rows }));
  routes.add("POST", `${BASE}/manpower`, (req) => created(manpower.create(money(req.body ?? {}))));
  routes.add("PUT", `${BASE}/manpower/:id`, (req, m) => {
    const row = manpower.find(m[1]);
    if (!row) return notFound("Manpower");
    const { version: _v, ...rest } = req.body ?? {};
    return ok(manpower.update(row, { ...money(rest), ...bump(row) }));
  });
  routes.add("DELETE", `${BASE}/manpower/:id`, (_req, m) => {
    manpower.remove(m[1]);
    return noContent();
  });
  // Termination, as the real server does it (routes/externalManpower.ts),
  // without the version checks.
  routes.add("POST", `${BASE}/manpower/terminate`, (req) => {
    const b = req.body ?? {};
    const people = (Array.isArray(b.people) ? b.people : []) as { id: number }[];
    const rows = people.map((p) => manpower.find(p.id)).filter((r): r is Row => !!r);
    if (!rows.length) return notFound("Manpower");
    const done = rows.map((row) => {
      const updated = manpower.update(row, {
        lastWorkingDay: b.lastWorkingDay,
        terminationReason: b.reason,
        terminationNote: b.note ?? "",
        terminatedAt: new Date().toISOString(),
        ...bump(row),
      });
      history.unshift({
        id: history.length + 1,
        manpowerId: row.id,
        personName: row.name,
        action: "terminated",
        reason: b.reason,
        note: b.note ?? "",
        before: null,
        after: { lastWorkingDay: b.lastWorkingDay, terminationReason: b.reason },
        actorName: "You",
        createdAt: new Date().toISOString(),
      });
      return updated;
    });
    return ok({ manpower: done });
  });
  routes.add("PUT", `${BASE}/manpower/:id/termination`, (req, m) => {
    const row = manpower.find(m[1]);
    if (!row) return notFound("Manpower");
    const b = req.body ?? {};
    return ok(
      manpower.update(row, {
        lastWorkingDay: b.lastWorkingDay,
        terminationReason: b.reason,
        terminationNote: b.note ?? "",
        ...bump(row),
      }),
    );
  });
  routes.add("POST", `${BASE}/manpower/:id/termination/undo`, (_req, m) => {
    const row = manpower.find(m[1]);
    if (!row) return notFound("Manpower");
    return ok(
      manpower.update(row, {
        lastWorkingDay: null,
        terminationReason: null,
        terminationNote: "",
        terminatedAt: null,
        ...bump(row),
      }),
    );
  });
  routes.add("POST", `${BASE}/manpower/:id/rehire`, (req, m) => {
    const row = manpower.find(m[1]);
    if (!row) return notFound("Manpower");
    const b = req.body ?? {};
    return ok(
      manpower.update(row, {
        lastWorkingDay: null,
        terminationReason: null,
        terminationNote: "",
        terminatedAt: null,
        rehiredOn: b.startDate,
        contractStartDate: b.startDate,
        contractEndDate: b.contractEndDate ?? null,
        ...bump(row),
      }),
    );
  });
  routes.get(`${BASE}/manpower/:id/history`, (_req, m) =>
    history.filter((h) => String(h.manpowerId) === m[1]),
  );
  routes.add("POST", `${BASE}/locations`, (req) => created(locations.create(req.body ?? {})));
  routes.add("PUT", `${BASE}/locations/:id`, (req, m) => {
    const row = locations.find(m[1]);
    if (!row) return notFound("Location");
    const { version: _v, ...rest } = req.body ?? {};
    return ok(locations.update(row, { ...rest, ...bump(row) }));
  });
  routes.add("DELETE", `${BASE}/locations/:id`, (_req, m) => {
    if (manpower.rows.some((p) => String(p.projectLocationId) === m[1]))
      return { status: 409, body: { error: "People are still attached to this location." } };
    locations.remove(m[1]);
    return noContent();
  });

  routes.get(`${BASE}/document-submissions`, (req) => {
    const months = submissionMonths(req.query.get("from") ?? "", req.query.get("to") ?? "");
    const people = [...manpower.rows]
      .sort((a, b) => String(a.name).localeCompare(String(b.name)))
      .map((p) => ({
        id: p.id,
        name: p.name,
        contractStartDate: p.contractStartDate ?? null,
        contractEndDate: p.contractEndDate ?? null,
        lastWorkingDay: p.lastWorkingDay ?? null,
        contractIds: contractIdsOf(p),
      }));
    const lastMonth = monthKey(new Date(new Date().getFullYear(), new Date().getMonth() - 1, 1));
    const wanted = new Set([...months, lastMonth]);
    return {
      manpower: people,
      contracts: contracts.map(({ id, name }) => ({ id, name })),
      submissions: [...submissions.values()].filter((s) => wanted.has(String(s.month))),
    };
  });
  routes.add("PUT", `${BASE}/document-submissions/:id/:month`, (req, m) => {
    const person = manpower.find(m[1]);
    if (!person) return notFound("Manpower");
    if (!submissionApplicable(person as never, m[2]))
      return { status: 400, body: { error: "This month is outside the person's contract dates." } };
    const key = `${person.id}:${m[2]}`;
    const prev = submissions.get(key);
    const row = {
      manpowerId: person.id,
      month: m[2],
      status: req.body?.status,
      version: Number(prev?.version ?? 0) + 1,
      updatedAt: new Date().toISOString(),
    };
    submissions.set(key, row);
    return ok(row);
  });
}
