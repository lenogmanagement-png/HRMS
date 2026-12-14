import { z } from "zod/v4";

export const ecsPath = "/hr-administration/external/payroll-process-tracking";
export const textField = z.string().trim().max(200);
export const requiredText = textField.min(1);
export const notes = z.string().trim().max(3000);
export const date = z.iso.date();
export const period = z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/);
export const positiveId = z.number().int().positive().max(2147483647);
export const normalizedCode = textField
  .transform((value) => value.toUpperCase())
  .pipe(textField);
export const code = normalizedCode.pipe(requiredText);

export const masterFields = {
  staffId: "Staff ID / Manpower ID",
  fullName: "Full Name",
  identity: "NRIC / Passport",
  position: "Position",
  department: "Department",
  contractNumber: "Contract Number",
  employmentStatus: "Employment Status",
  joined: "Date Joined",
  left: "Last Working Date",
} as const;
export type MasterField = keyof typeof masterFields;
export const masterFieldKeys = Object.keys(masterFields) as MasterField[];
export const requiredMasterFields: MasterField[] = [
  "staffId",
  "fullName",
  "contractNumber",
];
export const manpowerSchema = z
  .object({
    staffId: code,
    fullName: requiredText,
    identity: textField.default(""),
    position: textField.default(""),
    department: textField.default(""),
    contractNumber: code,
    employmentStatus: z.enum(["Active", "Inactive"]).default("Active"),
    joined: date.nullable().default(null),
    left: date.nullable().default(null),
  })
  .refine((row) => !row.left || !row.joined || row.left >= row.joined, {
    path: ["left"],
    message: "Last working date must be on or after date joined",
  });
export type Manpower = z.infer<typeof manpowerSchema> & { projectCode: string };

export const runTypes = ["Basic Salary", "Overtime (OT)"] as const;
export type RunType = (typeof runTypes)[number];
export const paymentStates = ["Not Paid", "Paid"] as const;
export const payslipStates = [
  "Not Generated",
  "Generated",
  "Reviewed",
  "Issued",
] as const;
export const inputTypes = [
  "New Joiners",
  "Resignations",
  "Unpaid Leave",
  "Advance Salary Deductions",
  "Salary Adjustments",
  "Other Payroll Adjustments",
] as const;
export const issueTypes = [
  "Payroll Queries",
  "Miscalculations",
  "Deduction Issues",
  "Payment Differences",
  "Payslip Errors",
] as const;
export const issueStates = ["Open", "In Progress", "Resolved"] as const;
export const preChecks = {
  roster: "Active manpower list confirmed",
  timesheets: "Timesheet submission tracking completed",
  inputs: "Payroll inputs recorded",
  preReview: "Pre-payroll review completed",
} as const;
export const processingChecks = {
  payrollInputs: "Payroll Inputs",
  advanceSalaryDeduction: "Deduction for Advance Salary Requested",
  unpaidLeave: "Unpaid Leave",
  calculations: "Payroll Calculations Completed",
  attendance: "Timesheets Checked Against Infotech Attendance",
  ot: "OT Forms Checked and Verified",
  attendanceReport: "Attendance Report Generated",
  summaryReview: "Payroll Summary Reviewed",
  summaryApproval: "Payroll Summary Approved",
} as const;
export const postChecks = {
  payments: "Required payment runs complete",
  payslips: "Payslips generated",
  issues: "Payroll issues resolved",
  reconciliation: "Post-payroll checks completed",
} as const;
export const legacyProcessingEditKeys = [
  "attendance",
  "ot",
  "calculations",
] as const;
export const basicPayrollInputChecks = [
  "advanceSalaryDeduction",
  "unpaidLeave",
] as const;
const overtimeChecks = ["attendance", "ot", "attendanceReport"] as const;
export const summaryCheckKeys = ["summaryReview", "summaryApproval"] as const;
export const manualRunConfirmations = [
  "calculations",
  ...summaryCheckKeys,
] as const;
export const runEditableChecks = {
  "Basic Salary": [...basicPayrollInputChecks, ...manualRunConfirmations],
  "Overtime (OT)": [...overtimeChecks, ...manualRunConfirmations],
} as const;
export const runPreparationChecks = {
  "Basic Salary": ["payrollInputs", "calculations"],
  "Overtime (OT)": [...overtimeChecks, "calculations"],
} as const;
export const processingEditKeys = [
  ...legacyProcessingEditKeys,
  ...basicPayrollInputChecks,
  "attendanceReport",
  ...summaryCheckKeys,
] as const;
export type ProcessingCheckKey = keyof typeof processingChecks;
export const editableChecks = [
  "roster",
  "inputs",
  "preReview",
  ...processingEditKeys,
  "reconciliation",
] as const;
export const exceptionKeys = [
  "timesheets",
  "payments",
  "payslips",
  "issues",
  "reconciliation",
  "documents",
] as const;

