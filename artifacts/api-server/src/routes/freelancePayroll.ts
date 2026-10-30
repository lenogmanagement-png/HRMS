import { Router, type IRouter } from "express";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod/v4";
import { createHash } from "node:crypto";
import {
  db,
  freelanceManpowerTable as manpower,
  freelanceCategoriesTable as categories,
  freelancePayrollTable as payroll,
  freelancePayrollBatchesTable as batches,
  usersTable,
  userSignaturesTable,
} from "@workspace/db";
import {
  calculatePayroll,
  manpowerInputSchema,
  categoryInputSchema,
  payrollInputSchema,
  roundMoney,
  type PayrollRecord,
  type PayrollWorkflow,
  batchPaymentSchema,
  payrollWorkflowStep,
  PAYROLL_SIGNING_STEPS,
  PAYROLL_COMPANY_CHOP,
  payrollStepAssignee,
  type PayrollAssignableUser,
  type PayrollAssignee,
} from "@workspace/db/freelance-payroll";
import {
  hasModuleAccess,
  isModuleViewOnly,
  requireModule,
} from "../middlewares/auth";
import { logger } from "../lib/logger";
import { readMailSettings, sendMail } from "../lib/mailer";
import {
  appUrlFrom,
  notifyAfterSign,
  notifyRejected,
} from "../lib/payrollNotifications";

const router: IRouter = Router();
const base = "/hr-administration/payroll";
const idSchema = z.coerce.number().int().positive().max(2147483647);
const versionSchema = z.number().int().positive();
router.use(
  base,
  requireModule("hr-administration"),
  async (_req, res, next) => {
    res.setHeader("Cache-Control", "private, no-store");
    const ready = await db.execute(
      sql`SELECT to_regclass('freelance_payroll') IS NOT NULL
        AND to_regclass('freelance_payroll_batches') IS NOT NULL
        AND EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('freelance_payroll_batches') AND attname = 'payment_status' AND NOT attisdropped)
        AND EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('freelance_payroll') AND attname = 'batch_id' AND NOT attisdropped) AS ready`,
    );
    if (!ready.rows[0]?.ready) {
      res.status(503).json({
        error:
          "Payroll storage is not ready yet. Contact your system administrator to complete setup.",
      });
      return;
    }
    next();
  },
);
router.get(base, async (_req, res) => {
  const [people, refs, records, reports] = await Promise.all([
    db.select().from(manpower).orderBy(manpower.name),
    db.select().from(categories).orderBy(categories.name),
    db.select().from(payroll).orderBy(desc(payroll.id)),
    db.select().from(batches).orderBy(desc(batches.id)),
  ]);
  res.json({
    manpower: people,
    categories: refs,
    records: records.map((record) => {
      const batch = reports.find((batch) => batch.id === record.batchId);
      return {
        ...withoutLegacyPayment(record),
        approvedBy: batch?.workflow.approved?.userId ?? null,
        approvedByName: batch?.workflow.approved?.name ?? null,
        approvedAt: batch?.workflow.approved?.signedAt ?? null,
      };
    }),
    batches: reports.map(presentBatch),
  });
});

function withoutLegacyPayment<T extends { details: object }>(record: T): T {
  const {
    paymentDate: _date,
    status: _status,
    ...details
  } = record.details as Record<string, unknown>;
  return { ...record, details };
}

function presentBatch<
  T extends {
    records: PayrollRecord[];
    approvedBy: number | null;
    approvedByName: string | null;
    approvedAt: Date | null;
    workflow: PayrollWorkflow;
  },
>(batch: T) {
  return {
    ...batch,
    approvedBy: batch.workflow.approved?.userId ?? null,
    approvedByName: batch.workflow.approved?.name ?? null,
    approvedAt: batch.workflow.approved?.signedAt ?? null,
    records: batch.records.map((record) => ({
      ...withoutLegacyPayment(record),
      approvedBy: batch.workflow.approved?.userId ?? null,
      approvedByName: batch.workflow.approved?.name ?? null,
      approvedAt: batch.workflow.approved?.signedAt ?? null,
    })),
  };
}

