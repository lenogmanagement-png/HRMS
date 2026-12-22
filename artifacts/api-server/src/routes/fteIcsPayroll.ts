import { createHash } from "node:crypto";
import { Router, json, type IRouter, type Request, type Response } from "express";
import { and, asc, desc, eq, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod/v4";
import {
  db,
  fteAudit,
  fteIcsApprovedLines,
  fteIcsCeoRounds,
  fteIcsCycles,
  fteIcsDepartments,
  fteIcsDeptVersions,
  fteIcsEvents,
  fteIcsFiles,
  fteIcsReviewers,
  ftePermissions,
  userSignaturesTable,
  usersTable,
} from "@workspace/db";
import {
  FTE_COMPANIES,
  FTE_COMPANY_KEYS,
  FTE_DEPARTMENT_KEYS,
  MAX_FTE_FILE_BYTES,
  MIN_REASON,
  FTE_REMARK_MAX,
  fteCleanRemark,
  emptyFteDraft,
  fteCompanyTotals,
  fteCycleProblems,
  fteDepartmentName,
  fteDepartmentTotals,
  fteFinalParts,
  fteNothingToReviewDraft,
  ftePeriodProblem,
  fteReadyForCeo,
  fteReference,
  fteSendProblems,
  isFteDepartment,
  parseFteExcel,
  type FteCompany,
  type FteDepartment,
  type FteDeptStatus,
  type FteDraft,
  type FteParts,
  type FteRoundRow,
} from "@workspace/db/fte-ics";
import { appUrlFrom } from "../lib/payrollNotifications";
import { FteKeyMissing, open, seal } from "../lib/fteIcsCrypto";
import { fteIcsPdf, type FteSigner } from "../lib/fteIcsPdf";
import {
  mailApproved,
  mailCeoRequest,
  mailRecalledFromCeo,
  mailRecalledFromReviewer,
  mailRejectedByCeo,
  mailReturnedByReviewer,
  mailReviewRequest,
  type MailCycle,
} from "../lib/fteIcsMail";
import { fteCompanyChop } from "../lib/fteIcsChops";
import { lineNotes, loadDirectory, matcher, monthTracker } from "../lib/fteIcsStaff";
import type { FteGrant } from "./fteIcs";

/* FTE & ICS payroll review and approval. Rules: lib/db/src/fte-ics.ts.
   Mounted by routes/fteIcs.ts behind its gate, so res.locals.grant is the
   signed-in person's FTE & ICS roles, and view-only people can't write.
   Who sees what: HR (initiator) and the CEO see every department; a reviewer
   sees only their own departments. Anything else returns 404. */

export class FtePayrollError extends Error {
  constructor(
    public status: number,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

const router: IRouter = Router();
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Cycle = typeof fteIcsCycles.$inferSelect;
type Dept = typeof fteIcsDepartments.$inferSelect;
type Version = typeof fteIcsDeptVersions.$inferSelect;

const grantOf = (res: Response): FteGrant => res.locals.grant;
const seesAll = (g: FteGrant) => g.initiator || g.ceo;
const seesDept = (g: FteGrant, department: string) =>
  seesAll(g) || (g.reviewerDepartments as string[]).includes(department);
const canEdit = (g: FteGrant) => g.mode === "edit";

const fullName = (u: { firstName: string; lastName: string; email: string } | undefined) =>
  u ? [u.firstName, u.lastName].filter(Boolean).join(" ") || u.email : "";

async function namesOf(ids: (number | null | undefined)[]) {
  const wanted = [...new Set(ids.filter((x): x is number => !!x))];
  if (!wanted.length) return new Map<number, string>();
  const rows = await db
    .select({ id: usersTable.id, firstName: usersTable.firstName, lastName: usersTable.lastName, email: usersTable.email })
    .from(usersTable)
    .where(inArray(usersTable.id, wanted));
  return new Map(rows.map((u) => [u.id, fullName(u)]));
}

/** The reviewer of each department now, with edit access to act. */
async function reviewerSeats(q: Tx | typeof db) {
  const rows = await q
    .select({ department: fteIcsReviewers.department, userId: fteIcsReviewers.userId, mode: ftePermissions.mode })
    .from(fteIcsReviewers)
    .leftJoin(ftePermissions, eq(ftePermissions.userId, fteIcsReviewers.userId));
  return new Map(rows.filter((r) => r.mode && r.mode !== "none").map((r) => [r.department, r.userId]));
}

/** The one CEO, or why there isn't one. */
async function currentCeo(q: Tx | typeof db): Promise<{ id: number | null; problem: string | null }> {
  const rows = await q
    .select({ userId: ftePermissions.userId, mode: ftePermissions.mode })
    .from(ftePermissions)
    .where(eq(ftePermissions.ceo, true));
  const live = rows.filter((r) => r.mode !== "none");
  if (live.length > 1)
    return { id: null, problem: "More than one CEO is set in Admin → Users. A super admin must keep only one." };
  if (!live.length) return { id: null, problem: "No CEO is set. A super admin sets one in Admin → Users." };
  return { id: live[0].userId, problem: null };
}

async function actorName(userId: number) {
  return (await namesOf([userId])).get(userId) ?? `User ${userId}`;
}

async function event(
  tx: Tx,
  cycleId: number,
  department: string | null,
  actorId: number,
  name: string,
  action: string,
  comment = "",
) {
  await tx.insert(fteIcsEvents).values({ cycleId, department, action, actorId, actorName: name, comment });
}

async function lockCycle(tx: Tx, id: number, grant: FteGrant): Promise<Cycle> {
  const [cycle] = await tx.select().from(fteIcsCycles).where(eq(fteIcsCycles.id, id)).for("update");
  if (!cycle || !(seesAll(grant) || grant.reviewerDepartments.length))
    throw new FtePayrollError(404, "Payroll cycle not found.");
  return cycle;
}

async function lockDept(tx: Tx, cycle: Cycle, department: string, grant: FteGrant, lockVersion: number): Promise<Dept> {
  if (!isFteDepartment(department) || !seesDept(grant, department))
    throw new FtePayrollError(404, "Department not found.");
  const [dept] = await tx
    .select()
    .from(fteIcsDepartments)
    .where(and(eq(fteIcsDepartments.cycleId, cycle.id), eq(fteIcsDepartments.department, department)))
    .for("update");
  if (!dept) throw new FtePayrollError(404, "Department not found.");
  if (dept.lockVersion !== lockVersion)
    throw new FtePayrollError(409, "Someone else changed this department. Reload and try again.");
  return dept;
}

async function latestVersion(q: Tx | typeof db, dept: Dept): Promise<Version | null> {
  if (!dept.version) return null;
  const [v] = await q
    .select()
    .from(fteIcsDeptVersions)
    .where(and(eq(fteIcsDeptVersions.departmentId, dept.id), eq(fteIcsDeptVersions.version, dept.version)));
  return v ?? null;
}

const mailCycle = (c: Cycle): MailCycle => ({ id: c.id, reference: c.reference, company: c.company, period: c.period });

const bump = { lockVersion: sql`${fteIcsDepartments.lockVersion} + 1`, updatedAt: sql`now()` };
const touchCycle = (tx: Tx, id: number, extra: Partial<Cycle> = {}) =>
  tx
    .update(fteIcsCycles)
    .set({ ...extra, lockVersion: sql`${fteIcsCycles.lockVersion} + 1`, updatedAt: sql`now()` })
    .where(eq(fteIcsCycles.id, id));

/* ─── Reading ─── */

/** sentBy: who sent the department's latest version. Only that person may recall it. */
function deptActions(
  grant: FteGrant,
  cycle: Cycle,
  dept: Dept,
  seats: Map<string, number>,
  sentBy: number | null = null,
): string[] {
  if (!canEdit(grant) || cycle.status !== "preparing") return [];
  const out: string[] = [];
  if (grant.initiator) {
    if (dept.status === "draft" || dept.status === "returned") {
      out.push("upload", "save", "send");
      if (dept.draft.import) out.push("remove_file");
    }
    // Until the CEO decides, the HR person who sent it may pull it back, even after the review is signed.
    if ((dept.status === "with_reviewer" || dept.status === "reviewed") && sentBy === grant.userId) out.push("recall");
    if (dept.status === "not_applicable") out.push("reopen");
  }
  if (dept.status === "with_reviewer" && seats.get(dept.department) === grant.userId) out.push("sign", "return");
  return out;
}

async function cycleSummaries(grant: FteGrant) {
  const cycles = await db.select().from(fteIcsCycles).orderBy(desc(fteIcsCycles.period), asc(fteIcsCycles.company));
  if (!cycles.length) return [];
  const depts = await db
    .select({
      cycleId: fteIcsDepartments.cycleId,
      department: fteIcsDepartments.department,
      status: fteIcsDepartments.status,
    })
    .from(fteIcsDepartments)
    .where(inArray(fteIcsDepartments.cycleId, cycles.map((c) => c.id)));
  const seats = await reviewerSeats(db);
  const ceo = await currentCeo(db);
  return cycles.map((c) => {
    const mine = depts.filter((d) => d.cycleId === c.id && seesDept(grant, d.department));
    const todo: string[] = [];
    if (c.status === "preparing") {
      for (const d of mine) {
        if (grant.initiator && (d.status === "draft" || d.status === "returned"))
          todo.push(`${d.status === "returned" ? "Correct" : "Prepare"} ${fteDepartmentName(d.department)}`);
        if (d.status === "with_reviewer" && seats.get(d.department) === grant.userId)
          todo.push(`Review ${fteDepartmentName(d.department)}`);
      }
    }
    if (c.status === "with_ceo" && grant.ceo && ceo.id === grant.userId) todo.push("Approve the company report");
    return {
      id: c.id,
      reference: c.reference,
      company: c.company,
      companyName: FTE_COMPANIES[c.company as FteCompany] ?? c.company,
      period: c.period,
      status: c.status,
      round: c.round,
      updatedAt: c.updatedAt,
      departments: FTE_DEPARTMENT_KEYS.filter((k) => mine.some((d) => d.department === k)).map((k) => ({
        key: k,
        status: mine.find((d) => d.department === k)!.status,
      })),
      todo: canEdit(grant) ? todo : [],
    };
  });
}

router.get("/fte-ics/cycles", async (_req, res) => {
  const grant = grantOf(res);
  if (!seesAll(grant) && !grant.reviewerDepartments.length) return void res.json({ cycles: [] });
  res.json({ cycles: await cycleSummaries(grant) });
});

async function cycleDetail(id: number, grant: FteGrant) {
  const [cycle] = await db.select().from(fteIcsCycles).where(eq(fteIcsCycles.id, id));
  if (!cycle || !(seesAll(grant) || grant.reviewerDepartments.length))
    throw new FtePayrollError(404, "Payroll cycle not found.");
  const all = await db.select().from(fteIcsDepartments).where(eq(fteIcsDepartments.cycleId, id));
  const depts = FTE_DEPARTMENT_KEYS.map((k) => all.find((d) => d.department === k)!).filter(
    (d) => d && seesDept(grant, d.department),
  );
  if (!depts.length) throw new FtePayrollError(404, "Payroll cycle not found.");
  const versions = depts.length
    ? await db
        .select()
        .from(fteIcsDeptVersions)
        .where(inArray(fteIcsDeptVersions.departmentId, depts.map((d) => d.id)))
    : [];
  const seats = await reviewerSeats(db);
  const ceo = await currentCeo(db);
  const rounds = seesAll(grant)
    ? await db
        .select({
          round: fteIcsCeoRounds.round,
          rows: fteIcsCeoRounds.rows,
          totals: fteIcsCeoRounds.totals,
          sentAt: fteIcsCeoRounds.sentAt,
          decision: fteIcsCeoRounds.decision,
          decidedBy: fteIcsCeoRounds.decidedBy,
          decidedAt: fteIcsCeoRounds.decidedAt,
          reason: fteIcsCeoRounds.reason,
          returnedDepartments: fteIcsCeoRounds.returnedDepartments,
        })
        .from(fteIcsCeoRounds)
        .where(eq(fteIcsCeoRounds.cycleId, id))
        .orderBy(asc(fteIcsCeoRounds.round))
    : [];
  const events = (
    await db.select().from(fteIcsEvents).where(eq(fteIcsEvents.cycleId, id)).orderBy(asc(fteIcsEvents.id))
  ).filter((e) => !e.department || seesDept(grant, e.department));
  const names = await namesOf([
    ...versions.flatMap((v) => [v.submittedBy, v.reviewerId]),
    ...seats.values(),
    ceo.id,
    ...rounds.map((r) => r.decidedBy),
  ]);
  const departments = depts.map((d) => {
    const mine = versions.filter((v) => v.departmentId === d.id).sort((a, b) => a.version - b.version);
    const latest = mine.find((v) => v.version === d.version) ?? null;
    const seat = seats.get(d.department) ?? null;
    const actions = deptActions(grant, cycle, d, seats, latest?.submittedBy ?? null);
    const draft: FteDraft | null = grant.initiator ? d.draft : null;
    return {
      key: d.department,
      name: fteDepartmentName(d.department),
      status: d.status as FteDeptStatus,
      lockVersion: d.lockVersion,
      version: d.version,
      reviewer: seat ? { id: seat, name: names.get(seat) ?? "" } : null,
      returnReason: d.returnReason,
      returnedBy: d.returnedBy,
      draft,
      draftTotals: draft?.applicable && draft.import ? fteDepartmentTotals(fteFinalParts(draft)) : null,
      sendProblems: draft ? fteSendProblems(draft) : [],
      sent: latest
        ? {
            version: latest.version,
            parts: latest.parts,
            totals: latest.totals,
            submittedBy: names.get(latest.submittedBy) ?? "",
            submittedById: latest.submittedBy,
            submittedAt: latest.submittedAt,
            reviewer: latest.reviewerId ? (names.get(latest.reviewerId) ?? "") : null,
            reviewedAt: latest.reviewedAt,
            reviewNote: latest.reviewNote,
          }
        : null,
      history: mine.map((v) => ({
        version: v.version,
        submittedBy: names.get(v.submittedBy) ?? "",
        submittedAt: v.submittedAt,
        reviewer: v.reviewerId ? (names.get(v.reviewerId) ?? "") : null,
        reviewedAt: v.reviewedAt,
        fileName: v.parts.applicable ? v.parts.import.fileName : null,
        fileId: v.parts.applicable ? v.parts.import.fileId : null,
      })),
      actions,
      signBlocked:
        actions.includes("sign") && latest?.submittedBy === grant.userId
          ? "You sent this department to review, so you can't also sign its review. Ask a super admin to reassign the reviewer, or have another HR person send it."
          : null,
    };
  });
  // Employee Directory check of every line shown: warnings only.
  const match = matcher(await loadDirectory());
  const staffNotes: Record<string, Record<string, string[]>> = {};
  for (const d of departments) {
    const lines = [
      ...(d.draft?.import?.lines ?? []),
      ...(d.sent?.parts.applicable ? d.sent.parts.import.lines : []),
    ];
    const notes: Record<string, string[]> = {};
    for (const l of lines) {
      if (notes[l.code]) continue;
      const n = lineNotes(l, match(l), cycle.period);
      if (n.length) notes[l.code] = n;
    }
    staffNotes[d.key] = notes;
  }
  const notIncluded = seesAll(grant)
    ? (await monthTracker(cycle.period)).filter((r) => r.state === "not_included").length
    : null;
  const latestRound = rounds[rounds.length - 1] ?? null;
  const ceoActions =
    cycle.status === "with_ceo" && canEdit(grant) && grant.ceo && ceo.id === grant.userId ? ["approve", "reject"] : [];
  const submitters = new Set(
    (latestRound?.rows ?? []).map((r) => r.submittedBy).filter((x): x is number => !!x),
  );
  const canRecallFromCeo =
    cycle.status === "with_ceo" && canEdit(grant) && grant.initiator && submitters.has(grant.userId);
  return {
    cycle: {
      id: cycle.id,
      reference: cycle.reference,
      company: cycle.company,
      companyName: FTE_COMPANIES[cycle.company as FteCompany] ?? cycle.company,
      period: cycle.period,
      status: cycle.status,
      round: cycle.round,
      lockVersion: cycle.lockVersion,
      createdAt: cycle.createdAt,
      approvedAt: cycle.approvedAt,
    },
    you: {
      initiator: grant.initiator,
      ceo: grant.ceo,
      reviewerDepartments: grant.reviewerDepartments,
      canEdit: canEdit(grant),
    },
    departments,
    ceo: { id: ceo.id, name: ceo.id ? (names.get(ceo.id) ?? "") : null, problem: ceo.problem },
    rounds: rounds.map((r) => ({ ...r, decidedBy: r.decidedBy ? (names.get(r.decidedBy) ?? "") : null })),
    ceoActions,
    hrActions: canRecallFromCeo ? ["recall"] : [],
    ceoBlocked:
      ceoActions.length && submitters.has(grant.userId)
        ? "You sent one of these departments to review, so you can't approve this report."
        : null,
    events,
    staffNotes,
    notIncluded,
  };
}

const idParam = (v: unknown) => {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n <= 0) throw new FtePayrollError(404, "Not found.");
  return n;
};

router.get("/fte-ics/cycles/:id", async (req, res) => {
  res.json(await cycleDetail(idParam(req.params.id), grantOf(res)));
});

/* ─── HR opens a cycle ─── */

const openBody = z.object({
  company: z.enum(FTE_COMPANY_KEYS as [FteCompany, ...FteCompany[]]),
  period: z.string(),
});

router.post("/fte-ics/cycles", async (req, res) => {
  const grant = grantOf(res);
  if (!grant.initiator) throw new FtePayrollError(403, "Only HR (Payroll Initiator) can open a payroll cycle.");
  const body = openBody.parse(req.body);
  const problem = ftePeriodProblem(body.period);
  if (problem) throw new FtePayrollError(400, problem);
  const name = await actorName(grant.userId);
  const id = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: fteIcsCycles.id })
      .from(fteIcsCycles)
      .where(and(eq(fteIcsCycles.company, body.company), eq(fteIcsCycles.period, body.period)));
    if (existing)
      throw new FtePayrollError(409, "This company and month already has a payroll cycle.", { id: existing.id });
    const [cycle] = await tx
      .insert(fteIcsCycles)
      .values({
        reference: fteReference(body.company, body.period),
        company: body.company,
        period: body.period,
        createdBy: grant.userId,
      })
      .returning();
    await tx
      .insert(fteIcsDepartments)
      .values(FTE_DEPARTMENT_KEYS.map((department) => ({ cycleId: cycle.id, department, draft: emptyFteDraft() })));
    await event(tx, cycle.id, null, grant.userId, name, "opened");
    return cycle.id;
  });
  res.status(201).json({ id });
});