export const configSchema = z
  .object({
    cutoffStart: date,
    cutoffEnd: date,
    deadline: date,
    schedule: z.object({
      "Basic Salary": date.optional(),
      "Overtime (OT)": date.optional(),
    }),
    runTypes: z
      .array(z.enum(runTypes))
      .min(1)
      .max(2)
      .refine((runs) => new Set(runs).size === runs.length),
    requiredDocs: z
      .array(requiredText)
      .max(20)
      .refine((labels) => new Set(labels).size === labels.length),
    reviewerId: positiveId.nullable(),
    approverId: positiveId.nullable(),
  })
  .superRefine((config, context) => {
    if (config.cutoffEnd < config.cutoffStart)
      context.addIssue({
        code: "custom",
        path: ["cutoffEnd"],
        message: "Cut-off end must be on or after the start",
      });
    if (config.reviewerId && config.reviewerId === config.approverId)
      context.addIssue({
        code: "custom",
        path: ["approverId"],
        message: "Choose different accounts for reviewer and approver",
      });
    for (const run of config.runTypes) {
      if (!config.schedule[run])
        context.addIssue({
          code: "custom",
          path: ["schedule", run],
          message: "Enter a scheduled date for each payment run",
        });
    }
  });
export type CycleConfig = z.infer<typeof configSchema>;
export type ContractDefaults = Pick<
  CycleConfig,
  "runTypes" | "requiredDocs" | "reviewerId" | "approverId"
>;
export const contractSchema = z.object({
  number: code,
  name: requiredText,
  projectCode: normalizedCode,
  active: z.boolean(),
  defaults: z
    .object({
      runTypes: z
        .array(z.enum(runTypes))
        .min(1)
        .max(2)
        .refine((runs) => new Set(runs).size === runs.length),
      requiredDocs: z
        .array(requiredText)
        .max(20)
        .refine((labels) => new Set(labels).size === labels.length),
      reviewerId: positiveId.nullable(),
      approverId: positiveId.nullable(),
    })
    .refine(
      (settings) =>
        !settings.reviewerId || settings.reviewerId !== settings.approverId,
      "Choose different accounts for reviewer and approver",
    ),
});
export type Contract = z.infer<typeof contractSchema>;

export const docId = z.uuid().nullable();
export const timesheetSchema = z
  .object({
    received: z.boolean(),
    inProgress: z.literal(true).optional(),
    receivedDate: date.nullable(),
    documentId: docId,
    remarks: notes,
  })
  .refine(
    (row) => !row.received || !row.inProgress,
    "Choose either Received or Pending",
  )
  .refine(
    (row) => !row.received || !!row.receivedDate,
    "Enter the received date",
  )
  .refine(
    (row) => row.received || (!row.receivedDate && !row.documentId),
    "Mark the timesheet received before saving receipt details",
  );
export const checkSchema = z.object({
  done: z.boolean(),
  remarks: notes,
  documentId: docId,
});
export const calculationSchema = z
  .object({
    reference: requiredText,
    earnings: z.number().int().nonnegative().max(99999999999),
    deductions: z.number().int().nonnegative().max(99999999999),
    documentId: z.uuid(),
  })
  .refine(
    ({ earnings, deductions }) => deductions <= earnings,
    "Deductions cannot exceed earnings.",
  );