type UserRow = typeof usersTable.$inferSelect;
const fullName = (u: Pick<UserRow, "firstName" | "lastName">) =>
  `${u.firstName} ${u.lastName}`.trim();

/** Why this user can't sign payroll steps, or null when they can. */
function signingBlockedReason(u: UserRow): string | null {
  if (u.status !== "approved") return "Account not approved";
  if (!hasModuleAccess(u, "hr-administration"))
    return "No HR Administration access";
  if (isModuleViewOnly(u, "hr-administration"))
    return "View-only in HR Administration";
  return null;
}

// Everyone who could be named Reviewer or Approver on a batch. People who
// couldn't sign are listed too, with the reason, so they can be found and
// given access rather than looking missing.
router.get(`${base}/assignable-users`, async (_req, res) => {
  const users = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.status, "approved"))
    .orderBy(asc(usersTable.firstName), asc(usersTable.lastName));
  res.json(
    users.map((u): PayrollAssignableUser => ({
      id: u.id,
      name: fullName(u),
      position: u.position?.trim() ?? "",
      isManagement: u.isManagement,
      blockedReason: signingBlockedReason(u),
    })),
  );
});

// Whether batch emails can go out, for the Create batch dialog.
router.get(`${base}/email-status`, (_req, res) => {
  res.json({ configured: readMailSettings() !== null });
});

// Super admins: send yourself a test email and see the server's answer.
router.post(`${base}/email-test`, async (req, res) => {
  if (req.user!.role !== "super_admin") {
    res
      .status(403)
      .json({ error: "Only a super admin can send a test email." });
    return;
  }
  if (!req.user!.email) {
    res.json({ ok: false, message: "Your account has no email address." });
    return;
  }
  const error = await sendMail({
    to: req.user!.email,
    subject: "HRMS test email",
    text: "Payroll batch emails from HRMS are working.",
    html: "<p>Payroll batch emails from HRMS are working.</p>",
  });
  res.json(
    error
      ? { ok: false, message: error }
      : { ok: true, message: `Test email sent to ${req.user!.email}.` },
  );
});

const batchInputSchema = z
  .object({
    name: z.string().trim().min(1).max(150),
    // Required: who signs Approved by (a Management user).
    approverId: z
      .number({ error: "Choose an approver from the user list." })
      .int()
      .positive(),
    // Optional: who signs Reviewed by. Null skips the review step.
    reviewerId: z
      .number({ error: "Choose a reviewer from the user list, or none." })
      .int()
      .positive()
      .nullable(),
    entries: z
      .array(z.object({ id: idSchema, version: versionSchema }).strict())
      .min(1)
      .max(5000),
  })
  .strict()
  .refine(
    (input) =>
      new Set(input.entries.map((entry) => entry.id)).size ===
      input.entries.length,
    "Select each payroll entry once.",
  );