/* ─── HR uploads a department's Excel ─── */

const cell = z.union([z.string().max(1000), z.number(), z.boolean(), z.null()]);
const uploadBody = z.object({
  lockVersion: z.number().int().positive(),
  fileName: z.string().trim().min(1).max(200),
  fileBase64: z.string().min(1).max(Math.ceil((MAX_FTE_FILE_BYTES * 4) / 3) + 8),
  cells: z.array(z.array(cell).max(400)).max(20000),
});

function decodeExcel(body: z.infer<typeof uploadBody>) {
  const content = Buffer.from(body.fileBase64, "base64");
  if (!content.length || content.length > MAX_FTE_FILE_BYTES)
    throw new FtePayrollError(400, "Choose a non-empty Excel file up to 10 MB.");
  const zip = content.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  const ole = content.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0]));
  if ((!zip && !ole) || !/\.(xlsx|xls)$/i.test(body.fileName))
    throw new FtePayrollError(400, "Upload the Infotech payroll summary as an Excel file (.xlsx or .xls).");
  return content;
}

router.post(
  "/fte-ics/cycles/:id/departments/:dept/upload",
  json({ limit: "40mb" }),
  async (req, res) => {
    const grant = grantOf(res);
    if (!grant.initiator) throw new FtePayrollError(403, "Only HR (Payroll Initiator) can upload payroll.");
    const body = uploadBody.parse(req.body);
    const content = decodeExcel(body);
    const name = await actorName(grant.userId);
    const result = await db.transaction(async (tx) => {
      const cycle = await lockCycle(tx, idParam(req.params.id), grant);
      const dept = await lockDept(tx, cycle, String(req.params.dept), grant, body.lockVersion);
      if (!deptActions(grant, cycle, dept, new Map()).includes("upload"))
        throw new FtePayrollError(409, "This department can't take a new file now.");
      let sealed;
      try {
        sealed = seal(content);
      } catch (e) {
        if (e instanceof FteKeyMissing) throw new FtePayrollError(503, e.message);
        throw e;
      }
      const fileName = body.fileName.replace(/[\\/]/g, "_");
      const [file] = await tx
        .insert(fteIcsFiles)
        .values({
          cycleId: cycle.id,
          department: dept.department,
          fileName,
          size: content.length,
          sha256: createHash("sha256").update(content).digest("hex"),
          ...sealed,
          uploadedBy: grant.userId,
        })
        .returning({ id: fteIcsFiles.id });
      const imp = parseFteExcel(body.cells, { fileId: file.id, fileName });
      imp.problems.unshift(...fteCycleProblems(imp, cycle.company as FteCompany, cycle.period));
      const draft: FteDraft = { applicable: true, reason: "", import: imp, warningsAccepted: false };
      await tx.update(fteIcsDepartments).set({ draft, ...bump }).where(eq(fteIcsDepartments.id, dept.id));
      await event(
        tx,
        cycle.id,
        dept.department,
        grant.userId,
        name,
        "uploaded",
        `${fileName} · ${imp.lines.length} employees · ${imp.problems.filter((p) => p.level === "error").length} errors, ${imp.problems.filter((p) => p.level === "warning").length} warnings`,
      );
      return { problems: imp.problems, lines: imp.lines.length };
    });
    res.json(result);
  },
);

