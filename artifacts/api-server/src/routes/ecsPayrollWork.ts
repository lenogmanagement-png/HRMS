import { Router, json } from "express";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { z } from "zod/v4";
import {
  db,
  ecsAudit,
  ecsCycles,
  ecsDocuments,
  type PublicUser,
} from "@workspace/db";
import { malaysiaToday } from "@workspace/db/calendar";
import {
  commandSchema,
  basicPayrollInputChecks,
  emptyCheck,
  MAX_PAYROLL_FILE_BYTES,
  positiveId,
  processingEditKeys,
  legacyProcessingEditKeys,
  manualRunConfirmations,
  rollup,
  runHasHold,
  runCheckStatus,
  runEditableChecks,
  type Command,
  type Cycle,
} from "@workspace/db/ecs-payroll";
import {
  audit,
  auditRecord,
  isPayrollOperator,
  lockMaster,
  PayrollError,
  type Transaction,
} from "../lib/ecsPayrollStore";
import {
  amend,
  assignRequiredDocument,
  authorizeException,
  documentReference,
  invalidatePreReview,
  invalidateRunChecks,
  requireDraft,
  resetRunChecks,
  updateInput,
  updateTimesheet,
  type Changes,
} from "../lib/ecsPayrollActions";
import { applyPostCommand, isPostAction } from "../lib/ecsPayrollPost";
import {
  decide,
  finishRunChecklist,
  processingRun,
  requireRunDraft,
  submitForReview,
} from "../lib/ecsPayrollApproval";
import { recordWorkflowNotification } from "./ecsPayrollActivity";
import { requireSopEvidence } from "../lib/ecsSop";
import {
  canReadCycle,
  cycleIdSchema,
  findCycle,
  restrictPostPayroll,
  snapshotRoster,
  userOptions,
  verifyAssignees,
} from "./ecsPayrollCycles";

const router = Router();
const envelope = z.object({
  version: positiveId,
  command: z.unknown(),
  attachment: z
    .object({
      name: z
        .string()
        .trim()
        .min(1)
        .max(255)
        .regex(/^[^\x00-\x1F\x7F/\\]+$/),
      base64: z.base64().max(Math.ceil(MAX_PAYROLL_FILE_BYTES / 3) * 4),
    })
    .optional(),
});

async function refreshRoster(tx: Transaction, cycle: Cycle, changes: Changes) {
  if (cycle.state.checks.roster?.done)
    throw new PayrollError(
      409,
      "Clear roster confirmation before refreshing the roster.",
    );
  const roster = await snapshotRoster(tx, cycle.contractNumber, cycle.config);
  const next = new Set(roster.map(({ staffId }) => staffId));
  const inputEntries =
    cycle.state.processingRuns?.["Basic Salary"]?.payrollInputs?.entries ?? {};
  if (Object.values(inputEntries).some(({ staffId }) => !next.has(staffId)))
    throw new PayrollError(
      409,
      "Remove payroll inputs for staff who would leave this roster before refreshing it.",
    );
  for (const [staffId, value] of Object.entries(cycle.state.timesheets)) {
    if (next.has(staffId)) continue;
    if (value.received || value.inProgress || value.remarks)
      throw new PayrollError(
        409,
        `Clear the recorded timesheet details for ${staffId} before removing them from this roster.`,
      );
    delete cycle.state.timesheets[staffId];
  }
  amend(changes, "roster", cycle.state.roster, roster);
  cycle.state.roster = roster;
  invalidatePreReview(cycle, changes);
  if (changes.length)
    invalidateRunChecks(cycle, changes, "The manpower roster changed.");
}

