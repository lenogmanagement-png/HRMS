import { Router, type IRouter } from "express";
import { and, asc, desc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { z } from "zod/v4";
import { createHash } from "node:crypto";
import {
  db,
  freelanceManpowerTable as manpower,
  freelanceCategoriesTable as categories,
  freelanceProjectCodesTable as projectCodes,
  freelancePayrollTable as payroll,
  freelancePayrollGroupsTable as groups,
  freelancePayrollBatchesTable as batches,
  freelancePayrollPayslipsTable as payslips,
  usersTable,
  userSignaturesTable,
} from "@workspace/db";
import { payrollStorageCheckSql } from "@workspace/db/payroll-storage";
import {
  calculatePayroll,
  manpowerInputSchema,
  categoryInputSchema,
  isProjectCategory,
  projectCodeKey,
  projectCodeSchema,
  uniqueProjectCodes,
  type CategoryInput,
  payrollInputSchema,
  newPayrollInputSchema,
  payrollGroupScopeSchema,
  type PayrollInput,
  type PayrollStoredDetails,
  type PayrollEntryDuplicateWarning,
  type PayrollGroupScope,
  roundMoney,
  type PayrollRecord,
  type PayrollWorkflow,
  batchPaymentSchema,
  payrollWorkflowStep,
  PAYROLL_SIGNING_STEPS,
  PAYROLL_COMPANY_CHOP,
  payrollStepAssignee,
  payrollBatchClosureAction,
  type PayrollAssignableUser,
  type PayrollAssignee,
  getBatchPayrollStatus,
  getPayrollStatus,
  getRecordPaymentDate,
  payrollWorkbookPaymentSchema,
  type PayrollWorkbookPayment,
  PAYROLL_REPORT_DEPARTMENTS,
  payrollBatchReportFiltersSchema,
  type PayrollBatchReport,
  type PayrollBatchReportRow,
} from "@workspace/db/freelance-payroll";
import {
  hasModuleAccess,
  isModuleViewOnly,
  requireModule,
} from "../middlewares/auth";
import { logger } from "../lib/logger";
import {
  findPayrollDuplicates,
  matchingPayrollCode,
  payrollNric,
  scheduledEntryDate,
} from "../lib/payrollDuplicates";
import { readMailSettings, sendMail } from "../lib/mailer";
import {
  createFreelancePayslip,
  payslipData,
  payslipFingerprint,
} from "../lib/freelancePayslip";
import {
  appUrlFrom,
  notifyAfterSign,
  notifyRejected,
} from "../lib/payrollNotifications";
import { kickOdosSync } from "../lib/odosSync";
import {
  icpEntryRows,
  icpSrfRecords,
  queueIcpSrfChanges,
} from "../lib/icpSrfSync";
import {
  OdosReadError,
  fetchOdosContracts,
  fetchOdosSrfSummaries,
  fetchOdosSrfs,
  odosOrigin,
} from "../lib/odosRead";
import {
  icpMargin,
  icpMatchKey,
  icpRepeatToken,
  icpSrfPickSchema,
  odosSrfReference,
  type GroupOdosSrf,
  type IcpBatchMargins,
  type IcpMatchSuggestion,
  type IcpSrfMargin,
  type IcpSrfRepeatWarning,
  type OdosSrfOption,
} from "@workspace/db/icp-srf";

const router: IRouter = Router();
const base = "/hr-administration/payroll";
const idSchema = z.coerce.number().int().positive().max(2147483647);
const versionSchema = z.number().int().positive();
const auditReason = z.string().trim().min(1).max(2000);
const openBatch = sql`${batches.workflow}->'closure' IS NULL`;
// Serialize batch decisions so independently selected entries for the same
// person are checked against the most recently committed batch history.
const lockBatchDecisions = sql`SELECT pg_advisory_xact_lock(20261029, 2)`;
/**
 * Every payroll write goes through here: once the change is made, the ICP
 * cost of any linked ODOS SRF it moved is queued for ODOS in the same
 * transaction (lib/icpSrfSync.ts), and sending is nudged after commit.
 */
async function payrollTransaction<T>(
  fn: (tx: PayrollTransaction) => Promise<T>,
): Promise<T> {
  let queued = 0;
  const result = await db.transaction(async (tx) => {
    const value = await fn(tx);
    queued = await queueIcpSrfChanges(tx);
    return value;
  });
  // A changed SRF cost goes out now, not at the next sweep: the delivery
  // run already serializes itself, so forcing it is safe.
  if (queued) kickOdosSync(true);
  return result;
}
router.use(
  base,
  requireModule("hr-administration"),
  async (_req, res, next) => {
    res.setHeader("Cache-Control", "private, no-store");
    let missing: string[];
    try {
      const result = await db.execute<{ missing: string[] }>(
        sql.raw(payrollStorageCheckSql),
      );
      missing = result.rows[0]!.missing;
    } catch (err) {
      logger.error({ err }, "Payroll storage check failed");
      res.status(503).json({
        error: "Payroll storage is temporarily unavailable. Please retry.",
      });
      return;
    }
    if (missing.length) {
      logger.warn({ missing }, "Payroll storage migration required");
      res.status(503).json({
        error:
          "Payroll storage is not ready yet. Contact your system administrator to complete setup.",
      });
      return;
    }
    next();
  },
);
function publicCategory({
  projectCodes: codes,
  ...category
}: typeof categories.$inferSelect) {
  return isProjectCategory(category)
    ? { ...category, projectCodes: codes }
    : category;
}

router.get(base, async (req, res) => {
  const latestPayslip = db
    .select({ version: payslips.version, fingerprint: payslips.fingerprint })
    .from(payslips)
    .where(eq(payslips.payrollId, payroll.id))
    .orderBy(desc(payslips.version))
    .limit(1)
    .as("latest_payslip");
  const [people, refs, entries, reports, detectedCodes] = await Promise.all([
    db.select().from(manpower).orderBy(manpower.name),
    db.select().from(categories).orderBy(categories.name),
    db
      .select({
        record: payroll,
        group: groups,
        latest: {
          version: latestPayslip.version,
          fingerprint: latestPayslip.fingerprint,
        },
      })
      .from(payroll)
      .leftJoin(groups, eq(payroll.groupId, groups.id))
      .leftJoinLateral(latestPayslip, sql`true`)
      .orderBy(desc(payroll.id)),
    db.select().from(batches).where(openBatch).orderBy(desc(batches.id)),
    db
      .select({ code: projectCodes.code })
      .from(projectCodes)
      .orderBy(projectCodes.key),
  ]);
  const entryGroups = new Map(
    entries.flatMap(({ group }) => {
      if (!group) return [];
      const { referenceKey: _key, ...scope } = group;
      return [[group.id, scope] as const];
    }),
  );
  const records = entries.map(({ record }) => record);
  const reportById = new Map(reports.map((batch) => [batch.id, batch]));
  const batchesWithPaidEntries = new Set(
    records.flatMap((record) =>
      record.batchId !== null &&
      record.details.workbookPayment?.status === "DONE"
        ? [record.batchId]
        : [],
    ),
  );
  res.json({
    manpower: people,
    groups: [...entryGroups.values()],
    categories: refs.map(publicCategory),
    projectCodes: detectedCodes.map(({ code }) => code),
    records: entries.map(({ record, latest }) => {
      const batch =
        record.batchId === null ? undefined : reportById.get(record.batchId);
      const approval = batch?.workflow.rejected
        ? undefined
        : batch?.workflow.approved;
      const data = req.user!.isPayrollHr
        ? payslipData(record, batch)
        : undefined;
      return {
        ...withoutLegacyPayment(record),
        ...(data && {
          payslip: !latest
            ? { status: "missing" }
            : {
                status:
                  latest.fingerprint === payslipFingerprint(data)
                    ? "current"
                    : "outdated",
                version: latest.version,
              },
        }),
        recoverable: Boolean(
          req.user!.isPayrollHr &&
          isRecoverySource(batch) &&
          record.details.workbookPayment?.status !== "DONE",
        ),
        approvedBy: approval?.userId ?? null,
        approvedByName: approval?.name ?? null,
        approvedAt: approval?.signedAt ?? null,
      };
    }),
    batches: reports.map((batch) => ({
      ...presentBatch(batch),
      closureAction: payrollBatchClosureAction(
        batch,
        batchesWithPaidEntries.has(batch.id),
      ),
    })),
  });
});

for (const method of ["get", "post"] as const) {
  router[method](`${base}/records/:id/payslip`, async (req, res) => {
    if (!req.user!.isPayrollHr) {
      res.status(403).json({
        error: "Only authorised HR payroll users can access payslips.",
      });
      return;
    }
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ error: "Choose a valid payroll entry." });
      return;
    }
    const result = await db.transaction(async (tx) => {
      // Use the same lock order as payment confirmation and reversal.
      await tx.execute(lockBatchDecisions);
      const [record] = await tx
        .select()
        .from(payroll)
        .where(eq(payroll.id, id.data))
        .for("update");
      if (!record)
        return { status: 404, error: "Payroll entry was not found." };
      const [batch] =
        record.batchId === null
          ? []
          : await tx
              .select()
              .from(batches)
              .where(and(eq(batches.id, record.batchId), openBatch));
      const data = payslipData(record, batch);
      if (!data)
        return {
          status: 409,
          error: "Payslips are available only after payment is complete.",
        };
      const batchEntry = batch?.records.find(({ id }) => id === record.id);
      if (
        data.batchId !== null &&
        (!batchEntry ||
          Number(batchEntry.grandTotal) !== Number(record.grandTotal))
      )
        return {
          status: 409,
          error:
            "The recorded amount differs from the completed payment batch. Reconcile the payroll record and batch before issuing a payslip.",
        };

      const fingerprint = payslipFingerprint(data);
      const [latest] = await tx
        .select({
          version: payslips.version,
          fingerprint: payslips.fingerprint,
          pdf: payslips.pdf,
        })
        .from(payslips)
        .where(eq(payslips.payrollId, record.id))
        .orderBy(desc(payslips.version))
        .limit(1);
      if (latest?.fingerprint === fingerprint) return latest;
      if (method === "get")
        return latest
          ? {
              status: 409,
              error:
                "This payslip is outdated. Regenerate it from the payroll register.",
            }
          : {
              status: 404,
              error: "A payslip has not been generated for this entry.",
            };

      const version = (latest?.version ?? 0) + 1;
      const pdf = createFreelancePayslip(data, version);
      await tx.insert(payslips).values({
        payrollId: record.id,
        version,
        fingerprint,
        pdf,
        generatedBy: req.user!.id,
      });
      return { pdf, version };
    });
    if ("error" in result && result.status !== undefined) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res
      .attachment(`Payslip-${id.data}-v${result.version}.pdf`)
      .send(result.pdf);
  });
}