/* ─── HR saves the rest of the draft ─── */

const saveBody = z.object({
  lockVersion: z.number().int().positive(),
  applicable: z.boolean(),
  reason: z.string().max(500),
  warningsAccepted: z.boolean(),
  /** Take the uploaded file and its lines off the draft (the file itself stays in the record). */
  removeFile: z.boolean().default(false),
  /** Free text printed on the reports; left out keeps what the draft has. */
  remark: z.string().max(FTE_REMARK_MAX + 500).optional(),
});

router.put("/fte-ics/cycles/:id/departments/:dept", async (req, res) => {
  const grant = grantOf(res);
  if (!grant.initiator) throw new FtePayrollError(403, "Only HR (Payroll Initiator) can prepare payroll.");
  const body = saveBody.parse(req.body);
  await db.transaction(async (tx) => {
    const cycle = await lockCycle(tx, idParam(req.params.id), grant);
    const dept = await lockDept(tx, cycle, String(req.params.dept), grant, body.lockVersion);
    const allowed = deptActions(grant, cycle, dept, new Map());
    if (!allowed.includes("save") || (body.removeFile && !allowed.includes("remove_file")))
      throw new FtePayrollError(409, "This department can't be changed now.");
    const draft: FteDraft = {
      ...dept.draft,
      applicable: body.applicable,
      reason: body.reason,
      warningsAccepted: body.removeFile ? false : body.warningsAccepted,
      ...(body.removeFile ? { import: null } : {}),
      ...(body.remark !== undefined ? { remark: fteCleanRemark(body.remark) } : {}),
    };
    await tx.update(fteIcsDepartments).set({ draft, ...bump }).where(eq(fteIcsDepartments.id, dept.id));
    if (body.removeFile && dept.draft.import)
      await event(
        tx,
        cycle.id,
        dept.department,
        grant.userId,
        await actorName(grant.userId),
        "file_removed",
        `${dept.draft.import.fileName} · ${dept.draft.import.lines.length} employees taken off the draft`,
      );
  });
  res.json({ ok: true });
});