router.post(`${base}/batches`, async (req, res) => {
  const parsed = batchInputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: z.prettifyError(parsed.error) });
    return;
  }
  const input = parsed.data;
  const ids = [input.approverId, input.reviewerId].filter(
    (id): id is number => id !== null,
  );
  const people = new Map(
    (await db.select().from(usersTable).where(inArray(usersTable.id, ids))).map(
      (u) => [u.id, u],
    ),
  );
  const approver = people.get(input.approverId);
  const reviewer =
    input.reviewerId === null ? null : people.get(input.reviewerId);
  const assigneeProblem = !approver
    ? "Choose an approver from the user list."
    : !approver.isManagement
      ? `${fullName(approver)} doesn't have the Management approval role, so can't be the approver.`
      : signingBlockedReason(approver)
        ? `${fullName(approver)} can't sign as approver: ${signingBlockedReason(approver)}.`
        : reviewer === undefined
          ? "Choose a reviewer from the user list, or leave it empty."
          : reviewer && signingBlockedReason(reviewer)
            ? `${fullName(reviewer)} can't sign as reviewer: ${signingBlockedReason(reviewer)}.`
            : null;
  if (assigneeProblem) {
    res.status(400).json({ error: assigneeProblem });
    return;
  }
  const asAssignee = (u: UserRow): PayrollAssignee => ({
    userId: u.id,
    name: fullName(u),
    position: u.position?.trim() ?? "",
  });
  const assigned = {
    reviewer: reviewer ? asAssignee(reviewer) : null,
    approver: asAssignee(approver!),
  };
  const result = await db.transaction(async (tx) => {
    // Lock in ID order so simultaneous batches cannot claim the same entry.
    const records = await tx
      .select()
      .from(payroll)
      .where(
        inArray(
          payroll.id,
          input.entries.map((entry) => entry.id),
        ),
      )
      .orderBy(asc(payroll.id))
      .for("update");
    const versions = new Map(
      input.entries.map((entry) => [entry.id, entry.version]),
    );
    if (
      records.length !== input.entries.length ||
      records.some(
        (record) =>
          record.batchId !== null || record.version !== versions.get(record.id),
      )
    )
      return null;
    const snapshots: PayrollRecord[] = records.map((record) => ({
      ...withoutLegacyPayment(record),
      createdAt: record.createdAt.toISOString(),
      updatedAt: record.updatedAt.toISOString(),
      approvedAt: record.approvedAt?.toISOString() ?? null,
    }));
    const [batch] = await tx
      .insert(batches)
      .values({
        name: input.name,
        records: snapshots,
        total: roundMoney(
          records.reduce((sum, record) => sum + Number(record.grandTotal), 0),
        ).toFixed(2),
        createdBy: req.user!.id,
        preparedBy: `${req.user!.firstName} ${req.user!.lastName}`.trim(),
        workflow: { assigned },
      })
      .returning();
    await tx
      .update(payroll)
      .set({ batchId: batch.id, version: sql`${payroll.version} + 1` })
      .where(
        inArray(
          payroll.id,
          records.map((record) => record.id),
        ),
      );
    return batch;
  });
  if (!result) {
    res.status(409).json({
      error:
        "Some entries have changed, were removed, or are already reported in a batch. Refresh and select unreported entries.",
    });
    return;
  }
  res.status(201).json(presentBatch(result));
});

router.get(`${base}/batches/:id`, async (req, res) => {
  const id = idSchema.safeParse(req.params.id);
  if (!id.success) {
    res.status(400).json({ error: "Invalid batch ID." });
    return;
  }
  const [batch] = await db
    .select()
    .from(batches)
    .where(eq(batches.id, id.data));
  if (!batch) {
    res.status(404).json({ error: "Batch not found." });
    return;
  }
  res.json(presentBatch(batch));
});

