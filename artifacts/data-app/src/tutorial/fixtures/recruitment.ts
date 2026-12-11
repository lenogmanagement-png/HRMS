/**
 * Recruitment Requests (RRF): the register, and the first three of the seven
 * workflow stages: create the request, C-Level approval and HR
 * acknowledgement, then adding a candidate. Later stages (documents,
 * interviews, offer signatures, onboarding) are not part of a lesson yet.
 *
 * On the real system each stage belongs to a different person. In a lesson
 * the learner may act for each of them, and every signature is a DEMO image
 * drawn in the browser.
 */
import { created, nowIso, ok, type Json, type Routes, type SandboxContext, type SandboxResponse } from "../sandbox-kit";
import type { CapturedAnswers } from "./captured";

type Row = Json & { id: number };
const BASE = "/api/hrms/recruitment";
const FLOW = `${BASE}/rrf-workflow`;
/** The C-Level approver the lesson names; the learner acts for them. */
export const DEMO_CLEVEL = { id: 900811, name: "DEMO Rosli Ahmad", position: "Chief Operating Officer" };

function demoSignature(name: string): string | null {
  if (typeof document === "undefined") return null;
  try {
    const c = document.createElement("canvas");
    c.width = 320;
    c.height = 80;
    const g = c.getContext("2d");
    if (!g) return null;
    g.fillStyle = "#1e3a8a";
    g.font = "italic 30px cursive, serif";
    g.textBaseline = "middle";
    g.fillText(name.replace(/^DEMO\s*/, ""), 10, 34);
    g.font = "bold 12px sans-serif";
    g.fillStyle = "#6b7280";
    g.fillText("DEMO SIGNATURE · TUTORIAL ONLY", 10, 68);
    return c.toDataURL("image/png");
  } catch {
    return null;
  }
}

const refuse = (status: number, error: string): SandboxResponse => ({ status, body: { error } });