/* ─── Department actions: send, recall, reopen (HR); sign, return (reviewer) ─── */

const deptActionBody = z.object({
  action: z.enum(["send", "recall", "reopen", "sign", "return"]),
  lockVersion: z.number().int().positive(),
  comment: z.string().max(2000).default(""),
  /** send: the remark as HR left it on screen, saved with the draft before sending. */
  remark: z.string().max(FTE_REMARK_MAX + 500).optional(),
});

/** Every department reviewed or not applicable: the company report goes to the CEO. */
async function maybeSendToCeo(tx: Tx, cycle: Cycle, actorId: number, name: string) {
  if (cycle.status !== "preparing") return null;
  const depts = await tx.select().from(fteIcsDepartments).where(eq(fteIcsDepartments.cycleId, cycle.id));
  if (!fteReadyForCeo(depts.map((d) => d.status as FteDeptStatus))) return null;
  const versions = await tx
    .select()
    .from(fteIcsDeptVersions)
    .where(inArray(fteIcsDeptVersions.departmentId, depts.map((d) => d.id)));
  const names = await namesOf(versions.map((v) => v.reviewerId));
  const rows: FteRoundRow[] = FTE_DEPARTMENT_KEYS.map((k) => {
    const d = depts.find((x) => x.department === k)!;
    const v = versions.find((x) => x.departmentId === d.id && x.version === d.version)!;
    return {
      department: k,
      status: d.status as FteDeptStatus,
      version: v.version,
      parts: v.parts,
      totals: v.totals,
      reviewerId: v.reviewerId,
      reviewerName: v.reviewerId ? (names.get(v.reviewerId) ?? null) : null,
      reviewedAt: v.reviewedAt ? v.reviewedAt.toISOString() : null,
      submittedBy: v.submittedBy,
    };
  });
  const totals = fteCompanyTotals(rows.map((r) => r.parts));
  const round = cycle.round + 1;
  await tx.insert(fteIcsCeoRounds).values({ cycleId: cycle.id, round, rows, totals });
  await touchCycle(tx, cycle.id, { status: "with_ceo", round });
  await event(tx, cycle.id, null, actorId, name, "sent_to_ceo", `Company report ${round}: every department is reviewed.`);
  return { round, totals };
}

