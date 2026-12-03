import { randomUUID } from "node:crypto";
import { malaysiaToday } from "@workspace/db/calendar";
import {
  emptyCheck,
  emptyPayment,
  emptyPayslip,
  isPayslipGenerated,
  payslipStates,
  rollup,
  type Command,
  type Cycle,
  type Payslip,
} from "@workspace/db/ecs-payroll";
import type { PublicUser } from "@workspace/db";
import { amend, authorizeException, type Changes } from "./ecsPayrollActions";
import { isPayrollOperator, PayrollError } from "./ecsPayrollStore";

export function requirePostPayroll(
  cycle: Cycle,
  actor: PublicUser,
  run?: keyof Cycle["state"]["payments"],
) {
  if (!isPayrollOperator(actor))
    throw new PayrollError(403, "Payroll HR access is required.");
  if (
    cycle.state.workflow !== "Approved" &&
    (cycle.state.workflow === "Closed" ||
      !run ||
      cycle.state.processingRuns?.[run]?.workflow !== "Approved")
  )
    throw new PayrollError(
      409,
      "Post-payroll changes require an approved, open cycle.",
    );
}

export function isPostAction(command: { action: string; key?: unknown }) {
  return (
    ["payment", "payslip", "payslipChecklist", "issue", "close"].includes(
      command.action,
    ) ||
    (command.action === "check" && command.key === "reconciliation") ||
    (command.action === "exception" &&
      ["payments", "payslips", "issues", "reconciliation"].includes(
        String(command.key),
      ))
  );
}

export function applyPostCommand(
  cycle: Cycle,
  actor: PublicUser,
  command: Command,
  changes: Changes,
) {
  requirePostPayroll(
    cycle,
    actor,
    command.action === "payment" ? command.type : undefined,
  );
  const { state, config } = cycle;
  const now = new Date();
  const today = malaysiaToday(now);
  switch (command.action) {
    case "payment": {
      if (!config.runTypes.includes(command.type))
        throw new PayrollError(
          400,
          "This payment run is outside the cycle settings.",
        );
      if (command.value.paidDate && command.value.paidDate > today)
        throw new PayrollError(400, "Payment date cannot be in the future.");
      const previous = state.payments[command.type] ?? emptyPayment;
      const scheduledDate = config.schedule[command.type];
      const documentId =
        command.value.documentId === undefined
          ? (previous.documentId ?? null)
          : command.value.documentId;
      config.schedule[command.type] = command.value.scheduledDate;
      state.payments[command.type] = {
        ...previous,
        paidDate: command.value.paidDate,
        documentId,
      };
      amend(
        changes,
        command.type,
        {
          scheduledDate,
          paidDate: previous.paidDate,
          documentId: previous.documentId ?? null,
        },
        { ...command.value, documentId },
      );
      break;
    }
    case "payslip": {
      const { staffId, value } = command;
      if (!state.roster.some((member) => member.staffId === staffId))
        throw new PayrollError(
          404,
          "This staff member is outside the payroll roster.",
        );
      if (value.issuedDate && value.issuedDate > today)
        throw new PayrollError(400, "Issuance date cannot be in the future.");
      const previous = state.payslips[staffId] ?? emptyPayslip;
      if (
        payslipStates.indexOf(value.status) >
        payslipStates.indexOf(previous.status) + 1
      ) {
        throw new PayrollError(
          409,
          "Record each payslip stage before moving to the next.",
        );
      }
      state.payslips[staffId] = value;
      amend(changes, staffId, previous, value);
      break;
    }
    case "payslipChecklist": {
      const roster = new Set(state.roster.map(({ staffId }) => staffId));
      if (command.entries.some(({ staffId }) => !roster.has(staffId)))
        throw new PayrollError(
          404,
          "A staff member is outside this contract's payroll roster.",
        );
      for (const { staffId, generated } of command.entries) {
        const previous = state.payslips[staffId] ?? emptyPayslip;
        if (isPayslipGenerated(previous) === generated) continue;
        const value: Payslip =
          previous.status === "Issued" || previous.status === "Reviewed"
            ? { ...previous, generated }
            : {
                ...previous,
                status: generated ? "Generated" : "Not Generated",
              };
        state.payslips[staffId] = value;
        amend(changes, staffId, previous, value);
      }
      break;
    }
    case "issue": {
      if (command.value.resolvedDate && command.value.resolvedDate > today)
        throw new PayrollError(400, "Resolution date cannot be in the future.");
      const id = command.id ?? randomUUID();
      const previous = state.issues[id];
      if (command.id && !previous)
        throw new PayrollError(404, "Payroll issue not found.");
      state.issues[id] = command.value;
      amend(changes, id, previous, command.value, command.value.action);
      break;
    }
    case "check": {
      if (command.key !== "reconciliation")
        throw new PayrollError(400, "Choose the post-payroll checklist item.");
      const old = state.checks.reconciliation ?? emptyCheck;
      const summary = rollup(cycle, today);
      const otherDone =
        summary.post.done -
        Number(old.done || !!state.exceptions.reconciliation);
      if (command.value.done && otherDone !== summary.post.total - 1) {
        throw new PayrollError(
          409,
          "Complete or authorise exceptions for payments, payslips and issues before confirming post-payroll checks.",
        );
      }
      state.checks.reconciliation = command.value;
      amend(
        changes,
        "reconciliation",
        old,
        command.value,
        command.value.remarks,
      );
      return;
    }
    case "exception":
      authorizeException(cycle, actor, command, changes);
      if (command.key === "reconciliation") return;
      break;
    case "close": {
      if (rollup(cycle, today).post.percent !== 100)
        throw new PayrollError(
          409,
          "Complete all post-payroll checks or record authorised exceptions before closing.",
        );
      state.closure = {
        userId: actor.id,
        at: now.toISOString(),
        reason: command.reason,
        outcome: "Closed",
      };
      state.workflow = "Closed";
      amend(
        changes,
        "close payroll cycle",
        null,
        state.closure,
        command.reason,
      );
      return;
    }
    default:
      throw new PayrollError(400, "Choose a post-payroll action.");
  }
  if (changes.length && state.checks.reconciliation?.done) {
    const previous = state.checks.reconciliation;
    state.checks.reconciliation = { ...previous, done: false };
    amend(
      changes,
      "reconciliation",
      previous,
      state.checks.reconciliation,
      "A post-payroll record changed.",
    );
  }
}
