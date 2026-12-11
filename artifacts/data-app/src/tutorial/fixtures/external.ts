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
  const manpower = new Collection<Row>(data.manpower, {
    defaults: () => ({ odosManpowerIds: [], version: 1 }),
  });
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