router.post("/fte-ics/cycles/:id/departments/:dept/actions", async (req, res) => {
  const grant = grantOf(res);
  const body = deptActionBody.parse(req.body);
  const name = await actorName(grant.userId);
  const comment = body.comment.trim();
  const after: (() => Promise<unknown>)[] = [];
  const appUrl = appUrlFrom(req);
  await db.transaction(async (tx) => {
    const cycle = await lockCycle(tx, idParam(req.params.id), grant);
    const dept = await lockDept(tx, cycle, String(req.params.dept), grant, body.lockVersion);
    const seats = await reviewerSeats(tx);
    const sentVersion = await latestVersion(tx, dept);
    if (!deptActions(grant, cycle, dept, seats, sentVersion?.submittedBy ?? null).includes(body.action))
      throw new FtePayrollError(409, "That step isn't available for this department now. Reload to see where it is.");
    const k = dept.department as FteDepartment;
    switch (body.action) {
      case "send": {
        const draft: FteDraft =
          body.remark !== undefined ? { ...dept.draft, remark: fteCleanRemark(body.remark) } : dept.draft;
        const problems = fteSendProblems(draft);
        if (problems.length) throw new FtePayrollError(400, problems.join(" "));
        const parts: FteParts = fteFinalParts(draft);
        const totals = fteDepartmentTotals(parts);
        const version = dept.version + 1;
        if (fteNothingToReviewDraft(draft)) {
          await tx.insert(fteIcsDeptVersions).values({
            departmentId: dept.id,
            version,
            parts,
            totals,
            submittedBy: grant.userId,
          });
          await tx
            .update(fteIcsDepartments)
            .set({ status: "not_applicable", version, draft, returnReason: null, returnedBy: null, ...bump })
            .where(eq(fteIcsDepartments.id, dept.id));
          await event(tx, cycle.id, k, grant.userId, name, "not_applicable", draft.reason.trim());
          const sent = await maybeSendToCeo(tx, cycle, grant.userId, name);
          if (sent) after.push(() => notifyCeo(cycle, appUrl, sent.totals));
          break;
        }
        const reviewerId = seats.get(k);
        if (!reviewerId)
          throw new FtePayrollError(
            409,
            `No reviewer is set for ${fteDepartmentName(k)}. Ask a super admin to assign one in Admin → Users.`,
          );
        if (reviewerId === grant.userId)
          throw new FtePayrollError(
            409,
            `You are the reviewer for ${fteDepartmentName(k)}, so another HR person must send it.`,
          );
        await tx.insert(fteIcsDeptVersions).values({
          departmentId: dept.id,
          version,
          parts,
          totals,
          submittedBy: grant.userId,
        });
        await tx
          .update(fteIcsDepartments)
          .set({ status: "with_reviewer", version, draft, returnReason: null, returnedBy: null, ...bump })
          .where(eq(fteIcsDepartments.id, dept.id));
        await event(tx, cycle.id, k, grant.userId, name, "sent", `Version ${version} to ${await actorName(reviewerId)}`);
        after.push(() => mailReviewRequest(mailCycle(cycle), appUrl, reviewerId, k, totals, name));
        break;
      }
      case "recall": {
        // Back to a draft with the same lines, for HR to correct. A signed review of
        // this version no longer counts: the next send is a new version to sign.
        if (comment.length < MIN_REASON) throw new FtePayrollError(400, "Give a reason for recalling it.");
        const wasSigned = dept.status === "reviewed";
        const reviewerId = (wasSigned ? sentVersion?.reviewerId : null) ?? seats.get(k) ?? null;
        await tx
          .update(fteIcsDepartments)
          .set({ status: "draft", returnReason: null, returnedBy: null, ...bump })
          .where(eq(fteIcsDepartments.id, dept.id));
        await event(
          tx,
          cycle.id,
          k,
          grant.userId,
          name,
          "recalled",
          wasSigned ? `Signed review voided. ${comment}` : comment,
        );
        if (reviewerId && reviewerId !== grant.userId)
          after.push(() => mailRecalledFromReviewer(mailCycle(cycle), appUrl, reviewerId, k, name, comment, wasSigned));
        break;
      }
      case "reopen": {
        await tx.update(fteIcsDepartments).set({ status: "draft", ...bump }).where(eq(fteIcsDepartments.id, dept.id));
        await event(tx, cycle.id, k, grant.userId, name, "reopened", comment);
        break;
      }
      case "sign": {
        const v = await latestVersion(tx, dept);
        if (!v) throw new FtePayrollError(409, "Nothing was sent for review.");
        if (v.submittedBy === grant.userId)
          throw new FtePayrollError(409, "You sent this department to review, so you can't also sign its review.");
        await tx
          .update(fteIcsDeptVersions)
          .set({ reviewerId: grant.userId, reviewedAt: new Date(), reviewNote: comment || null })
          .where(and(eq(fteIcsDeptVersions.departmentId, dept.id), eq(fteIcsDeptVersions.version, v.version)));
        await tx.update(fteIcsDepartments).set({ status: "reviewed", ...bump }).where(eq(fteIcsDepartments.id, dept.id));
        await event(tx, cycle.id, k, grant.userId, name, "reviewed", comment);
        const sent = await maybeSendToCeo(tx, cycle, grant.userId, name);
        if (sent) after.push(() => notifyCeo(cycle, appUrl, sent.totals));
        break;
      }
      case "return": {
        if (comment.length < MIN_REASON) throw new FtePayrollError(400, "Give HR a reason for returning it.");
        const v = await latestVersion(tx, dept);
        await tx
          .update(fteIcsDepartments)
          .set({ status: "returned", returnReason: comment, returnedBy: "reviewer", ...bump })
          .where(eq(fteIcsDepartments.id, dept.id));
        await event(tx, cycle.id, k, grant.userId, name, "returned", comment);
        if (v) after.push(() => mailReturnedByReviewer(mailCycle(cycle), appUrl, v.submittedBy, k, name, comment));
        break;
      }
    }
  });
  for (const f of after) await f().catch((e) => console.error("FTE & ICS email failed", e));
  res.json({ ok: true });
});

async function notifyCeo(cycle: Cycle, appUrl: string, totals: ReturnType<typeof fteCompanyTotals>) {
  const ceo = await currentCeo(db);
  if (ceo.id) await mailCeoRequest(mailCycle(cycle), appUrl, ceo.id, totals);
}

/* ─── CEO: approve and sign, or reject naming the departments ─── */

const ceoBody = z.object({
  action: z.enum(["approve", "reject"]),
  lockVersion: z.number().int().positive(),
  comment: z.string().max(2000).default(""),
  departments: z.array(z.string()).max(FTE_DEPARTMENT_KEYS.length).default([]),
});

async function signatures(ids: (number | null | undefined)[]) {
  const wanted = [...new Set(ids.filter((x): x is number => !!x))];
  if (!wanted.length) return new Map<number, string>();
  const rows = await db.select().from(userSignaturesTable).where(inArray(userSignaturesTable.userId, wanted));
  return new Map(rows.map((s) => [s.userId, s.image]));
}

/** Each person's position (job title) from their HRMS account, shown under their name. */
async function positionsOf(ids: (number | null | undefined)[]) {
  const wanted = [...new Set(ids.filter((x): x is number => !!x))];
  if (!wanted.length) return new Map<number, string>();
  const rows = await db
    .select({ id: usersTable.id, position: usersTable.position })
    .from(usersTable)
    .where(inArray(usersTable.id, wanted));
  return new Map(rows.filter((u) => u.position?.trim()).map((u) => [u.id, u.position!.trim()]));
}

