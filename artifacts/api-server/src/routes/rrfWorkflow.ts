import { Router, raw, type IRouter, type Request } from "express";
import { and, eq, desc, sql, inArray } from "drizzle-orm";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod/v4";
import * as S from "@workspace/db";
import { requireModule, isModuleViewOnly } from "../middlewares/auth";
import {
  recruitmentAdmin,
  recruitmentDelegate,
  parseRecruitmentDelegation,
} from "../lib/recruitmentDelegation";
import { validSignatureImage } from "../lib/signature-image";
import { validateRecruitmentDocument } from "../lib/recruitmentWorkflow";
const router: IRouter = Router(),
  base = "/hrms/recruitment/rrf-workflow";
router.use(base, requireModule("hrms"), (_q, r, n) => {
  r.set("Cache-Control", "private, no-store");
  n();
});
router.use(base, async (_req, res, next) => {
  const ready = await S.db.execute(
    sql`select to_regclass('hrms_rrf_flows') is not null as ready`,
  );
  if (!ready.rows[0]?.ready) {
    res.status(503).json({
      error:
        "The additive seven-stage recruitment migration is required. Run the reviewed recruitment migration installer for this environment.",
    });
    return;
  }
  next();
});
router.use(base, async (req, _res, next) => {
  const d = parseRecruitmentDelegation(req);
  if (d) {
    await user(S.db, req.user!.id);
    await user(S.db, d.userId);
    if (
      req.method !== "GET" &&
      !/\/requests\/\d+\/actions\/[^/]+$/.test(req.path) &&
      !req.path.includes("/documents")
    )
      fail(
        "Admin edit mode applies to existing RRF workflow actions. Disable it before changing setup or creating an RRF.",
        400,
      );
  }
  next();
});
const fail = (m: string, status = 400): never => {
  throw Object.assign(new Error(m), { status });
};
function must(v: unknown, m: string, status = 400): asserts v {
  if (!v) fail(m, status);
}
const id = z.number().int().positive(),
  text = z.string().trim().min(1).max(10000),
  day = z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine(
      (v) =>
        !isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v,
      "Invalid date",
    );
const empty = z.object({}).strict();
const hash = (v: unknown) =>
  createHash("sha256").update(JSON.stringify(v)).digest("hex");
const activeGrants = (tx: any, userId: number) =>
  tx
    .select()
    .from(S.recruitmentAssignments)
    .where(
      and(
        eq(S.recruitmentAssignments.userId, userId),
        eq(S.recruitmentAssignments.active, true),
      ),
    );
const scoped = (g: any, r: any) =>
  g.companyId === r.companyId &&
  (g.departmentId === null || g.departmentId === r.departmentId);
const has = (gs: any[], r: any, role: string) =>
  gs.some((g) => scoped(g, r) && g.responsibility === role);
