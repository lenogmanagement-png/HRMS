/**
 * Independent Contractor Payroll: the register, batch reports and their
 * signing flow (Prepared, Reviewed, Approved, then Send for Payment and
 * Confirm Payment). The real server keeps this state in the database and
 * emails each signer; here it lives in memory for one lesson run and nobody
 * is emailed.
 *
 * The register is the invented contractor payroll from `seed-ic-payroll.mjs`
 * (every name, NRIC and bank account is DEMO). The real company chop is never
 * shown: each signature carries a DEMO chop drawn in the browser.
 */
import { created, nowIso, ok, type Json, type Routes, type SandboxContext, type SandboxResponse } from "../sandbox-kit";
import type { CapturedAnswers } from "./captured";

type Row = Json & { id: number };
const BASE = "/api/hr-administration/payroll";
const STEPS = ["prepared", "reviewed", "approved"] as const;

/** Today in the learner's own time zone, as a date input fills it in. */
export function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** People the learner can name as reviewer or approver, besides themselves. */
export const DEMO_SIGNERS = [
  { id: 900801, name: "DEMO Siti Hajar", position: "HR Manager", isManagement: true, blockedReason: null },
  { id: 900802, name: "DEMO Ong Wei Ming", position: "Finance Executive", isManagement: false, blockedReason: null },
  { id: 900803, name: "DEMO Rosli Ahmad", position: "General Manager", isManagement: true, blockedReason: null },
];

/** A round grey stamp reading DEMO, so no real company chop appears on dummy reports. */
function demoChop(): string | undefined {
  if (typeof document === "undefined") return undefined;
  try {
    const c = document.createElement("canvas");
    c.width = c.height = 160;
    const g = c.getContext("2d");
    if (!g) return undefined;
    g.strokeStyle = g.fillStyle = "#6b7280";
    g.lineWidth = 6;
    g.beginPath();
    g.arc(80, 80, 72, 0, Math.PI * 2);
    g.stroke();
    g.lineWidth = 2;
    g.beginPath();
    g.arc(80, 80, 60, 0, Math.PI * 2);
    g.stroke();
    g.font = "bold 40px sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText("DEMO", 80, 74);
    g.font = "bold 14px sans-serif";
    g.fillText("TUTORIAL ONLY", 80, 108);
    return c.toDataURL("image/png");
  } catch {
    return undefined;
  }
}

const refuse = (status: number, error: string): SandboxResponse => ({ status, body: { error } });