router.post(`${base}/batches/:id/sign`, async (req, res) => {
  const id = idSchema.safeParse(req.params.id);
  const parsed = z
    .object({ version: versionSchema, step: z.enum(PAYROLL_SIGNING_STEPS) })
    .strict()
    .safeParse(req.body);
  if (!id.success || !parsed.success) {
    res.status(400).json({ error: "Invalid batch, version or signing step." });
    return;
  }
  const result = await db.transaction(async (tx) => {
    const [batch] = await tx
      .select()
      .from(batches)
      .where(eq(batches.id, id.data))
      .for("update");
    if (!batch || batch.version !== parsed.data.version)
      return {
        status: 409,
        error: "This batch changed. Refresh before signing.",
      };
    const next = payrollWorkflowStep(batch.workflow);
    if (
      batch.workflow.finalised ||
      batch.workflow.rejected ||
      next === 3 ||
      PAYROLL_SIGNING_STEPS[next] !== parsed.data.step
    )
      return {
        status: 409,
        error:
          "Sign the steps in order (Reviewed by is skipped when no reviewer was assigned). Each step can be signed once.",
      };
    const [actor] = await tx
      .select()
      .from(usersTable)
      .where(eq(usersTable.id, req.user!.id));
    if (!actor || actor.status !== "approved")
      return { status: 403, error: "An approved user is required." };
    if (parsed.data.step === "approved" && !actor.isManagement)
      return {
        status: 403,
        error:
          "Only a user assigned the Management approval role can sign Approved by.",
      };
    const assignee = payrollStepAssignee(batch.workflow, parsed.data.step);
    if (assignee && assignee.userId !== actor.id)
      return {
        status: 403,
        error: `This batch names ${assignee.name} to sign ${parsed.data.step === "approved" ? "Approved by" : "Reviewed by"}. Only they can sign it.`,
      };
    const [signature] = await tx
      .select()
      .from(userSignaturesTable)
      .where(eq(userSignaturesTable.userId, actor.id));
    const signedAt = new Date();
    const name = `${actor.firstName} ${actor.lastName}`.trim();
    const workflow = {
      ...batch.workflow,
      [parsed.data.step]: {
        userId: actor.id,
        name,
        position: actor.position?.trim() ?? "",
        signedAt: signedAt.toISOString(),
        image: signature?.image ?? null,
        chopImage: PAYROLL_COMPANY_CHOP,
      },
    };
    const [saved] = await tx
      .update(batches)
      .set({
        workflow,
        version: batch.version + 1,
        updatedBy: actor.id,
        updatedAt: signedAt,
        ...(parsed.data.step === "prepared" ? { preparedBy: name } : {}),
        ...(parsed.data.step === "approved"
          ? { approvedBy: actor.id, approvedByName: name, approvedAt: signedAt }
          : {}),
      })
      .where(eq(batches.id, batch.id))
      .returning();
    return { batch: saved };
  });
  if ("error" in result) {
    res.status(result.status ?? 409).json({ error: result.error });
    return;
  }
  res.json(presentBatch(result.batch));
  notifyAfterSign(result.batch, parsed.data.step, appUrlFrom(req)).catch(
    (err) => logger.error({ err, batchId: id.data }, "Payroll email failed"),
  );
});
router.post(`${base}/batches/:id/reject`, async (req, res) => {
  const id = idSchema.safeParse(req.params.id);
  const parsed = z
    .object({
      version: versionSchema,
      step: z.enum(["prepared", "reviewed", "approved", "finalisation"]),
      reason: z.string().trim().min(1).max(2000),
    })
    .strict()
    .safeParse(req.body);
  if (!id.success || !parsed.success) {
    res.status(400).json({
      error:
        "Enter a rejection reason (up to 2,000 characters) and a valid workflow step.",
    });
    return;
  }
  const result = await db.transaction(async (tx) => {
    const [batch] = await tx
      .select()
      .from(batches)
      .where(eq(batches.id, id.data))
      .for("update");
    if (
      !batch ||
      batch.version !== parsed.data.version ||
      batch.workflow.rejected ||
      batch.workflow.finalised ||
      batch.paymentStatus === "DONE"
    )
      return {
        status: 409,
        error:
          "This batch changed, was already rejected, or was already sent for payment.",
      };
    const next = payrollWorkflowStep(batch.workflow);
    const steps = ["prepared", "reviewed", "approved", "finalisation"];
    if (steps[next] !== parsed.data.step)
      return {
        status: 409,
        error: "Reject the batch from its current pending workflow step.",
      };
    const [actor] = await tx
      .select()
      .from(usersTable)
      .where(eq(usersTable.id, req.user!.id));
    const stepAssignee =
      next === 1 || next === 2
        ? payrollStepAssignee(batch.workflow, PAYROLL_SIGNING_STEPS[next])
        : null;
    if (actor && stepAssignee && stepAssignee.userId !== actor.id)
      return {
        status: 403,
        error: `Only ${stepAssignee.name}, assigned to this step, can reject it here.`,
      };
    if (
      !actor ||
      actor.status !== "approved" ||
      (next === 2 && !actor.isManagement) ||
      (next === 3 && !actor.isPayrollHr)
    )
      return {
        status: 403,
        error:
          next === 2
            ? "Only Management can reject at the approval step."
            : next === 3
              ? "Only an HR payroll user can reject at finalisation."
              : "An approved user is required to reject this batch.",
      };
    const now = new Date();
    const [saved] = await tx
      .update(batches)
      .set({
        workflow: {
          ...batch.workflow,
          rejected: {
            userId: actor.id,
            name: `${actor.firstName} ${actor.lastName}`.trim(),
            position: actor.position?.trim() ?? "",
            rejectedAt: now.toISOString(),
            step: parsed.data.step,
            reason: parsed.data.reason,
          },
        },
        version: batch.version + 1,
        updatedBy: actor.id,
        updatedAt: now,
      })
      .where(eq(batches.id, batch.id))
      .returning();
    return { batch: saved };
  });
  if ("error" in result) {
    res.status(result.status ?? 409).json({ error: result.error });
    return;
  }
  res.json(presentBatch(result.batch));
  notifyRejected(result.batch, appUrlFrom(req)).catch((err) =>
    logger.error({ err, batchId: id.data }, "Payroll email failed"),
  );
});