const hr = (gs: any[], r: any) => has(gs, r, "hr");
async function user(tx: any, userId: number) {
  const [u] = await tx
    .select()
    .from(S.usersTable)
    .where(eq(S.usersTable.id, userId));
  must(
    u &&
      u.status === "approved" &&
      !isModuleViewOnly(u, "hrms") &&
      (u.role === "super_admin" ||
        u.role === "hr_super_admin" ||
        u.moduleAccess === null ||
        u.moduleAccess.includes("hrms")),
    "Assigned user must have approved HRMS edit access",
  );
  return u;
}
async function notify(
  tx: any,
  f: any,
  r: any,
  message: string,
  extra: number[] = [],
) {
  const gs = await tx
    .select()
    .from(S.recruitmentAssignments)
    .where(eq(S.recruitmentAssignments.active, true));
  const recipients = new Set<number>([
    f.requesterId,
    f.approverId,
    ...extra,
    ...gs
      .filter((g: any) => scoped(g, r) && g.responsibility === "hr")
      .map((g: any) => g.userId),
  ]);
  for (const recipientId of recipients)
    await tx
      .insert(S.rrfNotifications)
      .values({ flowId: f.id, recipientId, message });
}
async function sign(
  tx: any,
  f: any,
  req: Request,
  slot: string,
  recommendationId: number | null = null,
  round = f.approvalRound,
  automatic = false,
) {
  const u = await user(tx, req.user!.id);
  const delegation = recruitmentDelegate(req);
  const principal = delegation ? await user(tx, delegation.userId) : u;
  const [signature] = await tx
    .select()
    .from(S.userSignaturesTable)
    .where(eq(S.userSignaturesTable.userId, u.id));
  must(
    automatic || validSignatureImage(signature?.image),
    "A saved signature is required. Ask a Super Admin to upload your signature in User Management before signing.",
  );
  await tx.insert(S.rrfSignatures).values({
    flowId: f.id,
    recommendationId,
    round,
    slot,
    actorId: u.id,
    snapshot: {
      name: `${u.firstName} ${u.lastName}`,
      position: u.position,
      image: validSignatureImage(signature?.image) ? signature.image : null,
      signatureUserId: u.id,
      signatureUpdatedAt: signature?.updatedAt ?? null,
      automatic,
      attestation: delegation
        ? "Signed by administrator on behalf of the assigned person"
        : "Signed by the authenticated user",
      ...(delegation
        ? {
            onBehalfOf: {
              id: principal.id,
              name: `${principal.firstName} ${principal.lastName}`,
              position: principal.position,
            },
            adminReason: delegation.reason,
          }
        : {}),
    },
  });
}
async function context(tx: any, rrfId: number, req: Request, lock = false) {
  let query = tx.select().from(S.rrfFlows).where(eq(S.rrfFlows.rrfId, rrfId));
  if (lock) query = query.for("update");
  const [f] = await query;
  must(
    f,
    "This historical RRF has no seven-stage workflow. Start it explicitly to preserve its history.",
    404,
  );
  const [r] = await tx
    .select()
    .from(S.hrmsRecruitmentRequestsTable)
    .where(eq(S.hrmsRecruitmentRequestsTable.id, rrfId));
  must(r, "RRF not found", 404);
  const delegation = recruitmentDelegate(req),
    effectiveUid = delegation?.userId ?? req.user!.id;
  const gs = await activeGrants(tx, effectiveUid),
    uid = effectiveUid;
  const reviewer = await tx
    .select({ id: S.rrfRecommendations.id })
    .from(S.rrfRecommendations)
    .innerJoin(
      S.rrfCandidates,
      eq(S.rrfCandidates.id, S.rrfRecommendations.candidateFlowId),
    )
    .where(
      and(
        eq(S.rrfCandidates.flowId, f.id),
        eq(S.rrfRecommendations.reviewerId, uid),
      ),
    );
  const party =
    (f.requesterId === uid && gs.some((g: any) => scoped(g, r))) ||
    f.approverId === uid ||
    hr(gs, r);
  must(
    party ||
      reviewer.length ||
      (!delegation && recruitmentAdmin(req.user!.role)) ||
      has(gs, r, "administrator"),
    "RRF access denied",
    403,
  );
  return {
    f,
    r,
    gs,
    uid: req.user!.id,
    effectiveUid,
    delegation,
    party,
    isHr: hr(gs, r),
    isRequester: f.requesterId === uid && gs.some((g: any) => scoped(g, r)),
    isClevel: f.approverId === uid,
  };
}
async function event(
  tx: any,
  c: any,
  action: string,
  key: string,
  input: unknown,
  candidateFlowId: number | null = null,
  data: Record<string, any> = {},
) {
  await tx.insert(S.rrfEvents).values({
    flowId: c.f.id,
    candidateFlowId,
    actorId: c.uid,
    action,
    requestKey: key,
    inputHash: hash({
      action,
      input,
      candidateFlowId,
      ...(c.delegation ? { delegation: c.delegation } : {}),
    }),
    data: {
      ...data,
      ...(c.delegation
        ? {
            adminEdit: {
              onBehalfOfUserId: c.effectiveUid,
              reason: c.delegation.reason,
              administratorId: c.uid,
            },
          }
        : {}),
    },
  });
}
router.get(base + "/config", async (req, res) => {
  const gs = await activeGrants(
      S.db,
      recruitmentDelegate(req)?.userId ?? req.user!.id,
    ),
    admin = recruitmentAdmin(req.user!.role);
  const effectiveUid = recruitmentDelegate(req)?.userId ?? req.user!.id;
  const appointedRequests = await S.db
    .select({ companyId: S.hrmsRecruitmentRequestsTable.companyId })
    .from(S.rrfFlows)
    .innerJoin(
      S.hrmsRecruitmentRequestsTable,
      eq(S.hrmsRecruitmentRequestsTable.id, S.rrfFlows.rrfId),
    )
    .where(eq(S.rrfFlows.approverId, effectiveUid));
  const companies = (await S.db.select().from(S.companiesTable)).filter(
    (c) =>
      admin ||
      gs.some((g: any) => g.companyId === c.id) ||
      appointedRequests.some((r) => r.companyId === c.id),
  );
  const departments = await S.db.select().from(S.hrmsDepartmentsTable),
    grades = await S.db
      .select({
        id: S.hrmsGradesTable.id,
        code: S.hrmsGradesTable.code,
        level: S.hrmsGradesTable.level,
      })
      .from(S.hrmsGradesTable);
  const users = (
    await S.db
      .select({
        id: S.usersTable.id,
        firstName: S.usersTable.firstName,
        lastName: S.usersTable.lastName,
        position: S.usersTable.position,
        status: S.usersTable.status,
        moduleAccess: S.usersTable.moduleAccess,
        moduleViewOnly: S.usersTable.moduleViewOnly,
        role: S.usersTable.role,
      })
      .from(S.usersTable)
      .where(eq(S.usersTable.status, "approved"))
  )
    .filter(
      (u) =>
        !isModuleViewOnly(u as any, "hrms") &&
        (u.role === "super_admin" ||
          u.role === "hr_super_admin" ||
          u.moduleAccess === null ||
          u.moduleAccess.includes("hrms")),
    )
    .map(({ id, firstName, lastName, position }) => ({
      id,
      name: `${firstName} ${lastName}`,
      position,
    }));
  const assignments = (
    await S.db
      .select()
      .from(S.recruitmentAssignments)
      .where(eq(S.recruitmentAssignments.active, true))
  ).filter(
    (g) =>
      admin ||
      gs.some(
        (x: any) =>
          x.companyId === g.companyId &&
          (x.departmentId === null ||
            g.departmentId === null ||
            x.departmentId === g.departmentId),
      ),
  );
  const checklists = (await S.db.select().from(S.rrfChecklists)).filter(
    (t) =>
      admin ||
      gs.some(
        (g: any) =>
          scoped(g, t) && ["hr", "administrator"].includes(g.responsibility),
      ),
  );
  const notifications = await S.db
    .select()
    .from(S.rrfNotifications)
    .where(eq(S.rrfNotifications.recipientId, req.user!.id))
    .orderBy(desc(S.rrfNotifications.id))
    .limit(100);
  const flows = (await S.db.select().from(S.rrfFlows)).filter((f) =>
    notifications.some((n) => n.flowId === f.id),
  );
  const existingCandidates = (
    await S.db
      .select({
        candidate: S.recruitmentCandidates,
        application: S.recruitmentApplications,
      })
      .from(S.recruitmentCandidates)
      .innerJoin(
        S.recruitmentApplications,
        eq(S.recruitmentApplications.candidateId, S.recruitmentCandidates.id),
      )
  ).filter((x) => hr(gs, x.application));
  res.json({
    candidates: [
      ...new Map(
        existingCandidates.map((x) => [
          x.candidate.id,
          { id: x.candidate.id, name: x.candidate.fullName },
        ]),
      ).values(),
    ],
    companies,
    departments,
    grades,
    users: companies.length ? users : [],
    assignments,
    checklists,
    grants: gs,
    canAdminister:
      req.user!.role === "super_admin" ||
      gs.some((g: any) => g.responsibility === "administrator"),
    notifications: notifications.map((n) => ({
      ...n,
      rrfId: flows.find((f) => f.id === n.flowId)?.rrfId,
    })),
  });
});
router.post(base + "/notifications/:id/read", async (req, res) => {
  await S.db
    .update(S.rrfNotifications)
    .set({ read: true })
    .where(
      and(
        eq(S.rrfNotifications.id, Number(req.params.id)),
        eq(S.rrfNotifications.recipientId, req.user!.id),
      ),
    );
  res.json({ ok: true });
});
const checklist = z
  .object({
    companyId: id,
    departmentId: id.nullable(),
    classification: z.enum(["FTE", "ICS"]),
    name: text,
    items: z
      .array(
        z
          .object({
            title: text,
            category: text,
            required: z.boolean(),
            evidenceRequired: z.boolean(),
          })
          .strict(),
      )
      .min(1)
      .max(100),
  })
  .strict()
  .refine(
    (x) => x.items.some((t) => t.required),
    "At least one required checklist item is necessary",
  );
router.post(base + "/checklists", async (req, res) => {
  const p = checklist.parse(req.body),
    gs = await activeGrants(S.db, req.user!.id);
  must(
    req.user!.role === "super_admin" ||
      hr(gs, p) ||
      has(gs, p, "administrator"),
    "Checklist management requires scoped HR or administrator",
    403,
  );
  const [result] = await S.db
    .insert(S.rrfChecklists)
    .values({ ...p, createdBy: req.user!.id })
    .returning();
  res.status(201).json(result);
});
router.post(base + "/checklists/:id/archive", async (req, res) => {
  empty.parse(req.body);
  const [t] = await S.db
    .select()
    .from(S.rrfChecklists)
    .where(eq(S.rrfChecklists.id, Number(req.params.id)));
  must(t, "Checklist not found", 404);
  const gs = await activeGrants(S.db, req.user!.id);
  must(
    req.user!.role === "super_admin" ||
      hr(gs, t) ||
      has(gs, t, "administrator"),
    "Checklist access denied",
    403,
  );
  await S.db
    .update(S.rrfChecklists)
    .set({ active: false, archivedBy: req.user!.id, archivedAt: new Date() })
    .where(eq(S.rrfChecklists.id, t.id));
  res.json({ ok: true });
});
const create = z
  .object({
    rrfNo: text,
    position: text,
    companyId: id,
    departmentId: id,
    gradeId: id.nullish(),
    workLocation: text,
    employmentType: z.enum(["Contract", "Permanent"]),
    headcount: z.number().int().min(1).max(999),
    requestedDate: day,
    deadline: day.nullish(),
    remark: z.string().max(10000).optional(),
    approverId: id,
    requesterId: id.optional(),
  })
  .strict();