export const discrepancySchema = z.object({
  description: notes.min(1),
  resolution: notes,
  documentId: docId,
});
export const inputSchema = z.object({
  type: z.enum(inputTypes),
  remarks: notes.min(1),
  documentId: docId,
});
export const payrollInputCategories = [
  "Unpaid Leave",
  "Advance Salary Deduction",
] as const;
const manpowerInputSchema = z.object({
  category: z.enum(payrollInputCategories),
  staffId: code,
  remarks: notes,
});
export const paymentSchema = z.object({
  scheduledDate: date,
  paidDate: date.nullable(),
  documentId: docId.optional(),
});
export const payslipSchema = z
  .object({
    status: z.enum(payslipStates),
    issuedDate: date.nullable(),
    documentId: docId,
  })
  .refine(
    (row) => (row.status === "Issued" ? !!row.issuedDate : !row.issuedDate),
    "Enter an issuance date only for an issued payslip",
  );
export const issueSchema = z
  .object({
    type: z.enum(issueTypes),
    description: notes.min(1),
    assignedId: positiveId,
    action: notes,
    status: z.enum(issueStates),
    resolvedDate: date.nullable(),
    documentId: docId,
  })
  .refine(
    (row) =>
      row.status === "Resolved"
        ? !!(row.action && row.resolvedDate)
        : !row.resolvedDate,
    "A resolved issue needs an action and resolution date",
  );
export const commandSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("configure"), config: configSchema }),
  z.object({ action: z.literal("refreshRoster") }),
  z.object({
    action: z.literal("timesheet"),
    staffId: code,
    value: timesheetSchema,
  }),
  z.object({
    action: z.literal("check"),
    key: z.enum(editableChecks),
    value: checkSchema,
    type: z.enum(runTypes).optional(),
  }),
  z.object({
    action: z.literal("calculation"),
    type: z.enum(runTypes),
    value: calculationSchema,
  }),
  z.object({
    action: z.literal("discrepancy"),
    type: z.enum(runTypes),
    id: z.uuid().optional(),
    value: discrepancySchema,
  }),
  z.object({
    action: z.literal("input"),
    id: z.uuid().optional(),
    value: inputSchema,
  }),
  z.object({ action: z.literal("removeInput"), id: z.uuid() }),
  z.object({
    action: z.literal("document"),
    label: requiredText,
    documentId: docId,
  }),
  z.object({
    action: z.literal("exception"),
    key: z.enum(exceptionKeys),
    reason: notes.min(1).nullable(),
  }),
  z.object({
    action: z.enum([
      "submit",
      "forward",
      "return",
      "approve",
      "reject",
      "close",
    ]),
    reason: notes.default(""),
    type: z.enum(runTypes).optional(),
  }),
  z.object({
    action: z.literal("payment"),
    type: z.enum(runTypes),
    value: paymentSchema,
  }),
  z.object({
    action: z.literal("manpowerInput"),
    id: z.uuid().optional(),
    value: manpowerInputSchema,
  }),
  z.object({ action: z.literal("removeManpowerInput"), id: z.uuid() }),
  z.object({ action: z.literal("noManpowerInputs"), confirmed: z.boolean() }),
  z.object({
    action: z.literal("payslip"),
    staffId: code,
    value: payslipSchema,
  }),
  z.object({
    action: z.literal("payslipChecklist"),
    entries: z
      .array(z.object({ staffId: code, generated: z.boolean() }))
      .min(1)
      .refine(
        (entries) =>
          new Set(entries.map(({ staffId }) => staffId)).size ===
          entries.length,
        "Include each Staff ID once",
      ),
  }),
  z.object({
    action: z.literal("issue"),
    id: z.uuid().optional(),
    value: issueSchema,
  }),
]);
export type Command = z.infer<typeof commandSchema>;
export type Timesheet = z.infer<typeof timesheetSchema>;
export type PayrollCheck = z.infer<typeof checkSchema>;
export type PayrollInput = z.infer<typeof inputSchema>;
export type Payment = { paidDate: string | null; documentId?: string | null };
export type ManpowerInput = z.infer<typeof manpowerInputSchema>;
export type ManpowerInputs = {
  entries: Record<string, ManpowerInput>;
  noInputRequired: boolean;
};
export type Payslip = z.infer<typeof payslipSchema> & { generated?: boolean };
export type Issue = z.infer<typeof issueSchema>;
export type RunCalculation = z.infer<typeof calculationSchema>;
export type Discrepancy = z.infer<typeof discrepancySchema>;