async function companyPdf(
  cycle: Cycle,
  round: { round: number; rows: FteRoundRow[]; totals: ReturnType<typeof fteCompanyTotals> },
  ceo: { id: number | null; at: Date | null },
) {
  const sigs = await signatures([...round.rows.map((r) => r.reviewerId), ceo.id]);
  const ceoName = ceo.id ? await actorName(ceo.id) : null;
  const positions = await positionsOf([...round.rows.map((r) => r.reviewerId), ceo.id]);
  const reviewers: FteSigner[] = round.rows
    .filter((r) => r.status === "reviewed")
    .map((r) => ({
      heading: "REVIEWED BY",
      title: fteDepartmentName(r.department),
      name: r.reviewerName,
      position: r.reviewerId ? (positions.get(r.reviewerId) ?? null) : null,
      at: r.reviewedAt ? new Date(r.reviewedAt) : null,
      signature: r.reviewerId ? (sigs.get(r.reviewerId) ?? null) : null,
      chop: fteCompanyChop(cycle.company),
    }));
  return fteIcsPdf({
    kind: "company",
    reference: cycle.reference,
    company: cycle.company as FteCompany,
    period: cycle.period,
    number: round.round,
    approved: !!ceo.at,
    rows: round.rows,
    totals: round.totals,
    signers: [
      ...reviewers,
      {
        heading: "APPROVED BY",
        title: "Chief Executive Officer",
        name: ceoName,
        position: ceo.id ? (positions.get(ceo.id) ?? null) : null,
        at: ceo.at,
        signature: ceo.at && ceo.id ? (sigs.get(ceo.id) ?? null) : null,
      },
    ],
    generatedAt: new Date(),
  });
}

router.post("/fte-ics/cycles/:id/actions", async (req, res) => {
  const grant = grantOf(res);
  const body = ceoBody.parse(req.body);
  const comment = body.comment.trim();
  const name = await actorName(grant.userId);
  const appUrl = appUrlFrom(req);
  const after: (() => Promise<unknown>)[] = [];
  await db.transaction(async (tx) => {
    const cycle = await lockCycle(tx, idParam(req.params.id), grant);
    if (cycle.lockVersion !== body.lockVersion)
      throw new FtePayrollError(409, "This payroll changed. Reload and try again.");
    const ceo = await currentCeo(tx);
    if (cycle.status !== "with_ceo" || !grant.ceo || ceo.id !== grant.userId || !canEdit(grant))
      throw new FtePayrollError(409, "Only the CEO can decide this report, and only while it is with the CEO.");
    const [round] = await tx
      .select()
      .from(fteIcsCeoRounds)
      .where(and(eq(fteIcsCeoRounds.cycleId, cycle.id), eq(fteIcsCeoRounds.round, cycle.round)))
      .for("update");
    if (!round || round.decision) throw new FtePayrollError(409, "This report was already decided.");
    if (round.rows.some((r) => r.submittedBy === grant.userId))
      throw new FtePayrollError(409, "You sent one of these departments to review, so you can't approve this report.");
    const hrIds = [...new Set(round.rows.filter((r) => r.status === "reviewed").map((r) => r.submittedBy!))];
    if (body.action === "reject") {
      if (comment.length < MIN_REASON) throw new FtePayrollError(400, "Give a reason for rejecting the report.");
      const reviewed = round.rows.filter((r) => r.status === "reviewed").map((r) => r.department as string);
      const chosen = [...new Set(body.departments)];
      if (!chosen.length || chosen.some((d) => !reviewed.includes(d)))
        throw new FtePayrollError(400, "Choose at least one reviewed department to send back to HR.");
      await tx
        .update(fteIcsCeoRounds)
        .set({ decision: "rejected", decidedBy: grant.userId, decidedAt: new Date(), reason: comment, returnedDepartments: chosen })
        .where(and(eq(fteIcsCeoRounds.cycleId, cycle.id), eq(fteIcsCeoRounds.round, round.round)));
      await tx
        .update(fteIcsDepartments)
        .set({ status: "returned", returnReason: comment, returnedBy: "ceo", ...bump })
        .where(and(eq(fteIcsDepartments.cycleId, cycle.id), inArray(fteIcsDepartments.department, chosen)));
      await touchCycle(tx, cycle.id, { status: "preparing" });
      await event(tx, cycle.id, null, grant.userId, name, "ceo_rejected", `${chosen.map(fteDepartmentName).join(", ")}: ${comment}`);
      const toHr = [
        ...new Set(round.rows.filter((r) => chosen.includes(r.department)).map((r) => r.submittedBy!)),
      ];
      for (const hr of toHr)
        after.push(() => mailRejectedByCeo(mailCycle(cycle), appUrl, hr, chosen, name, comment));
      return;
    }
    const approvedAt = new Date();
    const pdf = await companyPdf(cycle, { round: round.round, rows: round.rows, totals: round.totals }, { id: grant.userId, at: approvedAt });
    let sealed;
    try {
      sealed = seal(pdf);
    } catch (e) {
      if (e instanceof FteKeyMissing) throw new FtePayrollError(503, e.message);
      throw e;
    }
    await tx
      .update(fteIcsCeoRounds)
      .set({
        decision: "approved",
        decidedBy: grant.userId,
        decidedAt: approvedAt,
        reason: comment || null,
        pdfKeyId: sealed.keyId,
        pdfIv: sealed.iv,
        pdfTag: sealed.tag,
        pdf: sealed.content,
      })
      .where(and(eq(fteIcsCeoRounds.cycleId, cycle.id), eq(fteIcsCeoRounds.round, round.round)));
    const match = matcher(await loadDirectory());
    const lines = round.rows.flatMap((r) =>
      r.parts.applicable
        ? r.parts.import.lines.map((l) => ({
            employeeId: match(l).person?.id ?? null,
            cycleId: cycle.id,
            round: round.round,
            reference: cycle.reference,
            company: cycle.company,
            period: cycle.period,
            department: r.department,
            code: l.code,
            name: l.name,
            figures: l.figures,
            additionItems: l.additionItems,
            deductionItems: l.deductionItems,
            nettSen: l.figures.nett,
            totalCostSen: l.figures.totalCost,
            approvedAt,
          }))
        : [],
    );
    for (let i = 0; i < lines.length; i += 500) await tx.insert(fteIcsApprovedLines).values(lines.slice(i, i + 500));
    await touchCycle(tx, cycle.id, { status: "approved", approvedAt });
    await event(tx, cycle.id, null, grant.userId, name, "approved", comment);
    for (const hr of hrIds) after.push(() => mailApproved(mailCycle(cycle), appUrl, hr, name, round.totals));
  });
  for (const f of after) await f().catch((e) => console.error("FTE & ICS email failed", e));
  res.json({ ok: true });
});

/* ─── Files and reports ─── */