async function createFlow(
  tx: any,
  p: z.infer<typeof create>,
  req: Request,
  legacyId?: number,
) {
  const gs = await activeGrants(tx, req.user!.id);
  must(
    req.user!.role === "super_admin" ||
      ["hr", "requester", "c_level", "administrator"].some((role) =>
        has(gs, p, role),
      ),
    "Request creation requires a scoped recruitment assignment",
    403,
  );
  const [company] = await tx
    .select()
    .from(S.companiesTable)
    .where(eq(S.companiesTable.id, p.companyId));
  const [department] = await tx
    .select()
    .from(S.hrmsDepartmentsTable)
    .where(eq(S.hrmsDepartmentsTable.id, p.departmentId));
  must(
    company?.active === 1 && department?.active === 1,
    "Choose an active hiring company and department",
  );
  await user(tx, p.approverId);
  const requesterId = legacyId ? p.requesterId! : req.user!.id;
  const requester = await user(tx, requesterId);
  must(
    requesterId !== p.approverId ||
      has(await activeGrants(tx, requesterId), p, "c_level"),
    "Choose a different approver. Self-approval requires an existing C-Level assignment for this company and department",
  );
  if (legacyId)
    must(
      (await activeGrants(tx, requesterId)).some((g: any) => scoped(g, p)),
      "Requester needs company and department access",
    );
  const { approverId, requesterId: _ignored, ...payload } = p;
  let r: any;
  if (legacyId) {
    must(
      req.user!.role === "super_admin" || hr(gs, p),
      "Only HR or a super administrator may explicitly start a historical RRF",
      403,
    );
    [r] = await tx
      .select()
      .from(S.hrmsRecruitmentRequestsTable)
      .where(eq(S.hrmsRecruitmentRequestsTable.id, legacyId))
      .for("update");
    must(
      r && r.status === "open",
      "Only an open historical RRF may enter the new workflow",
    );
    must(
      !r.companyId || r.companyId === p.companyId,
      "Historical company cannot be reassigned",
    );
    must(
      !r.departmentId || r.departmentId === p.departmentId,
      "Historical department cannot be reassigned",
    );
    const apps = await tx
      .select()
      .from(S.recruitmentApplications)
      .where(eq(S.recruitmentApplications.rrfId, r.id));
    must(
      !apps.length,
      "This RRF already has historical applications; retain its existing workflow",
    );
    await tx
      .update(S.hrmsRecruitmentRequestsTable)
      .set({ companyId: p.companyId, departmentId: p.departmentId })
      .where(eq(S.hrmsRecruitmentRequestsTable.id, r.id));
  } else
    [r] = await tx
      .insert(S.hrmsRecruitmentRequestsTable)
      .values({
        ...payload,
        status: "open",
        requestedBy: `${requester.firstName} ${requester.lastName}`,
      })
      .returning();
  const self =
    req.user!.id === requesterId &&
    requesterId === p.approverId &&
    has(await activeGrants(tx, requesterId), p, "c_level");
  const [f] = await tx
    .insert(S.rrfFlows)
    .values({
      rrfId: r.id,
      requesterId,
      approverId: p.approverId,
      status: self ? "pending_hr_acknowledgement" : "pending_approval",
    })
    .returning();
  if (self) await sign(tx, f, req, "rrf_approved", null, 1, true);
  await event(tx, { f, uid: req.user!.id }, "create", `create-${f.id}`, p);
  await notify(
    tx,
    f,
    p,
    self
      ? "RRF automatically approved by its assigned C-Level requester. HR acknowledgement required."
      : "New RRF awaiting departmental C-Level approval.",
  );
  return { rrfId: r.id };
}
router.post(base + "/requests", async (req, res) => {
  const p = create.parse(req.body);
  must(!p.requesterId, "New requests must use the authenticated requester");
  res.status(201).json(await S.db.transaction((tx) => createFlow(tx, p, req)));
});
router.post(base + "/requests/:id/start", async (req, res) => {
  const p = req.body; // Parsed with the same strict request schema; requester is mandatory for adoption.
  const input = create.parse(p);
  must(input.requesterId, "Select the original requester explicitly");
  res.json(
    await S.db.transaction((tx) =>
      createFlow(tx, input, req, Number(req.params.id)),
    ),
  );
});
router.get(base + "/requests/:id", async (req, res) => {
  const result = await S.db.transaction(async (tx) => {
    const c = await context(tx, Number(req.params.id), req),
      { f, r, gs, effectiveUid: uid } = c;
    let candidates: any[] = await tx
      .select()
      .from(S.rrfCandidates)
      .where(eq(S.rrfCandidates.flowId, f.id));
    const out: any[] = [];
    for (const candidate of candidates) {
      const recommendations = await tx
        .select()
        .from(S.rrfRecommendations)
        .where(eq(S.rrfRecommendations.candidateFlowId, candidate.id))
        .orderBy(desc(S.rrfRecommendations.version));
      const delegated = recommendations.some((x) => x.reviewerId === uid);
      if (!c.party && !delegated) continue;
      const [app] = await tx
        .select()
        .from(S.recruitmentApplications)
        .where(eq(S.recruitmentApplications.id, candidate.applicationId));
      const [person] = await tx
        .select()
        .from(S.recruitmentCandidates)
        .where(eq(S.recruitmentCandidates.id, app.candidateId));
      const sensitive = gs.some(
        (g: any) =>
          scoped(g, r) &&
          g.sensitive &&
          ["hr", "c_level"].includes(g.responsibility),
      );
      const docs = (
        await tx
          .select({
            id: S.recruitmentDocuments.id,
            kind: S.recruitmentDocuments.kind,
            fileName: S.recruitmentDocuments.fileName,
            version: S.recruitmentDocuments.version,
            verifiedBy: S.recruitmentDocuments.verifiedBy,
            verifiedAt: S.recruitmentDocuments.verifiedAt,
            createdAt: S.recruitmentDocuments.createdAt,
          })
          .from(S.recruitmentDocuments)
          .where(eq(S.recruitmentDocuments.applicationId, app.id))
      ).filter((d) => !["identity", "medical"].includes(d.kind) || sensitive);
      const interviews = await tx
        .select()
        .from(S.recruitmentInterviews)
        .where(eq(S.recruitmentInterviews.applicationId, app.id))
        .orderBy(desc(S.recruitmentInterviews.id));
      const tasks = await tx
        .select()
        .from(S.recruitmentTasks)
        .where(eq(S.recruitmentTasks.applicationId, app.id));
      const [report] = await tx
        .select({ id: S.rrfReports.id, snapshot: S.rrfReports.snapshot })
        .from(S.rrfReports)
        .where(eq(S.rrfReports.candidateFlowId, candidate.id));
      out.push({
        ...candidate,
        staffData:
          c.isHr && candidate.staffData
            ? {
                ...candidate.staffData,
                nric: sensitive ? candidate.staffData.nric : undefined,
              }
            : null,
        person,
        employeeId: app.employeeId,
        documents: docs,
        interviews,
        tasks,
        recommendations: recommendations.filter(
          (x) => c.party || x.reviewerId === uid,
        ),
        report:
          c.party || recommendations[0]?.reviewerId === uid
            ? (report ?? null)
            : null,
      });
    }
    const signatures = await tx
      .select()
      .from(S.rrfSignatures)
      .where(eq(S.rrfSignatures.flowId, f.id));
    const events = await tx
      .select()
      .from(S.rrfEvents)
      .where(eq(S.rrfEvents.flowId, f.id))
      .orderBy(desc(S.rrfEvents.id));
    const fills = await tx
      .select()
      .from(S.recruitmentFulfilments)
      .where(eq(S.recruitmentFulfilments.rrfId, r.id));
    const legacy =
      (r.filledEmployeeId &&
        !fills.some((x) => x.employeeId === r.filledEmployeeId)) ||
      (!r.filledEmployeeId && r.filledName)
        ? 1
        : 0;
    const [signingSignature] = await tx
      .select({ image: S.userSignaturesTable.image })
      .from(S.userSignaturesTable)
      .where(eq(S.userSignaturesTable.userId, req.user!.id));
    return {
      fulfilment: {
        joined: fills.length + legacy,
        remaining: Math.max(0, r.headcount - fills.length - legacy),
      },
      flow: f,
      request: r,
      candidates: out,
      signatures: signatures.filter(
        (s) =>
          !s.recommendationId ||
          out.some((x) =>
            x.recommendations.some((r: any) => r.id === s.recommendationId),
          ),
      ),
      events: events.filter(
        (e) => c.party || out.some((x) => x.id === e.candidateFlowId),
      ),
      permissions: {
        hr: c.isHr,
        requester: c.isRequester,
        cLevel: c.isClevel,
        viewOnly: isModuleViewOnly(req.user!, "hrms"),
        actingUserId: c.effectiveUid,
        hasSigningSignature: validSignatureImage(signingSignature?.image),
        adminEdit: c.delegation
          ? {
              administratorId: c.uid,
              onBehalfOfUserId: c.effectiveUid,
              reason: c.delegation.reason,
            }
          : null,
      },
    };
  });
  res.json(result);
});
const money = z
  .string()
  .regex(/^\d{1,8}(\.\d{1,2})?$/, "Enter an RM amount with up to two decimals");
