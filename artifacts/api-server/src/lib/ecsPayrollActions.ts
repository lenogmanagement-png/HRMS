import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { malaysiaToday } from "@workspace/db/calendar";
import {
  emptyCheck,
  emptyTimesheet,
  hasSubmittedRun,
  isDraft,
  runEditableChecks,
  runCheckStatus,
  runTypes,
  type Command,
  type Cycle,
  type ProcessingRun,
  type RunType,
} from "@workspace/db/ecs-payroll";
import type { PublicUser } from "@workspace/db";
import { isPayrollOperator, PayrollError } from "./ecsPayrollStore";

export function requireDraft(
  cycle: Cycle,
  actor: PublicUser,
  runWorkflow?: Cycle["state"]["workflow"],
) {
  if (!isPayrollOperator(actor))
    throw new PayrollError(403, "Payroll HR access is required.");
  if (
    !isDraft(runWorkflow ?? cycle.state.workflow) ||
    (!runWorkflow && hasSubmittedRun(cycle))
  )
    throw new PayrollError(409, "This payroll version is locked.");
}

export type Change = {
  subject: string;
  before: unknown;
  after: unknown;
  reason?: string;
};
export type Changes = Change[];
export function amend(
  changes: Changes,
  subject: string,
  before: unknown,
  after: unknown,
  reason = "",
) {
  if (!isDeepStrictEqual(before, after))
    changes.push({
      subject,
      before: before ?? null,
      after: after ?? null,
      reason,
    });
}

export function invalidatePreReview(cycle: Cycle, changes: Changes) {
  const checked = cycle.state.checks.preReview;
  if (!changes.length || !checked?.done) return;
  const value = { ...checked, done: false };
  cycle.state.checks.preReview = value;
  amend(changes, "preReview", checked, value, "A pre-payroll record changed.");
}

export function invalidateRunChecks(
  cycle: Cycle,
  changes: Changes,
  reason: string,
) {
  for (const type of runTypes) {
    const run = cycle.state.processingRuns?.[type];
    if (run) resetRunChecks(type, run, changes, reason);
  }
}

export function resetRunChecks(
  type: RunType,
  run: ProcessingRun,
  changes: Changes,
  reason: string,
) {
  for (const key of runEditableChecks[type]) {
    const before =
      run.checks[key] ??
      (key === "calculations" && runCheckStatus(run, key, type) === "Complete"
        ? { ...emptyCheck, done: true }
        : undefined);
    if (!before?.done) continue;
    const after = { ...before, done: false };
    run.checks[key] = after;
    amend(changes, `${type} · ${key}`, before, after, reason);
  }
  if (type === "Overtime (OT)" && run.calculation) {
    amend(changes, `${type} · calculation`, run.calculation, null, reason);
    delete run.calculation;
  }
}

export function updateTimesheet(
  cycle: Cycle,
  actor: PublicUser,
  command: Extract<Command, { action: "timesheet" }>,
  changes: Changes,
) {
  requireDraft(cycle, actor);
  const { state } = cycle;
  const { staffId, value } = command;
  if (!state.roster.some((member) => member.staffId === staffId))
    throw new PayrollError(
      404,
      "This staff member is outside the payroll roster.",
    );
  if (value.receivedDate && value.receivedDate > malaysiaToday())
    throw new PayrollError(400, "Received date cannot be in the future.");
  const previous = state.timesheets[staffId] ?? emptyTimesheet;
  // Preserve fields recorded by earlier versions when editing a receipt.
  const next = { ...previous, ...value };
  if (!value.inProgress) delete next.inProgress;
  state.timesheets[staffId] = next;
  amend(changes, staffId, previous, next, value.remarks);
  const receiptChanged =
    previous.received !== value.received ||
    previous.receivedDate !== value.receivedDate ||
    previous.documentId !== value.documentId;
  if (!state.processingRuns || receiptChanged)
    invalidatePreReview(cycle, changes);
  if (receiptChanged)
    invalidateRunChecks(cycle, changes, "Timesheet receipt details changed.");
}

export function updateInput(
  cycle: Cycle,
  actor: PublicUser,
  command: Extract<Command, { action: "input" | "removeInput" }>,
  changes: Changes,
) {
  requireDraft(cycle, actor);
  const id = command.id ?? randomUUID();
  const previous = cycle.state.inputs[id];
  if (command.id && !previous)
    throw new PayrollError(404, "Payroll input not found.");
  const value = command.action === "input" ? command.value : undefined;
  if (value) cycle.state.inputs[id] = value;
  else delete cycle.state.inputs[id];
  amend(changes, id, previous, value, value?.remarks);
  invalidatePreReview(cycle, changes);
  if (changes.length)
    invalidateRunChecks(cycle, changes, "A payroll input changed.");
}

export function documentReference(command: Command) {
  if ("value" in command && "documentId" in command.value)
    return command.value.documentId;
  return command.action === "document" ? command.documentId : null;
}

export function authorizeException(
  cycle: Cycle,
  actor: PublicUser,
  command: Extract<Command, { action: "exception" }>,
  changes: Changes,
) {
  if (actor.role !== "super_admin")
    throw new PayrollError(403, "A super admin must authorise exceptions.");
  const { state } = cycle;
  const previous = state.exceptions[command.key];
  const value = command.reason
    ? { userId: actor.id, at: new Date().toISOString(), reason: command.reason }
    : undefined;
  if (value) state.exceptions[command.key] = value;
  else delete state.exceptions[command.key];
  amend(
    changes,
    command.key,
    previous,
    value,
    command.reason ?? "Exception revoked.",
  );
}

export function assignRequiredDocument(
  cycle: Cycle,
  actor: PublicUser,
  command: Extract<Command, { action: "document" }>,
  changes: Changes,
) {
  requireDraft(cycle, actor);
  if (!cycle.config.requiredDocs.includes(command.label))
    throw new PayrollError(
      400,
      "Choose a required document from the cycle settings.",
    );
  const previous = Object.hasOwn(cycle.state.documents, command.label)
    ? cycle.state.documents[command.label]
    : undefined;
  if (command.documentId)
    cycle.state.documents = {
      ...cycle.state.documents,
      [command.label]: command.documentId,
    };
  else delete cycle.state.documents[command.label];
  amend(changes, command.label, previous, command.documentId);
}