export type RosterMember = Pick<
  Manpower,
  "staffId" | "fullName" | "position" | "department" | "projectCode"
>;
export type Decision = {
  userId: number;
  at: string;
  reason: string;
  outcome?: "Forwarded" | "Returned" | "Approved" | "Rejected" | "Closed";
};
export type Workflow =
  | "Draft"
  | "Awaiting Reviewer"
  | "Awaiting Approver"
  | "Returned"
  | "Rejected"
  | "Approved"
  | "Closed";
export const overallStatuses = [
  "Not Started",
  "In Progress",
  "Attention Required",
  "Closed",
] as const;
export type OverallStatus = (typeof overallStatuses)[number];

export type CycleState = {
  roster: RosterMember[];
  timesheets: Record<string, Timesheet>;
  checks: Partial<
    Record<
      | keyof typeof preChecks
      | keyof typeof processingChecks
      | keyof typeof postChecks,
      PayrollCheck
    >
  >;
  inputs: Record<string, PayrollInput>;
  documents: Record<string, string>;
  exceptions: Partial<Record<(typeof exceptionKeys)[number], Decision>>;
  workflow: Workflow;
  reviewer?: Decision;
  approver?: Decision;
  closure?: Decision;
  payments: Partial<Record<(typeof runTypes)[number], Payment>>;
  payslips: Record<string, Payslip>;
  issues: Record<string, Issue>;
  processingRuns?: Partial<Record<RunType, ProcessingRun>>;
};
export type ProcessingRun = {
  workflow: Exclude<Workflow, "Closed">;
  checks: Partial<Record<(typeof processingEditKeys)[number], PayrollCheck>>;
  calculation?: RunCalculation;
  payrollInputs?: ManpowerInputs;
  discrepancies: Record<string, Discrepancy>;
  reviewer?: Decision;
  approver?: Decision;
  approvedVersion?: number;
};
export const emptyProcessingRun = (): ProcessingRun => ({
  workflow: "Draft",
  checks: {},
  discrepancies: {},
});

export function hasSubmittedRun(cycle: Cycle) {
  return Object.values(cycle.state.processingRuns ?? {}).some(
    (run) => !isDraft(run.workflow),
  );
}

export function runHasHold(run: ProcessingRun) {
  return Object.values(run.discrepancies).some(({ resolution }) => !resolution);
}

export function runCheckStatus(
  run: ProcessingRun,
  key: ProcessingCheckKey,
  type: RunType,
): "Complete" | "Pending" | "Not tracked" {
  switch (key) {
    case "payrollInputs": {
      if (run.payrollInputs)
        return run.payrollInputs.noInputRequired ||
          Object.keys(run.payrollInputs.entries).length > 0
          ? "Complete"
          : "Pending";
      const inputs = basicPayrollInputChecks.map((input) =>
        runCheckStatus(run, input, type),
      );
      if (inputs.every((status) => status === "Complete")) return "Complete";
      return inputs.includes("Pending") ? "Pending" : "Not tracked";
    }
    case "summaryReview":
      return run.checks.summaryReview?.done ||
        run.workflow === "Awaiting Approver" ||
        run.workflow === "Approved"
        ? "Complete"
        : "Pending";
    case "summaryApproval":
      return run.checks.summaryApproval?.done || run.workflow === "Approved"
        ? "Complete"
        : "Pending";
    case "calculations":
      if (
        run.checks.calculations?.done ??
        (type === "Basic Salary" && !!run.calculation)
      )
        return "Complete";
      return run.checks.calculations === undefined &&
        run.workflow === "Approved"
        ? "Not tracked"
        : "Pending";
    default:
      if (run.checks[key]?.done) return "Complete";
      // Earlier submitted runs did not capture these checks.
      if (
        run.checks[key] === undefined &&
        !isDraft(run.workflow) &&
        (key === "advanceSalaryDeduction" ||
          key === "unpaidLeave" ||
          key === "attendanceReport")
      )
        return "Not tracked";
      return "Pending";
  }
}