router.post(`${base}/batches/:id/finalise`, async (req, res) => {
  const id = idSchema.safeParse(req.params.id);
  const parsed = z
    .object({ version: versionSchema, expectedPaymentDate: z.iso.date() })
    .strict()
    .safeParse(req.body);
  if (!id.success || !parsed.success) {
    res.status(400).json({ error: "Enter a valid expected payment date." });
    return;
  }
  const result = await db.transaction(async (tx) => {
    const [batch] = await tx
      .select()
      .from(batches)
      .where(eq(batches.id, id.data))
      .for("update");
    if (
      !batch ||
      batch.version !== parsed.data.version ||
      batch.workflow.finalised ||
      batch.workflow.rejected
    )
      return {
        status: 409,
        error:
          "This batch changed, was rejected, or was already sent for payment.",
      };
    if (payrollWorkflowStep(batch.workflow) !== 3)
      return {
        status: 409,
        error:
          "Prepared, reviewed and management approval signatures are required before finalisation.",
      };
    const [actor] = await tx
      .select()
      .from(usersTable)
      .where(eq(usersTable.id, req.user!.id));
    if (!actor?.isPayrollHr || actor.status !== "approved")
      return {
        status: 403,
        error: "Only a user assigned HR finalisation can send for payment.",
      };
    const now = new Date();
    const [saved] = await tx
      .update(batches)
      .set({
        workflow: {
          ...batch.workflow,
          finalised: {
            userId: actor.id,
            name: `${actor.firstName} ${actor.lastName}`.trim(),
            signedAt: now.toISOString(),
            expectedPaymentDate: parsed.data.expectedPaymentDate,
          },
        },
        paymentStatus: "DONE",
        paymentDate: parsed.data.expectedPaymentDate,
        version: batch.version + 1,
        updatedBy: actor.id,
        updatedAt: now,
      })
      .where(eq(batches.id, batch.id))
      .returning();
    return { batch: saved };
  });
  if ("error" in result) {
    res.status(result.status ?? 409).json({ error: result.error });
    return;
  }
  res.json(presentBatch(result.batch));
});
router.post(`${base}/batches/:id/approve`, (_req, res) => {
  res
    .status(410)
    .json({ error: "Use the four-step report workflow to sign approval." });
});
router.patch(`${base}/batches/:id/payment`, (_req, res) => {
  res.status(410).json({
    error: "Use Finalisation in the report workflow to send for payment.",
  });
});

for (const [path, schema] of [
  ["manpower", manpowerInputSchema],
  ["categories", categoryInputSchema],
] as const) {
  router.post(`${base}/${path}`, async (req, res) => {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: z.prettifyError(parsed.error) });
      return;
    }
    try {
      // Both tables have independent, validated payloads; this union only shares the HTTP flow.
      const rows =
        path === "manpower"
          ? await db
              .insert(manpower)
              .values(manpowerInputSchema.parse(parsed.data))
              .returning()
          : await db
              .insert(categories)
              .values(categoryInputSchema.parse(parsed.data))
              .returning();
      res.status(201).json(rows[0]);
    } catch (error) {
      if ((error as { cause?: { code?: string } }).cause?.code === "23505") {
        res.status(409).json({ error: "This category already exists." });
        return;
      }
      throw error;
    }
  });
  router.put(`${base}/${path}/:id`, async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    const version = versionSchema.safeParse(req.body?.version);
    const parsed = schema.safeParse(req.body?.input);
    if (!id.success || !version.success || !parsed.success) {
      res.status(400).json({ error: "Check the required fields and version." });
      return;
    }
    try {
      const rows =
        path === "manpower"
          ? await db
              .update(manpower)
              .set({
                ...manpowerInputSchema.parse(parsed.data),
                version: version.data + 1,
              })
              .where(
                and(
                  eq(manpower.id, id.data),
                  eq(manpower.version, version.data),
                ),
              )
              .returning()
          : await db
              .update(categories)
              .set({
                ...categoryInputSchema.parse(parsed.data),
                version: version.data + 1,
              })
              .where(
                and(
                  eq(categories.id, id.data),
                  eq(categories.version, version.data),
                ),
              )
              .returning();
      if (!rows[0]) {
        res.status(409).json({
          error: "This record changed or was removed. Refresh and try again.",
        });
        return;
      }
      res.json(rows[0]);
    } catch (error) {
      if ((error as { cause?: { code?: string } }).cause?.code === "23505") {
        res.status(409).json({ error: "This category already exists." });
        return;
      }
      throw error;
    }
  });
}