function sendFile(res: Response, content: Buffer, fileName: string, type: string, inline: boolean) {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "'");
  res.set("Content-Type", type);
  res.set(
    "Content-Disposition",
    `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
  );
  res.set("X-Content-Type-Options", "nosniff");
  res.send(content);
}

const audit = (actorId: number, event: string, resourceId: string) =>
  db.insert(fteAudit).values({ actorId, event, resourceId });

/** The company report: the CEO's copy while with the CEO, the signed one once approved. */
/* ─── HR recalls the company report from the CEO, before a decision ───
   Only someone who sent one of its departments may. Every department goes back
   to a draft with its lines kept, so each is sent and reviewed again; the round
   is closed as recalled and stays in the history. */

const recallBody = z.object({
  lockVersion: z.number().int().positive(),
  comment: z.string().max(2000).default(""),
});

router.post("/fte-ics/cycles/:id/recall", async (req, res) => {
  const grant = grantOf(res);
  const body = recallBody.parse(req.body);
  const comment = body.comment.trim();
  const name = await actorName(grant.userId);
  const appUrl = appUrlFrom(req);
  const after: (() => Promise<unknown>)[] = [];
  await db.transaction(async (tx) => {
    const cycle = await lockCycle(tx, idParam(req.params.id), grant);
    if (cycle.lockVersion !== body.lockVersion)
      throw new FtePayrollError(409, "This payroll changed. Reload and try again.");
    if (cycle.status !== "with_ceo" || !grant.initiator || !canEdit(grant))
      throw new FtePayrollError(409, "HR can recall the report only while it is with the CEO, before a decision.");
    const [round] = await tx
      .select()
      .from(fteIcsCeoRounds)
      .where(and(eq(fteIcsCeoRounds.cycleId, cycle.id), eq(fteIcsCeoRounds.round, cycle.round)))
      .for("update");
    if (!round || round.decision) throw new FtePayrollError(409, "The CEO already decided this report.");
    if (!round.rows.some((r) => r.submittedBy === grant.userId))
      throw new FtePayrollError(409, "Only the HR person who sent this payroll can recall it.");
    if (comment.length < MIN_REASON) throw new FtePayrollError(400, "Give a reason for recalling it.");
    await tx
      .update(fteIcsCeoRounds)
      .set({ decision: "recalled", decidedBy: grant.userId, decidedAt: new Date(), reason: comment })
      .where(and(eq(fteIcsCeoRounds.cycleId, cycle.id), eq(fteIcsCeoRounds.round, round.round)));
    await tx
      .update(fteIcsDepartments)
      .set({ status: "draft", returnReason: null, returnedBy: null, ...bump })
      .where(eq(fteIcsDepartments.cycleId, cycle.id));
    await touchCycle(tx, cycle.id, { status: "preparing" });
    await event(tx, cycle.id, null, grant.userId, name, "recalled_from_ceo", `Company report ${round.round}: ${comment}`);
    const ceo = await currentCeo(tx);
    if (ceo.id && ceo.id !== grant.userId)
      after.push(() => mailRecalledFromCeo(mailCycle(cycle), appUrl, ceo.id!, name, comment));
    for (const r of round.rows)
      if (r.status === "reviewed" && r.reviewerId && r.reviewerId !== grant.userId)
        after.push(() => mailRecalledFromReviewer(mailCycle(cycle), appUrl, r.reviewerId!, r.department, name, comment, true));
  });
  for (const f of after) await f().catch((e) => console.error("FTE & ICS email failed", e));
  res.json({ ok: true });
});

router.get("/fte-ics/cycles/:id/report", async (req, res) => {
  const grant = grantOf(res);
  const id = idParam(req.params.id);
  const [cycle] = await db.select().from(fteIcsCycles).where(eq(fteIcsCycles.id, id));
  if (!cycle || !seesAll(grant) || !cycle.round) throw new FtePayrollError(404, "Report not found.");
  const wanted = req.query.round ? idParam(req.query.round) : cycle.round;
  const [round] = await db
    .select()
    .from(fteIcsCeoRounds)
    .where(and(eq(fteIcsCeoRounds.cycleId, id), eq(fteIcsCeoRounds.round, wanted)));
  if (!round) throw new FtePayrollError(404, "Report not found.");
  let pdf: Buffer;
  if (round.decision === "approved" && round.pdf && round.pdfIv && round.pdfTag && round.pdfKeyId) {
    try {
      pdf = open({ keyId: round.pdfKeyId, iv: round.pdfIv, tag: round.pdfTag, content: round.pdf });
    } catch {
      throw new FtePayrollError(503, "The signed report can't be opened: the file key does not match.");
    }
  } else pdf = await companyPdf(cycle, round, { id: round.decidedBy ?? (await currentCeo(db)).id, at: null });
  await audit(grant.userId, "report.view", `${cycle.reference}#${round.round}`);
  sendFile(res, pdf, `${cycle.reference}-report-${round.round}.pdf`, "application/pdf", req.query.download !== "1");
});

/** One department's report, as the reviewer sees it. */
/* The images for the sign-off boxes on the department page: the preparer's
   and reviewer's saved signatures and the company chop. Names and times come
   with the cycle; this is fetched separately because signatures are large. */
router.get("/fte-ics/cycles/:id/departments/:dept/signoff", async (req, res) => {
  const grant = grantOf(res);
  const id = idParam(req.params.id);
  const k = String(req.params.dept);
  if (!isFteDepartment(k) || !seesDept(grant, k)) throw new FtePayrollError(404, "Department not found.");
  const [cycle] = await db.select().from(fteIcsCycles).where(eq(fteIcsCycles.id, id));
  const [dept] = cycle
    ? await db
        .select()
        .from(fteIcsDepartments)
        .where(and(eq(fteIcsDepartments.cycleId, id), eq(fteIcsDepartments.department, k)))
    : [];
  const v = dept ? await latestVersion(db, dept) : null;
  if (!cycle || !dept || !v) throw new FtePayrollError(404, "Department not found.");
  const sigs = await signatures([v.submittedBy, v.reviewerId]);
  const reviewerId = v.reviewerId ?? (await reviewerSeats(db)).get(k) ?? null;
  const positions = await positionsOf([v.submittedBy, reviewerId]);
  res.setHeader("Cache-Control", "private, no-store");
  res.json({
    version: v.version,
    chop: fteCompanyChop(cycle.company),
    preparedPosition: positions.get(v.submittedBy) ?? null,
    reviewedPosition: reviewerId ? (positions.get(reviewerId) ?? null) : null,
    preparedSignature: sigs.get(v.submittedBy) ?? null,
    reviewedSignature: v.reviewerId && v.reviewedAt ? (sigs.get(v.reviewerId) ?? null) : null,
  });
});