export function runChecklistComplete(type: RunType, run: ProcessingRun) {
  return !runHasHold(run) && runProcessingFlags(type, run).every(Boolean);
}

export function runProcessingProgress(type: RunType, run: ProcessingRun) {
  return progress(runProcessingFlags(type, run), "Approved");
}

function runProcessingFlags(type: RunType, run: ProcessingRun) {
  return [...runPreparationChecks[type], ...summaryCheckKeys]
    .map((key) => runCheckStatus(run, key, type))
    .filter((status) => status !== "Not tracked")
    .map((status) => status === "Complete");
}
export const contractDefaults: ContractDefaults = {
  runTypes: [...runTypes],
  requiredDocs: [],
  reviewerId: null,
  approverId: null,
};
export const emptyCycle = (roster: RosterMember[]): CycleState => ({
  roster,
  timesheets: {},
  checks: {},
  inputs: {},
  documents: {},
  exceptions: {},
  workflow: "Draft",
  payments: {},
  payslips: {},
  issues: {},
});
export const emptyTimesheet: Timesheet = {
  received: false,
  receivedDate: null,
  documentId: null,
  remarks: "",
};
export const emptyCheck: PayrollCheck = {
  done: false,
  remarks: "",
  documentId: null,
};
export const emptyPayment: Payment = {
  paidDate: null,
};
export const paymentStatus = (
  payment?: Payment,
): (typeof paymentStates)[number] => (payment?.paidDate ? "Paid" : "Not Paid");
export const emptyPayslip: Payslip = {
  status: "Not Generated",
  issuedDate: null,
  documentId: null,
};
export function isPayslipGenerated(payslip?: Payslip) {
  return (
    payslip?.generated ?? (!!payslip && payslip.status !== "Not Generated")
  );
}

export type MasterRecord = {
  profile: Manpower;
  effectiveFrom: string;
  version: number;
};
export type ImportKind =
  | "new"
  | "updated"
  | "unchanged"
  | "duplicate"
  | "invalid";
export type ImportPreview = {
  rows: {
    row: number;
    staffId: string;
    fullName: string;
    contractNumber: string;
    kind: ImportKind;
    detail: string;
  }[];
  counts: Record<ImportKind, number>;
  token: string;
};

export const cycleCreateSchema = z.object({
  contractNumber: code,
  period,
  config: configSchema,
});
export type Cycle = {
  id: number;
  contractNumber: string;
  contractName: string;
  projectCode: string;
  period: string;
  config: CycleConfig;
  state: CycleState;
  version: number;
  createdBy: number;
  approvedVersion: number | null;
};
export type ContractRecord = Contract & { version: number };
export type AccountOption = { id: number; label: string };
export type CycleDetails = {
  cycle: Cycle;
  summary: CycleRollup;
  operator: boolean;
  canAuthorizeExceptions: boolean;
  actorId: number;
  users: AccountOption[];
  documents: DocumentLabel[];
};
export const trackerDeletionConfirmation = (
  cycle: Pick<Cycle, "contractNumber" | "period">,
) => `${cycle.contractNumber} ${cycle.period}`;
export type DashboardFilter = {
  year?: string;
  month?: string;
  contract?: string;
  project?: string;
  status?: OverallStatus;
};
export type Progress = {
  done: number;
  total: number;
  percent: number;
  label: string;
};
export type Task = {
  label: string;
  section: "pre" | "processing" | "post";
  urgent: boolean;
  assigneeId?: number;
};
export type CycleRollup = {
  id: number;
  contractNumber: string;
  contractName: string;
  projectCode: string;
  period: string;
  status: OverallStatus;
  pre: Progress;
  processing: Progress;
  post: Progress;
  workflow: Workflow;
  timesheets: {
    total: number;
    received: number;
    pending: number;
    overdue: number;
    awaiting: number;
    submissionRate: number;
  };
  payslips: { expected: number; generated: number; issued: number };
  payments: Partial<Record<RunType, ReturnType<typeof paymentStatus>>>;
  runWorkflows?: Partial<
    Record<RunType, ProcessingRun["workflow"] | "On Hold">
  >;
  costing: Costing | null;
  tasks: Task[];
};
export type Dashboard = {
  cycles: (CycleRollup & { canOpen: boolean })[];
  contracts: ContractRecord[];
  contractDeletionBlocks?: Record<string, string | null>;
  years: string[];
  projects: string[];
  summary: {
    active: number;
    completed: number;
    inProgress: number;
    attention: number;
    pre: Progress;
    processing: Progress;
    post: Progress;
    costing: Costing | null;
  };
};