async function categoryExists(categoryId: number, manpowerId: number) {
  const [category, person] = await Promise.all([
    db.select().from(categories).where(eq(categories.id, categoryId)),
    db
      .select({ id: manpower.id })
      .from(manpower)
      .where(eq(manpower.id, manpowerId)),
  ]);
  return person[0] ? category[0] : undefined;
}
router.post(`${base}/records`, async (req, res) => {
  const parsed = payrollInputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: z.prettifyError(parsed.error) });
    return;
  }
  const p = parsed.data,
    category = await categoryExists(p.categoryId, p.manpowerId);
  if (!category) {
    res
      .status(400)
      .json({ error: "Select an existing manpower record and category." });
    return;
  }
  const amounts = calculatePayroll(p);
  const [row] = await db
    .insert(payroll)
    .values({
      manpowerId: p.manpowerId,
      categoryId: p.categoryId,
      categoryName: category.name,
      details: p,
      year: p.year,
      subtotal: amounts.subtotal.toFixed(2),
      grandTotal: amounts.grandTotal.toFixed(2),
      createdBy: req.user!.id,
      updatedBy: req.user!.id,
    })
    .returning();
  res.status(201).json(row);
});
router.put(`${base}/records/:id`, async (req, res) => {
  const id = idSchema.safeParse(req.params.id),
    version = versionSchema.safeParse(req.body?.version),
    parsed = payrollInputSchema.safeParse(req.body?.input);
  if (!id.success || !version.success || !parsed.success) {
    res.status(400).json({
      error: parsed.success
        ? "Invalid record or version."
        : z.prettifyError(parsed.error),
    });
    return;
  }
  const p = parsed.data,
    category = await categoryExists(p.categoryId, p.manpowerId);
  if (!category) {
    res
      .status(400)
      .json({ error: "Select an existing manpower record and category." });
    return;
  }
  const amounts = calculatePayroll(p);
  const [row] = await db
    .update(payroll)
    .set({
      manpowerId: p.manpowerId,
      categoryId: p.categoryId,
      categoryName: category.name,
      details: p,
      year: p.year,
      subtotal: amounts.subtotal.toFixed(2),
      grandTotal: amounts.grandTotal.toFixed(2),
      version: version.data + 1,
      updatedBy: req.user!.id,
      updatedAt: new Date(),
      approvedBy: null,
      approvedByName: null,
      approvedAt: null,
    })
    .where(
      and(
        eq(payroll.id, id.data),
        eq(payroll.version, version.data),
        isNull(payroll.batchId),
      ),
    )
    .returning();
  if (!row) {
    res.status(409).json({
      error:
        "This payroll changed, was removed, or is already reported. Reported entries cannot be edited.",
    });
    return;
  }
  res.json(withoutLegacyPayment(row));
});
// Retire the old action explicitly so stale clients cannot approve register lines.
router.post(`${base}/records/:id/approve`, (_req, res) => {
  res.status(410).json({
    error:
      "Payroll lines are approved through their batch report. Approve the batch in Payroll Batch Reports.",
  });
});
router.delete(`${base}/records/:id`, async (req, res) => {
  const id = idSchema.safeParse(req.params.id),
    version = idSchema.safeParse(req.query.version);
  if (!id.success || !version.success) {
    res.status(400).json({ error: "Invalid record or version." });
    return;
  }
  const removed = await db
    .delete(payroll)
    .where(
      and(
        eq(payroll.id, id.data),
        eq(payroll.version, version.data),
        isNull(payroll.batchId),
      ),
    )
    .returning({ id: payroll.id });
  if (!removed.length) {
    res.status(409).json({
      error:
        "This payroll changed, was removed, or belongs to a batch report. Reported entries cannot be deleted.",
    });
    return;
  }
  res.status(204).end();
});