router.get(`${base}/batch-report`, async (req, res) => {
  const parsed = payrollBatchReportFiltersSchema.safeParse({
    status: "all",
    ...req.query,
  });
  if (!parsed.success) {
    res.status(400).json({
      error: "Choose a valid payment date, department and payroll status.",
    });
    return;
  }
  const filters = parsed.data;
  const legacyDate = sql<string | null>`${payroll.details}->>'paymentDate'`;
  const candidates = await db
    .select({
      id: payroll.id,
      manpowerId: payroll.manpowerId,
      batchId: payroll.batchId,
      recordedCategoryName: payroll.categoryName,
      category: {
        id: categories.id,
        name: categories.name,
        department: categories.department,
      },
      details: payroll.details,
      amount: payroll.grandTotal,
      batch: {
        id: batches.id,
        paymentDate: batches.paymentDate,
        paymentStatus: batches.paymentStatus,
        workflow: batches.workflow,
      },
      legacyDate,
    })
    .from(payroll)
    .leftJoin(categories, eq(categories.id, payroll.categoryId))
    .leftJoin(batches, and(eq(batches.id, payroll.batchId), openBatch))
    .where(
      or(
        eq(batches.paymentDate, filters.paymentDate),
        sql`${batches.workflow}->'finalised'->>'expectedPaymentDate' = ${filters.paymentDate}`,
        sql`${payroll.details}->>'scheduledPaymentDate' = ${filters.paymentDate}`,
        sql`${payroll.details}->'workbookPayment'->>'paymentDate' = ${filters.paymentDate}`,
        sql`${legacyDate} = ${filters.paymentDate}`,
      ),
    )
    .orderBy(asc(sql`${payroll.details}->>'name'`), asc(payroll.id));
  const rows: PayrollBatchReportRow[] = [];
  const unmapped: PayrollBatchReport["unmapped"] = [];
  for (const {
    id,
    manpowerId,
    batchId,
    recordedCategoryName,
    category,
    details,
    amount,
    batch,
    legacyDate,
  } of candidates) {
    const payment = {
      batchId,
      workbookPayment: details.workbookPayment,
      scheduledPaymentDate: details.scheduledPaymentDate,
      legacyPaymentDate: legacyDate,
    };
    const status = getPayrollStatus(payment, batch ?? undefined);
    const date = getRecordPaymentDate(payment, batch ?? undefined);
    if (
      date !== filters.paymentDate ||
      (filters.status !== "all" && status !== filters.status)
    )
      continue;
    const department = category?.department;
    if (department === "NA") continue;
    if (!PAYROLL_REPORT_DEPARTMENTS.some((value) => value === department)) {
      unmapped.push({
        id,
        contract: category?.name ?? recordedCategoryName,
        reference: details.reference,
      });
      continue;
    }
    if (!category || category.department !== filters.department) continue;
    rows.push({
      id,
      manpowerId,
      contract: category.name,
      amount,
      status,
      department: category.department,
      paymentDate: date,
      name: details.name,
      nric: details.nric,
      position: details.position || details.remark,
      reference: details.reference,
      payPeriodStart: details.payPeriodStart,
      payPeriodEnd: details.payPeriodEnd,
    });
  }
  const report: PayrollBatchReport = {
    filters,
    rows,
    unmapped,
    contractorCount: new Set(rows.map((row) => row.manpowerId)).size,
    total:
      rows.reduce(
        (cents, row) => cents + Math.round(Number(row.amount) * 100),
        0,
      ) / 100,
    generatedAt: new Date().toISOString(),
  };
  res.json(report);
});

function withoutLegacyPayment<T extends { details: object }>(record: T): T {
  const {
    paymentDate: _date,
    status: _status,
    workbookPayment,
    ...details
  } = record.details as Record<string, unknown>;
  const payment = workbookPayment as PayrollWorkbookPayment | undefined;
  return {
    ...record,
    details,
    ...(payment
      ? {
          workbookPayment: {
            status: payment.status,
            paymentDate: payment.paymentDate,
          },
        }
      : {}),
  };
}

function presentBatch<
  T extends {
    records: PayrollRecord[];
    approvedBy: number | null;
    approvedByName: string | null;
    approvedAt: Date | null;
    workflow: PayrollWorkflow;
    id: number;
    paymentStatus: "PENDING" | "DONE";
    paymentDate: string | null;
  },
>(batch: T) {
  return {
    ...batch,
    paymentStatus: getBatchPayrollStatus(batch),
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

function isRecoverySource(
  batch: typeof batches.$inferSelect | undefined,
): batch is typeof batches.$inferSelect {
  return Boolean(
    batch?.workflow.rejected &&
    !batch.workflow.closure &&
    !batch.workflow.finalised &&
    !batch.workflow.paymentConfirmed &&
    batch.paymentStatus !== "DONE",
  );
}

function payrollSignature(
  actor: Pick<UserRow, "id" | "firstName" | "lastName" | "position">,
  signedAt: Date,
  image: string | null,
) {
  return {
    userId: actor.id,
    name: fullName(actor),
    position: actor.position?.trim() ?? "",
    signedAt: signedAt.toISOString(),
    image,
    chopImage: PAYROLL_COMPANY_CHOP,
  };
}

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
    sourceBatchId: idSchema.optional(),
    duplicateOverride: z
      .object({
        token: z.string().regex(/^[0-9a-f]{64}$/),
        reason: auditReason,
      })
      .strict()
      .optional(),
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
  )
  .refine(
    (input) => input.sourceBatchId === undefined || input.reviewerId !== null,
    "Choose a reviewer to submit a replacement batch.",
  );

router.post(`${base}/batches`, async (req, res) => {
  const parsed = batchInputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: z.prettifyError(parsed.error) });
    return;
  }
  const input = parsed.data;
  const sourceBatchId = input.sourceBatchId ?? null;
  const actor = req.user!;
  if (sourceBatchId !== null && !actor.isPayrollHr) {
    res
      .status(403)
      .json({ error: "Only HR payroll users can resubmit rejected entries." });
    return;
  }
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
  const result = await payrollTransaction(async (tx) => {
    await tx.execute(lockBatchDecisions);
    let sourceEntryIds: Set<number> | undefined;
    if (sourceBatchId !== null) {
      const [source] = await tx
        .select()
        .from(batches)
        .where(eq(batches.id, sourceBatchId));
      if (!isRecoverySource(source)) return null;
      sourceEntryIds = new Set(source.records.map((record) => record.id));
    }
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
    const history = await tx
      .select({
        id: batches.id,
        records: batches.records,
        paymentStatus: batches.paymentStatus,
        paymentDate: batches.paymentDate,
        approvedBy: batches.approvedBy,
        workflow: sql<PayrollWorkflow>`${batches.workflow} - ARRAY['duplicateOverride', 'prepared', 'reviewed']`,
      })
      .from(batches)
      .orderBy(asc(batches.id));
    const matches = findPayrollDuplicates(records, history, sourceBatchId);
    const canProceed =
      records.length === input.entries.length &&
      records.every(
        (record) =>
          record.batchId === sourceBatchId &&
          (!sourceEntryIds || sourceEntryIds.has(record.id)) &&
          record.details.workbookPayment?.status !== "DONE" &&
          record.version === versions.get(record.id),
      );
    const { duplicateOverride, ...batchInput } = input;
    const token = createHash("sha256")
      .update(JSON.stringify({ actor: actor.id, batchInput, matches }))
      .digest("hex");
    if (matches.length && (!canProceed || duplicateOverride?.token !== token)) {
      return { warning: { matches, canProceed, token } };
    }
    if (!canProceed) return null;
    if (duplicateOverride && !matches.length) return null;
    const snapshots: PayrollRecord[] = records.map((record) => ({
      ...record,
      batchId: null,
      createdAt: record.createdAt.toISOString(),
      updatedAt: record.updatedAt.toISOString(),
      approvedAt: record.approvedAt?.toISOString() ?? null,
    }));
    const preparedAt = new Date();
    const workflow: PayrollWorkflow = { assigned };
    if (duplicateOverride) {
      workflow.duplicateOverride = {
        userId: actor.id,
        name: fullName(actor),
        at: preparedAt.toISOString(),
        reason: duplicateOverride.reason,
        matches,
      };
    }
    if (sourceBatchId !== null) {
      const [signature] = await tx
        .select()
        .from(userSignaturesTable)
        .where(eq(userSignaturesTable.userId, actor.id));
      workflow.prepared = payrollSignature(
        actor,
        preparedAt,
        signature?.image ?? null,
      );
    }
    const [batch] = await tx
      .insert(batches)
      .values({
        name: input.name,
        sourceBatchId,
        records: snapshots,
        total: roundMoney(
          records.reduce((sum, record) => sum + Number(record.grandTotal), 0),
        ).toFixed(2),
        createdBy: actor.id,
        preparedBy: fullName(actor),
        createdAt: preparedAt,
        updatedAt: preparedAt,
        workflow,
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
    return { batch };
  });
  if (!result) {
    res.status(409).json({
      error:
        sourceBatchId === null
          ? "Some entries changed, were removed, belong to a batch, or are already done. Refresh and select pending entries outside a batch."
          : "The source or selected entries are no longer eligible for resubmission. Refresh the rejected report and select available entries.",
    });
    return;
  }
  if ("warning" in result) {
    res.status(409).json({
      error: "Potential duplicate payroll detected.",
      duplicateWarning: result.warning,
    });
    return;
  }
  res.status(201).json(presentBatch(result.batch));
  if (sourceBatchId !== null) {
    notifyAfterSign(result.batch, "prepared", appUrlFrom(req)).catch((err) =>
      logger.error({ err, batchId: result.batch.id }, "Payroll email failed"),
    );
  }
});

