/**
 * Employee Satisfaction: survey rounds, recorded responses and the
 * department table. Scores come from the invented survey answers in the seed.
 * A response recorded in a lesson moves the round's counts and the
 * department row the way the real server would, and stays in memory only.
 */
import { created, notFound, nowIso, ok, type Json, type Routes } from "../sandbox-kit";
import type { CapturedAnswers } from "./captured";

type Row = Json & { id: number };
const BASE = "/api/hrms/survey";

const npsOf = (p: number, d: number, total: number) => (total ? Math.round(((p - d) / total) * 100) : null);

export function registerSatisfaction(routes: Routes, cap: CapturedAnswers): void {
  const rounds = cap.body<Row[]>(`${BASE}/rounds`);
  const departments = cap.body<Row[]>("/api/hrms/departments");
  // Per round department rows; rounds created in a lesson start with none.
  const byDept = new Map<number, Json[]>();
  let nextId = 990001;
  const read = (path: string) => cap.find({ path, query: new URLSearchParams() });

  const deptRows = (id: number): Json[] => {
    if (!byDept.has(id)) {
      byDept.set(id, (read(`${BASE}/rounds/${id}/by-department`) as Json[] | undefined) ?? []);
    }
    return byDept.get(id)!;
  };

  routes.get(`${BASE}/rounds`, () => rounds);
  routes.add("POST", `${BASE}/rounds`, (req) => {
    const b = req.body ?? {};
    const row: Row = {
      id: nextId++,
      name: String(b.name ?? ""),
      periodLabel: String(b.periodLabel ?? ""),
      startDate: b.startDate ?? null,
      endDate: b.endDate ?? null,
      status: b.status ?? "draft",
      notes: null,
      recordedNps: null,
      recordedEsi: null,
      recordedRespondents: null,
      createdAt: nowIso(),
      updatedAt: nowIso(),
      enpsResponses: 0,
      esiResponses: 0,
      uniqueRespondents: 0,
      responseRate: null,
      eligibleWorkforce: null,
      responseRateReason: "No verified eligible-workforce denominator is recorded for this survey round.",
      respondentBasis: "Distinct respondents; no identities are exposed.",
      responses: 0,
      promoters: 0,
      passives: 0,
      detractors: 0,
      nps: null,
      esiPercentage: null,
      esi: null,
      source: "computed",
    };
    rounds.push(row);
    return created(row);
  });
  routes.add("PATCH", `${BASE}/rounds/:id`, (req, m) => {
    const row = rounds.find((r) => String(r.id) === m[1]);
    if (!row) return notFound("Survey round");
    Object.assign(row, req.body ?? {}, { id: row.id, updatedAt: nowIso() });
    return ok(row);
  });
  routes.get(`${BASE}/rounds/:id/by-department`, (_req, m) => deptRows(Number(m[1])));
  // New rounds have no answers yet: the same "no answers" shape as the seed's.
  routes.add("GET", `${BASE}/rounds/:id/sections`, (_req, m) => {
    const own = read(`${BASE}/rounds/${m[1]}/sections`) as Json[] | undefined;
    const rows = own ?? ((read(`${BASE}/rounds/900004/sections`) as Json[] | undefined) ?? []);
    if (!own) for (const r of rows) Object.assign(r, { percentage: null, answers: 0, respondents: 0 });
    return ok(rows);
  });
  routes.get(`${BASE}/rounds/:id/actions`, () => ({ storageReady: true, canManage: true, actions: [] }));
  routes.get(`${BASE}/rounds/:id/outstanding`, () => []);
  routes.get(`${BASE}/rounds/:id/comments`, () => []);

  routes.add("POST", `${BASE}/responses`, (req) => {
    const b = req.body ?? {};
    const round = rounds.find((r) => r.id === Number(b.roundId));
    if (!round) return notFound("Survey round");
    if (round.status !== "open") return { status: 409, body: { error: "This round is not open for responses." } };
    const score = b.npsScore == null ? null : Number(b.npsScore);
    if (score != null && (!Number.isInteger(score) || score < 0 || score > 10))
      return { status: 400, body: { error: "The recommendation score is a whole number from 0 to 10." } };
    const kind = score == null ? null : score >= 9 ? "p" : score >= 7 ? "n" : "d";
    const r = round as Row & Record<string, number>;
    r.responses += 1;
    r.uniqueRespondents = (r.uniqueRespondents ?? 0) + 1;
    if (kind) {
      r.enpsResponses = (r.enpsResponses ?? 0) + 1;
      if (kind === "p") r.promoters += 1;
      if (kind === "n") r.passives += 1;
      if (kind === "d") r.detractors += 1;
      r.nps = npsOf(r.promoters, r.detractors, r.promoters + r.passives + r.detractors) as number;
    }
    const dept = departments.find((d) => d.id === Number(b.departmentId));
    if (dept) {
      // A department under the threshold stays withheld (its counts are
      // never released, so there is nothing to add to). A shown one takes the
      // new answer: ENP x responses / 100 is promoters minus detractors.
      const row = deptRows(round.id).find((x) => x.department === dept.name);
      if (row?.reportable && kind) {
        const n = Number(row.responses);
        const net = (Number(row.nps) * n) / 100 + (kind === "p" ? 1 : kind === "d" ? -1 : 0);
        Object.assign(row, { responses: n + 1, nps: Math.round((net / (n + 1)) * 100) });
      }
    }
    return created({ ok: true });
  });
}