// Workbook imports preserve recorded totals and payment periods, with a stable key
// for each source row so importing the same rows again cannot double the payroll.
const importDetailSchema = z
  .object(payrollInputSchema.shape)
  .omit({ manpowerId: true, categoryId: true })
  .refine(
    (input) =>
      payrollInputSchema.safeParse({ ...input, manpowerId: 1, categoryId: 1 })
        .success,
    "Invalid payroll calculation or payment details.",
  );
const importSchema = z
  .object({
    manpower: z.array(manpowerInputSchema).max(5000),
    categories: z.array(categoryInputSchema).max(500),
    records: z
      .array(
        z
          .object({
            sourceKey: z.string().min(1).max(200),
            categoryName: z.string().trim().min(1).max(250),
            details: importDetailSchema,
          })
          .strict(),
      )
      .max(5000),
  })
  .strict();
const identity = (p: { name: string; nric: string }) =>
  p.nric && p.nric.toUpperCase() !== "NA"
    ? `ic:${p.nric.replace(/[^a-z0-9]/gi, "").toLowerCase()}`
    : `name:${p.name.trim().toLowerCase()}`;
router.post(`${base}/import`, async (req, res) => {
  const parsed = importSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: z.prettifyError(parsed.error) });
    return;
  }
  const data = parsed.data;
  const result = await db.transaction(async (tx) => {
    // Serialize imports to prevent duplicate directory entries under simultaneous uploads.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(20261029, 1)`);
    const people = new Map(
      (await tx.select().from(manpower)).map((p) => [identity(p), p]),
    );
    const refs = new Map(
      (await tx.select().from(categories)).map((c) => [
        c.name.toLowerCase(),
        c,
      ]),
    );
    let peopleAdded = 0,
      categoriesAdded = 0,
      added = 0,
      skipped = 0;
    for (const c of data.categories) {
      if (!refs.has(c.name.toLowerCase())) {
        const [row] = await tx.insert(categories).values(c).returning();
        refs.set(c.name.toLowerCase(), row);
        categoriesAdded++;
      }
    }
    // Current bank details from the directory sheet are considered first. Existing
    // directory data is never overwritten by a historical workbook upload.
    for (const p of [
      ...data.manpower,
      ...data.records.map((r) => ({
        name: r.details.name,
        nric: r.details.nric,
        bankName: r.details.bankName,
        bankAccount: r.details.bankAccount,
        position: r.details.position,
        remark: "",
      })),
    ]) {
      if (!people.has(identity(p))) {
        const [row] = await tx.insert(manpower).values(p).returning();
        people.set(identity(p), row);
        peopleAdded++;
      }
    }
    for (const r of data.records) {
      const person = people.get(identity(r.details)),
        category = refs.get(r.categoryName.toLowerCase());
      if (!person || !category)
        throw new Error("Import category or manpower is missing.");
      const details = payrollInputSchema.parse({
        ...r.details,
        manpowerId: person.id,
        categoryId: category.id,
      });
      const amounts = calculatePayroll(details);
      const inserted = await tx
        .insert(payroll)
        .values({
          manpowerId: person.id,
          categoryId: category.id,
          categoryName: category.name,
          details,
          year: details.year,
          subtotal: amounts.subtotal.toFixed(2),
          grandTotal: amounts.grandTotal.toFixed(2),
          sourceKey: createHash("sha256").update(r.sourceKey).digest("hex"),
          createdBy: req.user!.id,
          updatedBy: req.user!.id,
        })
        .onConflictDoNothing({ target: payroll.sourceKey })
        .returning({ id: payroll.id });
      if (inserted.length) added++;
      else skipped++;
    }
    return { added, skipped, peopleAdded, categoriesAdded };
  });
  res.json(result);
});
export default router;
