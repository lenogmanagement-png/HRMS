import { Router, raw, type IRouter } from "express";
import { and, eq, desc, sql, inArray } from "drizzle-orm";
import { z } from "zod/v4";
import { createHash, randomUUID } from "node:crypto";
import * as S from "@workspace/db";
import { requireModule, isModuleViewOnly } from "../middlewares/auth";
import { sendMail, readMailSettings, escapeHtml } from "../lib/mailer";
import {
  ACTION_RULES,
  ACTION_SCHEMAS,
  STAGES,
  RESPONSIBILITIES,
  DOCUMENT_KINDS,
  sensitiveDocument,
  validateTransition,
  validateRecruitmentDocument,
  checklistSchema,
  interviewDay,
  date,
} from "../lib/recruitmentWorkflow";
import type { WorkflowAction } from "../lib/recruitmentWorkflow";
const router: IRouter = Router();
router.use("/hrms/recruitment", requireModule("hrms"));
router.use("/hrms/recruitment", (_req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
});
type Tx = Parameters<Parameters<typeof S.db.transaction>[0]>[0];
type App = typeof S.recruitmentApplications.$inferSelect;
type Grant = typeof S.recruitmentAssignments.$inferSelect;
const fail = (message: string, code = 400): never => {
  throw Object.assign(new Error(message), { status: code });
};
function must(value: unknown, message: string): asserts value {
  if (!value) fail(message);
}
const ident = z.number().int().positive();
const remarks = z.string().trim().min(1).max(10000);
const grants = async (userId: number) =>
  S.db
    .select()
    .from(S.recruitmentAssignments)
    .where(
      and(
        eq(S.recruitmentAssignments.userId, userId),
        eq(S.recruitmentAssignments.active, true),
      ),
    );
const matches = (
  g: Grant,
  a: { companyId: number; departmentId: number | null },
  role?: string,
) =>
  g.companyId === a.companyId &&
  (g.departmentId === null || g.departmentId === a.departmentId) &&
  (!role || g.responsibility === role);
const role = (
  gs: Grant[],
  a: { companyId: number; departmentId: number | null },
  r: string,
) => gs.some((g) => matches(g, a, r));
async function latest<
  T extends
    | typeof S.recruitmentRecommendations
    | typeof S.recruitmentOffers
    | typeof S.recruitmentInterviews,
>(tx: Tx, table: T, appId: number) {
  const rows = await tx
    .select()
    .from(table as typeof S.recruitmentInterviews)
    .where(eq(table.applicationId, appId))
    .orderBy(desc(table.id))
    .limit(1);
  return rows[0] as T["$inferSelect"] | undefined;
}
async function accessible(
  tx: Tx,
  a: App,
  gs: Grant[],
  userId: number,
  superAdmin: boolean,
  excludeDepartment = false,
) {
  if (
    superAdmin ||
    role(gs, a, "hr") ||
    role(gs, a, "administrator") ||
    (role(gs, a, "hod") && a.hodId === userId)
  )
    return true;
  if (role(gs, a, "interviewer")) {
    const i = await latest(tx, S.recruitmentInterviews, a.id);
    if (i) {
      const rows = await tx
        .select()
        .from(S.recruitmentInterviewers)
        .where(
          and(
            eq(S.recruitmentInterviewers.interviewId, i.id),
            eq(S.recruitmentInterviewers.userId, userId),
          ),
        );
      if (rows.length) return true;
    }
  }
  if (role(gs, a, "ceo")) {
    const r = await latest(tx, S.recruitmentRecommendations, a.id);
    if (r && "ceoId" in r && r.ceoId === userId) return true;
  }
  if (role(gs, a, "signatory")) {
    const o = await latest(tx, S.recruitmentOffers, a.id);
    if (o && "signatoryId" in o && o.signatoryId === userId) return true;
  }
  if (
    !excludeDepartment &&
    gs.some(
      (g) => g.companyId === a.companyId && g.responsibility === "onboarding",
    )
  ) {
    const t = await tx
      .select()
      .from(S.recruitmentTasks)
      .where(
        and(
          eq(S.recruitmentTasks.applicationId, a.id),
          eq(S.recruitmentTasks.assignedUserId, userId),
        ),
      );
    if (
      t.some((t) =>
        role(
          gs,
          { companyId: a.companyId, departmentId: t.departmentId },
          "onboarding",
        ),
      )
    )
      return true;
  }
  return false;
}
async function checkUser(
  tx: Tx,
  userId: number,
  a: { companyId: number; departmentId: number | null },
  responsibility: string,
) {
  const [user] = await tx
    .select()
    .from(S.usersTable)
    .where(eq(S.usersTable.id, userId));
  must(
    user &&
      user.status === "approved" &&
      (user.role === "super_admin" ||
        user.role === "hr_super_admin" ||
        user.moduleAccess === null ||
        user.moduleAccess.includes("hrms")) &&
      !isModuleViewOnly(user, "hrms"),
    "Assigned user must be approved and have HRMS edit access",
  );
  const gs = await tx
    .select()
    .from(S.recruitmentAssignments)
    .where(
      and(
        eq(S.recruitmentAssignments.userId, userId),
        eq(S.recruitmentAssignments.active, true),
      ),
    );
  must(
    role(gs, a, responsibility),
    `User needs an explicit ${responsibility} assignment for this company/department`,
  );
}
async function notification(
  tx: Tx,
  a: App,
  kind: string,
  recipientId: number | null,
  actorId: number,
) {
  await tx.insert(S.recruitmentCommunications).values({
    applicationId: a.id,
    kind,
    status: "pending",
    recipientId,
    actorId,
    data: { message: kind, stage: a.stage },
  });
}
async function audit(
  tx: Tx,
  a: App,
  actorId: number,
  action: string,
  toStage: number,
  key: string,
  data: Record<string, unknown>,
) {
  await tx.insert(S.recruitmentAudit).values({
    applicationId: a.id,
    actorId,
    action,
    fromStage: a.stage,
    toStage,
    requestKey: key,
    createdAt: new Date(),
    data,
  });
}
function sensitiveHr(gs: Grant[], a: App) {
  return gs.some((g) => matches(g, a, "hr") && g.sensitive);
}
async function salaryAccess(tx: Tx, gs: Grant[], a: App, userId: number) {
  if (role(gs, a, "hr") || (role(gs, a, "hod") && a.hodId === userId))
    return true;
  if (role(gs, a, "ceo")) {
    const r = await latest(tx, S.recruitmentRecommendations, a.id);
    if (r?.ceoId === userId) return true;
  }
  if (role(gs, a, "signatory")) {
    const o = await latest(tx, S.recruitmentOffers, a.id);
    if (o?.signatoryId === userId) return true;
  }
  return false;
}
async function sensitiveAccess(tx: Tx, gs: Grant[], a: App, userId: number) {
  if (sensitiveHr(gs, a)) return true;
  if (!gs.some((g) => matches(g, a, "ceo") && g.sensitive)) return false;
  const r = await latest(tx, S.recruitmentRecommendations, a.id);
  return r?.ceoId === userId && role(gs, a, "ceo");
}
function departmentApplication(a: App) {
  return {
    id: a.id,
    candidateId: a.candidateId,
    rrfId: a.rrfId,
    companyId: a.companyId,
    departmentId: a.departmentId,
    position: a.position,
    stage: a.stage,
    status: a.status,
    approvalStatus: a.approvalStatus,
    outcome: a.outcome,
    assignedUserId: a.assignedUserId,
    version: a.version,
    employeeId: a.employeeId,
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
    completedAt: a.completedAt,
  };
}
const base = "/hrms/recruitment";
router.get(base + "/workflow/config", async (req, res) => {
  const gs = await grants(req.user!.id);
  const companyIds = [...new Set(gs.map((g) => g.companyId))];
  const companies = await S.db
    .select()
    .from(S.companiesTable)
    .where(
      req.user!.role === "super_admin"
        ? undefined
        : inArray(S.companiesTable.id, companyIds),
    );
  const departments = await S.db.select().from(S.hrmsDepartmentsTable);
  const assignments = await S.db
    .select({
      id: S.recruitmentAssignments.id,
      userId: S.recruitmentAssignments.userId,
      companyId: S.recruitmentAssignments.companyId,
      departmentId: S.recruitmentAssignments.departmentId,
      responsibility: S.recruitmentAssignments.responsibility,
      sensitive: S.recruitmentAssignments.sensitive,
      active: S.recruitmentAssignments.active,
      name: sql<string>`${S.usersTable.firstName} || ' ' || ${S.usersTable.lastName}`,
    })
    .from(S.recruitmentAssignments)
    .innerJoin(
      S.usersTable,
      eq(S.recruitmentAssignments.userId, S.usersTable.id),
    )
    .where(
      req.user!.role === "super_admin"
        ? undefined
        : inArray(S.recruitmentAssignments.companyId, companyIds),
    );
  const templates = await S.db
    .select()
    .from(S.recruitmentTemplates)
    .where(
      req.user!.role === "super_admin"
        ? undefined
        : inArray(S.recruitmentTemplates.companyId, companyIds),
    );
  const users =
    req.user!.role === "super_admin" ||
    gs.some((g) => g.responsibility === "administrator")
      ? await S.db
          .select({
            id: S.usersTable.id,
            firstName: S.usersTable.firstName,
            lastName: S.usersTable.lastName,
          })
          .from(S.usersTable)
          .where(eq(S.usersTable.status, "approved"))
      : [];
  const requests = (
    await S.db
      .select()
      .from(S.hrmsRecruitmentRequestsTable)
      .where(inArray(S.hrmsRecruitmentRequestsTable.companyId, companyIds))
  )
    .filter(
      (r) =>
        r.companyId &&
        r.status === "open" &&
        gs.some(
          (g) =>
            matches(g, {
              companyId: r.companyId!,
              departmentId: r.departmentId,
            }) && g.responsibility === "hr",
        ),
    )
    .map((r) => ({
      id: r.id,
      name: `${r.rrfNo} — ${r.position} / company ${r.companyId} / dept ${r.departmentId}`,
    }));
  res.json({
    requests,
    stages: STAGES,
    responsibilities: RESPONSIBILITIES,
    documentKinds: DOCUMENT_KINDS,
    grants: gs,
    companies,
    departments,
    assignments,
    templates,
    users,
    smtpConfigured: !!readMailSettings(),
    canAdminister:
      req.user!.role === "super_admin" ||
      gs.some((g) => g.responsibility === "administrator"),
  });
});
const assignmentSchema = z
  .object({
    userId: ident,
    companyId: ident,
    departmentId: ident.nullable(),
    responsibility: z.enum(RESPONSIBILITIES),
    sensitive: z.boolean(),
    active: z.boolean(),
  })
  .strict();