router.get("/fte-ics/cycles/:id/departments/:dept/report", async (req, res) => {
  const grant = grantOf(res);
  const id = idParam(req.params.id);
  const k = String(req.params.dept);
  if (!isFteDepartment(k) || !seesDept(grant, k)) throw new FtePayrollError(404, "Report not found.");
  const [cycle] = await db.select().from(fteIcsCycles).where(eq(fteIcsCycles.id, id));
  const [dept] = cycle
    ? await db
        .select()
        .from(fteIcsDepartments)
        .where(and(eq(fteIcsDepartments.cycleId, id), eq(fteIcsDepartments.department, k)))
    : [];
  const v = dept ? await latestVersion(db, dept) : null;
  if (!cycle || !dept || !v) throw new FtePayrollError(404, "Report not found.");
  const names = await namesOf([v.reviewerId]);
  const seat = (await reviewerSeats(db)).get(k) ?? null;
  const reviewerId = v.reviewerId ?? seat;
  // The preparer's saved signature goes on Prepared by, like the reviewer's on Reviewed by.
  const sigs = await signatures([v.reviewerId, v.submittedBy]);
  const reviewerName = reviewerId ? ((await namesOf([reviewerId])).get(reviewerId) ?? null) : null;
  const positions = await positionsOf([v.submittedBy, reviewerId]);
  const pdf = fteIcsPdf({
    kind: "department",
    reference: cycle.reference,
    company: cycle.company as FteCompany,
    period: cycle.period,
    number: v.version,
    approved: !!v.reviewedAt,
    rows: [
      {
        department: k,
        status: dept.status as FteDeptStatus,
        version: v.version,
        parts: v.parts,
        totals: v.totals,
        reviewerId,
        reviewerName: v.reviewerId ? (names.get(v.reviewerId) ?? null) : reviewerName,
        reviewedAt: v.reviewedAt ? v.reviewedAt.toISOString() : null,
        submittedBy: v.submittedBy,
      },
    ],
    totals: v.totals,
    signers: [
      {
        heading: "PREPARED BY",
        title: "HR · Payroll Initiator",
        name: await actorName(v.submittedBy),
        position: positions.get(v.submittedBy) ?? null,
        at: v.submittedAt,
        signature: sigs.get(v.submittedBy) ?? null,
        chop: fteCompanyChop(cycle.company),
      },
      {
        heading: "REVIEWED BY",
        title: fteDepartmentName(k),
        name: reviewerName,
        position: reviewerId ? (positions.get(reviewerId) ?? null) : null,
        at: v.reviewedAt,
        signature: v.reviewerId ? (sigs.get(v.reviewerId) ?? null) : null,
        chop: fteCompanyChop(cycle.company),
      },
    ],
    generatedAt: new Date(),
  });
  await audit(grant.userId, "department_report.view", `${cycle.reference}/${k}#${v.version}`);
  sendFile(res, pdf, `${cycle.reference}-${k}-v${v.version}.pdf`, "application/pdf", req.query.download !== "1");
});

/** The original Infotech Excel. */
router.get("/fte-ics/files/:fileId", async (req, res) => {
  const grant = grantOf(res);
  const [file] = await db.select().from(fteIcsFiles).where(eq(fteIcsFiles.id, idParam(req.params.fileId)));
  if (!file || !seesDept(grant, file.department)) throw new FtePayrollError(404, "File not found.");
  let content: Buffer;
  try {
    content = open({ keyId: file.keyId, iv: file.iv, tag: file.tag, content: file.content });
  } catch {
    throw new FtePayrollError(503, "This file can't be opened: the file key does not match.");
  }
  await audit(grant.userId, "file.download", String(file.id));
  sendFile(
    res,
    content,
    file.fileName,
    /\.xls$/i.test(file.fileName) ? "application/vnd.ms-excel" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    false,
  );
});

/* ─── Approved payroll table ─── */

const approvedQuery = z.object({
  company: z.enum(FTE_COMPANY_KEYS as [FteCompany, ...FteCompany[]]).optional(),
  from: z.string().regex(/^\d{4}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}$/).optional(),
  department: z.string().optional(),
  q: z.string().trim().max(100).optional(),
});

router.get("/fte-ics/approved", async (req: Request, res) => {
  const grant = grantOf(res);
  const query = approvedQuery.parse(req.query);
  const allowed = seesAll(grant) ? FTE_DEPARTMENT_KEYS : grant.reviewerDepartments;
  if (!allowed.length) return void res.json({ lines: [], truncated: false, periods: [] });
  const where: SQL[] = [inArray(fteIcsApprovedLines.department, allowed)];
  if (query.company) where.push(eq(fteIcsApprovedLines.company, query.company));
  if (query.from) where.push(sql`${fteIcsApprovedLines.period} >= ${query.from}`);
  if (query.to) where.push(sql`${fteIcsApprovedLines.period} <= ${query.to}`);
  if (query.department) {
    if (!isFteDepartment(query.department)) throw new FtePayrollError(400, "Unknown department.");
    where.push(eq(fteIcsApprovedLines.department, query.department));
  }
  if (query.q) {
    const like = `%${query.q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
    where.push(or(ilike(fteIcsApprovedLines.code, like), ilike(fteIcsApprovedLines.name, like))!);
  }
  const limit = 5000;
  const lines = await db
    .select({
      id: fteIcsApprovedLines.id,
      cycleId: fteIcsApprovedLines.cycleId,
      reference: fteIcsApprovedLines.reference,
      company: fteIcsApprovedLines.company,
      period: fteIcsApprovedLines.period,
      department: fteIcsApprovedLines.department,
      code: fteIcsApprovedLines.code,
      name: fteIcsApprovedLines.name,
      figures: fteIcsApprovedLines.figures,
      additionItems: fteIcsApprovedLines.additionItems,
      deductionItems: fteIcsApprovedLines.deductionItems,
      approvedAt: fteIcsApprovedLines.approvedAt,
    })
    .from(fteIcsApprovedLines)
    .where(and(...where))
    .orderBy(
      desc(fteIcsApprovedLines.period),
      asc(fteIcsApprovedLines.company),
      asc(fteIcsApprovedLines.department),
      asc(fteIcsApprovedLines.id),
    )
    .limit(limit + 1);
  const periods = await db
    .selectDistinct({ period: fteIcsApprovedLines.period })
    .from(fteIcsApprovedLines)
    .where(inArray(fteIcsApprovedLines.department, allowed))
    .orderBy(desc(fteIcsApprovedLines.period));
  await audit(grant.userId, "approved.view", "approved");
  res.json({ lines: lines.slice(0, limit), truncated: lines.length > limit, periods: periods.map((p) => p.period) });
});

/* ─── Payroll individual tracker ─── */

router.get("/fte-ics/tracker", async (req, res) => {
  const grant = grantOf(res);
  if (!seesAll(grant)) throw new FtePayrollError(404, "Not found.");
  const period = String(req.query.period ?? "");
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(period)) throw new FtePayrollError(400, "Choose a month.");
  const rows = await monthTracker(period);
  await audit(grant.userId, "tracker.view", period);
  res.json({ period, rows });
});

export default router;