async function applyCommand(
  tx: Transaction,
  cycle: Cycle,
  actor: PublicUser,
  command: Command,
) {
  const changes: Changes = [];
  const { state } = cycle;
  if (isPostAction(command)) {
    if (
      command.action === "issue" &&
      !(await userOptions(tx, false)).some(
        ({ id }) => id === command.value.assignedId,
      )
    ) {
      throw new PayrollError(
        400,
        "Select an approved assignee with HR Administration access.",
      );
    }
    applyPostCommand(cycle, actor, command, changes);
    return changes;
  }
  switch (command.action) {
    case "configure": {
      requireDraft(cycle, actor);
      const old = cycle.config;
      if (
        Object.keys(state.processingRuns ?? {}).some(
          (type) =>
            !command.config.runTypes.some((selected) => selected === type),
        )
      )
        throw new PayrollError(
          409,
          "A payment run with recorded processing cannot be removed.",
        );
      await verifyAssignees(tx, command.config);
      if (
        command.config.reviewerId === cycle.createdBy ||
        command.config.approverId === cycle.createdBy
      ) {
        throw new PayrollError(
          400,
          "The cycle initiator cannot review or approve it.",
        );
      }
      cycle.config = command.config;
      amend(changes, "cycle settings", old, cycle.config);
      if (
        old.cutoffStart !== cycle.config.cutoffStart ||
        old.cutoffEnd !== cycle.config.cutoffEnd
      ) {
        await refreshRoster(tx, cycle, changes);
      }
      for (const label of old.requiredDocs) {
        if (
          cycle.config.requiredDocs.includes(label) ||
          !Object.hasOwn(state.documents, label)
        )
          continue;
        amend(
          changes,
          label,
          state.documents[label],
          null,
          "Document removed from the cycle requirements.",
        );
        delete state.documents[label];
      }
      if (old.deadline !== cycle.config.deadline)
        invalidatePreReview(cycle, changes);
      break;
    }
    case "refreshRoster":
      requireDraft(cycle, actor);
      await refreshRoster(tx, cycle, changes);
      break;
    case "timesheet":
      updateTimesheet(cycle, actor, command, changes);
      break;
    case "input":
    case "removeInput":
      updateInput(cycle, actor, command, changes);
      break;
    case "manpowerInput":
    case "removeManpowerInput":
    case "noManpowerInputs": {
      const type = "Basic Salary";
      const run = processingRun(cycle, type)!;
      requireRunDraft(cycle, actor, run);
      if (rollup(cycle, malaysiaToday()).pre.percent !== 100)
        throw new PayrollError(
          409,
          "Complete pre-payroll before recording manpower payroll inputs.",
        );
      if (runHasHold(run))
        throw new PayrollError(
          409,
          "Resolve the discrepancies before recording manpower payroll inputs.",
        );
      const previous = run.payrollInputs;
      const next = {
        entries: { ...previous?.entries },
        noInputRequired: previous?.noInputRequired ?? false,
      };
      if (command.action === "noManpowerInputs") {
        if (command.confirmed && Object.keys(next.entries).length)
          throw new PayrollError(
            409,
            "Remove the recorded manpower inputs before confirming none are required.",
          );
        next.noInputRequired = command.confirmed;
        amend(
          changes,
          "Basic Salary · no payroll inputs required",
          previous?.noInputRequired,
          command.confirmed,
        );
      } else {
        const id = command.id ?? randomUUID();
        const before = next.entries[id];
        if (command.id && !before)
          throw new PayrollError(404, "Manpower payroll input not found.");
        if (command.action === "removeManpowerInput") {
          delete next.entries[id];
          amend(changes, id, before, null);
        } else {
          const { value } = command;
          if (!state.roster.some(({ staffId }) => staffId === value.staffId))
            throw new PayrollError(
              400,
              "Select manpower from this payroll tracker’s roster.",
            );
          if (
            Object.entries(next.entries).some(
              ([existingId, input]) =>
                existingId !== id &&
                input.category === value.category &&
                input.staffId === value.staffId,
            )
          )
            throw new PayrollError(
              409,
              "This staff member is already listed in this payroll input category.",
            );
          next.entries[id] = value;
          amend(changes, id, before, value, value.remarks);
          amend(
            changes,
            "Basic Salary · no payroll inputs required",
            next.noInputRequired,
            false,
          );
          next.noInputRequired = false;
        }
      }
      run.payrollInputs = next;
      finishRunChecklist(cycle, type, run, changes);
      break;
    }
    case "check": {
      const { key, value } = command;
      const processing = processingEditKeys.some((item) => item === key);
      const run = processing ? processingRun(cycle, command.type) : undefined;
      const confirmation = manualRunConfirmations.some((item) => item === key);
      if (run && confirmation) {
        if (!isPayrollOperator(actor))
          throw new PayrollError(403, "Payroll HR access is required.");
        if (run.workflow === "Approved")
          throw new PayrollError(409, "This payment run version is locked.");
        if (!value.done || value.documentId)
          throw new PayrollError(
            400,
            "Confirm completion of this checklist item.",
          );
        if (
          command.type &&
          (key === "summaryReview" || key === "summaryApproval")
        )
          await requireSopEvidence(
            tx,
            cycle.contractNumber,
            cycle.period,
            command.type === "Basic Salary" ? "basic" : "ot",
            key,
          );
      } else if (run) requireRunDraft(cycle, actor, run);
      else requireDraft(cycle, actor);
      if (!processing && !["roster", "inputs", "preReview"].includes(key))
        throw new PayrollError(400, "Choose a payroll checklist item.");
      if (processing && rollup(cycle, malaysiaToday()).pre.percent !== 100)
        throw new PayrollError(
          409,
          "Complete pre-payroll before recording processing checks.",
        );
      if (key === "preReview" && value.done) {
        const ready = rollup(cycle, malaysiaToday()).pre;
        const otherDone = ready.done - Number(!!state.checks.preReview?.done);
        if (otherDone !== ready.total - 1)
          throw new PayrollError(
            409,
            "Confirm the roster, timesheets and payroll inputs before completing the review.",
          );
      }
      if (run && command.type) {
        if (basicPayrollInputChecks.some((item) => item === key))
          throw new PayrollError(
            400,
            "Use the manpower payroll inputs for this category.",
          );
        const runKey = runEditableChecks[command.type].find(
          (item) => item === key,
        );
        if (!runKey)
          throw new PayrollError(
            400,
            "This checklist item does not belong to this payment run.",
          );
        if (value.done && runHasHold(run))
          throw new PayrollError(
            409,
            "Resolve the payment run discrepancies before completing this check.",
          );
        const previous =
          run.checks[runKey] ??
          (runCheckStatus(run, runKey, command.type) === "Complete"
            ? { ...emptyCheck, done: true }
            : emptyCheck);
        run.checks[runKey] = value;
        amend(
          changes,
          `${command.type} · ${key}`,
          previous,
          value,
          value.remarks,
        );
        finishRunChecklist(cycle, command.type, run, changes);
        break;
      }
      if (processing && !legacyProcessingEditKeys.some((item) => item === key))
        throw new PayrollError(
          400,
          "This checklist item requires an individual payment run.",
        );
      const previous = state.checks[key] ?? emptyCheck;
      state.checks[key] = value;
      amend(changes, key, previous, value, value.remarks);
      if (!processing && key !== "preReview" && previous.done !== value.done)
        invalidatePreReview(cycle, changes);
      break;
    }
    case "calculation":
    case "discrepancy": {
      const run = processingRun(cycle, command.type)!;
      requireRunDraft(cycle, actor, run);
      if (rollup(cycle, malaysiaToday()).pre.percent !== 100)
        throw new PayrollError(
          409,
          "Complete pre-payroll before recording run processing.",
        );
      if (command.action === "calculation") {
        if (
          runHasHold(run) ||
          (command.type === "Overtime (OT)" &&
            (!run.checks.attendance?.done || !run.checks.ot?.done))
        )
          throw new PayrollError(
            409,
            "Resolve discrepancies and complete any required attendance and OT checks before recording payroll totals.",
          );
        amend(
          changes,
          `${command.type} · calculation`,
          run.calculation,
          command.value,
        );
        run.calculation = command.value;
      } else {
        const id = command.id ?? randomUUID();
        const previous = run.discrepancies[id];
        if (command.id && !previous)
          throw new PayrollError(404, "Payment run discrepancy not found.");
        run.discrepancies[id] = command.value;
        amend(
          changes,
          `${command.type} · discrepancy ${id}`,
          previous,
          command.value,
          command.value.resolution,
        );
        if (!command.value.resolution)
          resetRunChecks(
            command.type,
            run,
            changes,
            "A discrepancy placed this run on hold.",
          );
      }
      break;
    }
    case "exception":
      requireDraft(cycle, actor);
      if (command.key !== "timesheets" && command.key !== "documents")
        throw new PayrollError(
          400,
          "Choose a pre-payroll or processing exception.",
        );
      authorizeException(cycle, actor, command, changes);
      if (command.key === "timesheets") {
        invalidatePreReview(cycle, changes);
        if (changes.length)
          invalidateRunChecks(cycle, changes, "Timesheet exception changed.");
      }
      break;
    case "document":
      if (rollup(cycle, malaysiaToday()).pre.percent !== 100)
        throw new PayrollError(
          409,
          "Complete pre-payroll before recording processing documents.",
        );
      assignRequiredDocument(cycle, actor, command, changes);
      break;
    case "submit":
      await verifyAssignees(tx, cycle.config);
      submitForReview(cycle, actor, command.reason, changes, command.type);
      break;
    case "forward":
    case "return":
    case "approve":
    case "reject":
      decide(
        cycle,
        actor,
        command.action,
        command.reason,
        changes,
        command.type,
      );
      break;
    default:
      throw new PayrollError(400, "This payroll action is unavailable.");
  }
  return changes;
}