export function registerPayroll(routes: Routes, ctx: SandboxContext, cap: CapturedAnswers): void {
  const data = cap.body<Json & { records: Row[]; categories: Row[]; batches: Row[] }>(BASE);
  // Only the invented contracts: the default list also holds real contract names.
  data.categories = data.categories.filter((c) => String(c.name).startsWith("DEMO"));
  const records = data.records;
  const batches: Row[] = [];
  let nextBatchId = 990001;
  const chop = demoChop();
  const me = {
    userId: Number(ctx.user.id),
    name: ctx.userName,
    position: String(ctx.user.position ?? ""),
  };
  const signature = () => ({ ...me, signedAt: nowIso(), image: null, ...(chop ? { chopImage: chop } : {}) });
  const view = (b: Row) => ({
    ...b,
    records: records.filter((r) => r.batchId === b.id),
  });
  const findBatch = (id: string) => batches.find((b) => String(b.id) === id);
  const stale = (b: Row, body: Json | null | undefined) =>
    Number(body?.version) !== Number(b.version)
      ? refuse(409, "This report was changed by someone else. Reload it and try again.")
      : null;
  const bump = (b: Row) => {
    b.version = Number(b.version) + 1;
    b.updatedAt = nowIso();
    b.updatedBy = me.userId;
  };
  const people = [
    { id: me.userId, name: me.name, position: me.position, isManagement: true, blockedReason: null },
    ...DEMO_SIGNERS,
  ];
  const assignee = (id: unknown) => {
    const p = people.find((u) => u.id === Number(id));
    return p ? { userId: p.id, name: p.name, position: p.position } : null;
  };

  routes.get(BASE, () => ({ ...data, records, batches: batches.map(view) }));
  routes.json(`${BASE}/batches/history`, []);
  routes.json(`${BASE}/email-status`, { configured: false });
  routes.get(`${BASE}/assignable-users`, () => people);
  // The SRF margin panel: the demo payroll has no SRF linked, so it stays hidden.
  routes.add("GET", `${BASE}/batches/:id/srf-margins`, () => ({
    status: 200,
    body: { allowed: true, odosError: null, srfs: [] },
  }));
  routes.add("GET", `${BASE}/batches/:id`, (_req, m) => {
    const b = findBatch(m[1]);
    return b ? ok(view(b)) : refuse(404, "Batch not found");
  });

  routes.add("POST", `${BASE}/batches`, (req) => {
    const body = req.body ?? {};
    const entries = (Array.isArray(body.entries) ? body.entries : []) as { id: number }[];
    const rows = entries.map((e) => records.find((r) => r.id === Number(e.id)));
    if (!entries.length || rows.some((r) => !r)) return refuse(400, "Choose at least one payroll entry.");
    if (rows.some((r) => r!.batchId != null)) return refuse(409, "An entry is already in another batch.");
    const approver = assignee(body.approverId);
    if (!approver || !people.find((u) => u.id === approver.userId)?.isManagement)
      return refuse(400, "Choose a Management user as approver.");
    const reviewer = body.reviewerId == null ? null : assignee(body.reviewerId);
    const now = nowIso();
    const batch: Row = {
      id: nextBatchId++,
      name: String(body.name ?? "").trim(),
      sourceBatchId: null,
      workflow: { assigned: { reviewer, approver } },
      approvedBy: null,
      approvedByName: null,
      approvedAt: null,
      paymentStatus: "PENDING",
      paymentDate: null,
      version: 1,
      updatedBy: null,
      updatedAt: now,
      total: rows.reduce((s, r) => s + Number(r!.grandTotal), 0).toFixed(2),
      createdBy: me.userId,
      preparedBy: me.name,
      createdAt: now,
    };
    for (const r of rows) r!.batchId = batch.id;
    batches.unshift(batch);
    return created(view(batch));
  });

  routes.add("POST", `${BASE}/batches/:id/sign`, (req, m) => {
    const b = findBatch(m[1]);
    if (!b) return refuse(404, "Batch not found");
    const conflict = stale(b, req.body);
    if (conflict) return conflict;
    const wf = b.workflow as Json & { assigned?: { reviewer: Json | null; approver: Json } };
    const step = String(req.body?.step);
    const order = STEPS.filter((s) => s !== "reviewed" || wf.assigned?.reviewer);
    const due = order.find((s) => !wf[s]);
    if (step !== due) return refuse(409, "Sign the steps in order: Prepared by, Reviewed by, then Approved by.");
    wf[step] = signature();
    if (step === "approved") {
      b.approvedBy = me.userId;
      b.approvedByName = me.name;
      b.approvedAt = nowIso();
      for (const r of records)
        if (r.batchId === b.id) Object.assign(r, { approvedBy: me.userId, approvedByName: me.name, approvedAt: b.approvedAt });
    }
    bump(b);
    return ok(view(b));
  });

  routes.add("POST", `${BASE}/batches/:id/finalise`, (req, m) => {
    const b = findBatch(m[1]);
    if (!b) return refuse(404, "Batch not found");
    const conflict = stale(b, req.body);
    if (conflict) return conflict;
    const wf = b.workflow as Json;
    if (!wf.approved) return refuse(409, "The report must be approved first.");
    const date = String(req.body?.expectedPaymentDate ?? "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return refuse(400, "Enter the expected payment date.");
    wf.finalised = { userId: me.userId, name: me.name, signedAt: nowIso(), expectedPaymentDate: date };
    bump(b);
    return ok(view(b));
  });

  routes.add("POST", `${BASE}/batches/:id/confirm-payment`, (req, m) => {
    const b = findBatch(m[1]);
    if (!b) return refuse(404, "Batch not found");
    const conflict = stale(b, req.body);
    if (conflict) return conflict;
    const wf = b.workflow as Json;
    const date = String(req.body?.paymentDate ?? "");
    if (!wf.finalised) return refuse(409, "Send the report for payment first.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > localToday())
      return refuse(400, "Enter a valid completed payment date, up to and including today.");
    wf.paymentConfirmed = { userId: me.userId, name: me.name, confirmedAt: nowIso() };
    b.paymentStatus = "DONE";
    b.paymentDate = date;
    bump(b);
    return ok(view(b));
  });

  routes.add("POST", `${BASE}/batches/:id/reject`, (req, m) => {
    const b = findBatch(m[1]);
    if (!b) return refuse(404, "Batch not found");
    const conflict = stale(b, req.body);
    if (conflict) return conflict;
    (b.workflow as Json).rejected = {
      ...me,
      step: req.body?.step,
      reason: String(req.body?.reason ?? ""),
      rejectedAt: nowIso(),
    };
    bump(b);
    return ok(view(b));
  });
}