export type Costing = Pick<RunCalculation, "earnings" | "deductions">;

export function sumCosting(
  items: (Costing | null | undefined)[],
): Costing | null {
  const recorded = items.filter((value) => value != null);
  if (!recorded.length) return null;
  return recorded.reduce(
    (total, value) => ({
      earnings: total.earnings + value.earnings,
      deductions: total.deductions + value.deductions,
    }),
    { earnings: 0, deductions: 0 },
  );
}

export function percent(done: number, total: number) {
  return total ? Math.round((done * 100) / total) : 0;
}

export function progress(flags: boolean[], doneLabel: string): Progress {
  const done = flags.filter(Boolean).length;
  return {
    done,
    total: flags.length,
    percent: percent(done, flags.length),
    label:
      done === flags.length
        ? doneLabel
        : done > 0
          ? "In Progress"
          : "Not Started",
  };
}

export const timesheetStatuses = [
  "Received",
  "Pending",
  "Overdue",
  "Awaiting submission",
] as const;

export function timesheetStatus(
  value: Timesheet | undefined,
  deadline: string,
  today: string,
): (typeof timesheetStatuses)[number] {
  if (value?.received) return "Received";
  if (today > deadline) return "Overdue";
  return value?.inProgress ? "Pending" : "Awaiting submission";
}