router.post(base + "/workflow/assignments", async (req, res) => {
  const input = assignmentSchema.parse(req.body),
    gs = await grants(req.user!.id);
  if (req.user!.id <= 0) fail("A real authenticated account is required", 403);
  if (
    req.user!.role !== "super_admin" ||
    input.responsibility === "administrator"
  ) {
    if (req.user!.role !== "super_admin" && !role(gs, input, "administrator"))
      fail("Workflow administrator required", 403);
    if (
      input.responsibility === "administrator" &&
      req.user!.role !== "super_admin"
    )
      fail("Only a super admin can grant workflow administration", 403);
  }
  // Administrators may not extend a department-scoped grant to a company-wide grant.
  if (
    req.user!.role !== "super_admin" &&
    !gs.some(
      (g) =>
        matches(g, input, "administrator") &&
        (input.departmentId !== null || g.departmentId === null),
    )
  )
    fail("Assignment exceeds administrator scope", 403);
  const row = await S.db.transaction(async (tx) => {
    const [row] = await tx
      .insert(S.recruitmentAssignments)
      .values({ ...input, createdBy: req.user!.id })
      .returning();
    await tx.insert(S.recruitmentAdministrationEvents).values({
      companyId: row.companyId,
      actorId: req.user!.id,
      action: "grant-responsibility",
      entityId: row.id,
      data: input,
    });
    return row;
  });
  res.status(201).json(row);
});
router.post(base + "/workflow/assignments/:id/revoke", async (req, res) => {
  const [row] = await S.db
    .select()
    .from(S.recruitmentAssignments)
    .where(eq(S.recruitmentAssignments.id, ident.parse(Number(req.params.id))));
  if (!row) fail("Assignment not found", 404);
  const gs = await grants(req.user!.id);
  if (
    req.user!.role !== "super_admin" &&
    (!role(gs, row, "administrator") ||
      row.responsibility === "administrator" ||
      (row.departmentId === null &&
        !gs.some(
          (g) => matches(g, row, "administrator") && g.departmentId === null,
        )))
  )
    fail("Administrator scope required", 403);
  await S.db.transaction(async (tx) => {
    await tx
      .update(S.recruitmentAssignments)
      .set({ active: false })
      .where(eq(S.recruitmentAssignments.id, row.id));
    await tx.insert(S.recruitmentAdministrationEvents).values({
      companyId: row.companyId,
      actorId: req.user!.id,
      action: "revoke-responsibility",
      entityId: row.id,
      data: { userId: row.userId, responsibility: row.responsibility },
    });
  });
  res.json({ ok: true });
});
const templateSchema = z.discriminatedUnion("kind", [
  z
    .object({
      companyId: ident,
      kind: z.literal("offer"),
      employmentType: z.enum(["Contract", "Permanent"]),
      name: remarks,
      data: z.object({ body: remarks }).strict(),
    })
    .strict(),
  z
    .object({
      companyId: ident,
      kind: z.literal("preemployment"),
      employmentType: z.enum(["Contract", "Permanent"]),
      name: remarks,
      data: z.object({ requirements: checklistSchema }).strict(),
    })
    .strict(),
  z
    .object({
      companyId: ident,
      kind: z.literal("onboarding"),
      employmentType: z.enum(["Contract", "Permanent"]),
      name: remarks,
      data: z
        .object({
          tasks: z
            .array(
              z
                .object({
                  category: z.enum([
                    "IT",
                    "Administration",
                    "HR",
                    "PPE",
                    "Plant/Site",
                  ]),
                  title: remarks,
                  departmentId: ident,
                  required: z.boolean(),
                  evidenceRequired: z.boolean(),
                })
                .strict(),
            )
            .min(3)
            .max(100),
          categories: z
            .array(z.enum(["IT", "Administration", "HR", "PPE", "Plant/Site"]))
            .min(3)
            .refine(
              (a) =>
                ["IT", "Administration", "HR"].every((c) =>
                  a.includes(c as never),
                ),
              "IT, Administration and HR are required",
            ),
        })
        .strict(),
    })
    .strict(),
]);
router.post(base + "/workflow/templates", async (req, res) => {
  const input = templateSchema.parse(req.body),
    gs = await grants(req.user!.id);
  if (
    req.user!.role !== "super_admin" &&
    !gs.some(
      (g) =>
        g.companyId === input.companyId &&
        g.departmentId === null &&
        g.responsibility === "administrator",
    )
  )
    fail("Company-wide workflow administrator required", 403);
  const row = await S.db.transaction(async (tx) => {
    const [row] = await tx
      .insert(S.recruitmentTemplates)
      .values({ ...input, createdBy: req.user!.id })
      .returning();
    await tx.insert(S.recruitmentAdministrationEvents).values({
      companyId: row.companyId,
      actorId: req.user!.id,
      action: "create-template",
      entityId: row.id,
      data: { kind: row.kind, name: row.name },
    });
    return row;
  });
  res.status(201).json(row);
});
const applicationSchema = z
  .object({
    candidateId: ident.optional(),
    candidate: z
      .object({
        fullName: remarks,
        email: z.string().email().max(254),
        phone: z.string().trim().min(3).max(40),
      })
      .strict()
      .optional(),
    rrfId: ident.nullable(),
    unlinkedReason: remarks.optional(),
    companyId: ident,
    departmentId: ident,
    position: remarks,
    source: remarks,
    assignedUserId: ident,
  })
  .strict();