router.get(`${base}/batches/history`, async (_req, res) => {
  const history = await db
    .select({
      id: batches.id,
      name: batches.name,
      total: batches.total,
      closure: sql<
        NonNullable<PayrollWorkflow["closure"]>
      >`${batches.workflow}->'closure'`,
    })
    .from(batches)
    .where(sql`NOT (${openBatch})`)
    .orderBy(desc(batches.id));
  res.json(history);
});

const closureInput = z
  .object({
    version: versionSchema,
    action: z.enum(["deleted", "cancelled", "reversed"]),
    reason: auditReason,
    financeReference: z.string().trim().min(1).max(150).optional(),
    financeConfirmed: z.literal(true).optional(),
  })
  .strict();

router.post(`${base}/batches/:id/close`, async (req, res) => {
  const id = idSchema.safeParse(req.params.id);
  const parsed = closureInput.safeParse(req.body);
  if (!id.success || !parsed.success) {
    res.status(400).json({ error: "Enter a reason and a valid batch action." });
    return;
  }
  const input = parsed.data;
  const actor = req.user!;
  if (
    actor.role !== "super_admin" &&
    (input.action !== "deleted" || !actor.isPayrollHr)
  ) {
    res.status(403).json({
      error:
        "Batch deletion requires HR payroll access. Cancellation and reversal require a super admin.",
    });
    return;
  }
  const result = await payrollTransaction(async (tx) => {
    await tx.execute(lockBatchDecisions);
    const [batch] = await tx
      .select()
      .from(batches)
      .where(eq(batches.id, id.data))
      .for("update");
    if (!batch || batch.version !== input.version || batch.workflow.closure)
      return {
        status: 409,
        error: "This batch changed or was already closed. Refresh the report.",
      };
    // A workbook import can record payment after an entry was allocated.
    // Lock the allocation rows so payment evidence stays stable through release.
    const allocated = await tx
      .select({
        paid: sql<boolean>`${payroll.details}->'workbookPayment'->>'status' = 'DONE'`,
      })
      .from(payroll)
      .where(eq(payroll.batchId, batch.id))
      .orderBy(asc(payroll.id))
      .for("update");
    const action = payrollBatchClosureAction(
      batch,
      allocated.some(({ paid }) => paid),
    );
    if (action !== input.action)
      return {
        status: 409,
        error:
          "This batch requires a different action. Paid batches require an administrative reversal, and approved or finalised batches require an administrative cancellation.",
      };
    if (
      action !== "deleted" &&
      (!input.financeConfirmed || !input.financeReference)
    )
      return {
        status: 400,
        error: "Confirm the finance check and enter the finance reference.",
      };
    const now = new Date();
    const workflow: PayrollWorkflow = {
      ...batch.workflow,
      closure: {
        action,
        userId: actor.id,
        name: fullName(actor),
        at: now.toISOString(),
        reason: input.reason,
        ...(action !== "deleted" && {
          financeReference: input.financeReference,
        }),
      },
    };
    const [saved] = await tx
      .update(batches)
      .set({
        workflow,
        version: batch.version + 1,
        updatedBy: actor.id,
        updatedAt: now,
      })
      .where(eq(batches.id, batch.id))
      .returning();
    await tx
      .update(payroll)
      .set({
        batchId: null,
        version: sql`${payroll.version} + 1`,
      })
      .where(eq(payroll.batchId, batch.id));
    return { batch: saved };
  });
  if ("error" in result) {
    res.status(result.status ?? 409).json({ error: result.error });
    return;
  }
  res.json(presentBatch(result.batch));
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
  const presented = presentBatch(batch);
  if (!batch.workflow.rejected || batch.workflow.closure) {
    res.json(presented);
    return;
  }
  const [replacements, current] = await Promise.all([
    db
      .select({ id: batches.id })
      .from(batches)
      .where(eq(batches.sourceBatchId, batch.id))
      .orderBy(asc(batches.id)),
    req.user!.isPayrollHr && isRecoverySource(batch)
      ? db.select().from(payroll).where(eq(payroll.batchId, batch.id))
      : [],
  ]);
  const entriesById = new Map(current.map((record) => [record.id, record]));
  const entries = batch.records.flatMap(({ id }) => {
    const record = entriesById.get(id);
    return record && record.details.workbookPayment?.status !== "DONE"
      ? [withoutLegacyPayment(record)]
      : [];
  });
  res.json({
    ...presented,
    recovery: {
      entries,
      replacementBatchIds: replacements.map(({ id }) => id),
    },
  });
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
  const result = await payrollTransaction(async (tx) => {
    await tx.execute(lockBatchDecisions);
    const [batch] = await tx
      .select()
      .from(batches)
      .where(eq(batches.id, id.data))
      .for("update");
    if (
      !batch ||
      batch.workflow.closure ||
      batch.version !== parsed.data.version
    )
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
      [parsed.data.step]: payrollSignature(
        actor,
        signedAt,
        signature?.image ?? null,
      ),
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
  const result = await payrollTransaction(async (tx) => {
    await tx.execute(lockBatchDecisions);
    const [batch] = await tx
      .select()
      .from(batches)
      .where(eq(batches.id, id.data))
      .for("update");
    if (
      !batch ||
      batch.workflow.closure ||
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
  const result = await payrollTransaction(async (tx) => {
    await tx.execute(lockBatchDecisions);
    const [batch] = await tx
      .select()
      .from(batches)
      .where(eq(batches.id, id.data))
      .for("update");
    if (
      !batch ||
      batch.workflow.closure ||
      batch.version !== parsed.data.version ||
      batch.workflow.finalised ||
      batch.workflow.rejected ||
      getBatchPayrollStatus(batch) === "DONE"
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
router.post(`${base}/batches/:id/confirm-payment`, async (req, res) => {
  const id = idSchema.safeParse(req.params.id);
  const parsed = z
    .object({ version: versionSchema, paymentDate: z.iso.date() })
    .strict()
    .safeParse(req.body);
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kuala_Lumpur",
  }).format(new Date());
  if (!id.success || !parsed.success || parsed.data.paymentDate > today) {
    res.status(400).json({
      error: "Enter a valid completed payment date, up to and including today.",
    });
    return;
  }
  const result = await payrollTransaction(async (tx) => {
    await tx.execute(lockBatchDecisions);
    const [batch] = await tx
      .select()
      .from(batches)
      .where(eq(batches.id, id.data))
      .for("update");
    if (
      !batch ||
      batch.workflow.closure ||
      batch.version !== parsed.data.version ||
      !batch.workflow.finalised ||
      batch.workflow.rejected ||
      getBatchPayrollStatus(batch) === "DONE"
    ) {
      return {
        status: 409,
        error:
          "Payment can be confirmed once on a current batch sent for payment.",
      };
    }
    const [actor] = await tx
      .select()
      .from(usersTable)
      .where(eq(usersTable.id, req.user!.id));
    if (!actor?.isPayrollHr || actor.status !== "approved") {
      return {
        status: 403,
        error: "Only an authorised HR payroll user can confirm payment.",
      };
    }
    const now = new Date();
    const [saved] = await tx
      .update(batches)
      .set({
        paymentStatus: "DONE",
        paymentDate: parsed.data.paymentDate,
        workflow: {
          ...batch.workflow,
          paymentConfirmed: {
            userId: actor.id,
            name: fullName(actor),
            confirmedAt: now.toISOString(),
            ...(batch.paymentDate &&
            batch.paymentDate !== parsed.data.paymentDate
              ? { previousPaymentDate: batch.paymentDate }
              : {}),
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
});
router.post(`${base}/batches/:id/approve`, (_req, res) => {
  res
    .status(410)
    .json({ error: "Use the four-step report workflow to sign approval." });
});
router.patch(`${base}/batches/:id/payment`, (_req, res) => {
  res.status(410).json({
    error: "Use Send for Payment and Confirm Payment in the report workflow.",
  });
});

async function categoryValues(
  input: CategoryInput,
  current?: typeof categories.$inferSelect,
) {
  const isProject = isProjectCategory({
    ...input,
    isProject: current?.isProject ?? input.isProject,
  });
  const codes = uniqueProjectCodes(
    input.projectCodes ?? current?.projectCodes ?? [],
  );
  const keys = codes.map(projectCodeKey);
  if (!isProject && (keys.length || current?.isProject || input.isProject))
    return undefined;
  const detected = keys.length
    ? await db
        .select()
        .from(projectCodes)
        .where(inArray(projectCodes.key, keys))
        .orderBy(projectCodes.key)
    : [];
  const detectedByKey = new Map(detected.map(({ key, code }) => [key, code]));
  return {
    name: input.name,
    department: input.department,
    isProject,
    projectCodes: codes
      .map((code) => detectedByKey.get(projectCodeKey(code)) ?? code)
      .sort((a, b) => a.localeCompare(b)),
  };
}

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
      const category =
        path === "categories"
          ? await categoryValues(categoryInputSchema.parse(parsed.data))
          : undefined;
      if (path === "categories" && !category) {
        res.status(400).json({
          error: "Project Codes can only be assigned to a Project category.",
        });
        return;
      }
      // Both tables have independent, validated payloads; this union only shares the HTTP flow.
      const rows =
        path === "manpower"
          ? await db
              .insert(manpower)
              .values(manpowerInputSchema.parse(parsed.data))
              .returning()
          : await db.insert(categories).values(category!).returning();
      const row = rows[0];
      res.status(201).json("isProject" in row ? publicCategory(row) : row);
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
      const current =
        path === "categories"
          ? (
              await db
                .select()
                .from(categories)
                .where(
                  and(
                    eq(categories.id, id.data),
                    eq(categories.version, version.data),
                  ),
                )
            )[0]
          : undefined;
      if (path === "categories" && !current) {
        res.status(409).json({
          error: "This record changed or was removed. Refresh and try again.",
        });
        return;
      }
      const category = current
        ? await categoryValues(categoryInputSchema.parse(parsed.data), current)
        : undefined;
      if (current && !category) {
        res.status(400).json({
          error: "Project Codes can only be assigned to a Project category.",
        });
        return;
      }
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
                ...category!,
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
      const row = rows[0];
      res.json("isProject" in row ? publicCategory(row) : row);
    } catch (error) {
      if ((error as { cause?: { code?: string } }).cause?.code === "23505") {
        res.status(409).json({ error: "This category already exists." });
        return;
      }
      throw error;
    }
  });
}

type PayrollTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type StoredPayroll = typeof payroll.$inferSelect;
const lockEntryWrites = sql`SELECT pg_advisory_xact_lock(20261029, 1)`;
const staleGroup =
  "This payroll group changed. Close the editor, refresh the register, and reopen the group.";
const lockedEntry =
  "This payroll entry is locked by a payment batch or recorded payment. Use the existing batch correction process before changing it.";

function payrollScopeKey(
  p: Pick<PayrollInput, "reference" | "year" | "month">,
) {
  return JSON.stringify([projectCodeKey(p.reference), p.year, p.month]);
}

const entryDuplicateToken = z
  .string()
  .regex(/^[a-f0-9]{64}$/)
  .optional();

type EntryComparison = {
  id: number | null;
  details: PayrollStoredDetails;
  grandTotal: string;
};
type PeriodCandidate = EntryComparison & {
  paymentStatus: "PENDING" | "DONE";
};

function entryComparison(
  details: PayrollStoredDetails,
  id: number | null = null,
): EntryComparison {
  return {
    id,
    details,
    grandTotal: calculatePayroll(details).grandTotal.toFixed(2),
  };
}

function samePayment(a: EntryComparison, b: EntryComparison) {
  const date = scheduledEntryDate(a.details);
  if (
    !date ||
    date !== scheduledEntryDate(b.details) ||
    a.grandTotal !== b.grandTotal
  )
    return undefined;
  const nric = payrollNric(a.details.nric);
  if (
    a.details.manpowerId !== b.details.manpowerId &&
    (!nric || nric !== payrollNric(b.details.nric))
  )
    return undefined;
  return matchingPayrollCode(a.details, b.details);
}

async function entriesWithPayPeriods(
  tx: PayrollTransaction,
  entries: EntryComparison[],
): Promise<PeriodCandidate[]> {
  const dated = entries.filter(
    ({ details }) => details.payPeriodStart && details.payPeriodEnd,
  );
  const people = [...new Set(dated.map(({ details }) => details.manpowerId))];
  if (!people.length) return [];
  const identities = [
    ...new Set(
      dated.map(({ details }) => payrollNric(details.nric)).filter(Boolean),
    ),
  ];
  const rows = await tx
    .select({
      id: payroll.id,
      details: payroll.details,
      grandTotal: payroll.grandTotal,
      batchId: payroll.batchId,
      batch: {
        id: batches.id,
        paymentStatus: batches.paymentStatus,
        paymentDate: batches.paymentDate,
        workflow: batches.workflow,
      },
    })
    .from(payroll)
    .leftJoin(batches, and(eq(batches.id, payroll.batchId), openBatch))
    .where(
      and(
        or(
          inArray(payroll.manpowerId, people),
          identities.length
            ? inArray(
                sql<string>`regexp_replace(lower(${payroll.details}->>'nric'), '[^[:alnum:]]', '', 'g')`,
                identities,
              )
            : undefined,
        ),
        sql`${payroll.details}->>'payPeriodStart' IS NOT NULL`,
        sql`${payroll.details}->>'payPeriodEnd' IS NOT NULL`,
      ),
    )
    .orderBy(asc(payroll.id));
  return rows.map(({ batch, ...row }) => ({
    ...row,
    paymentStatus: getPayrollStatus(
      {
        batchId: row.batchId,
        workbookPayment: row.details.workbookPayment,
      },
      batch ?? undefined,
    ),
  }));
}

function periodMatches(
  entry: EntryComparison,
  candidates: PeriodCandidate[],
): PayrollEntryDuplicateWarning["matches"] {
  const selected = entry.details;
  const { payPeriodStart, payPeriodEnd } = selected;
  if (!payPeriodStart || !payPeriodEnd) return [];
  const nric = payrollNric(selected.nric);
  return candidates.flatMap((candidate) => {
    const existing = candidate.details;
    if (
      (selected.manpowerId !== existing.manpowerId &&
        (!nric || nric !== payrollNric(existing.nric))) ||
      selected.categoryId !== existing.categoryId ||
      projectCodeKey(selected.reference) !==
        projectCodeKey(existing.reference) ||
      !existing.payPeriodStart ||
      !existing.payPeriodEnd ||
      existing.payPeriodStart > payPeriodEnd ||
      existing.payPeriodEnd < payPeriodStart
    )
      return [];
    return [
      {
        entryId: candidate.id,
        name: existing.name,
        code: existing.reference,
        grandTotal: candidate.grandTotal,
        overlap: {
          payPeriodStart: existing.payPeriodStart,
          payPeriodEnd: existing.payPeriodEnd,
          year: existing.year,
          month: existing.month,
          status: candidate.paymentStatus,
        },
      },
    ];
  });
}

function paymentMatches(
  selected: EntryComparison,
  candidates: EntryComparison[],
): PayrollEntryDuplicateWarning["matches"] {
  return candidates.flatMap((candidate) => {
    const code = samePayment(selected, candidate);
    return code
      ? [
          {
            entryId: candidate.id,
            name: candidate.details.name,
            code,
            scheduledPaymentDate: scheduledEntryDate(candidate.details)!,
            grandTotal: candidate.grandTotal,
          },
        ]
      : [];
  });
}

async function entriesByPaymentDate(
  tx: PayrollTransaction,
  paymentDates: (string | null)[],
) {
  const dates = [...new Set(paymentDates.filter((date) => date !== null))];
  if (!dates.length) return [];
  const date = sql<string>`CASE WHEN ${payroll.details} ? 'scheduledPaymentDate'
    THEN ${payroll.details}->>'scheduledPaymentDate'
    ELSE ${payroll.details}->'workbookPayment'->>'paymentDate' END`;
  return tx
    .select({
      id: payroll.id,
      details: payroll.details,
      grandTotal: payroll.grandTotal,
    })
    .from(payroll)
    .where(inArray(date, dates))
    .orderBy(asc(payroll.id));
}

function entryWarning(
  actor: number,
  payload: unknown,
  matches: PayrollEntryDuplicateWarning["matches"],
  confirmation?: string,
) {
  if (!matches.length) return undefined;
  const distinct = [
    ...new Map(matches.map((match) => [JSON.stringify(match), match])).values(),
  ];
  const token = createHash("sha256")
    .update(JSON.stringify({ actor, payload, matches: distinct }))
    .digest("hex");
  if (token === confirmation) return undefined;
  return { token, matches: distinct };
}

function sendEntryWarning(
  res: import("express").Response,
  warning: PayrollEntryDuplicateWarning,
) {
  res.status(409).json({
    error: "Potential duplicate payroll entry detected.",
    entryDuplicateWarning: warning,
  });
}

function entryValues(p: PayrollInput, categoryName: string, actor: number) {
  const amounts = calculatePayroll(p);
  return {
    manpowerId: p.manpowerId,
    categoryId: p.categoryId,
    categoryName,
    year: p.year,
    subtotal: amounts.subtotal.toFixed(2),
    grandTotal: amounts.grandTotal.toFixed(2),
    updatedBy: actor,
  };
}

async function updateEntry(
  tx: PayrollTransaction,
  record: StoredPayroll,
  input: PayrollInput,
  categoryName: string,
  actor: number,
) {
  const [row] = await tx
    .update(payroll)
    .set({
      ...entryValues(input, categoryName, actor),
      details: { ...record.details, ...input },
      version: record.version + 1,
      updatedAt: new Date(),
      approvedBy: null,
      approvedByName: null,
      approvedAt: null,
    })
    .where(eq(payroll.id, record.id))
    .returning();
  return withoutLegacyPayment(row);
}

async function mayEditEntry(
  tx: PayrollTransaction,
  record: StoredPayroll,
  isHr: boolean,
) {
  if (record.details.workbookPayment?.status === "DONE") return false;
  if (record.batchId === null) return true;
  if (!isHr) return false;
  const [batch] = await tx
    .select()
    .from(batches)
    .where(eq(batches.id, record.batchId));
  return isRecoverySource(batch);
}

function canRemoveEntry(record: StoredPayroll) {
  return (
    record.batchId === null && record.details.workbookPayment?.status !== "DONE"
  );
}

/* ── ICP to ODOS SRF link (lib/icpSrfSync.ts, @workspace/db/icp-srf) ───── */

function odosFailure(err: unknown) {
  if (err instanceof OdosReadError)
    return { status: err.status, error: err.message };
  throw err;
}

/** The SRF, if it is a Daily Manpower SRF of the category's mapped contract. */
async function checkSrfForCategory(
  categoryId: number,
  srfId: number,
): Promise<
  { srf: OdosSrfOption } | { status: number; error: string }
> {
  const [category] = await db
    .select()
    .from(categories)
    .where(eq(categories.id, categoryId));
  if (!category)
    return { status: 400, error: "Select an existing contract or project." };
  if (!category.odosContractId)
    return {
      status: 400,
      error:
        "This category is not mapped to a Contract Management contract. Map it in Reference Lists, or choose No SRF.",
    };
  let srfs: OdosSrfOption[];
  try {
    srfs = await fetchOdosSrfs(category.odosContractId);
  } catch (err) {
    return odosFailure(err);
  }
  const srf = srfs.find((s) => s.id === srfId);
  if (!srf)
    return {
      status: 409,
      error:
        "That SRF is not a Daily Manpower SRF of this contract in Contract Management. Refresh and pick again.",
    };
  return { srf };
}

function groupOdosSrf(
  srf: OdosSrfOption,
  actor: Pick<UserRow, "firstName" | "lastName">,
  previousTotal: string | null,
): GroupOdosSrf {
  const by = fullName(actor);
  const at = new Date().toISOString();
  return {
    id: srf.id,
    contractId: srf.contractId,
    reference: odosSrfReference(srf),
    contractLabel: srf.contractLabel,
    runningNumber: srf.runningNumber,
    linkedBy: by,
    linkedAt: at,
    additional:
      previousTotal === null
        ? null
        : { confirmedBy: by, confirmedAt: at, previousTotal },
  };
}

/**
 * Has another payroll group already been linked to this SRF? Then HR must
 * confirm this one is an additional payment (Jason, 15 Dec 2026). The token
 * covers what HR was shown, so a change in between asks again.
 */
async function srfRepeatCheck(
  tx: PayrollTransaction,
  actor: number,
  srf: Pick<OdosSrfOption, "id" | "srfReference">,
  exceptGroupId: number | null,
  confirmation: string | undefined,
): Promise<
  { warning: IcpSrfRepeatWarning } | { previousTotal: string | null }
> {
  const rows = (await icpEntryRows(tx, [srf.id])).filter(
    (r) => r.groupId !== exceptGroupId,
  );
  const others = await tx
    .select({
      id: groups.id,
      reference: groups.reference,
      year: groups.year,
      month: groups.month,
      category: categories.name,
    })
    .from(groups)
    .innerJoin(categories, eq(categories.id, groups.categoryId))
    .where(eq(groups.odosSrfId, srf.id))
    .orderBy(asc(groups.id));
  const earlier = others.filter((g) => g.id !== exceptGroupId);
  if (!earlier.length) return { previousTotal: null };
  const matches = earlier.map((g) => {
    const mine = rows.filter((r) => r.groupId === g.id);
    const cents = mine.reduce((n, r) => n + Math.round(Number(r.grandTotal) * 100), 0);
    const stage = mine.some((r) => r.stage === "paid")
      ? ("paid" as const)
      : mine.some((r) => r.stage === "approved")
        ? ("approved" as const)
        : ("preparing" as const);
    return {
      groupId: g.id,
      reference: g.reference,
      category: g.category,
      year: g.year,
      month: g.month,
      workers: new Set(mine.map((r) => r.manpowerId)).size,
      total: (cents / 100).toFixed(2),
      stage,
    };
  });
  const previousTotal = (
    matches.reduce((n, m) => n + Math.round(Number(m.total) * 100), 0) / 100
  ).toFixed(2);
  const token = createHash("sha256")
    .update(JSON.stringify({ actor, srf: srf.id, matches }))
    .digest("hex");
  if (token === confirmation) return { previousTotal };
  return {
    warning: {
      token,
      srf: { id: srf.id, reference: odosSrfReference({ id: srf.id, srfReference: srf.srfReference }) },
      previousTotal,
      matches,
    },
  };
}

function sendSrfWarning(
  res: import("express").Response,
  warning: IcpSrfRepeatWarning,
) {
  res.status(409).json({
    error: "This SRF already has independent contractor payroll.",
    srfRepeatWarning: warning,
  });
}

const groupPayload = z
  .object({
    scope: payrollGroupScopeSchema,
    duplicateConfirmation: entryDuplicateToken,
    // New groups only: the ODOS SRF HR picked. Omitted or null is No SRF.
    srf: icpSrfPickSchema.nullable().optional(),
    srfRepeatConfirmation: icpRepeatToken,
    base: z
      .array(z.object({ id: idSchema, version: versionSchema }).strict())
      .max(1000)
      .optional(),
    entries: z
      .array(
        z
          .object({ id: idSchema.optional(), input: payrollInputSchema })
          .strict(),
      )
      .max(1000),
  })
  .strict();

for (const method of ["post", "put"] as const) {
  router[method](
    `${base}/groups${method === "put" ? "/:id" : ""}`,
    async (req, res) => {
      const parsed = groupPayload.safeParse(req.body);
      const id = idSchema.safeParse(
        "id" in req.params ? req.params.id : undefined,
      );
      if (!parsed.success) {
        res.status(400).json({ error: z.prettifyError(parsed.error) });
        return;
      }
      const {
        scope,
        entries,
        base: original,
        duplicateConfirmation,
        srf: srfPick,
        srfRepeatConfirmation,
      } = parsed.data;
      const updating = method === "put";
      if (updating && srfPick) {
        res.status(400).json({
          error:
            "Change a group's SRF with Link SRF on the group, not while editing its manpower.",
        });
        return;
      }
      if (
        updating
          ? !id.success || !original
          : original ||
            !entries.length ||
            entries.some((row) => row.id !== undefined)
      ) {
        res.status(400).json({
          error: "Provide a valid group and its current register entries.",
        });
        return;
      }
      if (
        entries.some(
          ({ input }) =>
            input.categoryId !== scope.categoryId ||
            payrollScopeKey(input) !== payrollScopeKey(scope),
        )
      ) {
        res.status(400).json({
          error:
            "All manpower must share the group's contract, reference and payroll month.",
        });
        return;
      }
      const actor = req.user!;
      // The SRF is checked against ODOS before any lock is taken: ODOS may be
      // asleep, and a payroll lock must not wait on the network.
      let pickedSrf: OdosSrfOption | null = null;
      if (srfPick) {
        const checked = await checkSrfForCategory(scope.categoryId, srfPick.id);
        if ("error" in checked) {
          res.status(checked.status).json({ error: checked.error });
          return;
        }
        pickedSrf = checked.srf;
        if (
          projectCodeKey(scope.reference) !==
          projectCodeKey(odosSrfReference(pickedSrf))
        ) {
          res.status(409).json({
            error:
              "This SRF's reference changed in Contract Management. Pick the SRF again.",
          });
          return;
        }
      }
      const result = await payrollTransaction(async (tx) => {
        await tx.execute(lockEntryWrites);
        await tx.execute(lockBatchDecisions);
        const [category] = await tx
          .select()
          .from(categories)
          .where(eq(categories.id, scope.categoryId));
        if (!category)
          return {
            status: 400,
            error: "Select an existing contract or project.",
          };
        const [group] = await tx
          .select()
          .from(groups)
          .where(
            and(
              eq(groups.categoryId, scope.categoryId),
              eq(groups.referenceKey, projectCodeKey(scope.reference)),
              eq(groups.year, scope.year),
              eq(groups.month, scope.month),
            ),
          );
        if (!updating && group)
          return {
            status: 409,
            error:
              "A payroll group already exists for this contract, reference and period. Open the existing group to add manpower.",
          };
        if (updating && group?.id !== id.data)
          return { status: 409, error: staleGroup };
        const current = group
          ? await tx
              .select()
              .from(payroll)
              .where(eq(payroll.groupId, group.id))
              .orderBy(asc(payroll.id))
              .for("update")
          : [];
        const byId = new Map(current.map((row) => [row.id, row]));
        const versions = new Map(original?.map((row) => [row.id, row.version]));
        const kept = new Set(
          entries.flatMap((entry) =>
            entry.id === undefined ? [] : [entry.id],
          ),
        );
        if (
          versions.size !== current.length ||
          versions.size !== (original?.length ?? 0) ||
          current.some((row) => versions.get(row.id) !== row.version) ||
          kept.size !==
            entries.filter((entry) => entry.id !== undefined).length ||
          [...kept].some((entryId) => !byId.has(entryId))
        ) {
          return { status: 409, error: staleGroup };
        }
        const removed = current.filter((row) => !kept.has(row.id));
        if (removed.some((row) => !canRemoveEntry(row)))
          return { status: 409, error: lockedEntry };
        const reference = group?.reference ?? scope.reference;
        const changes = entries.map(({ id: entryId, input }) => {
          const row = entryId === undefined ? undefined : byId.get(entryId);
          const normalized = { ...input, reference };
          return {
            row,
            input: normalized,
            changed:
              !row ||
              Object.entries(normalized).some(
                ([key, value]) =>
                  row.details[key as keyof PayrollInput] !== value,
              ),
          };
        });
        for (const { row, input, changed } of changes) {
          if (
            (!row || row.details.payPeriodStart) &&
            !newPayrollInputSchema.safeParse(input).success
          )
            return {
              status: 400,
              error: "Pay Period Start Date and End Date are required.",
            };
          if (
            row &&
            changed &&
            !(await mayEditEntry(tx, row, actor.isPayrollHr))
          ) {
            return { status: 409, error: lockedEntry };
          }
        }
        const ids = [...new Set(entries.map(({ input }) => input.manpowerId))];
        const people = ids.length
          ? await tx.select().from(manpower).where(inArray(manpower.id, ids))
          : [];
        if (people.length !== ids.length)
          return {
            status: 400,
            error: "Select existing manpower for each payroll entry.",
          };
        const final = changes.map(({ row, input, changed }) =>
          row && !changed
            ? row
            : entryComparison({ ...row?.details, ...input }, row?.id),
        );
        const checking = final.map((entry, index) => {
          const row = changes[index].row;
          return (
            !entry.details.payPeriodStart &&
            (!row || (changes[index].changed && !samePayment(entry, row)))
          );
        });
        const others = (
          await entriesByPaymentDate(
            tx,
            final
              .filter((_, index) => checking[index])
              .map(({ details }) => scheduledEntryDate(details)),
          )
        ).filter((row) => !byId.has(row.id));
        const matches = final.flatMap((entry, index) =>
          checking[index]
            ? paymentMatches(entry, [
                ...others,
                ...final.filter(
                  (_, other) =>
                    other !== index && (other < index || !checking[other]),
                ),
              ])
            : [],
        );
        const changedEntries = final.filter(
          (_, index) => changes[index].changed,
        );
        const replaced = new Set([
          ...removed.map(({ id }) => id),
          ...changedEntries.map(({ id }) => id),
        ]);
        const periodCandidates = (
          await entriesWithPayPeriods(tx, changedEntries)
        ).filter(({ id }) => !replaced.has(id));
        changedEntries.forEach((entry, index) => {
          matches.push(
            ...periodMatches(entry, [
              ...periodCandidates,
              ...changedEntries.slice(0, index).map((candidate) => ({
                ...candidate,
                paymentStatus: "PENDING" as const,
              })),
            ]),
          );
        });
        // The SRF question comes first: the group dialog answers it, and the
        // entry duplicate confirmation that may follow resends both tokens.
        let odosSrf: GroupOdosSrf | null = null;
        if (pickedSrf) {
          const repeat = await srfRepeatCheck(
            tx,
            actor.id,
            pickedSrf,
            null,
            srfRepeatConfirmation,
          );
          if ("warning" in repeat) return { srfWarning: repeat.warning };
          odosSrf = groupOdosSrf(pickedSrf, actor, repeat.previousTotal);
        }
        const warning = entryWarning(
          actor.id,
          { scope, entries, original },
          matches,
          duplicateConfirmation,
        );
        if (warning) return { warning };
        const [savedGroup] = group
          ? [group]
          : await tx
              .insert(groups)
              .values({
                ...scope,
                referenceKey: projectCodeKey(scope.reference),
                odosSrfId: pickedSrf?.id ?? null,
                odosSrf,
              })
              .returning();
        if (removed.length)
          await tx.delete(payroll).where(
            inArray(
              payroll.id,
              removed.map((row) => row.id),
            ),
          );
        for (const { row, input, changed } of changes) {
          if (row) {
            if (changed)
              await updateEntry(tx, row, input, row.categoryName, actor.id);
          } else {
            await tx.insert(payroll).values({
              ...entryValues(input, category.name, actor.id),
              groupId: savedGroup.id,
              details: input,
              createdBy: actor.id,
            });
          }
        }
        if (!entries.length)
          await tx.delete(groups).where(eq(groups.id, savedGroup.id));
        return { id: savedGroup.id };
      });
      if (result.warning) return sendEntryWarning(res, result.warning);
      if (result.srfWarning) return sendSrfWarning(res, result.srfWarning);
      if ("error" in result) {
        res.status(result.status ?? 409).json({ error: result.error });
        return;
      }
      res.status(updating ? 200 : 201).json(result);
    },
  );
}

for (const method of ["post", "put"] as const) {
  router[method](
    `${base}/records${method === "put" ? "/:id" : ""}`,
    async (req, res) => {
      const updating = method === "put";
      const id = idSchema.safeParse(
        "id" in req.params ? req.params.id : undefined,
      );
      const version = versionSchema.safeParse(req.body?.version);
      const { duplicateConfirmation, ...body } = req.body ?? {};
      const confirmation = entryDuplicateToken.safeParse(duplicateConfirmation);
      const parsed = updating
        ? payrollInputSchema.safeParse(body.input)
        : newPayrollInputSchema.safeParse(body);
      if (
        !parsed.success ||
        !confirmation.success ||
        (updating && (!id.success || !version.success))
      ) {
        res.status(400).json({
          error: parsed.success
            ? "Invalid record, version or duplicate confirmation."
            : z.prettifyError(parsed.error),
        });
        return;
      }
      const input = parsed.data;
      const actor = req.user!;
      const result = await payrollTransaction(async (tx) => {
        await tx.execute(lockEntryWrites);
        await tx.execute(lockBatchDecisions);
        const [record] = updating
          ? await tx
              .select()
              .from(payroll)
              .where(eq(payroll.id, id.data!))
              .for("update")
          : [];
        if (updating && (!record || record.version !== version.data)) {
          return {
            status: 409,
            error:
              "This payroll changed or was removed. Refresh before editing.",
          };
        }
        if (record?.groupId)
          return {
            status: 409,
            error: "Open the payroll group to edit this entry.",
          };
        if (record && !(await mayEditEntry(tx, record, actor.isPayrollHr)))
          return { status: 409, error: lockedEntry };
        if (record?.details.payPeriodStart && !input.payPeriodStart)
          return {
            status: 400,
            error: "Pay Period Start Date and End Date are required.",
          };
        const [category] = await tx
          .select()
          .from(categories)
          .where(eq(categories.id, input.categoryId));
        const [person] = await tx
          .select({ id: manpower.id })
          .from(manpower)
          .where(eq(manpower.id, input.manpowerId));
        if (!category || !person)
          return {
            status: 400,
            error: "Select an existing manpower record and category.",
          };
        const entry = entryComparison(
          { ...record?.details, ...input },
          record?.id,
        );
        const periodCandidates = await entriesWithPayPeriods(tx, [entry]);
        const matches = periodMatches(
          entry,
          periodCandidates.filter((row) => row.id !== record?.id),
        );
        if (!input.payPeriodStart && record && !samePayment(entry, record)) {
          const candidates = await entriesByPaymentDate(tx, [
            scheduledEntryDate(entry.details),
          ]);
          matches.push(
            ...paymentMatches(
              entry,
              candidates.filter((row) => row.id !== record?.id),
            ),
          );
        }
        const warning = entryWarning(
          actor.id,
          { id: record?.id, version: version.data, input },
          matches,
          confirmation.data,
        );
        if (warning) return { warning };
        if (record)
          return {
            row: await updateEntry(tx, record, input, category.name, actor.id),
          };
        const [row] = await tx
          .insert(payroll)
          .values({
            ...entryValues(input, category.name, actor.id),
            details: input,
            createdBy: actor.id,
          })
          .returning();
        return { row };
      });
      if (result.warning) return sendEntryWarning(res, result.warning);
      if ("error" in result) {
        res.status(result.status ?? 409).json({ error: result.error });
        return;
      }
      res.status(updating ? 200 : 201).json(result.row);
    },
  );
}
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
        isNull(payroll.groupId),
        sql`(${payroll.details}->'workbookPayment'->>'status') IS DISTINCT FROM 'DONE'`,
      ),
    )
    .returning({ id: payroll.id });
  if (!removed.length) {
    res.status(409).json({
      error:
        "This payroll changed, was removed, is locked by payment, or belongs to a payroll group. Use the group editor to remove grouped entries.",
    });
    return;
  }
  res.status(204).end();
});

// Workbook imports preserve recorded totals and payment periods, with a stable key
// for each source row so importing the same rows again cannot double the payroll.
const importDetailSchema = z
  .object(payrollInputSchema.shape)
  .omit({
    manpowerId: true,
    categoryId: true,
    payPeriodStart: true,
    payPeriodEnd: true,
  })
  .refine(
    (input) =>
      payrollInputSchema.safeParse({ ...input, manpowerId: 1, categoryId: 1 })
        .success,
    "Invalid payroll calculation or payment details.",
  );
const importSchema = z
  .object({
    duplicateConfirmation: entryDuplicateToken,
    manpower: z.array(manpowerInputSchema).max(5000),
    categories: z
      .array(categoryInputSchema.pick({ name: true, department: true }))
      .max(500),
    records: z
      .array(
        z
          .object({
            sourceKey: z.string().min(1).max(200),
            legacySourceKey: z.string().min(1).max(200).optional(),
            workbookPayment: payrollWorkbookPaymentSchema.optional(),
            categoryName: z.string().trim().min(1).max(250),
            projectCode: projectCodeSchema.optional(),
            details: importDetailSchema,
          })
          .strict(),
      )
      .max(5000),
    paymentUpdates: z
      .array(
        z
          .object({
            sourceKey: z.string().min(1).max(200),
            legacySourceKey: z.string().min(1).max(200),
            workbookPayment: payrollWorkbookPaymentSchema,
            categoryName: z.string().trim().min(1).max(250),
            projectCode: projectCodeSchema.optional(),
            ...importDetailSchema.shape,
          })
          .pick({
            sourceKey: true,
            legacySourceKey: true,
            workbookPayment: true,
            categoryName: true,
            projectCode: true,
            name: true,
            nric: true,
            reference: true,
            year: true,
            month: true,
          })
          .strict(),
      )
      .max(5000)
      .default([]),
  })
  .strict();
const identity = (p: { name: string; nric: string }) => {
  const nric = payrollNric(p.nric);
  return nric ? `ic:${nric}` : `name:${p.name.trim().toLowerCase()}`;
};
const storedSourceKey = (key: string) =>
  createHash("sha256").update(key).digest("hex");
function importLineIdentity(
  row: Pick<
    PayrollRecord["details"],
    "name" | "nric" | "reference" | "month" | "year"
  >,
  categoryName: string,
) {
  return JSON.stringify([
    identity(row),
    row.name.trim().toLowerCase(),
    row.reference.trim().toLowerCase(),
    categoryName.trim().toLowerCase(),
    row.year,
    row.month,
  ]);
}
class ImportDuplicateWarning extends Error {
  constructor(readonly warning: PayrollEntryDuplicateWarning) {
    super("Potential duplicate payroll entry detected.");
  }
}

router.post(`${base}/import`, async (req, res) => {
  const parsed = importSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: z.prettifyError(parsed.error) });
    return;
  }
  const { duplicateConfirmation, ...data } = parsed.data;
  const importing = payrollTransaction(async (tx) => {
    // Serialize imports to prevent duplicate directory entries under simultaneous uploads.
    await tx.execute(lockEntryWrites);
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
      skipped = 0,
      paymentsUpdated = 0,
      needsReview = 0;
    const lines = [
      ...data.records.map((record) => ({
        ...record,
        matchKey: importLineIdentity(record.details, record.categoryName),
        amount: calculatePayroll(record.details).grandTotal,
        date:
          record.details.scheduledPaymentDate === undefined
            ? (record.workbookPayment?.paymentDate ?? null)
            : record.details.scheduledPaymentDate,
      })),
      ...data.paymentUpdates.map((record) => ({
        ...record,
        matchKey: importLineIdentity(record, record.categoryName),
      })),
    ];
    type StoredLine = typeof payroll.$inferSelect;
    const hasLegacyKeys = lines.some((line) => line.legacySourceKey);
    const dateSourceKey = (line: (typeof lines)[number]) =>
      "date" in line && line.date
        ? storedSourceKey(JSON.stringify([line.sourceKey, line.date]))
        : undefined;
    const keys = [
      ...new Set(
        lines.flatMap((line) =>
          [
            storedSourceKey(line.sourceKey),
            dateSourceKey(line),
            line.legacySourceKey && storedSourceKey(line.legacySourceKey),
          ].filter((key): key is string => Boolean(key)),
        ),
      ),
    ];
    const years = [
      ...new Set([
        ...data.records.map(({ details }) => details.year),
        ...data.paymentUpdates.map(({ year }) => year),
      ]),
    ];
    const existing = years.length
      ? await tx
          .select()
          .from(payroll)
          .where(
            hasLegacyKeys
              ? or(
                  inArray(payroll.sourceKey, keys),
                  and(
                    inArray(payroll.year, years),
                    sql`${payroll.sourceKey} IS NOT NULL`,
                  ),
                )
              : inArray(payroll.sourceKey, keys),
          )
          .orderBy(asc(payroll.id))
          .for("update")
      : [];
    const insertedIds = new Set<number>();
    const byKey = new Map<string, StoredLine>();
    for (const row of existing) {
      if (row.sourceKey) byKey.set(row.sourceKey, row);
      if (row.details.workbookPayment?.sourceKey)
        byKey.set(row.details.workbookPayment.sourceKey, row);
    }
    function sourceMatch(line: (typeof lines)[number]) {
      const datedKey = dateSourceKey(line);
      const dated = datedKey ? byKey.get(datedKey) : undefined;
      if (dated) return { row: dated, sourceKey: datedKey! };
      const sourceKey = storedSourceKey(line.sourceKey);
      const row =
        byKey.get(sourceKey) ??
        (line.legacySourceKey
          ? byKey.get(storedSourceKey(line.legacySourceKey))
          : undefined);
      const previousDate = row && scheduledEntryDate(row.details);
      // A workbook source key omits dates so later payment evidence can update a
      // row. Two different populated dates can also be separate payments.
      if (
        row &&
        datedKey &&
        "date" in line &&
        previousDate &&
        previousDate !== line.date &&
        (line.details.scheduledPaymentDate !== undefined ||
          row.details.workbookPayment?.status === line.workbookPayment?.status)
      ) {
        return { row: undefined, sourceKey: datedKey };
      }
      return { row, sourceKey };
    }
    const exact = lines.map((line) => sourceMatch(line).row);
    const reserved = new Set(exact.flatMap((row) => (row ? [row.id] : [])));
    const unmatchedByIdentity = new Map<string, number>();
    lines.forEach((line, index) => {
      if (!exact[index])
        unmatchedByIdentity.set(
          line.matchKey,
          (unmatchedByIdentity.get(line.matchKey) ?? 0) + 1,
        );
    });
    const legacyByIdentity = new Map<string, StoredLine[]>();
    for (const row of existing) {
      if (
        reserved.has(row.id) ||
        row.details.workbookPayment?.sourceKey ||
        !/^[0-9a-f]{64}$/.test(row.sourceKey ?? "")
      )
        continue;
      const key = importLineIdentity(row.details, row.categoryName);
      const group = legacyByIdentity.get(key);
      if (group) group.push(row);
      else legacyByIdentity.set(key, [row]);
    }
    for (const c of data.categories) {
      if (!refs.has(c.name.toLowerCase())) {
        const [row] = await tx
          .insert(categories)
          .values({ ...c, isProject: isProjectCategory(c) })
          .returning();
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
    const detectedCodes = new Map<string, { key: string; code: string }>();
    const rememberCode = (code: string) => {
      const key = projectCodeKey(code);
      if (!detectedCodes.has(key)) detectedCodes.set(key, { key, code });
    };
    for (const r of lines) {
      const { row: sourceRow, sourceKey } = sourceMatch(r);
      const category = refs.get(r.categoryName.toLowerCase());
      const projectCode =
        category && isProjectCategory(category) ? r.projectCode : undefined;
      const candidates =
        !sourceRow &&
        r.legacySourceKey &&
        sourceKey === storedSourceKey(r.sourceKey)
          ? (legacyByIdentity.get(r.matchKey) ?? []).filter(
              (row) =>
                !reserved.has(row.id) &&
                (!("amount" in r) ||
                  (Number(row.grandTotal) === r.amount &&
                    (!r.date ||
                      !scheduledEntryDate(row.details) ||
                      scheduledEntryDate(row.details) === r.date))),
            )
          : [];
      if (
        candidates.length &&
        (candidates.length > 1 || unmatchedByIdentity.get(r.matchKey) !== 1)
      ) {
        needsReview++;
        continue;
      }
      const matched = sourceRow ?? candidates[0];
      if (matched) {
        reserved.add(matched.id);
        const input = r.workbookPayment;
        const previous = matched.details.workbookPayment;
        const backfillCode =
          projectCode &&
          matched.categoryId === category?.id &&
          !matched.details.projectCode
            ? projectCode
            : undefined;
        let paymentUpdate: typeof previous;
        if (
          input &&
          (!previous?.sourceKey || previous.sourceKey === sourceKey)
        ) {
          // Workbook evidence is independent of the workflow's confirmed date.
          const keepDone = previous?.status === "DONE";
          const payment = {
            status: keepDone
              ? ("DONE" as const)
              : (input.status ?? previous?.status ?? null),
            paymentDate: keepDone
              ? (previous.paymentDate ??
                (input.status === "DONE" ? input.paymentDate : null))
              : input.status === "DONE"
                ? input.paymentDate
                : (input.paymentDate ?? previous?.paymentDate ?? null),
            sourceKey,
          };
          if (
            previous?.status !== payment.status ||
            previous?.paymentDate !== payment.paymentDate ||
            previous?.sourceKey !== sourceKey
          ) {
            paymentUpdate = payment;
          }
        }
        if (paymentUpdate || backfillCode) {
          const details = {
            ...matched.details,
            ...(paymentUpdate ? { workbookPayment: paymentUpdate } : {}),
            ...(backfillCode ? { projectCode: backfillCode } : {}),
          };
          await tx
            .update(payroll)
            .set({
              details,
              updatedBy: req.user!.id,
              updatedAt: new Date(),
              version: sql`${payroll.version} + 1`,
            })
            .where(eq(payroll.id, matched.id));
          matched.details = details;
          if (paymentUpdate) byKey.set(sourceKey, matched);
          if (backfillCode) rememberCode(backfillCode);
        }
        if (paymentUpdate) paymentsUpdated++;
        else skipped++;
        continue;
      }
      if (!("details" in r)) {
        needsReview++;
        continue;
      }
      const person = people.get(identity(r.details));
      if (!person || !category)
        throw new Error("Import category or manpower is missing.");
      const details = payrollInputSchema.parse({
        ...r.details,
        manpowerId: person.id,
        categoryId: category.id,
      });
      const storedDetails = {
        ...details,
        ...(r.workbookPayment
          ? { workbookPayment: { ...r.workbookPayment, sourceKey } }
          : {}),
        ...(projectCode ? { projectCode } : {}),
      };
      const amounts = calculatePayroll(details);
      const [inserted] = await tx
        .insert(payroll)
        .values({
          manpowerId: person.id,
          categoryId: category.id,
          categoryName: category.name,
          details: storedDetails,
          year: details.year,
          subtotal: amounts.subtotal.toFixed(2),
          grandTotal: amounts.grandTotal.toFixed(2),
          sourceKey,
          createdBy: req.user!.id,
          updatedBy: req.user!.id,
        })
        .onConflictDoNothing({ target: payroll.sourceKey })
        .returning();
      if (inserted) {
        byKey.set(sourceKey, inserted);
        insertedIds.add(inserted.id);
        added++;
        if (projectCode) rememberCode(projectCode);
      } else skipped++;
    }
    const payments = insertedIds.size
      ? await entriesByPaymentDate(
          tx,
          lines.flatMap((line) => ("date" in line ? [line.date] : [])),
        )
      : [];
    const existingPayments = payments.filter(
      (candidate) => !insertedIds.has(candidate.id),
    );
    const duplicateMatches = payments.flatMap((entry) => {
      // Rows without an NRIC only have a name-based directory association.
      if (!insertedIds.has(entry.id) || !payrollNric(entry.details.nric))
        return [];
      const earlier = payments.find(
        (candidate) =>
          candidate.id < entry.id &&
          insertedIds.has(candidate.id) &&
          samePayment(entry, candidate),
      );
      return paymentMatches(
        entry,
        earlier
          ? [...existingPayments, { ...earlier, id: null }]
          : existingPayments,
      );
    });
    const warning = entryWarning(
      req.user!.id,
      data,
      duplicateMatches,
      duplicateConfirmation,
    );
    if (warning) throw new ImportDuplicateWarning(warning);
    if (detectedCodes.size)
      await tx
        .insert(projectCodes)
        .values([...detectedCodes.values()])
        .onConflictDoNothing();
    return {
      added,
      skipped,
      paymentsUpdated,
      needsReview,
      peopleAdded,
      categoriesAdded,
    };
  });
  const result = await importing.catch((error: unknown) => {
    if (error instanceof ImportDuplicateWarning) return error;
    throw error;
  });
  if (result instanceof ImportDuplicateWarning)
    return sendEntryWarning(res, result.warning);
  res.json(result);
});
/* ── ICP to ODOS SRF link: endpoints ─────────────────────────────────── */

/** CM master contracts, for mapping a category. */
router.get(`${base}/odos/contracts`, async (_req, res) => {
  try {
    res.json({ contracts: await fetchOdosContracts() });
  } catch (err) {
    const f = odosFailure(err);
    res.status(f.status).json({ error: f.error });
  }
});

const categoryContractInput = z
  .object({
    version: versionSchema,
    contractId: idSchema.nullable(),
  })
  .strict();

/** Map a category to a CM contract, or clear the mapping. */
router.put(`${base}/categories/:id/odos-contract`, async (req, res) => {
  const id = idSchema.safeParse(req.params.id);
  const parsed = categoryContractInput.safeParse(req.body);
  if (!id.success || !parsed.success) {
    res.status(400).json({ error: "Choose a contract and send the category version." });
    return;
  }
  let label: string | null = null;
  if (parsed.data.contractId !== null) {
    let contracts;
    try {
      contracts = await fetchOdosContracts();
    } catch (err) {
      const f = odosFailure(err);
      res.status(f.status).json({ error: f.error });
      return;
    }
    const contract = contracts.find((c) => c.id === parsed.data.contractId);
    if (!contract) {
      res.status(409).json({ error: "That contract is not in Contract Management any more. Refresh the list." });
      return;
    }
    label = contract.label;
  }
  const [row] = await db
    .update(categories)
    .set({
      odosContractId: parsed.data.contractId,
      odosContractLabel: label,
      version: parsed.data.version + 1,
    })
    .where(and(eq(categories.id, id.data), eq(categories.version, parsed.data.version)))
    .returning();
  if (!row) {
    res.status(409).json({ error: "This category changed. Refresh and try again." });
    return;
  }
  res.json(publicCategory(row));
});

function totalsBySrf(records: ReturnType<typeof icpSrfRecords>) {
  return (srf: OdosSrfOption): OdosSrfOption => {
    const r = records.get(srf.id);
    return r
      ? { ...srf, icp: { preparing: r.preparing, approved: r.approved, paid: r.paid } }
      : srf;
  };
}

/** The mapped contract's Daily Manpower SRFs, with HRMS's own ICP totals. */
router.get(`${base}/odos/srfs`, async (req, res) => {
  const categoryId = idSchema.safeParse(req.query.categoryId);
  if (!categoryId.success) {
    res.status(400).json({ error: "categoryId is required." });
    return;
  }
  const [category] = await db
    .select()
    .from(categories)
    .where(eq(categories.id, categoryId.data));
  if (!category?.odosContractId) {
    res.json({ mapped: false, srfs: [] });
    return;
  }
  let srfs: OdosSrfOption[];
  try {
    srfs = await fetchOdosSrfs(category.odosContractId);
  } catch (err) {
    const f = odosFailure(err);
    res.status(f.status).json({ error: f.error });
    return;
  }
  const records = icpSrfRecords(await icpEntryRows(db, srfs.map((s) => s.id)));
  res.json({
    mapped: true,
    contractLabel: category.odosContractLabel,
    cmOrigin: odosOrigin(),
    srfs: srfs.map(totalsBySrf(records)),
  });
});

const linkInput = z
  .object({
    srf: icpSrfPickSchema.nullable(),
    srfRepeatConfirmation: icpRepeatToken,
  })
  .strict();

/**
 * Link an existing group to an SRF (older groups, the matching tool), move
 * it, or clear it. HR payroll users only. The group's reference text, its
 * entries and payslips are not changed. Once any entry is approved or paid,
 * an SRF link can be added but not moved or removed: that cost has reached
 * Contract Management and changing it needs the batch corrected first.
 */
router.post(`${base}/groups/:id/odos-srf`, async (req, res) => {
  const id = idSchema.safeParse(req.params.id);
  const parsed = linkInput.safeParse(req.body);
  if (!id.success || !parsed.success) {
    res.status(400).json({ error: "Choose an SRF or No SRF." });
    return;
  }
  const actor = req.user!;
  if (!actor.isPayrollHr) {
    res.status(403).json({ error: "Only HR payroll users can link payroll groups to SRFs." });
    return;
  }
  const [group] = await db.select().from(groups).where(eq(groups.id, id.data));
  if (!group) {
    res.status(404).json({ error: "This payroll group no longer exists." });
    return;
  }
  let picked: OdosSrfOption | null = null;
  if (parsed.data.srf) {
    const checked = await checkSrfForCategory(group.categoryId, parsed.data.srf.id);
    if ("error" in checked) {
      res.status(checked.status).json({ error: checked.error });
      return;
    }
    picked = checked.srf;
  }
  const result = await payrollTransaction(async (tx) => {
    await tx.execute(lockEntryWrites);
    await tx.execute(lockBatchDecisions);
    const [current] = await tx
      .select()
      .from(groups)
      .where(eq(groups.id, id.data))
      .for("update");
    if (!current) return { status: 404, error: "This payroll group no longer exists." };
    if ((current.odosSrfId ?? null) === (picked?.id ?? null))
      return { group: current };
    if (current.odosSrfId !== null) {
      const counted = (await icpEntryRows(tx, [current.odosSrfId])).some(
        (r) => r.groupId === current.id && r.stage !== "preparing",
      );
      if (counted)
        return {
          status: 409,
          error:
            "This group's payroll is already approved or paid against its SRF. Correct the batch first, then change the SRF.",
        };
    }
    let odosSrf: GroupOdosSrf | null = null;
    if (picked) {
      const repeat = await srfRepeatCheck(
        tx,
        actor.id,
        picked,
        current.id,
        parsed.data.srfRepeatConfirmation,
      );
      if ("warning" in repeat) return { srfWarning: repeat.warning };
      odosSrf = groupOdosSrf(picked, actor, repeat.previousTotal);
    }
    const [saved] = await tx
      .update(groups)
      .set({ odosSrfId: picked?.id ?? null, odosSrf })
      .where(eq(groups.id, current.id))
      .returning();
    return { group: saved };
  });
  if ("srfWarning" in result && result.srfWarning)
    return sendSrfWarning(res, result.srfWarning);
  if ("error" in result) {
    res.status(result.status ?? 409).json({ error: result.error });
    return;
  }
  const { referenceKey: _key, ...scope } = result.group!;
  res.json(scope);
});

/**
 * The margin panel on a batch: per linked SRF, this batch's payroll, what
 * is already approved or paid elsewhere, the Misc Cost on top, and the
 * margin against the SRF claim. Reviewer, Approver and HR only (Jason,
 * 15 Dec 2026); super admins too. Never printed on the report.
 */
router.get(`${base}/batches/:id/srf-margins`, async (req, res) => {
  const id = idSchema.safeParse(req.params.id);
  if (!id.success) {
    res.status(400).json({ error: "Invalid batch." });
    return;
  }
  const [batch] = await db.select().from(batches).where(eq(batches.id, id.data));
  if (!batch) {
    res.status(404).json({ error: "Batch not found." });
    return;
  }
  const actor = req.user!;
  const assigned = batch.workflow.assigned;
  const allowed =
    actor.isPayrollHr ||
    actor.role === "super_admin" ||
    assigned?.reviewer?.userId === actor.id ||
    assigned?.approver?.userId === actor.id ||
    // Batches from before assignment: any reviewer, any Management approver.
    (!assigned && actor.isManagement);
  const body: IcpBatchMargins = { allowed, odosError: null, srfs: [] };
  if (!allowed) {
    res.json(body);
    return;
  }
  const inBatch = await db
    .select({ id: payroll.id })
    .from(payroll)
    .where(eq(payroll.batchId, batch.id));
  const inBatchIds = new Set(inBatch.map((r) => r.id));
  const linked = await db
    .select({ srfId: groups.odosSrfId })
    .from(payroll)
    .innerJoin(groups, eq(groups.id, payroll.groupId))
    .where(and(eq(payroll.batchId, batch.id), isNotNull(groups.odosSrfId)));
  const srfIds = [...new Set(linked.map((r) => r.srfId!))];
  if (!srfIds.length) {
    res.json(body);
    return;
  }
  const rows = await icpEntryRows(db, srfIds);
  const groupInfo = new Map(
    (
      await db
        .select({ id: groups.id, odosSrf: groups.odosSrf })
        .from(groups)
        .where(inArray(groups.odosSrfId, srfIds))
    ).map((g) => [g.id, g.odosSrf]),
  );
  let summaries: Awaited<ReturnType<typeof fetchOdosSrfSummaries>> = [];
  try {
    summaries = await fetchOdosSrfSummaries(srfIds);
  } catch (err) {
    body.odosError = odosFailure(err).error;
  }
  const bySrf = new Map(summaries.map((s) => [s.id, s]));
  const origin = odosOrigin();
  body.srfs = srfIds.map((srfId): IcpSrfMargin => {
    const mine = rows.filter((r) => r.srfId === srfId);
    const here = mine.filter((r) => inBatchIds.has(r.entryId));
    const sum = (list: typeof mine) =>
      list.reduce((n, r) => n + Math.round(Number(r.grandTotal) * 100), 0) / 100;
    const summary = bySrf.get(srfId);
    const groupIds = [...new Set(here.map((r) => r.groupId))];
    const stored = groupInfo.get(groupIds[0]!);
    const m = icpMargin({
      thisBatch: sum(here),
      otherCounted: sum(
        mine.filter((r) => !inBatchIds.has(r.entryId) && r.stage !== "preparing"),
      ),
      miscRate: summary?.miscRate,
      revenue: summary?.revenue ?? null,
    });
    return {
      srfId,
      reference: summary?.srfReference ?? stored?.reference ?? here[0]?.reference ?? `SRF #${srfId}`,
      contractLabel: summary?.contractLabel ?? stored?.contractLabel ?? null,
      runningNumber: summary?.runningNumber ?? stored?.runningNumber ?? null,
      status: summary?.status ?? null,
      cmUrl: origin && summary ? `${origin}${summary.cmPath}` : null,
      groupIds,
      thisBatch: sum(here),
      otherCounted: m.payrollCost - sum(here),
      payrollCost: m.payrollCost,
      miscRate: m.miscRate,
      totalCost: m.totalCost,
      revenue: m.revenue,
      revenueSource: summary?.revenueSource ?? null,
      profit: m.profit,
      margin: m.margin,
      belowFloor: m.belowFloor,
      estimatedTotalCost: summary?.estimatedTotalCost ?? null,
      additional: groupIds.some((g) => Boolean(groupInfo.get(g)?.additional)),
    };
  });
  res.json(body);
});

/**
 * Older groups in mapped categories with no SRF, each with the SRFs whose
 * reference matches its own (letters and digits only). Suggestions only:
 * HR links each one through the link endpoint above.
 */
router.get(`${base}/odos/match-suggestions`, async (req, res) => {
  if (!req.user!.isPayrollHr) {
    res.status(403).json({ error: "Only HR payroll users can link payroll groups to SRFs." });
    return;
  }
  const unlinked = await db
    .select({
      id: groups.id,
      reference: groups.reference,
      year: groups.year,
      month: groups.month,
      contractId: categories.odosContractId,
      category: categories.name,
    })
    .from(groups)
    .innerJoin(categories, eq(categories.id, groups.categoryId))
    .where(and(isNull(groups.odosSrfId), isNotNull(categories.odosContractId)))
    .orderBy(desc(groups.year), desc(groups.month), asc(groups.id));
  const contractIds = [...new Set(unlinked.map((g) => g.contractId!))];
  const srfsByContract = new Map<number, OdosSrfOption[]>();
  try {
    for (const contractId of contractIds)
      srfsByContract.set(contractId, await fetchOdosSrfs(contractId));
  } catch (err) {
    const f = odosFailure(err);
    res.status(f.status).json({ error: f.error });
    return;
  }
  const entries = unlinked.length
    ? await db
        .select({
          groupId: payroll.groupId,
          manpowerId: payroll.manpowerId,
          grandTotal: payroll.grandTotal,
        })
        .from(payroll)
        .where(inArray(payroll.groupId, unlinked.map((g) => g.id)))
    : [];
  const suggestions: IcpMatchSuggestion[] = unlinked.flatMap((g) => {
    const key = icpMatchKey(g.reference);
    if (!key) return [];
    const candidates = (srfsByContract.get(g.contractId!) ?? []).filter(
      (s) => icpMatchKey(s.srfReference) === key,
    );
    if (!candidates.length) return [];
    const mine = entries.filter((e) => e.groupId === g.id);
    return [
      {
        groupId: g.id,
        category: g.category,
        reference: g.reference,
        year: g.year,
        month: g.month,
        workers: new Set(mine.map((e) => e.manpowerId)).size,
        total: (
          mine.reduce((n, e) => n + Math.round(Number(e.grandTotal) * 100), 0) / 100
        ).toFixed(2),
        candidates,
      },
    ];
  });
  res.json({ suggestions, unlinkedInMappedCategories: unlinked.length });
});

export default router;