const schemas = {
  "approve-request": empty,
  acknowledge: empty,
  "return-request": z.object({ remarks: text }).strict(),
  "revise-request": z
    .object({
      position: text,
      workLocation: text,
      headcount: z.number().int().min(1).max(999),
      deadline: day.nullable(),
      remark: text,
    })
    .strict(),
  "add-existing-candidate": z
    .object({ candidateId: id, source: text })
    .strict(),
  "add-candidate": z
    .object({ fullName: text, email: z.email(), phone: text, source: text })
    .strict(),
  "select-interview": empty,
  schedule: z
    .object({
      scheduledAt: z.iso.datetime({ offset: true }),
      durationMinutes: z.number().int().min(15).max(480),
      mode: z.enum(["physical", "online"]),
      venue: text,
      timeZone: text,
    })
    .strict(),
  interviewed: z.object({ remarks: text }).strict(),
  "select-offer": empty,
  recommend: z
    .object({
      result: z.enum(["kiv", "second_interview", "to_be_employed"]),
      outcome: text,
      recommendation: text,
      designation: text,
      startingSalary: money,
      commencementDate: day,
      siteAllowance: money,
      transportAllowance: money,
      relocationAllowance: money,
      otherTerms: z.string().max(10000),
      reviewerId: id,
    })
    .strict(),
  "sign-interviewed": z.object({ confirmed: z.literal(true) }).strict(),
  "sign-reviewed": z.object({ confirmed: z.literal(true) }).strict(),
  "sign-approved": z.object({ confirmed: z.literal(true) }).strict(),
  "return-recommendation": z.object({ remarks: text }).strict(),
  reactivate: z.object({ remarks: text }).strict(),
  "correct-staff": z
    .object({
      empCode: z.string().trim().min(1).max(100),
      nric: z.string().trim().min(3).max(100),
      mode: z.enum(["create", "link"]),
      employeeId: id.nullable(),
      mappingReason: text,
    })
    .strict(),
  "initiate-onboarding": z
    .object({
      checklistId: id,
      classification: z.enum(["FTE", "ICS"]),
      empCode: z.string().trim().min(1).max(100),
      nric: z.string().trim().min(3).max(100),
      contractEndDate: day.nullable(),
      mappingReason: text,
      mode: z.enum(["create", "link"]),
      employeeId: id.nullable(),
    })
    .strict(),
  "update-task": z
    .object({
      taskId: id,
      status: z.enum([
        "not_started",
        "in_progress",
        "blocked",
        "completed",
        "not_applicable",
      ]),
      remarks: z.string().max(10000),
      documentId: id.nullable(),
    })
    .strict(),
  "complete-onboarding": z
    .object({ joinedOn: day, confirmed: z.literal(true) })
    .strict(),
  finalise: z.object({ confirmed: z.literal(true) }).strict(),
  "verify-document": z.object({ documentId: id, remarks: text }).strict(),
} as const;
router.post(base + "/requests/:id/actions/:action", async (req, res) => {
  const action = String(req.params.action) as keyof typeof schemas;
  must(action in schemas, "Unknown workflow action", 404);
  const body = z
      .object({
        version: z.number().int().positive(),
        requestKey: z.uuid(),
        candidateId: id.nullable().optional(),
        input: z.unknown(),
      })
      .strict()
      .parse(req.body),
    p: any = schemas[action].parse(body.input);
  res.json(
    await S.db.transaction(async (tx) => {
      const c = await context(tx, Number(req.params.id), req, true),
        { f, r, uid } = c;
      const previous = await tx
        .select()
        .from(S.rrfEvents)
        .where(
          and(
            eq(S.rrfEvents.flowId, f.id),
            eq(S.rrfEvents.requestKey, body.requestKey),
          ),
        );
      if (previous.length) {
        must(
          previous[0].actorId === uid &&
            previous[0].inputHash ===
              hash({
                action,
                input: p,
                candidateFlowId: body.candidateId ?? null,
                ...(c.delegation ? { delegation: c.delegation } : {}),
              }),
          "Idempotency key already used for a different action",
          409,
        );
        return { ok: true, replayed: true };
      }
      must(
        f.version === body.version,
        "This RRF changed. Refresh before continuing.",
        409,
      );
      must(
        !["completed", "cancelled"].includes(r.status),
        "This RRF is closed",
        409,
      );
      const [cand] = body.candidateId
        ? await tx
            .select()
            .from(S.rrfCandidates)
            .where(
              and(
                eq(S.rrfCandidates.id, body.candidateId),
                eq(S.rrfCandidates.flowId, f.id),
              ),
            )
            .for("update")
        : [];
      if (body.candidateId) must(cand, "Candidate not found", 404);
      const requireHr = () =>
          must(c.isHr, "Scoped HR responsibility is required", 403),
        requester = () =>
          must(
            c.isRequester,
            "Only the recorded requester may perform this action",
            403,
          ),
        clevel = () =>
          must(
            c.isClevel,
            "Only the explicitly assigned C-Level may approve",
            403,
          ),
        stage = (n: number) =>
          must(
            cand && cand.stage === n && f.hrAcknowledgedBy,
            "Candidate is not at the required stage",
          );
      let nextStage = f.stage,
        rootStatus = f.status;
      let data: Record<string, any> = {};
      const updateCandidate = async (values: any) => {
        await tx
          .update(S.rrfCandidates)
          .set({ ...values, version: cand!.version + 1 })
          .where(eq(S.rrfCandidates.id, cand!.id));
        if (values.stage) nextStage = Math.max(nextStage, values.stage);
      };
      const latestRec = async () => {
        stage(5);
        const [rec] = await tx
          .select()
          .from(S.rrfRecommendations)
          .where(eq(S.rrfRecommendations.candidateFlowId, cand!.id))
          .orderBy(desc(S.rrfRecommendations.version))
          .limit(1);
        must(rec, "Save the interview recommendation first");
        return rec;
      };
      if (action === "approve-request") {
        clevel();
        must(
          f.status === "pending_approval",
          "Request is not awaiting C-Level approval",
        );
        await sign(tx, f, req, "rrf_approved");
        rootStatus = "pending_hr_acknowledgement";
        await notify(tx, f, r, "RRF approved. HR acknowledgement is required.");
      }
      if (action === "return-request") {
        clevel();
        must(
          f.status === "pending_approval",
          "Request is not awaiting approval",
        );
        rootStatus = "request_revision";
        data = { remarks: p.remarks };
        await notify(tx, f, r, "RRF returned to requester for revision.");
      }
      if (action === "revise-request") {
        requester();
        must(
          f.status === "request_revision",
          "RRF must be returned for revision",
        );
        await tx
          .update(S.hrmsRecruitmentRequestsTable)
          .set({ ...p, updatedAt: new Date() })
          .where(eq(S.hrmsRecruitmentRequestsTable.id, r.id));
        await tx
          .update(S.rrfFlows)
          .set({ approvalRound: f.approvalRound + 1 })
          .where(eq(S.rrfFlows.id, f.id));
        rootStatus = "pending_approval";
        await notify(tx, f, r, "Revised RRF awaiting fresh C-Level approval.");
        data = { revision: p };
      }
      if (action === "acknowledge") {
        requireHr();
        must(
          f.status === "pending_hr_acknowledgement" && !f.hrAcknowledgedBy,
          "C-Level approval must precede HR acknowledgement",
        );
        await tx
          .update(S.rrfFlows)
          .set({ hrAcknowledgedBy: uid })
          .where(eq(S.rrfFlows.id, f.id));
        nextStage = 3;
        rootStatus = "recruiting";
        await notify(
          tx,
          f,
          r,
          "HR acknowledged the RRF. Candidate submissions are open.",
        );
      }
      if (action === "add-candidate" || action === "add-existing-candidate") {
        requireHr();
        must(f.hrAcknowledgedBy, "HR acknowledgement is required first");
        let person: typeof S.recruitmentCandidates.$inferSelect;
        if (action === "add-existing-candidate") {
          const [existing] = await tx
            .select()
            .from(S.recruitmentCandidates)
            .where(eq(S.recruitmentCandidates.id, p.candidateId));
          const applications = await tx
            .select()
            .from(S.recruitmentApplications)
            .where(eq(S.recruitmentApplications.candidateId, p.candidateId));
          must(
            existing && applications.some((a) => hr(c.gs, a)),
            "Candidate is outside authorised HR scope",
            403,
          );
          must(
            !applications.some((a) => a.rrfId === r.id),
            "This candidate already has an application under this RRF",
          );
          person = existing;
        } else {
          [person] = await tx
            .insert(S.recruitmentCandidates)
            .values({
              fullName: p.fullName,
              email: p.email,
              phone: p.phone,
              createdBy: uid,
            })
            .returning();
        }
        const [app] = await tx
          .insert(S.recruitmentApplications)
          .values({
            candidateId: person.id,
            rrfId: r.id,
            companyId: r.companyId!,
            departmentId: r.departmentId!,
            position: r.position,
            source: p.source,
            assignedUserId: c.effectiveUid,
            createdBy: uid,
            processVersion: 2,
          })
          .returning();
        const [created] = await tx
          .insert(S.rrfCandidates)
          .values({ flowId: f.id, applicationId: app.id })
          .returning();
        data = { candidateId: created.id };
        await notify(
          tx,
          f,
          r,
          `HR added candidate ${person.fullName}. Documents await requester review.`,
        );
      }
      if (action === "verify-document") {
        requireHr();
        must(cand && cand.stage < 7, "Documents cannot change after closure");
        const [doc] = await tx
          .select()
          .from(S.recruitmentDocuments)
          .where(
            and(
              eq(S.recruitmentDocuments.id, p.documentId),
              eq(S.recruitmentDocuments.applicationId, cand.applicationId),
            ),
          );
        must(doc, "Document not found");
        must(!doc.verifiedBy, "Document verification is already recorded");
        if (["identity", "medical"].includes(doc.kind))
          must(
            c.gs.some(
              (g: any) =>
                scoped(g, r) && g.responsibility === "hr" && g.sensitive,
            ),
            "Sensitive document verification requires explicit permission",
            403,
          );
        await tx
          .update(S.recruitmentDocuments)
          .set({ verifiedBy: uid, verifiedAt: new Date(), remarks: p.remarks })
          .where(eq(S.recruitmentDocuments.id, doc.id));
        data = { documentId: doc.id, remarks: p.remarks };
      }
      if (action === "select-interview") {
        requester();
        stage(3);
        const docs = await tx
          .select()
          .from(S.recruitmentDocuments)
          .where(eq(S.recruitmentDocuments.applicationId, cand!.applicationId));
        for (const kind of ["cv", "application_form"]) {
          const latest = docs
            .filter((d) => d.kind === kind)
            .sort((a, b) => b.version - a.version)[0];
          must(
            latest?.verifiedBy,
            `The latest ${kind} must be uploaded and verified by HR`,
          );
        }
        await updateCandidate({ stage: 4, status: "awaiting_schedule" });
        await notify(
          tx,
          f,
          r,
          "Requester selected a candidate for interview. HR to schedule.",
        );
      }
      if (action === "schedule") {
        requireHr();
        stage(4);
        must(
          ["awaiting_schedule", "scheduled"].includes(cand!.status),
          "Candidate must be awaiting an interview",
        );
        must(
          new Date(p.scheduledAt) > new Date(),
          "Choose a future interview time",
        );
        try {
          new Intl.DateTimeFormat("en", { timeZone: p.timeZone }).format();
        } catch {
          fail("Invalid interview time zone");
        }
        await tx.insert(S.recruitmentInterviews).values({
          applicationId: cand!.applicationId,
          scheduledAt: new Date(p.scheduledAt),
          duration: p.durationMinutes,
          status: "scheduled",
          data: { mode: p.mode, venue: p.venue, timeZone: p.timeZone },
          actorId: uid,
        });
        await updateCandidate({ status: "scheduled" });
        data = {
          scheduledAt: p.scheduledAt,
          venue: p.venue,
          timeZone: p.timeZone,
        };
        await notify(
          tx,
          f,
          r,
          `Interview scheduled for ${p.scheduledAt} (${p.timeZone}) at ${p.venue}. In-app notification; no email was sent.`,
        );
      }
      if (action === "interviewed") {
        requireHr();
        stage(4);
        const [i] = await tx
          .select()
          .from(S.recruitmentInterviews)
          .where(eq(S.recruitmentInterviews.applicationId, cand!.applicationId))
          .orderBy(desc(S.recruitmentInterviews.id))
          .limit(1);
        must(
          i &&
            i.status === "scheduled" &&
            new Date(i.scheduledAt) <= new Date(),
          "HR can mark Interviewed only after the scheduled date and time",
        );
        await tx
          .update(S.recruitmentInterviews)
          .set({ status: "interviewed" })
          .where(eq(S.recruitmentInterviews.id, i.id));
        await updateCandidate({ status: "interviewed" });
        data = { remarks: p.remarks };
        await notify(
          tx,
          f,
          r,
          "Interview marked Interviewed. Requester may select the candidate for recommendation.",
        );
      }
      if (action === "select-offer") {
        requester();
        stage(4);
        must(
          cand!.status === "interviewed",
          "Interview must be marked Interviewed by HR first",
        );
        await updateCandidate({ stage: 5, status: "recommendation_draft" });
      }
      if (action === "recommend") {
        requester();
        stage(5);
        must(
          ["recommendation_draft", "revision_requested"].includes(cand!.status),
          "Return the signed recommendation for revision before changing it",
        );
        await user(tx, p.reviewerId);
        must(
          p.reviewerId !== f.requesterId && p.reviewerId !== f.approverId,
          "Reviewed By must be a different person from requester and approving C-Level",
        );
        const previous = await tx
          .select()
          .from(S.rrfRecommendations)
          .where(eq(S.rrfRecommendations.candidateFlowId, cand!.id))
          .orderBy(desc(S.rrfRecommendations.version))
          .limit(1);
        await tx.insert(S.rrfRecommendations).values({
          candidateFlowId: cand!.id,
          version: (previous[0]?.version ?? 0) + 1,
          result: p.result,
          data: p,
          reviewerId: p.reviewerId,
          createdBy: uid,
        });
        await updateCandidate({ status: "recommendation_draft" });
      }
      if (
        [
          "sign-interviewed",
          "sign-reviewed",
          "sign-approved",
          "return-recommendation",
        ].includes(action)
      ) {
        const rec = await latestRec(),
          signatures = await tx
            .select()
            .from(S.rrfSignatures)
            .where(eq(S.rrfSignatures.recommendationId, rec.id));
        const signed = (slot: string) =>
          signatures.some((s) => s.slot === slot);
        must(
          cand!.status !== "revision_requested",
          "Save a new recommendation version before signing",
        );
        if (action === "sign-interviewed") {
          requester();
          must(
            cand!.status === "recommendation_draft",
            "Recommendation already submitted",
          );
          await sign(tx, f, req, "interviewed_by", rec.id, rec.version);
          await updateCandidate({ status: "pending_review" });
          await notify(
            tx,
            f,
            r,
            "Interview recommendation awaiting Reviewed By signature.",
            [rec.reviewerId],
          );
        }
        if (action === "sign-reviewed") {
          must(
            c.effectiveUid === rec.reviewerId,
            "Only the assigned reviewer may sign Reviewed By",
            403,
          );
          must(
            cand!.status === "pending_review" && signed("interviewed_by"),
            "Requester signature is required first",
          );
          await sign(tx, f, req, "reviewed_by", rec.id, rec.version);
          await updateCandidate({ status: "pending_c_level" });
          await notify(
            tx,
            f,
            r,
            "Interview recommendation reviewed. C-Level approval required.",
          );
        }
        if (action === "return-recommendation") {
          must(
            c.isClevel || c.effectiveUid === rec.reviewerId,
            "Only the assigned reviewer or C-Level may return",
            403,
          );
          must(
            ["pending_review", "pending_c_level"].includes(cand!.status),
            "Recommendation is not pending review or approval",
          );
          await updateCandidate({ status: "revision_requested" });
          data = { remarks: p.remarks, recommendationId: rec.id };
          await notify(
            tx,
            f,
            r,
            "Interview recommendation returned for revision. Previous signatures retained.",
          );
        }
        if (action === "sign-approved") {
          clevel();
          must(
            cand!.status === "pending_c_level" &&
              signed("interviewed_by") &&
              signed("reviewed_by"),
            "Both preceding signatures are required",
          );
          if (rec.result === "to_be_employed") {
            const slots = await tx
              .select()
              .from(S.rrfCandidates)
              .where(eq(S.rrfCandidates.flowId, f.id));
            const fulfilments = await tx
              .select()
              .from(S.recruitmentFulfilments)
              .where(eq(S.recruitmentFulfilments.rrfId, r.id));
            const reserved = slots.filter(
              (x) => x.stage >= 6 && x.status !== "completed",
            ).length;
            const legacy =
              (r.filledEmployeeId &&
                !fulfilments.some(
                  (x) => x.employeeId === r.filledEmployeeId,
                )) ||
              (!r.filledEmployeeId && r.filledName)
                ? 1
                : 0;
            must(
              reserved + fulfilments.length + legacy < r.headcount,
              "No remaining RRF headcount",
            );
            await updateCandidate({ stage: 6, status: "awaiting_checklist" });
          } else
            await updateCandidate({
              stage: rec.result === "second_interview" ? 4 : 5,
              status:
                rec.result === "second_interview" ? "awaiting_schedule" : "kiv",
            });
          await sign(tx, f, req, "approved_by", rec.id, rec.version);
          await notify(
            tx,
            f,
            r,
            `C-Level signed the interview recommendation: ${rec.result}.`,
          );
        }
      }
      if (action === "reactivate") {
        must(
          c.isHr || c.isRequester,
          "Only HR or requester may reactivate KIV",
          403,
        );
        stage(5);
        must(cand!.status === "kiv", "Only KIV candidates can be reactivated");
        await updateCandidate({ stage: 4, status: "awaiting_schedule" });
        data = { remarks: p.remarks };
      }
      if (action === "correct-staff") {
        requireHr();
        must(
          cand &&
            [6, 7].includes(cand.stage) &&
            cand.status !== "completed" &&
            cand.staffData,
          "Onboarding must be started and not finalised",
        );
        must(
          c.gs.some(
            (g: any) =>
              scoped(g, r) && g.sensitive && g.responsibility === "hr",
          ),
          "Explicit sensitive HR permission is required",
          403,
        );
        must(
          p.mode !== "link" || p.employeeId,
          "Choose the existing employee ID",
        );
        await updateCandidate({ staffData: { ...cand.staffData, ...p } });
      }
      if (action === "initiate-onboarding") {
        requireHr();
        must(
          c.gs.some(
            (g: any) =>
              scoped(g, r) && g.sensitive && g.responsibility === "hr",
          ),
          "Explicit sensitive HR permission is required for identity processing",
          403,
        );
        stage(6);
        must(
          cand!.status === "awaiting_checklist",
          "Onboarding checklist has already been started",
        );
        const [rec] = await tx
          .select()
          .from(S.rrfRecommendations)
          .where(eq(S.rrfRecommendations.candidateFlowId, cand!.id))
          .orderBy(desc(S.rrfRecommendations.version))
          .limit(1);
        must(
          rec?.result === "to_be_employed",
          "An approved employment recommendation is required",
        );
        const [signature] = await tx
          .select()
          .from(S.rrfSignatures)
          .where(
            and(
              eq(S.rrfSignatures.recommendationId, rec.id),
              eq(S.rrfSignatures.slot, "approved_by"),
            ),
          );
        must(signature, "Current recommendation requires C-Level approval");
        const [t] = await tx
          .select()
          .from(S.rrfChecklists)
          .where(eq(S.rrfChecklists.id, p.checklistId));
        must(
          t &&
            t.active &&
            t.companyId === r.companyId &&
            (t.departmentId === null || t.departmentId === r.departmentId) &&
            t.classification === p.classification,
          "Choose an active FTE/ICS checklist matching this company and department",
        );
        must(
          t.items.some((i) => i.required),
          "Checklist must contain required items",
        );
        must(
          p.classification !== "ICS" ||
            (p.contractEndDate &&
              p.contractEndDate >= rec.data.commencementDate),
          "ICS requires a contract end date on or after commencement",
        );
        must(
          p.classification !== "FTE" || p.contractEndDate === null,
          "FTE must not have a contract end date",
        );
        must(
          p.mode !== "link" || p.employeeId,
          "Choose the existing employee ID to link",
        );
        for (const item of t.items)
          await tx.insert(S.recruitmentTasks).values({
            applicationId: cand!.applicationId,
            category: item.category,
            title: item.title,
            departmentId: r.departmentId,
            assignedUserId: uid,
            required: item.required,
            evidenceRequired: item.evidenceRequired,
            status: "not_started",
            dueDate: rec.data.commencementDate,
          });
        await updateCandidate({
          staffData: { ...p, checklistName: t.name, joinedOn: null },
          status: "onboarding",
        });
      }
      if (action === "update-task") {
        requireHr();
        stage(6);
        must(
          cand!.status === "onboarding",
          "Start the onboarding checklist first",
        );
        const [task] = await tx
          .select()
          .from(S.recruitmentTasks)
          .where(
            and(
              eq(S.recruitmentTasks.id, p.taskId),
              eq(S.recruitmentTasks.applicationId, cand!.applicationId),
            ),
          );
        must(task, "Task not found");
        if (p.status === "not_applicable" || p.status === "blocked")
          must(p.remarks.trim(), "Document the reason for this task status");
        if (p.documentId) {
          const [d] = await tx
            .select()
            .from(S.recruitmentDocuments)
            .where(
              and(
                eq(S.recruitmentDocuments.id, p.documentId),
                eq(S.recruitmentDocuments.applicationId, cand!.applicationId),
              ),
            );
          must(d, "Evidence must belong to this candidate");
        }
        must(
          !(task.evidenceRequired && p.status === "completed") || p.documentId,
          "Completion evidence is required",
        );
        await tx
          .update(S.recruitmentTasks)
          .set({
            status: p.status,
            remarks: p.remarks,
            documentId: p.documentId,
            completedAt: ["completed", "not_applicable"].includes(p.status)
              ? new Date()
              : null,
          })
          .where(eq(S.recruitmentTasks.id, task.id));
        data = { taskId: task.id, status: p.status, remarks: p.remarks };
      }
      if (action === "complete-onboarding") {
        requireHr();
        stage(6);
        must(
          cand!.status === "onboarding",
          "Start the onboarding checklist first",
        );
        const tasks = await tx
          .select()
          .from(S.recruitmentTasks)
          .where(eq(S.recruitmentTasks.applicationId, cand!.applicationId));
        must(
          tasks.length &&
            tasks.every(
              (t) =>
                !t.required ||
                ["completed", "not_applicable"].includes(t.status),
            ),
          "Required onboarding items are outstanding",
        );
        must(
          p.joinedOn <= new Date().toISOString().slice(0, 10),
          "Joining confirmation cannot be in the future",
        );
        await updateCandidate({
          stage: 7,
          status: "ready_to_finalise",
          staffData: { ...cand!.staffData, joinedOn: p.joinedOn },
        });
      }
      if (action === "finalise") {
        requireHr();
        stage(7);
        must(
          cand!.status === "ready_to_finalise",
          "Candidate is not ready to finalise",
        );
        must(p.confirmed, "Confirm staff creation/linking");
        const sd = cand!.staffData!;
        must(sd?.joinedOn, "Joining confirmation is required");
        const [rec] = await tx
          .select()
          .from(S.rrfRecommendations)
          .where(eq(S.rrfRecommendations.candidateFlowId, cand!.id))
          .orderBy(desc(S.rrfRecommendations.version))
          .limit(1);
        must(rec, "Recommendation missing");
        const [person] = await tx
          .select()
          .from(S.recruitmentCandidates)
          .innerJoin(
            S.recruitmentApplications,
            eq(
              S.recruitmentApplications.candidateId,
              S.recruitmentCandidates.id,
            ),
          )
          .where(eq(S.recruitmentApplications.id, cand!.applicationId));
        const candidate = person.hrms_recruitment_candidates;
        const nric = sd.nric.replace(/[\s-]/g, "").toUpperCase();
        must(
          nric.length >= 3 && /^[A-Z0-9]+$/.test(nric),
          "Invalid employee identity",
        );
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${nric}))`);
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${sd.empCode}))`,
        );
        const matches = await tx
          .select()
          .from(S.employeesTable)
          .where(
            sql`upper(regexp_replace(coalesce(${S.employeesTable.nric},''),'[[:space:]-]','','g'))=${nric} OR ${S.employeesTable.empCode}=${sd.empCode}`,
          );
        let employee: any;
        if (sd.mode === "create") {
          must(
            !matches.length,
            "Employee identity or code already exists. Link the existing employee instead.",
          );
          const payload = S.insertEmployeeSchema.parse({
            empCode: sd.empCode,
            fullName: candidate.fullName,
            nric,
            employmentType: sd.classification,
            departmentId: r.departmentId,
            gradeId: r.gradeId,
            position: rec.data.designation,
            joinDate: sd.joinedOn,
            contractEndDate: sd.contractEndDate,
            email: candidate.email,
            phone: candidate.phone,
            workBased: r.workLocation,
          });
          [employee] = await tx
            .insert(S.employeesTable)
            .values(payload)
            .returning();
          await tx.insert(S.employeeEmploymentHistoryTable).values({
            employeeId: employee.id,
            empCode: employee.empCode,
            employmentType: employee.employmentType,
            departmentId: employee.departmentId,
            gradeId: employee.gradeId,
            position: employee.position,
            startDate: sd.joinedOn,
            changeReason: "Joined",
            remark: `RRF ${r.id}, application ${cand!.applicationId}: ${sd.mappingReason}`,
          });
        } else {
          employee = matches.find((e) => e.id === sd.employeeId);
          must(
            employee &&
              matches.length === 1 &&
              employee.empCode === sd.empCode &&
              employee.nric?.replace(/[\s-]/g, "").toUpperCase() === nric &&
              employee.employmentType === sd.classification &&
              employee.departmentId === r.departmentId &&
              !employee.exitDate,
            "Existing employee must match identity, code, classification and department. Reconcile employment changes in Staff Directory first.",
          );
          S.insertEmployeeSchema.parse(employee);
          const history = await tx
            .select()
            .from(S.employeeEmploymentHistoryTable)
            .where(
              and(
                eq(S.employeeEmploymentHistoryTable.employeeId, employee.id),
                sql`${S.employeeEmploymentHistoryTable.endDate} is null`,
              ),
            );
          must(
            history.length === 1 &&
              history[0].employmentType === employee.employmentType &&
              history[0].departmentId === employee.departmentId &&
              (!history[0].empCode || history[0].empCode === employee.empCode),
            "Exactly one consistent current employment history is required",
          );
          const associations = await tx
            .select()
            .from(S.recruitmentEmployeeCompanies)
            .where(eq(S.recruitmentEmployeeCompanies.employeeId, employee.id));
          must(
            associations.every(
              (a) =>
                a.companyId === r.companyId ||
                hr(c.gs, {
                  companyId: a.companyId,
                  departmentId: employee.departmentId,
                }),
            ),
            "Cross-company employee linking requires HR access in every associated company",
          );
        }
        const fills = await tx
          .select()
          .from(S.recruitmentFulfilments)
          .where(eq(S.recruitmentFulfilments.rrfId, r.id));
        const legacy =
          (r.filledEmployeeId &&
            !fills.some((x) => x.employeeId === r.filledEmployeeId)) ||
          (!r.filledEmployeeId && r.filledName)
            ? 1
            : 0;
        must(fills.length + legacy < r.headcount, "RRF headcount is full");
        must(
          !fills.some((x) => x.employeeId === employee.id),
          "Employee already fulfils this RRF",
        );
        await tx.insert(S.recruitmentEmployeeCompanies).values({
          employeeId: employee.id,
          companyId: r.companyId!,
          applicationId: cand!.applicationId,
        });
        await tx.insert(S.recruitmentFulfilments).values({
          rrfId: r.id,
          applicationId: cand!.applicationId,
          employeeId: employee.id,
          acceptedAt: new Date(),
          joinedAt: new Date(sd.joinedOn + "T00:00:00Z"),
        });
        await tx
          .update(S.recruitmentApplications)
          .set({
            employeeId: employee.id,
            stage: 11,
            status: "completed",
            outcome: "completed",
            completedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(S.recruitmentApplications.id, cand!.applicationId));
        await updateCandidate({ status: "completed" });
        const signatures = await tx
          .select()
          .from(S.rrfSignatures)
          .where(eq(S.rrfSignatures.flowId, f.id));
        const tasks = await tx
          .select()
          .from(S.recruitmentTasks)
          .where(eq(S.recruitmentTasks.applicationId, cand!.applicationId));
        const events = await tx
          .select()
          .from(S.rrfEvents)
          .where(eq(S.rrfEvents.flowId, f.id));
        await tx.insert(S.rrfReports).values({
          candidateFlowId: cand!.id,
          employeeId: employee.id,
          createdBy: uid,
          snapshot: {
            rrf: r,
            candidate: { id: candidate.id, fullName: candidate.fullName },
            employee: {
              id: employee.id,
              empCode: employee.empCode,
              classification: employee.employmentType,
            },
            recommendation: rec,
            signatures: signatures.filter(
              (s) => !s.recommendationId || s.recommendationId === rec.id,
            ),
            checklist: tasks,
            history: events.map((e) => ({
              action: e.action,
              actorId: e.actorId,
              at: e.createdAt,
            })),
            joinedOn: sd.joinedOn,
            finalisedBy: uid,
            finalisedAt: new Date().toISOString(),
          },
        });
        if (fills.length + legacy + 1 >= r.headcount) {
          await tx
            .update(S.hrmsRecruitmentRequestsTable)
            .set({
              status: "completed",
              closedDate: new Date().toISOString().slice(0, 10),
              updatedAt: new Date(),
            })
            .where(eq(S.hrmsRecruitmentRequestsTable.id, r.id));
          rootStatus = "completed";
        }
        data = { employeeId: employee.id, empCode: employee.empCode };
        await notify(
          tx,
          f,
          r,
          `Recruitment and onboarding finalised. Staff ${employee.empCode} linked; report available.`,
        );
      }
      await tx
        .update(S.rrfFlows)
        .set({ stage: nextStage, status: rootStatus, version: f.version + 1 })
        .where(eq(S.rrfFlows.id, f.id));
      await event(tx, c, action, body.requestKey, p, cand?.id ?? null, data);
      return { ok: true, ...data };
    }),
  );
});
router.post(
  base + "/candidates/:id/documents",
  raw({ type: () => true, limit: "5mb" }),
  async (req, res) => {
    const kind = z
      .enum([
        "cv",
        "application_form",
        "paei",
        "disc",
        "identity",
        "academic",
        "medical",
        "signed_offer",
        "other",
        "evidence",
      ])
      .parse(req.query.kind);
    const name = decodeURIComponent(req.get("X-File-Name") ?? ""),
      mime = req.get("Content-Type") ?? "";
    must(Buffer.isBuffer(req.body), "Upload a document file");
    validateRecruitmentDocument(req.body, name, mime, kind);
    res.status(201).json(
      await S.db.transaction(async (tx) => {
        const [initialCandidate] = await tx
          .select()
          .from(S.rrfCandidates)
          .where(eq(S.rrfCandidates.id, Number(req.params.id)));
        must(initialCandidate, "Candidate not found", 404);
        const [flow] = await tx
          .select()
          .from(S.rrfFlows)
          .where(eq(S.rrfFlows.id, initialCandidate.flowId));
        const c = await context(tx, flow.rrfId, req, true);
        const [candidate] = await tx
          .select()
          .from(S.rrfCandidates)
          .where(eq(S.rrfCandidates.id, initialCandidate.id))
          .for("update");
        must(c.isHr, "Only scoped HR may upload documents", 403);
        must(
          candidate.stage < 7 &&
            !["completed", "cancelled"].includes(c.r.status),
          "Documents are locked after onboarding completion",
        );
        if (["identity", "medical"].includes(kind))
          must(
            c.gs.some(
              (g: any) =>
                scoped(g, c.r) && g.responsibility === "hr" && g.sensitive,
            ),
            "Explicit sensitive document access is required",
            403,
          );
        const docs = await tx
          .select()
          .from(S.recruitmentDocuments)
          .where(
            and(
              eq(S.recruitmentDocuments.applicationId, candidate.applicationId),
              eq(S.recruitmentDocuments.kind, kind),
            ),
          )
          .orderBy(desc(S.recruitmentDocuments.version))
          .limit(1);
        const [doc] = await tx
          .insert(S.recruitmentDocuments)
          .values({
            applicationId: candidate.applicationId,
            kind,
            version: (docs[0]?.version ?? 0) + 1,
            fileName: name,
            mimeType: mime,
            size: req.body.length,
            data: req.body.toString("base64"),
            sha256: createHash("sha256").update(req.body).digest("hex"),
            uploadedBy: req.user!.id,
          })
          .returning({ id: S.recruitmentDocuments.id });
        await tx
          .update(S.rrfFlows)
          .set({ version: c.f.version + 1 })
          .where(eq(S.rrfFlows.id, flow.id));
        await event(
          tx,
          c,
          "upload-document",
          randomUUID(),
          { kind, documentId: doc.id },
          candidate.id,
          { kind, documentId: doc.id },
        );
        return doc;
      }),
    );
  },
);
router.get(base + "/documents/:id/download", async (req, res) => {
  const [doc] = await S.db
    .select()
    .from(S.recruitmentDocuments)
    .where(eq(S.recruitmentDocuments.id, Number(req.params.id)));
  must(doc, "Document not found", 404);
  const [candidate] = await S.db
    .select()
    .from(S.rrfCandidates)
    .where(eq(S.rrfCandidates.applicationId, doc.applicationId));
  must(candidate, "Seven-stage document not found", 404);
  const [f] = await S.db
    .select()
    .from(S.rrfFlows)
    .where(eq(S.rrfFlows.id, candidate.flowId));
  const c = await context(S.db, f.rrfId, req);
  const reviews = await S.db
    .select()
    .from(S.rrfRecommendations)
    .where(
      and(
        eq(S.rrfRecommendations.candidateFlowId, candidate.id),
        eq(S.rrfRecommendations.reviewerId, c.effectiveUid),
      ),
    );
  must(c.party || reviews.length, "Candidate document access denied", 403);
  if (["identity", "medical"].includes(doc.kind))
    must(
      c.gs.some(
        (g: any) =>
          scoped(g, c.r) &&
          g.sensitive &&
          ["hr", "c_level"].includes(g.responsibility),
      ),
      "Sensitive document access denied",
      403,
    );
  res
    .set({
      "Content-Type": doc.mimeType,
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(doc.fileName)}`,
      "X-Content-Type-Options": "nosniff",
    })
    .send(Buffer.from(doc.data, "base64"));
});
router.use(base, (error: any, _req: any, res: any, _next: any) => {
  const dbCode = error.code ?? error.cause?.code;
  if (["23505", "23503", "P0001"].includes(dbCode)) {
    res.status(409).json({
      error:
        "This operation conflicts with existing recruitment records. Refresh and check the selected records, identity and employee code.",
    });
    return;
  }
  const status =
    error instanceof z.ZodError
      ? 400
      : (error.status ??
        ((error.code ?? error.cause?.code) === "23505" ? 409 : 500));
  res.status(status).json({
    error:
      status === 500
        ? "Recruitment operation failed. Contact an administrator."
        : error instanceof z.ZodError
          ? error.issues.map((i) => i.message).join("; ")
          : error.message,
  });
});
export default router;