router.post(
  "/cycles/:id/actions",
  json({ limit: "15mb" }),
  async (req, res) => {
    const id = cycleIdSchema.parse(req.params.id);
    const input = envelope.parse(req.body);
    const actor = req.user!;
    const cycle = await db.transaction(async (tx) => {
      const [cycle] = await tx
        .select()
        .from(ecsCycles)
        .where(eq(ecsCycles.id, id))
        .for("update");
      if (!cycle) throw new PayrollError(404, "Payroll cycle not found.");
      if (!canReadCycle(actor, cycle))
        throw new PayrollError(403, "You are outside this payroll workflow.");
      if (cycle.version !== input.version)
        throw new PayrollError(
          409,
          "This cycle has changed. Close the form, refresh, and try again.",
        );
      const commandInput = z
        .object({ action: z.string() })
        .loose()
        .parse(input.command);
      if (
        commandInput.action === "configure" ||
        commandInput.action === "refreshRoster"
      )
        await lockMaster(tx);
      const scope = isPostAction(commandInput) ? "post" : "preparation";
      let command: Command;
      if (input.attachment) {
        if (!isPayrollOperator(actor))
          throw new PayrollError(403, "Payroll HR access is required.");
        const content = Buffer.from(input.attachment.base64, "base64");
        if (!content.length || content.length > MAX_PAYROLL_FILE_BYTES)
          throw new PayrollError(400, "Choose a non-empty file up to 10 MB.");
        const [document] = await tx
          .insert(ecsDocuments)
          .values({
            cycleId: id,
            name: input.attachment.name,
            scope,
            content,
            uploadedBy: actor.id,
          })
          .returning({ id: ecsDocuments.id });
        const data =
          "value" in commandInput
            ? {
                ...commandInput,
                value: {
                  ...z.object({}).loose().parse(commandInput.value),
                  documentId: document.id,
                },
              }
            : { ...commandInput, documentId: document.id };
        command = commandSchema.parse(data);
        if (documentReference(command) !== document.id)
          throw new PayrollError(
            400,
            "This action does not accept an attachment.",
          );
        await audit(
          tx,
          actor,
          "attach document",
          document.id,
          null,
          { name: input.attachment.name },
          cycle.id,
        );
      } else {
        command = commandSchema.parse(commandInput);
        const existingDoc = documentReference(command);
        if (existingDoc) {
          const [document] = await tx
            .select({ id: ecsDocuments.id })
            .from(ecsDocuments)
            .where(
              and(
                eq(ecsDocuments.id, existingDoc),
                eq(ecsDocuments.cycleId, cycle.id),
                eq(ecsDocuments.scope, scope),
              ),
            );
          if (!document)
            throw new PayrollError(
              400,
              "The attachment is outside this payroll cycle.",
            );
        }
      }

      const previous = rollup(cycle, malaysiaToday());
      const changes = await applyCommand(tx, cycle, actor, command);
      if (!changes.length) {
        if (input.attachment)
          throw new PayrollError(400, "The attachment was not recorded.");
        return cycle;
      }
      const current = rollup(cycle, malaysiaToday());
      const auditRows = changes.map((change) =>
        auditRecord(
          actor,
          command.action,
          change.subject,
          {
            status: previous.status,
            workflow: previous.workflow,
            value: change.before,
          },
          {
            status: current.status,
            workflow: current.workflow,
            value: change.after,
          },
          cycle.id,
          change.reason,
        ),
      );
      for (let offset = 0; offset < auditRows.length; offset += 500) {
        await tx.insert(ecsAudit).values(auditRows.slice(offset, offset + 500));
      }
      await recordWorkflowNotification(tx, cycle, command);
      const [saved] = await tx
        .update(ecsCycles)
        .set({
          config: cycle.config,
          state: cycle.state,
          version: cycle.version + 1,
          approvedVersion: cycle.approvedVersion,
        })
        .where(eq(ecsCycles.id, cycle.id))
        .returning();
      return saved;
    });
    if (!isPayrollOperator(actor)) restrictPostPayroll(cycle);
    res.json(cycle);
  },
);

router.get("/cycles/:id/documents/:documentId", async (req, res) => {
  const cycle = await findCycle(cycleIdSchema.parse(req.params.id));
  if (!canReadCycle(req.user!, cycle))
    throw new PayrollError(
      403,
      "Payroll documents are restricted to authorised users.",
    );
  const documentId = z.uuid().parse(req.params.documentId);
  const [document] = await db
    .select({ name: ecsDocuments.name, content: ecsDocuments.content })
    .from(ecsDocuments)
    .where(
      and(
        eq(ecsDocuments.id, documentId),
        eq(ecsDocuments.cycleId, cycle.id),
        isPayrollOperator(req.user!)
          ? undefined
          : eq(ecsDocuments.scope, "preparation"),
      ),
    );
  if (!document) throw new PayrollError(404, "Attachment not found.");
  res
    .set({
      "Content-Type": "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(document.name).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16)}`)}`,
    })
    .send(document.content);
});

export default router;
