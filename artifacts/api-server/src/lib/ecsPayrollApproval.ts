import { malaysiaToday } from "@workspace/db/calendar";
import {
  emptyProcessingRun,
  isDraft,
  legacyProcessingEditKeys,
  rollup,
  runChecklistComplete,
  type Cycle,
  type Decision,
  type ProcessingRun,
  type RunType,
} from "@workspace/db/ecs-payroll";
import type { PublicUser } from "@workspace/db";
import { amend, requireDraft, type Changes } from "./ecsPayrollActions";
import { PayrollError } from "./ecsPayrollStore";

export function processingRun(cycle: Cycle, type?: RunType) {
  const runs = cycle.state.processingRuns;
  if (!runs && !type) return undefined;
  if (!runs || !type || !cycle.config.runTypes.includes(type))
    throw new PayrollError(
      400,
      "Select a payment run configured for this cycle.",
    );
  return (runs[type] ??= emptyProcessingRun());
}

export function requireRunDraft(
  cycle: Cycle,
  actor: PublicUser,
  run: ProcessingRun,
) {
  if (!isDraft(run.workflow))
    throw new PayrollError(409, "This payment run version is locked.");
  // The assigned run can be prepared while a different run is in review.
  requireDraft(cycle, actor, run.workflow);
}

function updateCycleWorkflow(cycle: Cycle) {
  const workflows = cycle.config.runTypes.map(
    (type) => cycle.state.processingRuns?.[type]?.workflow ?? "Draft",
  );
  if (workflows.every((workflow) => workflow === "Approved")) {
    cycle.state.workflow = "Approved";
    cycle.approvedVersion = cycle.version + 1;
    return;
  }
  cycle.state.workflow =
    (
      [
        "Awaiting Approver",
        "Awaiting Reviewer",
        "Returned",
        "Rejected",
      ] as const
    ).find((workflow) => workflows.includes(workflow)) ?? "Draft";
}

export function finishRunChecklist(
  cycle: Cycle,
  type: RunType,
  run: ProcessingRun,
  changes: Changes,
) {
  if (run.workflow === "Approved" || !runChecklistComplete(type, run)) return;
  const previous = {
    workflow: run.workflow,
    approvedVersion: run.approvedVersion,
  };
  run.workflow = "Approved";
  run.approvedVersion = cycle.version + 1;
  updateCycleWorkflow(cycle);
  amend(changes, `${type} · processing status`, previous, {
    workflow: run.workflow,
    approvedVersion: run.approvedVersion,
  });
}

export function submitForReview(
  cycle: Cycle,
  actor: PublicUser,
  reason: string,
  changes: Changes,
  type?: RunType,
) {
  const { state, config } = cycle;
  const run = processingRun(cycle, type);
  if (run)
    throw new PayrollError(
      409,
      "Use the checklist to record review and approval for this payment run.",
    );
  requireDraft(cycle, actor);
  const target = run ?? state;
  if (rollup(cycle, malaysiaToday()).pre.percent !== 100)
    throw new PayrollError(
      409,
      "Complete pre-payroll before submitting for review.",
    );
  const ready = legacyProcessingEditKeys.every(
    (key) => state.checks[key]?.done,
  );
  if (!ready)
    throw new PayrollError(
      409,
      "Complete the processing checklist before submitting for review.",
    );
  if (
    !state.exceptions.documents &&
    config.requiredDocs.some((label) => !Object.hasOwn(state.documents, label))
  ) {
    throw new PayrollError(
      409,
      "Attach the required documents before submitting for review.",
    );
  }
  if (!config.reviewerId || !config.approverId)
    throw new PayrollError(
      400,
      "Assign a reviewer and approver in cycle settings.",
    );
  if (
    [config.reviewerId, config.approverId].some(
      (id) => id === cycle.createdBy || id === actor.id,
    )
  ) {
    throw new PayrollError(
      400,
      "Use separate accounts for preparation, review and approval.",
    );
  }
  const previous = {
    workflow: target.workflow,
    reviewer: target.reviewer,
    approver: target.approver,
  };
  delete target.reviewer;
  delete target.approver;
  target.workflow = "Awaiting Reviewer";
  amend(
    changes,
    type ?? "payroll summary",
    previous,
    { workflow: target.workflow, version: cycle.version + 1 },
    reason,
  );
}

export function decide(
  cycle: Cycle,
  actor: PublicUser,
  action: "forward" | "return" | "approve" | "reject",
  reason: string,
  changes: Changes,
  type?: RunType,
) {
  const { state, config } = cycle;
  const run = processingRun(cycle, type);
  const target = run ?? state;
  const review = action === "forward" || action === "return";
  const expected = review ? "Awaiting Reviewer" : "Awaiting Approver";
  if (actor.id !== (review ? config.reviewerId : config.approverId)) {
    throw new PayrollError(
      403,
      review
        ? "Only the assigned reviewer can make this decision."
        : "Only the assigned approver can make this decision.",
    );
  }
  if (target.workflow !== expected)
    throw new PayrollError(
      409,
      "This decision is unavailable at the current workflow step.",
    );
  if ((run || action === "return" || action === "reject") && !reason) {
    throw new PayrollError(
      400,
      action === "return"
        ? "Enter correction remarks."
        : action === "reject"
          ? "Enter a rejection reason."
          : "Enter remarks for this decision.",
    );
  }
  const workflow: Record<typeof action, ProcessingRun["workflow"]> = {
    forward: "Awaiting Approver",
    return: "Returned",
    approve: "Approved",
    reject: "Rejected",
  };
  const outcomes: Record<typeof action, Decision["outcome"]> = {
    forward: "Forwarded",
    return: "Returned",
    approve: "Approved",
    reject: "Rejected",
  };
  const previous = {
    workflow: target.workflow,
    decision: review ? target.reviewer : target.approver,
  };
  const decision: Decision = {
    userId: actor.id,
    at: new Date().toISOString(),
    reason,
    outcome: outcomes[action],
  };
  if (review) target.reviewer = decision;
  else target.approver = decision;
  target.workflow = workflow[action];
  if (run) {
    if (action === "approve") run.approvedVersion = cycle.version + 1;
    updateCycleWorkflow(cycle);
  } else if (action === "approve") cycle.approvedVersion = cycle.version + 1;
  amend(
    changes,
    type ?? "payroll summary",
    previous,
    {
      workflow: target.workflow,
      decision,
      approvedVersion: run?.approvedVersion ?? cycle.approvedVersion,
    },
    reason,
  );
}