router.post(base + "/applications", async (req, res) => {
  const input = applicationSchema.parse(req.body),
    gs = await grants(req.user!.id);
  if (!role(gs, input, "hr")) fail("Scoped HR assignment required", 403);
  const result = await S.db.transaction(async (tx) => {
    await checkUser(tx, input.assignedUserId, input, "hr");
    const [company] = await tx
      .select()
      .from(S.companiesTable)
      .where(eq(S.companiesTable.id, input.companyId));
    must(company?.active === 1, "Choose an active hiring company");
    if (input.rrfId) {
      const ready=await tx.execute(sql`select to_regclass('hrms_rrf_flows') is not null as ready`);
      if(ready.rows[0]?.ready){const [flow]=await tx.select().from(S.rrfFlows).where(eq(S.rrfFlows.rrfId,input.rrfId));must(!flow,"Use the candidate form inside this RRF's seven-stage workflow");}
      const [rrf] = await tx
        .select()
        .from(S.hrmsRecruitmentRequestsTable)
        .where(eq(S.hrmsRecruitmentRequestsTable.id, input.rrfId));
      must(
        rrf &&
          rrf.companyId === input.companyId &&
          rrf.departmentId === input.departmentId &&
          rrf.status === "open",
        "RRF must be open and match company and department",
      );
    } else {
      must(input.unlinkedReason, "Unlinked applications require a reason");
      must(
        role(gs, input, "administrator"),
        "Unlinked applications require workflow administrator authorisation",
      );
    }
    let candidateId = input.candidateId;
    if (candidateId) {
      const apps = await tx
        .select()
        .from(S.recruitmentApplications)
        .where(eq(S.recruitmentApplications.candidateId, candidateId));
      let allowed = false;
      for (const a of apps) if (role(gs, a, "hr")) allowed = true;
      must(allowed, "Candidate is outside authorised recruitment scope");
    } else {
      must(input.candidate, "Candidate details required");
      const [c] = await tx
        .insert(S.recruitmentCandidates)
        .values({ ...input.candidate!, createdBy: req.user!.id })
        .returning();
      candidateId = c.id;
    }
    const { candidate, ...fields } = input;
    const [app] = await tx
      .insert(S.recruitmentApplications)
      .values({ ...fields, candidateId: candidateId!, createdBy: req.user!.id })
      .returning();
    await audit(tx, app, req.user!.id, "create-application", 1, "create", {
      unlinkedReason: input.unlinkedReason ?? null,
    });
    return app;
  });
  res.status(201).json(result);
});
router.get(base + "/applications", async (req, res) => {
  const gs = await grants(req.user!.id),
    query = String(req.query.q ?? "").toLowerCase();
  const rows = await S.db
    .select({
      application: S.recruitmentApplications,
      candidate: S.recruitmentCandidates,
    })
    .from(S.recruitmentApplications)
    .innerJoin(
      S.recruitmentCandidates,
      eq(S.recruitmentApplications.candidateId, S.recruitmentCandidates.id),
    )
    .where(
      req.user!.role === "super_admin"
        ? undefined
        : inArray(S.recruitmentApplications.companyId, [
            ...new Set(gs.map((g) => g.companyId)),
          ]),
    )
    .orderBy(desc(S.recruitmentApplications.id));
  const visible = [];
  for (const r of rows) {
    const a = r.application;
    if(a.processVersion===2)continue;
    if (
      !(await accessible(
        S.db as unknown as Tx,
        a,
        gs,
        req.user!.id,
        req.user!.role === "super_admin",
      ))
    )
      continue;
    if (
      (req.query.companyId && a.companyId !== Number(req.query.companyId)) ||
      (req.query.departmentId &&
        a.departmentId !== Number(req.query.departmentId)) ||
      (req.query.stage && a.stage !== Number(req.query.stage)) ||
      (req.query.status && a.status !== req.query.status) ||
      (req.query.rrfId && a.rrfId !== Number(req.query.rrfId)) ||
      (req.query.from &&
        a.createdAt.toISOString().slice(0, 10) < String(req.query.from)) ||
      (req.query.to &&
        a.createdAt.toISOString().slice(0, 10) > String(req.query.to))
    )
      continue;
    let myInterview = false;
    if (role(gs, a, "interviewer") && a.stage === 6) {
      const i = await latest(
        S.db as unknown as Tx,
        S.recruitmentInterviews,
        a.id,
      );
      if (i) {
        const [assigned] = await S.db
          .select()
          .from(S.recruitmentInterviewers)
          .where(
            and(
              eq(S.recruitmentInterviewers.interviewId, i.id),
              eq(S.recruitmentInterviewers.userId, req.user!.id),
            ),
          );
        myInterview = !!assigned;
      }
    }
    const departmentOnly =
      !(await accessible(
        S.db as unknown as Tx,
        a,
        gs,
        req.user!.id,
        false,
        true,
      )) && req.user!.role !== "super_admin";
    const searchText = `${r.candidate.fullName} ${departmentOnly ? "" : r.candidate.email} ${a.position} ${a.id}`;
    if (query && !searchText.toLowerCase().includes(query)) continue;
    visible.push({
      ...(departmentOnly ? departmentApplication(a) : a),
      candidate: departmentOnly
        ? { id: r.candidate.id, fullName: r.candidate.fullName }
        : r.candidate,
      applicationNo: `APP-${String(a.id).padStart(6, "0")}`,
      pendingForMe:
        !a.outcome && (a.assignedUserId === req.user!.id || myInterview),
    });
  }
  res.json(visible);
});
router.get(base + "/applications/:id", async (req, res) => {
  const id = ident.parse(Number(req.params.id)),
    gs = await grants(req.user!.id);
  const result = await S.db.transaction(async (tx) => {
    const [a] = await tx
      .select()
      .from(S.recruitmentApplications)
      .where(eq(S.recruitmentApplications.id, id));
    if (
      !a ||
      !(await accessible(
        tx,
        a,
        gs,
        req.user!.id,
        req.user!.role === "super_admin",
      ))
    )
      fail("Application not found", 404);
    const [candidate] = await tx
      .select()
      .from(S.recruitmentCandidates)
      .where(eq(S.recruitmentCandidates.id, a.candidateId));
    const canSalary = await salaryAccess(tx, gs, a, req.user!.id),
      canSensitive = await sensitiveAccess(tx, gs, a, req.user!.id);
    const departmentOnly =
      !(await accessible(tx, a, gs, req.user!.id, false, true)) &&
      req.user!.role !== "super_admin";
    const docs = await tx
      .select({
        id: S.recruitmentDocuments.id,
        kind: S.recruitmentDocuments.kind,
        offerId: S.recruitmentDocuments.offerId,
        version: S.recruitmentDocuments.version,
        fileName: S.recruitmentDocuments.fileName,
        mimeType: S.recruitmentDocuments.mimeType,
        verifiedBy: S.recruitmentDocuments.verifiedBy,
        verifiedAt: S.recruitmentDocuments.verifiedAt,
        remarks: S.recruitmentDocuments.remarks,
      })
      .from(S.recruitmentDocuments)
      .where(eq(S.recruitmentDocuments.applicationId, id));
    const read = async (
      table:
        | typeof S.recruitmentScreenings
        | typeof S.recruitmentHodReviews
        | typeof S.recruitmentAssessments,
    ) =>
      tx
        .select()
        .from(table)
        .where(eq(table.applicationId, id))
        .orderBy(desc(table.id));
    const interviews = await tx
      .select()
      .from(S.recruitmentInterviews)
      .where(eq(S.recruitmentInterviews.applicationId, id))
      .orderBy(S.recruitmentInterviews.id);
    const evaluations = await tx
      .select()
      .from(S.recruitmentEvaluations)
      .where(eq(S.recruitmentEvaluations.applicationId, id));
    const recommendations = canSalary
      ? await tx
          .select()
          .from(S.recruitmentRecommendations)
          .where(eq(S.recruitmentRecommendations.applicationId, id))
          .orderBy(S.recruitmentRecommendations.version)
      : [];
    const offers = canSalary
      ? await tx
          .select()
          .from(S.recruitmentOffers)
          .where(eq(S.recruitmentOffers.applicationId, id))
          .orderBy(S.recruitmentOffers.version)
      : [];
    const history = await tx
      .select()
      .from(S.recruitmentAudit)
      .where(eq(S.recruitmentAudit.applicationId, id))
      .orderBy(desc(S.recruitmentAudit.id));
    const approvals = canSalary
      ? await tx
          .select()
          .from(S.recruitmentApprovals)
          .where(eq(S.recruitmentApprovals.applicationId, id))
      : [];
    const tasks = await tx
      .select()
      .from(S.recruitmentTasks)
      .where(eq(S.recruitmentTasks.applicationId, id));
    const requirements = canSensitive
      ? await tx
          .select()
          .from(S.recruitmentRequirements)
          .where(eq(S.recruitmentRequirements.applicationId, id))
      : [];
    const communications = await tx
      .select()
      .from(S.recruitmentCommunications)
      .where(eq(S.recruitmentCommunications.applicationId, id));
    const actions = [];
    for (const [action, rule] of Object.entries(ACTION_RULES)) {
      if (
        !rule.stage.includes(a.stage) ||
        (a.outcome && !(a.outcome === "kiv" && action === "reactivate"))
      )
        continue;
      if (
        rule.role === "onboarding"
          ? !(
              role(gs, a, "hr") ||
              gs.some(
                (g) =>
                  g.companyId === a.companyId &&
                  g.responsibility === "onboarding",
              )
            )
          : !role(gs, a, rule.role)
      )
        continue;
      if (rule.role === "hod" && a.hodId !== req.user!.id) continue;
      if (rule.role === "interviewer") {
        const i = interviews.at(-1);
        if (!i) continue;
        const [assigned] = await tx
          .select()
          .from(S.recruitmentInterviewers)
          .where(
            and(
              eq(S.recruitmentInterviewers.interviewId, i.id),
              eq(S.recruitmentInterviewers.userId, req.user!.id),
            ),
          );
        if (
          !assigned ||
          evaluations.some(
            (e) => e.interviewId === i.id && e.actorId === req.user!.id,
          )
        )
          continue;
      }
      if (rule.role === "ceo" && recommendations.at(-1)?.ceoId !== req.user!.id)
        continue;
      if (
        rule.role === "signatory" &&
        offers.at(-1)?.signatoryId !== req.user!.id
      )
        continue;
      if (action === "verify-requirement" && !sensitiveHr(gs, a)) continue;
      actions.push({
        action,
        schema: z.toJSONSchema(ACTION_SCHEMAS[action as WorkflowAction]),
      });
    }
    const [employee] = a.employeeId
      ? await tx
          .select({
            id: S.employeesTable.id,
            empCode: S.employeesTable.empCode,
            fullName: S.employeesTable.fullName,
          })
          .from(S.employeesTable)
          .where(eq(S.employeesTable.id, a.employeeId))
      : [];
    return {
      application: departmentOnly ? departmentApplication(a) : a,
      employee,
      candidate: departmentOnly
        ? { id: candidate.id, fullName: candidate.fullName }
        : candidate,
      documents: docs
        .filter((d) => !sensitiveDocument(d.kind) || canSensitive)
        .filter(
          (d) => !["offer_pdf", "signed_offer"].includes(d.kind) || canSalary,
        )
        .filter(
          (d) =>
            !departmentOnly ||
            tasks.some(
              (t) => t.assignedUserId === req.user!.id && t.documentId === d.id,
            ),
        ),
      screenings: departmentOnly ? [] : await read(S.recruitmentScreenings),
      hodReviews: departmentOnly ? [] : await read(S.recruitmentHodReviews),
      assessments: departmentOnly ? [] : await read(S.recruitmentAssessments),
      interviews: departmentOnly ? [] : interviews,
      evaluations: departmentOnly ? [] : evaluations,
      recommendations,
      offers,
      approvals,
      requirements,
      tasks:
        role(gs, a, "hr") || role(gs, a, "administrator")
          ? tasks
          : tasks.filter((t) => t.assignedUserId === req.user!.id),
      history: history
        .filter(
          (e) =>
            !departmentOnly ||
            (e.actorId === req.user!.id && e.action === "update-task"),
        )
        .map((e) => ({
          ...e,
          data:
            ["convert-employee", "verify-requirement"].includes(e.action) ||
            (!canSalary &&
              [
                "submit-recommendation",
                "prepare-offer",
                "approve-recommendation",
                "approve-offer",
                "issue-offer",
                "reconcile-communication",
              ].includes(e.action))
              ? { recorded: true }
              : e.data,
        })),
      communications: communications
        .filter((c) => role(gs, a, "hr") || c.recipientId === req.user!.id)
        .map((c) => ({ ...c, data: { message: c.kind } })),
      actions: isModuleViewOnly(req.user!, "hrms") ? [] : actions,
      canUpload: role(gs, a, "hr") && !a.outcome,
      canUploadEvidence:
        !a.outcome &&
        a.stage === 10 &&
        tasks.some((t) => t.assignedUserId === req.user!.id),
      canSensitive,
      canUploadSensitive: sensitiveHr(gs, a),
    };
  });
  res.json(result);
});
router.post(
  base + "/applications/:id/documents",
  raw({ type: () => true, limit: "5mb" }),
  async (req, res) => {
    const appId = ident.parse(Number(req.params.id)),
      kind = z.enum(DOCUMENT_KINDS).parse(req.query.kind),
      encodedName = String(req.headers["x-file-name"] ?? ""),
      mime = String(req.headers["content-type"] ?? "").split(";")[0],
      gs = await grants(req.user!.id);
    let name: string;
    try {
      name = decodeURIComponent(encodedName);
    } catch {
      fail("Invalid encoded file name");
    }
    validateRecruitmentDocument(req.body, name!, mime, kind);
    const doc = await S.db.transaction(async (tx) => {
      const [a] = await tx
        .select()
        .from(S.recruitmentApplications)
        .where(eq(S.recruitmentApplications.id, appId))
        .for("update");
      if (!a) fail("Application not found", 404);
      must(a.processVersion!==2,"Use the seven-stage RRF workflow for this application");
      const isHr = role(gs, a, "hr");
      if (!isHr) {
        must(
          kind === "evidence" && a.stage === 10,
          "Department users may upload onboarding evidence only",
        );
        const taskId = ident.parse(Number(req.query.taskId));
        const [task] = await tx
          .select()
          .from(S.recruitmentTasks)
          .where(eq(S.recruitmentTasks.id, taskId));
        if (
          !task ||
          task.applicationId !== a.id ||
          task.assignedUserId !== req.user!.id ||
          !role(
            gs,
            { companyId: a.companyId, departmentId: task.departmentId },
            "onboarding",
          )
        )
          fail("Task assignee required", 403);
      }
      must(!a.outcome, "Application is closed");
      if (sensitiveDocument(kind) && !sensitiveHr(gs, a))
        fail("Sensitive document permission required", 403);
      const stages: Record<string, number[]> = {
        cv: [1],
        application_form: [1],
        paei: [5],
        disc: [5],
        offer_pdf: [8],
        signed_offer: [9],
        identity: [9],
        academic: [9],
        medical: [9],
        other: [1, 5, 9],
        evidence: [10],
      };
      must(
        stages[kind].includes(a.stage),
        "This document kind is locked at the current stage",
      );
      const previous = await tx
        .select()
        .from(S.recruitmentDocuments)
        .where(
          and(
            eq(S.recruitmentDocuments.applicationId, a.id),
            eq(S.recruitmentDocuments.kind, kind),
          ),
        )
        .orderBy(desc(S.recruitmentDocuments.version));
      let offerId: number | null = null;
      if (kind === "signed_offer") {
        const offer = await latest(tx, S.recruitmentOffers, a.id);
        must(
          offer?.status === "issued",
          "Signed letters must refer to the current issued offer",
        );
        offerId = offer.id;
      }
      const [row] = await tx
        .insert(S.recruitmentDocuments)
        .values({
          applicationId: a.id,
          offerId,
          kind,
          version: (previous[0]?.version ?? 0) + 1,
          fileName: name,
          mimeType: mime,
          size: req.body.length,
          data: req.body.toString("base64"),
          sha256: createHash("sha256").update(req.body).digest("hex"),
          uploadedBy: req.user!.id,
        })
        .returning({
          id: S.recruitmentDocuments.id,
          kind: S.recruitmentDocuments.kind,
          version: S.recruitmentDocuments.version,
        });
      if (
        a.stage === 9 &&
        ["identity", "academic", "medical", "other"].includes(kind)
      )
        await tx
          .update(S.recruitmentRequirements)
          .set({
            status: "uploaded",
            documentId: row.id,
            verifiedBy: null,
            verifiedAt: null,
          })
          .where(
            and(
              eq(S.recruitmentRequirements.applicationId, a.id),
              eq(S.recruitmentRequirements.kind, kind),
            ),
          );
      if (!isHr)
        await tx
          .update(S.recruitmentTasks)
          .set({ documentId: row.id })
          .where(eq(S.recruitmentTasks.id, Number(req.query.taskId)));
      await audit(
        tx,
        a,
        req.user!.id,
        "upload-document",
        a.stage,
        `upload-${row.id}`,
        { documentId: row.id, kind },
      );
      return row;
    });
    res.status(201).json(doc);
  },
);
router.get(base + "/documents/:id/download", async (req, res) => {
  const [d] = await S.db
    .select()
    .from(S.recruitmentDocuments)
    .where(eq(S.recruitmentDocuments.id, ident.parse(Number(req.params.id))));
  if (!d) fail("Document not found", 404);
  const [a] = await S.db
    .select()
    .from(S.recruitmentApplications)
    .where(eq(S.recruitmentApplications.id, d.applicationId));
  const gs = await grants(req.user!.id);
  if (
    !(await accessible(S.db as unknown as Tx, a, gs, req.user!.id, false)) ||
    (sensitiveDocument(d.kind) &&
      !(await sensitiveAccess(S.db as unknown as Tx, gs, a, req.user!.id))) ||
    (["offer_pdf", "signed_offer"].includes(d.kind) &&
      !(await salaryAccess(S.db as unknown as Tx, gs, a, req.user!.id)))
  )
    fail("Document not found", 404);
  if (
    !(await accessible(S.db as unknown as Tx, a, gs, req.user!.id, false, true))
  ) {
    const tasks = await S.db
      .select()
      .from(S.recruitmentTasks)
      .where(
        and(
          eq(S.recruitmentTasks.applicationId, a.id),
          eq(S.recruitmentTasks.assignedUserId, req.user!.id),
          eq(S.recruitmentTasks.documentId, d.id),
        ),
      );
    if (d.kind !== "evidence" || !tasks.length)
      fail("Document not available to department assignees", 403);
  }
  res
    .set({
      "Content-Type": d.mimeType,
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(d.fileName)}`,
      "X-Content-Type-Options": "nosniff",
    })
    .send(Buffer.from(d.data, "base64"));
});
router.post(
  base + "/applications/:id/documents/:documentId/verify",
  async (req, res) => {
    const gs = await grants(req.user!.id),
      body = z.object({ remarks }).strict().parse(req.body);
    await S.db.transaction(async (tx) => {
      const [a] = await tx
        .select()
        .from(S.recruitmentApplications)
        .where(
          eq(S.recruitmentApplications.id, ident.parse(Number(req.params.id))),
        )
        .for("update");
      if (!a || !role(gs, a, "hr")) fail("HR assignment required", 403);
      must(a.processVersion!==2,"Use the seven-stage RRF workflow for this application");
      const [d] = await tx
        .select()
        .from(S.recruitmentDocuments)
        .where(
          eq(
            S.recruitmentDocuments.id,
            ident.parse(Number(req.params.documentId)),
          ),
        );
      must(d && d.applicationId === a.id, "Document not found");
      must(
        !d.verifiedAt && !a.outcome,
        "Document already verified or application closed",
      );
      must(
        (["cv", "application_form"].includes(d.kind) && a.stage === 1) ||
          (["paei", "disc"].includes(d.kind) && a.stage === 5) ||
          (d.kind === "offer_pdf" && a.stage === 8) ||
          (d.kind === "signed_offer" && a.stage === 9) ||
          (d.kind === "evidence" && a.stage === 10),
        "Use pre-employment verification for restricted documents, or verification is locked at this stage",
      );
      await tx
        .update(S.recruitmentDocuments)
        .set({
          verifiedBy: req.user!.id,
          verifiedAt: new Date(),
          remarks: body.remarks,
        })
        .where(eq(S.recruitmentDocuments.id, d.id));
      await audit(
        tx,
        a,
        req.user!.id,
        "verify-document",
        a.stage,
        `verify-${d.id}`,
        { documentId: d.id, remarks: body.remarks },
      );
    });
    res.json({ ok: true });
  },
);
router.post(base + "/applications/:id/actions/:action", async (req, res) => {
  const appId = ident.parse(Number(req.params.id)),
    action = req.params.action as WorkflowAction;
  if (!Object.prototype.hasOwnProperty.call(ACTION_SCHEMAS, action))
    fail("Unknown workflow action", 404);
  const envelope = z
    .object({
      version: ident,
      requestKey: z.string().uuid(),
      input: z.unknown(),
    })
    .strict()
    .parse(req.body);
  // Each discriminated action has its own strict schema; no ordinary PATCH endpoint exists.
  const p = ACTION_SCHEMAS[action].parse(envelope.input) as Record<string, any>;
  const gs = await grants(req.user!.id);
  const result = await S.db.transaction(async (tx) => {
    const [a] = await tx
      .select()
      .from(S.recruitmentApplications)
      .where(eq(S.recruitmentApplications.id, appId))
      .for("update");
    if (!a || !(await accessible(tx, a, gs, req.user!.id, false)))
      fail("Application not found", 404);
    must(a.processVersion!==2,"Use the seven-stage RRF workflow for this application");
    const rule = ACTION_RULES[action];
    if (
      rule.role === "onboarding"
        ? !(
            role(gs, a, "hr") ||
            gs.some(
              (g) =>
                g.companyId === a.companyId &&
                g.responsibility === "onboarding",
            )
          )
        : !role(gs, a, rule.role)
    )
      fail("Required workflow responsibility is not assigned", 403);
    if (rule.role === "hod" && a.hodId !== req.user!.id)
      fail("Only the assigned HOD may act", 403);
    const [repeat] = await tx
      .select()
      .from(S.recruitmentAudit)
      .where(
        and(
          eq(S.recruitmentAudit.applicationId, a.id),
          eq(S.recruitmentAudit.requestKey, envelope.requestKey),
        ),
      );
    if (repeat) {
      must(
        repeat.action === action &&
          repeat.actorId === req.user!.id &&
          JSON.stringify(repeat.data.input) === JSON.stringify(p),
        "Idempotency key was already used for a different action",
      );
      return a;
    }
    if (
      action === "convert-employee" &&
      a.employeeId &&
      a.outcome === "completed"
    )
      return a;
    must(
      a.version === envelope.version,
      "Application changed. Refresh before submitting again",
    );
    validateTransition(a.stage, a.status, a.outcome, action);
    const sending = await tx
      .select()
      .from(S.recruitmentCommunications)
      .where(
        and(
          eq(S.recruitmentCommunications.applicationId, a.id),
          eq(S.recruitmentCommunications.status, "sending"),
        ),
      );
    must(
      !sending.length,
      "An email submission is in progress. Reconcile uncertain submissions with the mail administrator before continuing",
    );
    let stage = a.stage,
      status = a.status,
      approvalStatus = a.approvalStatus,
      outcome = a.outcome,
      assignedUserId = a.assignedUserId,
      hodId = a.hodId,
      employeeId = a.employeeId;
    const record = {
      applicationId: a.id,
      actorId: req.user!.id,
      data: p,
      createdAt: new Date(),
    };
    const docs = await tx
      .select()
      .from(S.recruitmentDocuments)
      .where(eq(S.recruitmentDocuments.applicationId, a.id))
      .orderBy(desc(S.recruitmentDocuments.version));
    const verified = (kind: string) =>
      docs.find((d) => d.kind === kind)?.verifiedAt;
    const document = (id: number, kind?: string) => {
      const d = docs.find((d) => d.id === id);
      must(
        d && (!kind || d.kind === kind),
        "Document must belong to this application and match the required kind",
      );
      return d!;
    };
    const hr = async () => {
      const rows = await tx
        .select()
        .from(S.recruitmentAssignments)
        .where(
          and(
            eq(S.recruitmentAssignments.companyId, a.companyId),
            eq(S.recruitmentAssignments.responsibility, "hr"),
            eq(S.recruitmentAssignments.active, true),
          ),
        );
      const g = rows.find((g) => matches(g, a));
      must(g, "Assign a scoped HR officer first");
      await checkUser(tx, g!.userId, a, "hr");
      return g!.userId;
    };
    const notify = async (kind: string, userId: number | null) =>
      notification(tx, { ...a, stage }, kind, userId, req.user!.id);
    if (action === "submit-application") {
      must(
        a.status === "draft" && verified("cv") && verified("application_form"),
        "Latest CV and Employment Application Form must both be verified",
      );
      stage = 2;
      status = "pending_screening";
      await notify("HR screening", assignedUserId);
    }
    if (action === "complete-screening") {
      await tx.insert(S.recruitmentScreenings).values(record);
      if (p.decision === "not_shortlisted") {
        outcome = "not_shortlisted";
        status = "closed";
      } else {
        must(p.hodId, "Assign a HOD");
        await checkUser(tx, p.hodId, a, "hod");
        hodId = p.hodId;
        assignedUserId = p.hodId;
        stage = 3;
        status = "pending_hod_review";
        await notify("HOD review", assignedUserId);
      }
    }
    if (action === "submit-hod-review") {
      await tx.insert(S.recruitmentHodReviews).values(record);
      if (p.decision === "do_not_proceed") {
        outcome = "not_selected_for_interview";
        status = "closed";
      } else {
        must(
          p.scheduledAt && p.interviewerIds?.length && p.mode,
          "Interview date/time with timezone, mode and interviewers required",
        );
        must(
          new Set(p.interviewerIds).size === p.interviewerIds.length,
          "Duplicate interviewers are not allowed",
        );
        for (const userId of p.interviewerIds)
          await checkUser(tx, userId, a, "interviewer");
        const [i] = await tx
          .insert(S.recruitmentInterviews)
          .values({
            ...record,
            data: {
              ...p,
              timeZone:
                p.timeZone ??
                p.scheduledAt.match(/([+-]\d{2}:\d{2})$/)?.[1] ??
                "UTC",
            },
            scheduledAt: new Date(p.scheduledAt),
            duration: p.duration,
          })
          .returning();
        for (const userId of p.interviewerIds)
          await tx
            .insert(S.recruitmentInterviewers)
            .values({ interviewId: i.id, userId });
        stage = 4;
        status = "pending_hr_acknowledgement";
        assignedUserId = await hr();
        await notify("Interview coordination", assignedUserId);
      }
    }
    if (
      [
        "request-reschedule",
        "acknowledge-interview",
        "send-invitation",
        "confirm-invitation",
        "record-reminder",
        "submit-evaluation",
        "decide-interview",
      ].includes(action)
    ) {
      const i = await latest(tx, S.recruitmentInterviews, a.id);
      must(i, "No interview proposal exists");
      if (action === "request-reschedule") {
        must(
          i.status !== "confirmed",
          "A confirmed interview cannot be silently replaced",
        );
        await tx
          .update(S.recruitmentInterviews)
          .set({ status: "reschedule_requested" })
          .where(eq(S.recruitmentInterviews.id, i.id));
        stage = 3;
        status = "reschedule_requested";
        assignedUserId = a.hodId!;
        await notify("HOD reschedule", assignedUserId);
      }
      if (action === "acknowledge-interview") {
        must(
          i.status === "proposed",
          "Only a proposed interview can be acknowledged",
        );
        await tx
          .update(S.recruitmentInterviews)
          .set({ status: "acknowledged", data: { ...i.data, venue: p.venue } })
          .where(eq(S.recruitmentInterviews.id, i.id));
        status = "invitation_pending";
      }
      if (action === "send-invitation") {
        must(
          i.status === "acknowledged",
          "HR must acknowledge the interview first",
        );
        const [candidate] = await tx
          .select()
          .from(S.recruitmentCandidates)
          .where(eq(S.recruitmentCandidates.id, a.candidateId));
        await tx.insert(S.recruitmentCommunications).values({
          ...record,
          kind: "interview_invitation",
          status: "pending",
          data: { ...p, to: candidate.email, interviewId: i.id },
        });
        status = "invitation_pending";
      }
      if (action === "confirm-invitation") {
        must(i.status === "acknowledged", "HR acknowledgement required");
        const cs = await tx
          .select()
          .from(S.recruitmentCommunications)
          .where(
            and(
              eq(S.recruitmentCommunications.applicationId, a.id),
              eq(S.recruitmentCommunications.kind, "interview_invitation"),
            ),
          )
          .orderBy(desc(S.recruitmentCommunications.id));
        const sent = cs.some(
          (c) =>
            ["submitted_to_smtp", "manually_confirmed"].includes(c.status) &&
            c.data.interviewId === i.id,
        );
        must(
          sent || p.manualEvidence,
          "Record documented manual invitation or submit it to SMTP before confirmation",
        );
        if (p.manualEvidence)
          await tx.insert(S.recruitmentCommunications).values({
            ...record,
            kind: "interview_invitation",
            status: "manually_confirmed",
            data: { ...p, interviewId: i.id },
          });
        await tx
          .update(S.recruitmentInterviews)
          .set({ status: "confirmed" })
          .where(eq(S.recruitmentInterviews.id, i.id));
        stage = 5;
        status = "pending_assessments";
      }
      if (action === "record-reminder") {
        must(
          interviewDay(i.scheduledAt, String(i.data.timeZone ?? "UTC")) ===
            interviewDay(new Date(), String(i.data.timeZone ?? "UTC")),
          "Reminder is available on the interview day in the scheduled timezone",
        );
        await tx.insert(S.recruitmentCommunications).values({
          ...record,
          kind: "whatsapp_reminder",
          status: "manually_confirmed",
          data: { ...p, scheduledAt: i.scheduledAt, venue: i.data.venue },
        });
      }
      if (action === "submit-evaluation") {
        const [assigned] = await tx
          .select()
          .from(S.recruitmentInterviewers)
          .where(
            and(
              eq(S.recruitmentInterviewers.interviewId, i.id),
              eq(S.recruitmentInterviewers.userId, req.user!.id),
            ),
          );
        if (!assigned) fail("Only assigned interviewers may evaluate", 403);
        await tx
          .insert(S.recruitmentEvaluations)
          .values({ ...record, interviewId: i.id });
        await notify("HOD interview decision", a.hodId);
      }
      if (action === "decide-interview") {
        const interviewers = await tx
          .select()
          .from(S.recruitmentInterviewers)
          .where(eq(S.recruitmentInterviewers.interviewId, i.id));
        const ev = await tx
          .select()
          .from(S.recruitmentEvaluations)
          .where(eq(S.recruitmentEvaluations.interviewId, i.id));
        must(
          interviewers.every((u) => ev.some((e) => e.actorId === u.userId)),
          "All assigned interviewers must submit evaluations",
        );
        if (p.decision === "hired") {
          stage = 7;
          status = "recommendation_required";
          assignedUserId = a.hodId!;
        } else {
          outcome = p.decision;
          status = p.decision === "kiv" ? "kiv" : "closed";
        }
      }
    }
    if (action === "record-assessments") {
      must(
        verified("paei") && verified("disc"),
        "Latest PAEI and DISC results must be uploaded and verified",
      );
      await tx.insert(S.recruitmentAssessments).values(record);
      stage = 6;
      status = "pending_evaluations";
      assignedUserId = a.hodId!;
      const i = await latest(tx, S.recruitmentInterviews, a.id);
      if (i) {
        const interviewers = await tx
          .select()
          .from(S.recruitmentInterviewers)
          .where(eq(S.recruitmentInterviewers.interviewId, i.id));
        for (const u of interviewers)
          await notify("Interview evaluation", u.userId);
      }
    }
    if (action === "reactivate") {
      must(a.outcome === "kiv", "Only KIV applications can be reactivated");
      outcome = null;
      status = "pending_interview_decision";
      assignedUserId = a.hodId!;
      await notify("KIV reactivated for HOD decision", assignedUserId);
    }
    if (action === "submit-recommendation") {
      const previous = await tx
        .select()
        .from(S.recruitmentRecommendations)
        .where(eq(S.recruitmentRecommendations.applicationId, a.id))
        .orderBy(desc(S.recruitmentRecommendations.version));
      must(
        !previous[0] || previous[0].status === "returned",
        "Current recommendation is already awaiting review",
      );
      await checkUser(tx, p.ceoId, a, "ceo");
      must(
        p.package.position === a.position,
        "Recommendation position must match the application",
      );
      await tx.insert(S.recruitmentRecommendations).values({
        ...record,
        data: { ...p.package, companyId: a.companyId },
        version: (previous[0]?.version ?? 0) + 1,
        ceoId: p.ceoId,
        status: "pending_hr_check",
      });
      status = "pending_hr_check";
      approvalStatus = "hr_check";
      assignedUserId = await hr();
      await notify("HR hiring package check", assignedUserId);
    }
    if (
      action === "check-recommendation" ||
      action === "approve-recommendation"
    ) {
      const r = await tx
        .select()
        .from(S.recruitmentRecommendations)
        .where(eq(S.recruitmentRecommendations.applicationId, a.id))
        .orderBy(desc(S.recruitmentRecommendations.version))
        .limit(1);
      must(r[0], "Recommendation is required");
      const current = r[0];
      if (action === "check-recommendation") {
        must(
          current.status === "pending_hr_check",
          "Recommendation is not awaiting HR check",
        );
        await tx
          .update(S.recruitmentRecommendations)
          .set({ status: "pending_ceo" })
          .where(eq(S.recruitmentRecommendations.id, current.id));
        assignedUserId = current.ceoId;
        status = "pending_ceo_approval";
        approvalStatus = "pending_ceo";
        await notify("CEO hiring approval", assignedUserId);
      } else {
        if (current.ceoId !== req.user!.id)
          fail("Only the designated CEO may approve", 403);
        must(
          current.status === "pending_ceo",
          "Recommendation is not awaiting CEO approval",
        );
        await tx.insert(S.recruitmentApprovals).values({
          ...record,
          recommendationId: current.id,
          decision: p.decision,
        });
        await tx
          .update(S.recruitmentRecommendations)
          .set({ status: p.decision })
          .where(eq(S.recruitmentRecommendations.id, current.id));
        approvalStatus = p.decision;
        if (p.decision === "approved") {
          stage = 8;
          status = "offer_required";
          assignedUserId = await hr();
          await notify("Hiring recommendation approved", assignedUserId);
        } else {
          status = "recommendation_returned";
          assignedUserId = a.hodId!;
          await notify("Hiring recommendation returned", assignedUserId);
        }
      }
    }
    if (action === "revise-offer") {
      const [o] = await tx
        .select()
        .from(S.recruitmentOffers)
        .where(eq(S.recruitmentOffers.applicationId, a.id))
        .orderBy(desc(S.recruitmentOffers.version))
        .limit(1);
      must(
        o && ["approved", "issued", "draft", "returned"].includes(o.status),
        "Offer cannot be revised during signatory review",
      );
      const accepted = await tx
        .select()
        .from(S.recruitmentAcceptances)
        .where(
          and(
            eq(S.recruitmentAcceptances.applicationId, a.id),
            eq(S.recruitmentAcceptances.decision, "accepted"),
          ),
        );
      must(!accepted.length, "An accepted offer cannot be revised");
      await tx
        .update(S.recruitmentOffers)
        .set({ status: "superseded" })
        .where(eq(S.recruitmentOffers.id, o.id));
      stage = 8;
      status = "offer_revision_required";
      approvalStatus = "offer_draft";
      assignedUserId = await hr();
    }
    if (action === "prepare-offer") {
      const [r] = await tx
        .select()
        .from(S.recruitmentRecommendations)
        .where(eq(S.recruitmentRecommendations.applicationId, a.id))
        .orderBy(desc(S.recruitmentRecommendations.version))
        .limit(1);
      must(
        r?.status === "approved",
        "Current CEO-approved recommendation required",
      );
      const [template] = await tx
        .select()
        .from(S.recruitmentTemplates)
        .where(eq(S.recruitmentTemplates.id, p.templateId));
      must(
        template?.kind === "offer" &&
          template.companyId === a.companyId &&
          template.employmentType === r.data.employmentType,
        "Matching company and employment type offer template required",
      );
      const previous = await tx
        .select()
        .from(S.recruitmentOffers)
        .where(eq(S.recruitmentOffers.applicationId, a.id))
        .orderBy(desc(S.recruitmentOffers.version));
      must(
        !previous[0] || ["returned", "superseded"].includes(previous[0].status),
        "Current offer is already awaiting processing",
      );
      await checkUser(tx, p.signatoryId, a, "signatory");
      const d = document(p.documentId, "offer_pdf");
      must(
        d.verifiedAt,
        "HR must verify the offer PDF against the approved package",
      );
      await tx.insert(S.recruitmentOffers).values({
        ...record,
        data: { ...r.data, template: template.data, templateId: template.id },
        version: (previous[0]?.version ?? 0) + 1,
        recommendationId: r.id,
        signatoryId: p.signatoryId,
        documentId: d.id,
        expiresOn: p.expiresOn,
        status: "draft",
      });
      status = "offer_draft";
      approvalStatus = "offer_draft";
    }
    if (
      [
        "submit-offer",
        "approve-offer",
        "issue-offer",
        "record-acceptance",
      ].includes(action)
    ) {
      const [o] = await tx
        .select()
        .from(S.recruitmentOffers)
        .where(eq(S.recruitmentOffers.applicationId, a.id))
        .orderBy(desc(S.recruitmentOffers.version))
        .limit(1);
      must(o, "Offer required");
      const [r] = await tx
        .select()
        .from(S.recruitmentRecommendations)
        .where(eq(S.recruitmentRecommendations.id, o.recommendationId));
      must(
        r?.status === "approved",
        "Offer must reference an approved recommendation",
      );
      if (action === "submit-offer") {
        must(o.status === "draft", "Only draft offers can be submitted");
        await tx
          .update(S.recruitmentOffers)
          .set({ status: "pending_signatory" })
          .where(eq(S.recruitmentOffers.id, o.id));
        status = "pending_offer_approval";
        approvalStatus = "pending_signatory";
        assignedUserId = o.signatoryId;
        await notify("Offer signatory approval", assignedUserId);
      }
      if (action === "approve-offer") {
        if (o.signatoryId !== req.user!.id)
          fail("Only the designated signatory may approve", 403);
        must(o.status === "pending_signatory", "Offer is not pending approval");
        await tx
          .insert(S.recruitmentApprovals)
          .values({ ...record, offerId: o.id, decision: p.decision });
        await tx
          .update(S.recruitmentOffers)
          .set({ status: p.decision })
          .where(eq(S.recruitmentOffers.id, o.id));
        status =
          p.decision === "approved" ? "offer_approved" : "offer_returned";
        approvalStatus = p.decision;
        assignedUserId = await hr();
        await notify(
          p.decision === "approved" ? "Offer approved" : "Offer returned",
          assignedUserId,
        );
      }
      if (action === "issue-offer") {
        must(
          o.status === "approved",
          "Signatory approval is required before offer issuance",
        );
        must(
          !o.expiresOn || o.expiresOn >= new Date().toISOString().slice(0, 10),
          "Offer has expired",
        );
        must(
          p.method !== "manual" || p.manualEvidence,
          "Manual issuance requires evidence",
        );
        if (p.method === "smtp") {
          const pending = await tx
            .select()
            .from(S.recruitmentCommunications)
            .where(
              and(
                eq(S.recruitmentCommunications.applicationId, a.id),
                eq(S.recruitmentCommunications.kind, "offer_issuance"),
              ),
            );
          must(
            !pending.some(
              (c) =>
                c.data.offerId === o.id &&
                ["pending", "sending"].includes(c.status),
            ),
            "An offer send is already pending; use the existing communication",
          );
        }
        const [c] = await tx
          .select()
          .from(S.recruitmentCandidates)
          .where(eq(S.recruitmentCandidates.id, a.candidateId));
        await tx.insert(S.recruitmentCommunications).values({
          ...record,
          kind: "offer_issuance",
          status: p.method === "manual" ? "manually_confirmed" : "pending",
          data: { ...p, to: c.email, offerId: o.id },
        });
        // SMTP issuance is completed only by the acknowledged send endpoint.
        if (p.method === "manual") {
          await tx
            .update(S.recruitmentOffers)
            .set({ status: "issued", issuedAt: new Date() })
            .where(eq(S.recruitmentOffers.id, o.id));
          stage = 9;
          status = "awaiting_acceptance";
          await notify("Offer acceptance follow-up", assignedUserId);
        } else status = "offer_send_pending";
      }
      if (action === "record-acceptance") {
        must(o.status === "issued", "Only an issued offer can be accepted");
        const existing = await tx
          .select()
          .from(S.recruitmentAcceptances)
          .where(
            and(
              eq(S.recruitmentAcceptances.offerId, o.id),
              eq(S.recruitmentAcceptances.decision, "accepted"),
            ),
          );
        must(!existing.length, "Acceptance has already been recorded");
        if (p.decision === "accepted") {
          must(
            !o.expiresOn ||
              o.expiresOn >= new Date().toISOString().slice(0, 10),
            "Offer has expired; prepare a revised offer",
          );
          must(p.signedDocumentId, "Signed offer is required");
          const d = document(p.signedDocumentId, "signed_offer");
          must(d.verifiedAt, "Signed offer must be verified");
          must(
            d.offerId === o.id &&
              docs.find((doc) => doc.kind === "signed_offer")?.id === d.id,
            "Upload and verify the latest signed letter for the current issued offer version",
          );
          if (!sensitiveHr(gs, a))
            fail(
              "Sensitive verification permission required to configure pre-employment",
              403,
            );
          must(
            p.checklistTemplateId,
            "Choose a pre-employment checklist template",
          );
          const [t] = await tx
            .select()
            .from(S.recruitmentTemplates)
            .where(eq(S.recruitmentTemplates.id, p.checklistTemplateId));
          must(
            t?.companyId === a.companyId &&
              t.kind === "preemployment" &&
              t.employmentType === r.data.employmentType,
            "Matching pre-employment checklist required",
          );
          const requirements = checklistSchema.parse(t.data.requirements);
          for (const q of requirements)
            await tx.insert(S.recruitmentRequirements).values({
              applicationId: a.id,
              kind: q.kind,
              required: q.required,
              status: q.required ? "missing" : "not_required",
              remarks: q.remarks,
            });
          status = "pending_preemployment";
          if (a.rrfId) {
            const [rrf] = await tx
              .select()
              .from(S.hrmsRecruitmentRequestsTable)
              .where(eq(S.hrmsRecruitmentRequestsTable.id, a.rrfId))
              .for("update");
            must(
              rrf &&
                rrf.companyId === a.companyId &&
                rrf.departmentId === a.departmentId &&
                rrf.status === "open",
              "RRF must be open and match application scope at acceptance",
            );
            const accepted = await tx
              .select({
                id: S.recruitmentAcceptances.applicationId,
                candidateId: S.recruitmentApplications.candidateId,
              })
              .from(S.recruitmentAcceptances)
              .innerJoin(
                S.recruitmentApplications,
                eq(
                  S.recruitmentApplications.id,
                  S.recruitmentAcceptances.applicationId,
                ),
              )
              .where(
                and(
                  eq(S.recruitmentApplications.rrfId, rrf.id),
                  eq(S.recruitmentAcceptances.decision, "accepted"),
                ),
              );
            const fulfilled = await tx
              .select()
              .from(S.recruitmentFulfilments)
              .where(eq(S.recruitmentFulfilments.rrfId, rrf.id));
            const legacy =
              rrf.filledEmployeeId &&
              !fulfilled.some((f) => f.employeeId === rrf.filledEmployeeId)
                ? 1
                : !rrf.filledEmployeeId && rrf.filledName
                  ? 1
                  : 0;
            must(
              !accepted.some((x) => x.candidateId === a.candidateId),
              "This candidate already has an accepted application for this RRF",
            );
            const count = new Set(accepted.map((x) => x.id)).size + legacy;
            must(count < rrf.headcount, "RRF accepted headcount is full");
            if (count + 1 >= rrf.headcount)
              await tx
                .update(S.hrmsRecruitmentRequestsTable)
                .set({
                  status: "completed",
                  closedDate:
                    rrf.closedDate ?? new Date().toISOString().slice(0, 10),
                  updatedAt: new Date(),
                })
                .where(eq(S.hrmsRecruitmentRequestsTable.id, rrf.id));
          }
        } else if (p.decision !== "awaiting_acceptance") {
          outcome = p.decision;
          status = "closed";
        }
        await tx
          .insert(S.recruitmentAcceptances)
          .values({ ...record, offerId: o.id, decision: p.decision });
      }
    }
    if (action === "verify-requirement") {
      if (!sensitiveHr(gs, a))
        fail("Sensitive verification permission required", 403);
      const [q] = await tx
        .select()
        .from(S.recruitmentRequirements)
        .where(eq(S.recruitmentRequirements.id, p.requirementId));
      must(
        q?.applicationId === a.id,
        "Requirement does not belong to this application",
      );
      const d = document(p.documentId, q.kind);
      must(
        docs.find((doc) => doc.kind === q.kind)?.id === d.id,
        "Verify the latest uploaded requirement document",
      );
      await tx
        .update(S.recruitmentRequirements)
        .set({
          status: p.status,
          documentId: d.id,
          verifiedBy: p.status === "verified" ? req.user!.id : null,
          verifiedAt: p.status === "verified" ? new Date() : null,
          remarks: p.remarks,
        })
        .where(eq(S.recruitmentRequirements.id, q.id));
      if (p.status === "verified")
        await tx
          .update(S.recruitmentDocuments)
          .set({
            verifiedBy: req.user!.id,
            verifiedAt: new Date(),
            remarks: p.remarks,
          })
          .where(eq(S.recruitmentDocuments.id, d.id));
    }
    if (action === "initiate-onboarding") {
      const accept = await tx
        .select()
        .from(S.recruitmentAcceptances)
        .where(
          and(
            eq(S.recruitmentAcceptances.applicationId, a.id),
            eq(S.recruitmentAcceptances.decision, "accepted"),
          ),
        );
      must(accept.length, "Accepted offer required");
      const requirements = await tx
        .select()
        .from(S.recruitmentRequirements)
        .where(eq(S.recruitmentRequirements.applicationId, a.id));
      must(
        requirements.length &&
          requirements.every((q) => !q.required || q.status === "verified"),
        "Complete all mandatory pre-employment verification first",
      );
      const [r] = await tx
        .select()
        .from(S.recruitmentRecommendations)
        .where(eq(S.recruitmentRecommendations.applicationId, a.id))
        .orderBy(desc(S.recruitmentRecommendations.version))
        .limit(1);
      const [t] = await tx
        .select()
        .from(S.recruitmentTemplates)
        .where(eq(S.recruitmentTemplates.id, p.templateId));
      must(
        t?.companyId === a.companyId &&
          t.kind === "onboarding" &&
          t.employmentType === r.data.employmentType,
        "Matching onboarding template required",
      );
      const categories = (t.data.categories as string[])
        .filter((c) => c !== "PPE" || r.data.ppeRequired)
        .filter((c) => c !== "Plant/Site" || r.data.plantRequired);
      if (r.data.ppeRequired)
        must(
          categories.includes("PPE"),
          "Template must include required PPE tasks",
        );
      if (r.data.plantRequired)
        must(
          categories.includes("Plant/Site"),
          "Template must include plant tasks",
        );
      must(
        categories.every((c) =>
          p.tasks.some((q: any) => q.category === c && q.required),
        ),
        "Create at least one required task for every applicable template category",
      );
      const definitions = (
        t.data.tasks as {
          category: string;
          title: string;
          departmentId: number;
          required: boolean;
          evidenceRequired: boolean;
        }[]
      )
        .filter((q) => q.category !== "PPE" || r.data.ppeRequired)
        .filter((q) => q.category !== "Plant/Site" || r.data.plantRequired);
      for (const def of definitions.filter((d) => d.required))
        must(
          p.tasks.some(
            (q: any) =>
              q.category === def.category &&
              q.title === def.title &&
              q.departmentId === def.departmentId &&
              q.required &&
              (!def.evidenceRequired || q.evidenceRequired),
          ),
          `Required template task missing or weakened: ${def.title}`,
        );
      for (const q of p.tasks) {
        await checkUser(
          tx,
          q.assignedUserId,
          { companyId: a.companyId, departmentId: q.departmentId },
          "onboarding",
        );
        await tx
          .insert(S.recruitmentTasks)
          .values({ ...q, applicationId: a.id });
        await notify("Onboarding task assignment", q.assignedUserId);
      }
      stage = 10;
      status = "onboarding";
      assignedUserId = await hr();
    }
    if (action === "update-task") {
      const [t] = await tx
        .select()
        .from(S.recruitmentTasks)
        .where(eq(S.recruitmentTasks.id, p.taskId));
      must(t?.applicationId === a.id, "Task does not belong to application");
      if (
        !role(gs, a, "hr") &&
        (t.assignedUserId !== req.user!.id ||
          !role(
            gs,
            { companyId: a.companyId, departmentId: t.departmentId },
            "onboarding",
          ))
      )
        fail(
          "Only assigned department user or scoped HR can update this task",
          403,
        );
      if (p.status === "not_applicable" && !role(gs, a, "hr"))
        fail("HR must authorise Not Applicable with documented remarks", 403);
      if (p.documentId) {
        const evidence = document(p.documentId, "evidence");
        if (
          !role(gs, a, "hr") &&
          evidence.uploadedBy !== req.user!.id &&
          evidence.id !== t.documentId
        )
          fail(
            "Evidence must be uploaded by you or already assigned to your task",
            403,
          );
      }
      must(
        p.status !== "completed" ||
          !t.evidenceRequired ||
          p.documentId ||
          t.documentId,
        "Completion evidence is required",
      );
      await tx
        .update(S.recruitmentTasks)
        .set({
          status: p.status,
          remarks: p.remarks,
          documentId: p.documentId ?? t.documentId,
          completedAt:
            p.status === "completed" || p.status === "not_applicable"
              ? new Date()
              : null,
        })
        .where(eq(S.recruitmentTasks.id, t.id));
    }
    if (action === "confirm-joining") {
      must(
        p.joinedOn <= new Date().toISOString().slice(0, 10),
        "Joining confirmation cannot be future dated",
      );
      const [prev] = await tx
        .select()
        .from(S.recruitmentAudit)
        .where(
          and(
            eq(S.recruitmentAudit.applicationId, a.id),
            eq(S.recruitmentAudit.action, "confirm-joining"),
          ),
        );
      must(!prev, "Joining has already been confirmed");
    }
    if (action === "complete-onboarding") {
      const tasks = await tx
        .select()
        .from(S.recruitmentTasks)
        .where(eq(S.recruitmentTasks.applicationId, a.id));
      must(
        tasks.length &&
          tasks.every(
            (t) =>
              !t.required || ["completed", "not_applicable"].includes(t.status),
          ),
        "Required onboarding tasks remain outstanding",
      );
      const [joined] = await tx
        .select()
        .from(S.recruitmentAudit)
        .where(
          and(
            eq(S.recruitmentAudit.applicationId, a.id),
            eq(S.recruitmentAudit.action, "confirm-joining"),
          ),
        );
      must(joined, "Joining confirmation required");
      stage = 11;
      status = "pending_employee_conversion";
    }
    if (action === "convert-employee") {
      const [c] = await tx
        .select()
        .from(S.recruitmentCandidates)
        .where(eq(S.recruitmentCandidates.id, a.candidateId));
      const [r] = await tx
        .select()
        .from(S.recruitmentRecommendations)
        .where(eq(S.recruitmentRecommendations.applicationId, a.id))
        .orderBy(desc(S.recruitmentRecommendations.version))
        .limit(1);
      const [joining] = await tx
        .select()
        .from(S.recruitmentAudit)
        .where(
          and(
            eq(S.recruitmentAudit.applicationId, a.id),
            eq(S.recruitmentAudit.action, "confirm-joining"),
          ),
        );
      must(joining, "Joining confirmation required");
      const joinDate = (joining.data.input as any).joinedOn;
      // Serialise natural identity and employee code across different applications too.
      const nric = p.nric.replace(/[\s-]/g, "").toUpperCase();
      must(
        nric.length >= 3 && /[A-Z0-9]/.test(nric),
        "A valid non-empty identity is required after normalisation",
      );
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${nric}))`);
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${p.empCode}))`,
      );
      const duplicates = await tx
        .select()
        .from(S.employeesTable)
        .where(
          sql`upper(regexp_replace(coalesce(${S.employeesTable.nric},''), '[[:space:]-]', '', 'g')) = ${nric} OR ${S.employeesTable.empCode} = ${p.empCode}`,
        );
      if (p.mode === "link") {
        must(p.employeeId, "Choose an employee to link");
        const [e] = await tx
          .select()
          .from(S.employeesTable)
          .where(eq(S.employeesTable.id, p.employeeId))
          .for("update");
        must(
          e &&
            e.empCode === p.empCode &&
            e.nric?.replace(/[\s-]/g, "").toUpperCase() === nric &&
            e.employmentType === p.classification &&
            e.departmentId === a.departmentId &&
            !e.exitDate,
          "Employee identity, code, classification and department must match an active record; make employment changes in Employee Directory first",
        );
        S.insertEmployeeSchema.parse(e);
        must(
          duplicates.filter(
            (d) => d.nric?.replace(/[\s-]/g, "").toUpperCase() === nric,
          ).length === 1,
          "Identity matches more than one legacy employee; reconcile the Employee Directory first",
        );
        const history = await tx
          .select()
          .from(S.employeeEmploymentHistoryTable)
          .where(
            and(
              eq(S.employeeEmploymentHistoryTable.employeeId, e.id),
              sql`${S.employeeEmploymentHistoryTable.endDate} is null`,
            ),
          );
        must(
          history.length === 1,
          "Linked employee needs exactly one current employment history period; reconcile in Employee Directory first",
        );
        must(
          history[0].employmentType === e.employmentType &&
            history[0].departmentId === e.departmentId &&
            (history[0].empCode === null || history[0].empCode === e.empCode),
          "Current employment history must agree with the Employee Directory before linking",
        );
        const associations = await tx
          .select()
          .from(S.recruitmentEmployeeCompanies)
          .where(eq(S.recruitmentEmployeeCompanies.employeeId, e.id));
        must(
          associations.every(
            (c) =>
              c.companyId === a.companyId ||
              role(
                gs,
                { companyId: c.companyId, departmentId: e.departmentId },
                "hr",
              ),
          ),
          "Existing employee legal-entity associations require HR authorisation in each affected company",
        );
        employeeId = e.id;
      } else {
        must(
          !duplicates.length,
          "An employee with this identity or code exists. Review and link the existing record",
        );
        const payload = S.insertEmployeeSchema.parse({
          empCode: p.empCode,
          fullName: c.fullName,
          nric,
          employmentType: p.classification,
          departmentId: a.departmentId,
          position: a.position,
          joinDate,
          contractEndDate: p.contractEndDate ?? null,
          email: c.email,
          phone: c.phone,
          workBased: r.data.workLocation,
        });
        const [e] = await tx
          .insert(S.employeesTable)
          .values(payload)
          .returning();
        employeeId = e.id;
        await tx.insert(S.employeeEmploymentHistoryTable).values({
          employeeId: e.id,
          employmentType: e.employmentType,
          empCode: e.empCode,
          departmentId: e.departmentId,
          position: e.position,
          startDate: joinDate,
          changeReason: "Joined",
          remark: `Recruitment application ${a.id}: ${p.mappingReason}`,
        });
      }
      await tx.insert(S.recruitmentEmployeeCompanies).values({
        employeeId: employeeId!,
        companyId: a.companyId,
        applicationId: a.id,
      });
      if (a.rrfId) {
        const [rrf] = await tx
          .select()
          .from(S.hrmsRecruitmentRequestsTable)
          .where(eq(S.hrmsRecruitmentRequestsTable.id, a.rrfId))
          .for("update");
        must(
          rrf &&
            rrf.companyId === a.companyId &&
            rrf.departmentId === a.departmentId &&
            ["open", "completed"].includes(rrf.status),
          "RRF must retain matching company/department and permit fulfilment",
        );
        const filled = await tx
          .select()
          .from(S.recruitmentFulfilments)
          .where(eq(S.recruitmentFulfilments.rrfId, rrf.id));
        const legacyCount =
          rrf.filledEmployeeId &&
          !filled.some((f) => f.employeeId === rrf.filledEmployeeId)
            ? 1
            : !rrf.filledEmployeeId && rrf.filledName
              ? 1
              : 0;
        must(
          filled.length + legacyCount < rrf.headcount,
          "RRF headcount is already filled; reconcile historical fulfilment before proceeding",
        );
        const [accept] = await tx
          .select()
          .from(S.recruitmentAcceptances)
          .where(
            and(
              eq(S.recruitmentAcceptances.applicationId, a.id),
              eq(S.recruitmentAcceptances.decision, "accepted"),
            ),
          );
        await tx.insert(S.recruitmentFulfilments).values({
          rrfId: rrf.id,
          applicationId: a.id,
          employeeId: employeeId!,
          acceptedAt: accept.createdAt,
          joinedAt: new Date(joinDate + "T00:00:00Z"),
        });
        // Existing register closes at acceptance; preserve prior closed date and legacy single-hire fields.
        const acceptedApps = await tx
          .select({
            id: S.recruitmentAcceptances.applicationId,
            candidateId: S.recruitmentApplications.candidateId,
          })
          .from(S.recruitmentAcceptances)
          .innerJoin(
            S.recruitmentApplications,
            eq(
              S.recruitmentApplications.id,
              S.recruitmentAcceptances.applicationId,
            ),
          )
          .where(
            and(
              eq(S.recruitmentApplications.rrfId, rrf.id),
              eq(S.recruitmentAcceptances.decision, "accepted"),
            ),
          );
        if (
          rrf.status === "open" &&
          new Set(acceptedApps.map((x) => x.id)).size + legacyCount >=
            rrf.headcount
        )
          await tx
            .update(S.hrmsRecruitmentRequestsTable)
            .set({
              status: "completed",
              closedDate:
                rrf.closedDate ?? accept.createdAt.toISOString().slice(0, 10),
              updatedAt: new Date(),
            })
            .where(eq(S.hrmsRecruitmentRequestsTable.id, rrf.id));
      }
      stage = 11;
      status = "completed";
      outcome = "completed";
      await notify("Recruitment completed", assignedUserId);
    }
    const [updated] = await tx
      .update(S.recruitmentApplications)
      .set({
        stage,
        status,
        approvalStatus,
        outcome,
        assignedUserId,
        hodId,
        employeeId,
        version: a.version + 1,
        updatedAt: new Date(),
        completedAt: outcome && outcome !== "kiv" ? new Date() : null,
      })
      .where(eq(S.recruitmentApplications.id, a.id))
      .returning();
    if (stage !== a.stage || outcome)
      await tx
        .update(S.recruitmentCommunications)
        .set({ acknowledgedAt: new Date() })
        .where(
          and(
            eq(S.recruitmentCommunications.applicationId, a.id),
            sql`${S.recruitmentCommunications.recipientId} IS NOT NULL`,
            sql`${S.recruitmentCommunications.acknowledgedAt} IS NULL`,
            sql`${S.recruitmentCommunications.data}->>'stage' = ${String(a.stage)}`,
          ),
        );
    await audit(tx, a, req.user!.id, action, stage, envelope.requestKey, {
      input: p,
      status,
      outcome,
      employeeId,
    });
    return updated;
  });
  res.json(result);
});
async function validateCommunicationTarget(
  tx: Tx,
  c: typeof S.recruitmentCommunications.$inferSelect,
  a: App,
) {
  if (c.kind === "offer_issuance") {
    const o = await latest(tx, S.recruitmentOffers, a.id);
    must(
      a.stage === 8 && o && o.id === c.data.offerId && o.status === "approved",
      "Offer must be the current approved version awaiting issuance",
    );
    must(
      !o.expiresOn || o.expiresOn >= new Date().toISOString().slice(0, 10),
      "Offer has expired; revise it before issuance",
    );
  } else {
    const i = await latest(tx, S.recruitmentInterviews, a.id);
    must(
      a.stage === 4 &&
        i &&
        i.id === c.data.interviewId &&
        i.status === "acknowledged",
      "Invitation schedule is no longer current",
    );
  }
}
router.post(base + "/communications/:id/send", async (req, res) => {
  const gs = await grants(req.user!.id),
    id = ident.parse(Number(req.params.id));
  const prepared = await S.db.transaction(async (tx) => {
    const [c0] = await tx
      .select()
      .from(S.recruitmentCommunications)
      .where(eq(S.recruitmentCommunications.id, id));
    if (!c0) fail("Communication not found", 404);
    const [a] = await tx
      .select()
      .from(S.recruitmentApplications)
      .where(eq(S.recruitmentApplications.id, c0.applicationId))
      .for("update");
    if (!role(gs, a, "hr")) fail("HR assignment required", 403);
    const [c] = await tx
      .select()
      .from(S.recruitmentCommunications)
      .where(eq(S.recruitmentCommunications.id, id))
      .for("update");
    must(
      ["interview_invitation", "offer_issuance"].includes(c.kind),
      "This notification uses the in-app task queue",
    );
    must(!a.outcome, "Application is closed");
    must(
      ["pending", "failed"].includes(c.status),
      "Message has already been submitted or is sending; record uncertain delivery manually",
    );
    await validateCommunicationTarget(tx, c, a);
    const inFlight = await tx
      .select()
      .from(S.recruitmentCommunications)
      .where(
        and(
          eq(S.recruitmentCommunications.applicationId, a.id),
          eq(S.recruitmentCommunications.status, "sending"),
        ),
      );
    must(
      !inFlight.length,
      "Another email submission is already in progress for this application",
    );
    if (!readMailSettings()) return { configured: false as const };
    let attachment:
      { filename: string; content: Buffer; contentType: string } | undefined;
    if (c.kind === "offer_issuance") {
      const [o] = await tx
        .select()
        .from(S.recruitmentOffers)
        .where(eq(S.recruitmentOffers.id, Number(c.data.offerId)));
      must(
        a.stage === 8 && o?.status === "approved",
        "Offer is no longer awaiting approved issuance",
      );
      const [d] = await tx
        .select()
        .from(S.recruitmentDocuments)
        .where(eq(S.recruitmentDocuments.id, o.documentId));
      attachment = {
        filename: d.fileName,
        content: Buffer.from(d.data, "base64"),
        contentType: d.mimeType,
      };
    } else {
      const i = await latest(tx, S.recruitmentInterviews, a.id);
      must(
        a.stage === 4 &&
          i &&
          i.id === c.data.interviewId &&
          i.status === "acknowledged",
        "Invitation schedule is no longer current",
      );
    }
    const attemptId = randomUUID();
    await tx
      .update(S.recruitmentCommunications)
      .set({ status: "sending", data: { ...c.data, attemptId } })
      .where(eq(S.recruitmentCommunications.id, id));
    return { configured: true as const, c, attachment, attemptId };
  });
  if (!prepared.configured) {
    res.json({
      status: "pending",
      error: "Email is not configured. Use documented manual action.",
    });
    return;
  }
  const c = prepared.c,
    message = String(c.data.message),
    error = await sendMail({
      to: String(c.data.to),
      subject: String(c.data.subject),
      text: message,
      html: `<p>${escapeHtml(message).replace(/\n/g, "<br>")}</p>`,
      ...(prepared.attachment ? { attachments: [prepared.attachment] } : {}),
    });
  const result = await S.db.transaction(async (tx) => {
    const [a] = await tx
      .select()
      .from(S.recruitmentApplications)
      .where(eq(S.recruitmentApplications.id, c.applicationId))
      .for("update");
    const [current] = await tx
      .select()
      .from(S.recruitmentCommunications)
      .where(eq(S.recruitmentCommunications.id, id))
      .for("update");
    if (
      current.status !== "sending" ||
      current.data.attemptId !== prepared.attemptId
    ) {
      await audit(
        tx,
        a,
        req.user!.id,
        "record-late-smtp-result",
        a.stage,
        `late-smtp-${prepared.attemptId}`,
        {
          communicationId: id,
          smtpStatus: error ? "failed" : "submitted_to_smtp",
          preservedStatus: current.status,
        },
      );
      return { status: current.status, error: null, reconciled: true };
    }
    await tx
      .update(S.recruitmentCommunications)
      .set({
        status: error ? "failed" : "submitted_to_smtp",
        data: {
          ...c.data,
          error: error
            ? "SMTP submission failed; verify with mail administrator before retry"
            : null,
        },
        acknowledgedAt: new Date(),
      })
      .where(eq(S.recruitmentCommunications.id, id));
    if (!error && c.kind === "offer_issuance") {
      await tx
        .update(S.recruitmentOffers)
        .set({ status: "issued", issuedAt: new Date() })
        .where(eq(S.recruitmentOffers.id, Number(c.data.offerId)));
      await tx
        .update(S.recruitmentApplications)
        .set({
          stage: 9,
          status: "awaiting_acceptance",
          version: a.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(S.recruitmentApplications.id, a.id));
      await notification(
        tx,
        { ...a, stage: 9 },
        "Offer acceptance follow-up",
        a.assignedUserId,
        req.user!.id,
      );
    }
    await audit(
      tx,
      a,
      req.user!.id,
      "send-communication",
      !error && c.kind === "offer_issuance" ? 9 : a.stage,
      `communication-${id}-${Date.now()}`,
      { communicationId: id, status: error ? "failed" : "submitted_to_smtp" },
    );
    return {
      status: error ? "failed" : "submitted_to_smtp",
      error: error ? "SMTP submission failed" : null,
    };
  });
  res.json(result);
});
router.post(base + "/communications/:id/reconcile", async (req, res) => {
  const input = z
      .object({
        status: z.enum(["manually_confirmed", "failed"]),
        evidence: remarks,
      })
      .strict()
      .parse(req.body),
    gs = await grants(req.user!.id),
    id = ident.parse(Number(req.params.id));
  await S.db.transaction(async (tx) => {
    const [c0] = await tx
      .select()
      .from(S.recruitmentCommunications)
      .where(eq(S.recruitmentCommunications.id, id));
    if (!c0) fail("Communication not found", 404);
    const [a] = await tx
      .select()
      .from(S.recruitmentApplications)
      .where(eq(S.recruitmentApplications.id, c0.applicationId))
      .for("update");
    if (!role(gs, a, "hr")) fail("HR assignment required", 403);
    const [c] = await tx
      .select()
      .from(S.recruitmentCommunications)
      .where(eq(S.recruitmentCommunications.id, id))
      .for("update");
    must(
      ["interview_invitation", "offer_issuance"].includes(c.kind) &&
        ["pending", "sending", "failed"].includes(c.status),
      "Only pending or uncertain external messages can be reconciled",
    );
    must(!a.outcome, "Application is closed");
    if (input.status === "manually_confirmed")
      await validateCommunicationTarget(tx, c, a);
    await tx
      .update(S.recruitmentCommunications)
      .set({
        status: input.status,
        acknowledgedAt: new Date(),
        data: {
          ...c.data,
          manualEvidence: input.evidence,
          reconciledBy: req.user!.id,
        },
      })
      .where(eq(S.recruitmentCommunications.id, id));
    let stage = a.stage;
    if (c.kind === "offer_issuance" && input.status === "manually_confirmed") {
      const o = await latest(tx, S.recruitmentOffers, a.id);
      must(
        a.stage === 8 &&
          o &&
          o.id === c.data.offerId &&
          o.status === "approved",
        "Offer must be the current approved version",
      );
      await tx
        .update(S.recruitmentOffers)
        .set({ status: "issued", issuedAt: new Date() })
        .where(eq(S.recruitmentOffers.id, o.id));
      stage = 9;
      await tx
        .update(S.recruitmentApplications)
        .set({
          stage,
          status: "awaiting_acceptance",
          version: a.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(S.recruitmentApplications.id, a.id));
      await notification(
        tx,
        { ...a, stage },
        "Offer acceptance follow-up",
        a.assignedUserId,
        req.user!.id,
      );
    }
    await audit(
      tx,
      a,
      req.user!.id,
      "reconcile-communication",
      stage,
      `reconcile-${id}-${Date.now()}`,
      { communicationId: id, kind: c.kind, ...input },
    );
  });
  res.json({ ok: true });
});
router.post(base + "/communications/:id/acknowledge", async (req, res) => {
  const id = ident.parse(Number(req.params.id));
  const [c] = await S.db
    .select()
    .from(S.recruitmentCommunications)
    .where(eq(S.recruitmentCommunications.id, id));
  if (!c || c.recipientId !== req.user!.id) fail("Notification not found", 404);
  await S.db
    .update(S.recruitmentCommunications)
    .set({ acknowledgedAt: new Date() })
    .where(eq(S.recruitmentCommunications.id, id));
  res.json({ ok: true });
});
router.post(base + "/workflow/overdue-notifications", async (req, res) => {
  const gs = await grants(req.user!.id),
    today = new Date().toISOString().slice(0, 10);
  let created = 0;
  const apps = await S.db
    .select()
    .from(S.recruitmentApplications)
    .where(eq(S.recruitmentApplications.stage, 10));
  for (const a of apps) {
    if (!role(gs, a, "hr")) continue;
    await S.db.transaction(async (tx) => {
      await tx
        .select()
        .from(S.recruitmentApplications)
        .where(eq(S.recruitmentApplications.id, a.id))
        .for("update");
      const tasks = await tx
        .select()
        .from(S.recruitmentTasks)
        .where(eq(S.recruitmentTasks.applicationId, a.id));
      const previous = await tx
        .select()
        .from(S.recruitmentCommunications)
        .where(
          and(
            eq(S.recruitmentCommunications.applicationId, a.id),
            eq(S.recruitmentCommunications.kind, "overdue_onboarding_task"),
          ),
        );
      for (const t of tasks.filter(
        (t) =>
          t.dueDate < today &&
          !["completed", "not_applicable"].includes(t.status),
      )) {
        if (
          previous.some((c) => c.data.taskId === t.id && c.data.date === today)
        )
          continue;
        await tx.insert(S.recruitmentCommunications).values({
          applicationId: a.id,
          actorId: req.user!.id,
          recipientId: t.assignedUserId,
          kind: "overdue_onboarding_task",
          status: "pending",
          data: { taskId: t.id, date: today, title: t.title },
        });
        created++;
        await audit(
          tx,
          a,
          req.user!.id,
          "overdue-task-notification",
          a.stage,
          `overdue-${t.id}-${today}`,
          { taskId: t.id },
        );
      }
    });
  }
  res.json({ created });
});
router.get(base + "/workflow/overview", async (req, res) => {
  const gs = await grants(req.user!.id),
    all = await S.db
      .select()
      .from(S.recruitmentApplications)
      .where(
        req.user!.role === "super_admin"
          ? undefined
          : inArray(S.recruitmentApplications.companyId, [
              ...new Set(gs.map((g) => g.companyId)),
            ]),
      );
  const apps: App[] = [];
  for (const a of all)
    if (
      await accessible(
        S.db as unknown as Tx,
        a,
        gs,
        req.user!.id,
        req.user!.role === "super_admin",
      )
    )
      apps.push(a);
  const ids = apps.map((a) => a.id),
    today = new Date().toISOString().slice(0, 10);
  const tasks = ids.length
    ? await S.db
        .select()
        .from(S.recruitmentTasks)
        .where(inArray(S.recruitmentTasks.applicationId, ids))
    : [];
  const visibleTasks = tasks.filter((t) => {
    const a = apps.find((a) => a.id === t.applicationId)!;
    return (
      role(gs, a, "hr") ||
      role(gs, a, "administrator") ||
      t.assignedUserId === req.user!.id
    );
  });
  const pending = visibleTasks.filter(
    (t) => !["completed", "not_applicable"].includes(t.status),
  );
  const count = (stage: number, status?: string) =>
    apps.filter(
      (a) =>
        a.stage === stage && !a.outcome && (!status || a.status === status),
    ).length;
  const issued = ids.length
    ? await S.db
        .select({
          applicationId: S.recruitmentOffers.applicationId,
          issuedAt: S.recruitmentOffers.issuedAt,
        })
        .from(S.recruitmentOffers)
        .where(inArray(S.recruitmentOffers.applicationId, ids))
    : [];
  const metrics = {
    totalApplications: apps.length,
    pendingScreening: count(2),
    pendingHodReview: count(3),
    scheduledInterviews: count(4) + count(5) + count(6),
    kiv: apps.filter((a) => a.outcome === "kiv").length,
    pendingCeoApproval: count(7, "pending_ceo_approval"),
    pendingOfferApproval: count(8, "pending_offer_approval"),
    issuedOffers: new Set(
      issued.filter((o) => o.issuedAt !== null).map((o) => o.applicationId),
    ).size,
    pendingAcceptance: count(9, "awaiting_acceptance"),
    onboarding: count(10),
    completedApplications: apps.filter((a) => a.outcome === "completed").length,
    overdueTasks: pending.filter((t) => t.dueDate < today).length,
  };
  const rrf = await S.db.select().from(S.hrmsRecruitmentRequestsTable),
    fulfilments = await S.db.select().from(S.recruitmentFulfilments);
  const acceptances = ids.length
    ? await S.db
        .select()
        .from(S.recruitmentAcceptances)
        .where(inArray(S.recruitmentAcceptances.applicationId, ids))
    : [];
  const headcount = rrf
    .filter(
      (r) =>
        req.user!.role === "super_admin" ||
        (r.companyId !== null &&
          gs.some(
            (g) =>
              matches(g, {
                companyId: r.companyId!,
                departmentId: r.departmentId,
              }) && ["hr", "administrator"].includes(g.responsibility),
          )),
    )
    .map((r) => {
      const filled = fulfilments.filter((f) => f.rrfId === r.id),
        legacy =
          r.filledEmployeeId &&
          !filled.some((f) => f.employeeId === r.filledEmployeeId)
            ? 1
            : !r.filledEmployeeId && r.filledName
              ? 1
              : 0;
      const accepted = new Set(
        acceptances
          .filter(
            (c) =>
              apps.find((a) => a.id === c.applicationId)?.rrfId === r.id &&
              c.decision === "accepted",
          )
          .map((c) => c.applicationId),
      ).size;
      return {
        rrfId: r.id,
        rrfNo: r.rrfNo,
        headcount: r.headcount,
        accepted: accepted + legacy,
        joined: filled.length + legacy,
        remainingAcceptedCapacity: Math.max(0, r.headcount - accepted - legacy),
        remainingToJoin: Math.max(0, r.headcount - filled.length - legacy),
        rrfStatus: r.status,
      };
    });
  const events = ids.length
    ? await S.db
        .select()
        .from(S.recruitmentAudit)
        .where(inArray(S.recruitmentAudit.applicationId, ids))
    : [];
  const approvals = ids.length
    ? await S.db
        .select()
        .from(S.recruitmentApprovals)
        .where(inArray(S.recruitmentApprovals.applicationId, ids))
    : [];
  const interval = (end: Date, start: Date) =>
    (end.getTime() - start.getTime()) / 86400000;
  const values = {
    approvalTurnaround: approvals.flatMap((p) => {
      const action = p.recommendationId
        ? "check-recommendation"
        : "submit-offer";
      const e = events
        .filter(
          (e) =>
            e.applicationId === p.applicationId &&
            e.action === action &&
            e.createdAt <= p.createdAt,
        )
        .sort((a, b) => a.id - b.id)
        .at(-1);
      return e ? [interval(p.createdAt, e.createdAt)] : [];
    }),
    timeToHire: acceptances
      .filter((c) => c.decision === "accepted")
      .map((c) =>
        interval(
          c.createdAt,
          apps.find((a) => a.id === c.applicationId)!.createdAt,
        ),
      ),
    timeToOnboard: apps
      .filter((a) => a.outcome === "completed")
      .flatMap((a) => {
        const e = events.find(
          (e) => e.applicationId === a.id && e.action === "initiate-onboarding",
        );
        return e ? [interval(a.completedAt!, e.createdAt)] : [];
      }),
  };
  res.json({
    metrics,
    funnel: STAGES.map((name, i) => ({
      stage: i + 1,
      name,
      currentApplications: apps.filter((a) => a.stage === i + 1).length,
      reachedApplications: apps.filter((a) => a.stage >= i + 1).length,
    })),
    outcomes: [...new Set(apps.map((a) => a.outcome ?? "in_progress"))].map(
      (outcome) => ({
        outcome,
        count: apps.filter((a) => (a.outcome ?? "in_progress") === outcome)
          .length,
      }),
    ),
    headcount,
    turnaround: Object.entries(values).map(([metric, vs]) => ({
      metric,
      samples: vs.length,
      averageDays: vs.length
        ? Number((vs.reduce((a, b) => a + b, 0) / vs.length).toFixed(2))
        : null,
    })),
    myTasks: pending
      .filter((t) => t.assignedUserId === req.user!.id)
      .map((t) => ({ ...t, overdue: t.dueDate < today })),
    onboarding: apps
      .filter((a) => a.stage >= 10)
      .map((a) => {
        const ts = visibleTasks.filter((t) => t.applicationId === a.id);
        const r = events.find(
          (e) => e.applicationId === a.id && e.action === "confirm-joining",
        );
        return {
          applicationId: a.id,
          position: a.position,
          joinedOn:
            (r?.data.input as any)?.joinedOn ?? "Awaiting joining confirmation",
          tasks: ts.length,
          completed: ts.filter((t) =>
            ["completed", "not_applicable"].includes(t.status),
          ).length,
          completionPercent: ts.length
            ? Math.round(
                (ts.filter((t) =>
                  ["completed", "not_applicable"].includes(t.status),
                ).length *
                  100) /
                  ts.length,
              )
            : 0,
        };
      }),
  });
});
router.use(((err: any, _req: any, res: any, _next: any) => {
  if (res.headersSent) return;
  if (err instanceof z.ZodError) {
    res.status(400).json({
      error: err.issues
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join("; "),
    });
    return;
  }
  const code = err.code ?? err.cause?.code;
  if (code === "23505") {
    res.status(409).json({
      error:
        "This record or action already exists; refresh and review the existing entry",
    });
    return;
  }
  if (code === "42P01" || code === "42703") {
    res.status(503).json({
      error:
        "Recruitment workflow migration has not been applied. Ask an administrator to review the additive migration.",
    });
    return;
  }
  if (err.type === "entity.too.large") {
    res.status(413).json({ error: "Upload limit is 5 MB" });
    return;
  }
  res.status(err.status ?? 500).json({
    error: err.status
      ? err.message
      : "Recruitment request failed; contact the administrator",
  });
}) as import("express").ErrorRequestHandler);
export default router;