export function registerRecruitment(routes: Routes, ctx: SandboxContext, cap: CapturedAnswers): void {
  const requests = cap.body<Row[]>(`${BASE}/requests`);
  const summary = cap.body<Json & { byStatus: { status: string; count: number }[] }>(`${BASE}/summary`);
  const config = cap.body<Json & { users: Json[]; companies: Row[]; departments: Row[]; grades: Row[] }>(`${FLOW}/config`);
  const me = { id: Number(ctx.user.id), name: ctx.userName, position: (ctx.user.position as string | null) ?? null };
  config.users = [me, DEMO_CLEVEL, ...config.users];
  const flows = new Map<number, Json & { flow: Row; request: Row; candidates: Json[]; signatures: Json[]; events: Json[] }>();
  let nextId = 990001;

  const permissions = () => ({
    hr: true,
    requester: true,
    cLevel: true,
    viewOnly: false,
    actingUserId: me.id,
    hasSigningSignature: true,
    adminEdit: null,
  });
  const view = (rrfId: number) => {
    const f = flows.get(rrfId)!;
    return { fulfilment: { joined: 0, remaining: f.request.headcount }, ...f, permissions: permissions() };
  };
  const listRow = (rrfId: number) => requests.find((r) => r.id === rrfId);
  const syncList = (rrfId: number) => {
    const f = flows.get(rrfId)!;
    const row = listRow(rrfId);
    if (row) row.workflow = { rrfId, stage: f.flow.stage, status: f.flow.status };
  };

  routes.get(`${BASE}/requests`, () => requests);
  routes.get(`${BASE}/summary`, () => summary);
  routes.get(`${FLOW}/config`, () => config);

  routes.add("POST", `${FLOW}/requests`, (req) => {
    const b = req.body ?? {};
    const company = config.companies.find((c) => c.id === Number(b.companyId));
    const dept = config.departments.find((d) => d.id === Number(b.departmentId));
    if (!company || !dept) return refuse(400, "Choose an active hiring company and department");
    if (Number(b.approverId) === me.id)
      return refuse(400, "Choose a different approver. Self-approval requires an existing C-Level assignment for this company and department");
    const grade = config.grades.find((g) => g.id === Number(b.gradeId));
    const id = nextId++;
    const now = nowIso();
    const request: Row = {
      id,
      rrfNo: String(b.rrfNo ?? ""),
      position: String(b.position ?? ""),
      workLocation: b.workLocation || null,
      companyId: company.id,
      companyName: company.name,
      companyCode: company.code,
      departmentId: dept.id,
      departmentName: dept.name,
      gradeId: grade?.id ?? null,
      gradeCode: grade?.code ?? null,
      level: grade?.level ?? null,
      employmentType: b.employmentType ?? null,
      headcount: Number(b.headcount) || 1,
      requestedDate: b.requestedDate || null,
      deadline: b.deadline || null,
      status: "open",
      closedDate: null,
      filledEmployeeId: null,
      filledEmployeeName: null,
      filledEmployeeCode: null,
      filledName: null,
      requestedBy: me.name,
      remark: b.remark || null,
      createdAt: now,
      updatedAt: now,
      daysToFill: null,
      filledByName: null,
      filledByLinked: false,
      gradeLabel: grade?.code ?? null,
      companyLabel: company.code,
      delayed: false,
      displayStatus: "open",
      daysLate: null,
      fulfilments: [],
    };
    const flow: Row = {
      id,
      rrfId: id,
      requesterId: me.id,
      approverId: Number(b.approverId),
      stage: 2,
      status: "pending_approval",
      version: 1,
      approvalRound: 1,
      hrAcknowledgedBy: null,
      createdAt: now,
    };
    flows.set(id, { flow, request, candidates: [], signatures: [], events: [] });
    requests.unshift({ ...request });
    syncList(id);
    const open = summary.byStatus.find((s) => s.status === "open");
    if (open) open.count += 1;
    return created({ rrfId: id });
  });

  routes.add("GET", `${FLOW}/requests/:id`, (_req, m) =>
    flows.has(Number(m[1])) ? ok(view(Number(m[1]))) : refuse(404, "This RRF has no seven-stage workflow yet"),
  );

  routes.add("POST", `${FLOW}/requests/:id/actions/:action`, (req, m) => {
    const f = flows.get(Number(m[1]));
    if (!f) return refuse(404, "Recruitment request not found");
    const b = req.body ?? {};
    if (Number(b.version) !== Number(f.flow.version))
      return refuse(409, "This request changed since you opened it. Reload and try again.");
    const action = m[2];
    const input = (b.input ?? {}) as Json;
    const at = nowIso();
    if (action === "approve-request") {
      if (f.flow.status !== "pending_approval") return refuse(409, "Request is not awaiting C-Level approval");
      f.signatures.push({
        id: nextId++,
        flowId: f.flow.id,
        recommendationId: null,
        round: f.flow.approvalRound,
        slot: "rrf_approved",
        actorId: me.id,
        snapshot: { name: DEMO_CLEVEL.name, position: DEMO_CLEVEL.position, image: demoSignature(DEMO_CLEVEL.name) },
        createdAt: at,
      });
      f.flow.status = "pending_hr_acknowledgement";
    } else if (action === "return-request") {
      if (f.flow.status !== "pending_approval") return refuse(409, "Request is not awaiting approval");
      f.flow.status = "request_revision";
    } else if (action === "revise-request") {
      if (f.flow.status !== "request_revision") return refuse(409, "RRF must be returned for revision");
      Object.assign(f.request, input);
      f.flow.approvalRound = Number(f.flow.approvalRound) + 1;
      f.flow.status = "pending_approval";
    } else if (action === "acknowledge") {
      if (f.flow.status !== "pending_hr_acknowledgement") return refuse(409, "C-Level approval must precede HR acknowledgement");
      f.flow.hrAcknowledgedBy = me.id;
      f.flow.stage = 3;
      f.flow.status = "recruiting";
    } else if (action === "add-candidate") {
      if (!f.flow.hrAcknowledgedBy) return refuse(409, "HR acknowledgement is required first");
      const id = nextId++;
      f.candidates.push({
        id,
        flowId: f.flow.id,
        applicationId: id,
        stage: 3,
        status: "documents",
        version: 1,
        staffData: null,
        createdAt: at,
        person: { id, fullName: input.fullName, email: input.email, phone: input.phone, createdAt: at },
        employeeId: null,
        documents: [],
        interviews: [],
        tasks: [],
        recommendations: [],
        report: null,
      });
    } else {
      return refuse(409, "This step is not part of the tutorial yet.");
    }
    f.events.unshift({ id: nextId++, flowId: f.flow.id, action, actorId: me.id, createdAt: at, data: input });
    f.flow.version = Number(f.flow.version) + 1;
    syncList(f.flow.id);
    return ok({ ok: true });
  });
}