export function rollup(cycle: Cycle, today: string): CycleRollup {
  const { state, config } = cycle;
  const total = state.roster.length;
  const receipts = state.roster.map(({ staffId }) =>
    timesheetStatus(state.timesheets[staffId], config.deadline, today),
  );
  const received = receipts.filter((status) => status === "Received").length;
  const pending = receipts.filter((status) => status === "Pending").length;
  const overdue = receipts.filter((status) => status === "Overdue").length;
  const awaiting = total - received - pending - overdue;
  const pendingBeforeDeadline = pending + awaiting;
  const checked = (key: keyof CycleState["checks"]) =>
    state.checks[key]?.done === true;
  const pre = progress(
    [
      checked("roster"),
      received === total || !!state.exceptions.timesheets,
      checked("inputs"),
      checked("preReview"),
    ],
    "Ready",
  );
  const approved = state.workflow === "Approved" || state.workflow === "Closed";
  const reviewed = state.workflow === "Awaiting Approver" || approved;
  const runs =
    state.processingRuns &&
    config.runTypes.map(
      (type) =>
        [type, state.processingRuns?.[type] ?? emptyProcessingRun()] as const,
    );
  const processing = runs
    ? progress(
        runs.flatMap(([type, run]) => runProcessingFlags(type, run)),
        "Approved",
      )
    : progress(
        [...legacyProcessingEditKeys.map(checked), reviewed, approved],
        "Approved",
      );
  if (
    state.workflow === "Awaiting Reviewer" ||
    state.workflow === "Awaiting Approver"
  )
    processing.label = "In Review";
  const payments = Object.fromEntries(
    config.runTypes.map((type) => [type, paymentStatus(state.payments[type])]),
  ) as CycleRollup["payments"];
  const unpaidRuns = config.runTypes.filter(
    (type) => payments[type] !== "Paid",
  );
  const lateRuns = unpaidRuns.filter(
    (type) => today > (config.schedule[type] ?? config.deadline),
  );
  const generatedPayslips = state.roster.filter(({ staffId }) =>
    isPayslipGenerated(state.payslips[staffId]),
  ).length;
  const issuedPayslips = state.roster.filter(
    ({ staffId }) => state.payslips[staffId]?.status === "Issued",
  ).length;
  const pendingPayslips = total - generatedPayslips;
  const unresolvedIssues = Object.values(state.issues).filter(
    (issue) => issue.status !== "Resolved",
  ).length;
  const post = approved
    ? progress(
        [
          !unpaidRuns.length || !!state.exceptions.payments,
          !pendingPayslips || !!state.exceptions.payslips,
          !unresolvedIssues || !!state.exceptions.issues,
          checked("reconciliation") || !!state.exceptions.reconciliation,
        ],
        state.workflow === "Closed" ? "Closed" : "Ready to close",
      )
    : { done: 0, total: 4, percent: 0, label: "Not Started" };
  const tasks: Task[] = [];
  if (state.workflow !== "Closed") {
    if (!approved && !state.exceptions.timesheets) {
      if (overdue)
        tasks.push({
          section: "pre",
          label: `${overdue} overdue timesheet${overdue === 1 ? "" : "s"}`,
          urgent: true,
        });
      if (pendingBeforeDeadline)
        tasks.push({
          section: "pre",
          label: `${pendingBeforeDeadline} missing timesheet${pendingBeforeDeadline === 1 ? "" : "s"}`,
          urgent: false,
        });
    }
    if (!runs && state.workflow === "Awaiting Reviewer")
      tasks.push({
        section: "processing",
        label: "Payroll summary awaiting reviewer",
        urgent: false,
        assigneeId: config.reviewerId ?? undefined,
      });
    if (!runs && state.workflow === "Awaiting Approver")
      tasks.push({
        section: "processing",
        label: "Payroll summary awaiting approver",
        urgent: false,
        assigneeId: config.approverId ?? undefined,
      });
    if (
      !runs &&
      (state.workflow === "Returned" || state.workflow === "Rejected")
    )
      tasks.push({
        section: "processing",
        label: "Payroll summary needs correction",
        urgent: true,
        assigneeId: cycle.createdBy,
      });
    for (const type of unpaidRuns)
      if (
        !state.exceptions.payments &&
        (approved || state.processingRuns?.[type]?.workflow === "Approved")
      )
        tasks.push({
          section: "post",
          label: `${type} payment confirmation outstanding`,
          urgent: lateRuns.includes(type),
        });
    if (approved) {
      if (pendingPayslips && !state.exceptions.payslips)
        tasks.push({
          section: "post",
          label: `${pendingPayslips} payslip${pendingPayslips === 1 ? "" : "s"} awaiting generation confirmation`,
          urgent: false,
        });
      if (unresolvedIssues && !state.exceptions.issues)
        tasks.push({
          section: "post",
          label: `${unresolvedIssues} unresolved payroll issue${unresolvedIssues === 1 ? "" : "s"}`,
          urgent: true,
        });
      if (!checked("reconciliation") && !state.exceptions.reconciliation)
        tasks.push({
          section: "post",
          label: "Post-payroll checks outstanding",
          urgent: false,
        });
      if (post.percent === 100)
        tasks.push({
          section: "post",
          label: "Payroll cycle ready to close",
          urgent: false,
        });
    }
  }
  if (isDraft(state.workflow)) {
    if (!checked("roster"))
      tasks.push({
        section: "pre",
        label: "Manpower roster awaiting confirmation",
        urgent: false,
      });
    if (!checked("inputs"))
      tasks.push({
        section: "pre",
        label: "Payroll inputs awaiting confirmation",
        urgent: false,
      });
    if (pre.done === pre.total - 1 && !checked("preReview")) {
      tasks.push({
        section: "pre",
        label: "Pre-payroll review outstanding",
        urgent: false,
      });
    }
    if (!runs && pre.percent === 100) {
      const missingDocuments = state.exceptions.documents
        ? 0
        : config.requiredDocs.filter(
            (label) => !Object.hasOwn(state.documents, label),
          ).length;
      const outstandingChecks = legacyProcessingEditKeys.filter(
        (key) => !checked(key),
      ).length;
      const hasAssignees = !!(config.reviewerId && config.approverId);
      if (outstandingChecks)
        tasks.push({
          section: "processing",
          label: `${outstandingChecks} processing check${outstandingChecks === 1 ? "" : "s"} outstanding`,
          urgent: false,
        });
      if (missingDocuments)
        tasks.push({
          section: "processing",
          label: `${missingDocuments} required document${missingDocuments === 1 ? "" : "s"} missing`,
          urgent: false,
        });
      if (!hasAssignees)
        tasks.push({
          section: "processing",
          label: "Assign a reviewer and approver",
          urgent: false,
        });
      if (!outstandingChecks && !missingDocuments && hasAssignees)
        tasks.push({
          section: "processing",
          label: "Payroll summary ready to submit",
          urgent: false,
        });
    }
  }
  if (runs && state.workflow !== "Closed" && pre.percent === 100) {
    for (const [type, run] of runs) {
      const { workflow } = run;
      const hold = runHasHold(run);
      const decisionDue =
        workflow === "Awaiting Reviewer" || workflow === "Awaiting Approver";
      const correction = workflow === "Returned" || workflow === "Rejected";
      if (workflow === "Approved") continue;
      const label = hold
        ? "On hold pending discrepancy resolution"
        : decisionDue
          ? `Payroll summary awaiting ${workflow === "Awaiting Reviewer" ? "reviewer" : "approver"}`
          : correction
            ? "Payroll summary needs correction"
            : "Processing checks outstanding";
      tasks.push({
        section: "processing",
        label: `${type} · ${label}`,
        urgent: hold || correction,
        assigneeId:
          (workflow === "Awaiting Reviewer"
            ? config.reviewerId
            : workflow === "Awaiting Approver"
              ? config.approverId
              : cycle.createdBy) ?? undefined,
      });
    }
  }
  const started =
    received > 0 ||
    Object.values(state.checks).some((check) => check.done) ||
    Object.keys(state.inputs).length > 0 ||
    Object.keys(state.documents).length > 0 ||
    Object.keys(state.exceptions).length > 0 ||
    state.workflow !== "Draft";
  const status =
    state.workflow === "Closed"
      ? "Closed"
      : tasks.some((task) => task.urgent)
        ? "Attention Required"
        : started
          ? "In Progress"
          : "Not Started";
  return {
    id: cycle.id,
    contractNumber: cycle.contractNumber,
    contractName: cycle.contractName,
    projectCode: cycle.projectCode,
    period: cycle.period,
    status,
    pre,
    processing,
    post,
    workflow: state.workflow,
    tasks,
    payments,
    payslips: {
      expected: total,
      generated: generatedPayslips,
      issued: issuedPayslips,
    },
    runWorkflows:
      runs &&
      Object.fromEntries(
        runs.map(([type, run]) => [
          type,
          runHasHold(run) ? "On Hold" : run.workflow,
        ]),
      ),
    costing: sumCosting(runs?.map(([, run]) => run.calculation) ?? []),
    timesheets: {
      total,
      pending,
      overdue,
      received,
      awaiting,
      submissionRate: percent(received, total),
    },
  };
}

export function defaultCycleConfig(
  payrollPeriod: string,
  defaults: ContractDefaults,
): CycleConfig {
  const [year, month] = payrollPeriod.split("-").map(Number);
  const cutoffEnd = new Date(Date.UTC(year, month, 0))
    .toISOString()
    .slice(0, 10);
  return {
    ...defaults,
    cutoffStart: `${payrollPeriod}-01`,
    cutoffEnd,
    deadline: cutoffEnd,
    schedule: Object.fromEntries(
      defaults.runTypes.map((run) => [run, cutoffEnd]),
    ),
  };
}

export const MAX_PAYROLL_FILE_BYTES = 10 * 1024 * 1024;
export type DocumentLabel = { id: string; name: string };
export type CycleAuditRecord = {
  id: number;
  actorId: number;
  actorName: string;
  action: string;
  subject: string;
  oldValue: unknown;
  newValue: unknown;
  reason: string;
  at: string;
};
export function isDraft(workflow: Workflow) {
  return (
    workflow === "Draft" || workflow === "Returned" || workflow === "Rejected"
  );
}

export type Notification = {
  id: number;
  cycleId: number;
  contractNumber: string;
  period: string;
  message: string;
  createdAt: string;
  readAt: string | null;
};
export type NotificationInbox = {
  notifications: Notification[];
  unread: number;
  reminders: {
    cycleId: number;
    contractNumber: string;
    period: string;
    section: "pre" | "post";
    message: string;
  }[];
};
export type AuditPage = { entries: CycleAuditRecord[]; next: number | null };
