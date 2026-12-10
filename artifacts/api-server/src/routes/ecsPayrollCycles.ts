import { Router } from "express";
import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  gte,
  isNull,
  like,
  lte,
  or,
  sql,
} from "drizzle-orm";
import { z } from "zod/v4";
import {
  db,
  ecsAssignments,
  ecsAudit,
  ecsContracts,
  ecsCycles,
  ecsDocuments,
  ecsManpower,
  ecsNotifications,
  usersTable,
  type PublicUser,
} from "@workspace/db";
import { malaysiaToday } from "@workspace/db/calendar";
import {
  code,
  contractSchema,
  cycleCreateSchema,
  emptyCycle,
  overallStatuses,
  normalizedCode,
  percent,
  positiveId,
  rollup,
  sumCosting,
  trackerDeletionConfirmation,
  type AccountOption,
  type Cycle,
  type CycleConfig,
  type CycleRollup,
  type Dashboard,
  type RosterMember,
} from "@workspace/db/ecs-payroll";
import {
  audit,
  isPayrollOperator,
  lockMaster,
  PayrollError,
  requireAssignmentRevisions,
  requirePayrollOperator,
  type Transaction,
} from "../lib/ecsPayrollStore";

const router = Router();
export const cycleIdSchema = z.coerce.number().pipe(positiveId);

function contractReferences(query: Transaction | typeof db) {
  return {
    hasCycles: sql<boolean>`EXISTS (${query
      .select({ id: ecsCycles.id })
      .from(ecsCycles)
      .where(eq(ecsCycles.contractNumber, ecsContracts.number))})`,
    hasAssignments: sql<boolean>`EXISTS (${query
      .select({ staffId: ecsAssignments.staffId })
      .from(ecsAssignments)
      .where(eq(ecsAssignments.contractNumber, ecsContracts.number))})`,
  };
}

function contractDeletionBlock(
  active: boolean,
  hasCycles: boolean,
  hasAssignments: boolean,
) {
  if (hasCycles) return "This contract has payroll cycles and cannot be deleted.";
  if (active && hasAssignments)
    return "This contract has manpower assignment history. Set it to inactive before deleting it.";
  return null;
}

async function removeContractManpower(tx: Transaction, number: string) {
  const pointsToContract = sql`${ecsManpower.profile}->>'contractNumber' = ${number}`;
  await tx
    .delete(ecsAssignments)
    .where(eq(ecsAssignments.contractNumber, number));
  const [profile] = await tx
    .select({ staffId: ecsManpower.staffId })
    .from(ecsManpower)
    .where(pointsToContract)
    .limit(1);
  if (!profile) return;

  await requireAssignmentRevisions(tx);
  const replacement = tx.$with("remaining_assignment").as(
    tx
      .selectDistinctOn([ecsAssignments.staffId], {
        staffId: ecsAssignments.staffId,
        profile: ecsAssignments.profile,
        from: ecsAssignments.from,
        until: ecsAssignments.until,
        superseded: ecsAssignments.superseded,
        contractNumber: ecsAssignments.contractNumber,
      })
      .from(ecsAssignments)
      .innerJoin(ecsManpower, eq(ecsManpower.staffId, ecsAssignments.staffId))
      .where(pointsToContract)
      .orderBy(
        ecsAssignments.staffId,
        asc(ecsAssignments.superseded),
        sql`${ecsAssignments.until} IS NOT NULL`,
        desc(ecsAssignments.from),
        desc(ecsAssignments.revision),
      ),
  );
  // Keep the employee and their other assignments. If none is open, keep the
  // profile archived so the historical assignment dates stay intact.
  await tx
    .with(replacement)
    .update(ecsManpower)
    .set({
      profile: sql`
        ${replacement.profile}
        || jsonb_build_object(
          'contractNumber', ${replacement.contractNumber},
          'identity', coalesce(${ecsManpower.profile}->>'identity', '')
        )
        || CASE
          WHEN ${ecsManpower.profile}->>'removedOn' IS NOT NULL
            THEN jsonb_build_object('removedOn', ${ecsManpower.profile}->>'removedOn')
          WHEN ${replacement.until} IS NOT NULL OR ${replacement.superseded}
            THEN jsonb_build_object('removedOn', ${malaysiaToday()}::text)
          ELSE '{}'::jsonb
        END`,
      effectiveFrom: sql`${replacement.from}`,
      version: sql`${ecsManpower.version} + 1`,
    })
    .from(replacement)
    .where(eq(ecsManpower.staffId, replacement.staffId));

  await tx.delete(ecsManpower).where(pointsToContract);
}

const filterSchema = z.object({
  year: z
    .string()
    .regex(/^20\d{2}$/)
    .optional(),
  month: z
    .string()
    .regex(/^(0[1-9]|1[0-2])$/)
    .optional(),
  contract: code.optional(),
  project: normalizedCode.optional(),
  status: z.enum(overallStatuses).optional(),
});

export async function userOptions(
  dbRef: Transaction | typeof db,
  actionable = true,
): Promise<AccountOption[]> {
  const moduleAccess = or(
    eq(usersTable.role, "super_admin"),
    isNull(usersTable.moduleAccess),
    sql`'hr-administration' = ANY(${usersTable.moduleAccess})`,
  );
  const moduleWrite = or(
    eq(usersTable.role, "super_admin"),
    isNull(usersTable.moduleViewOnly),
    sql`NOT ('hr-administration' = ANY(${usersTable.moduleViewOnly}))`,
  );
  const users = await dbRef
    .select({
      id: usersTable.id,
      first: usersTable.firstName,
      last: usersTable.lastName,
    })
    .from(usersTable)
    .where(
      and(
        eq(usersTable.status, "approved"),
        moduleAccess,
        actionable ? moduleWrite : undefined,
      ),
    )
    .orderBy(
      asc(usersTable.firstName),
      asc(usersTable.lastName),
      asc(usersTable.id),
    );
  return users.map(({ id, first, last }) => ({
    id,
    label: `${first} ${last}`.trim(),
  }));
}

export async function verifyAssignees(
  tx: Transaction,
  settings: Pick<CycleConfig, "reviewerId" | "approverId">,
) {
  const ids = [settings.reviewerId, settings.approverId].filter(
    (id) => id !== null,
  );
  if (!ids.length) return;
  const approved = new Set((await userOptions(tx)).map(({ id }) => id));
  if (ids.some((id) => !approved.has(id)))
    throw new PayrollError(
      400,
      "Choose approved assignees with HR Administration edit access.",
    );
}

export async function snapshotRoster(
  tx: Transaction,
  contractNumber: string,
  config: CycleConfig,
): Promise<RosterMember[]> {
  await requireAssignmentRevisions(tx);
  const assignments = await tx
    .select()
    .from(ecsAssignments)
    .where(
      and(
        eq(ecsAssignments.contractNumber, contractNumber),
        eq(ecsAssignments.superseded, false),
        lte(ecsAssignments.from, config.cutoffEnd),
        or(
          isNull(ecsAssignments.until),
          sql`${ecsAssignments.until} > ${config.cutoffStart}`,
        ),
      ),
    )
    .orderBy(asc(ecsAssignments.staffId), desc(ecsAssignments.from));
  const roster = new Map<string, RosterMember>();
  for (const { profile, from, until } of assignments) {
    const start = [config.cutoffStart, from, profile.joined ?? from]
      .sort()
      .at(-1)!;
    if (
      roster.has(profile.staffId) ||
      start > config.cutoffEnd ||
      (until && start >= until) ||
      (profile.left && start > profile.left) ||
      (profile.employmentStatus === "Inactive" && !profile.left)
    )
      continue;
    const { staffId, fullName, position, department, projectCode } = profile;
    roster.set(staffId, {
      staffId,
      fullName,
      position,
      department,
      projectCode,
    });
  }
  return [...roster.values()];
}

export function canReadCycle(user: PublicUser, cycle: Cycle) {
  return (
    isPayrollOperator(user) ||
    cycle.config.reviewerId === user.id ||
    cycle.config.approverId === user.id
  );
}

export function restrictPostPayroll(cycle: Cycle) {
  const { state } = cycle;
  state.payments = {};
  state.payslips = {};
  state.issues = {};
  delete state.checks.reconciliation;
  delete state.exceptions.payments;
  delete state.exceptions.payslips;
  delete state.exceptions.issues;
  delete state.exceptions.reconciliation;
  delete state.closure;
}

export async function findCycle(id: number) {
  const [cycle] = await db.select().from(ecsCycles).where(eq(ecsCycles.id, id));
  if (!cycle) throw new PayrollError(404, "Payroll cycle not found.");
  return cycle;
}

function combine(cycles: CycleRollup[], stage: "pre" | "processing" | "post") {
  const done = cycles.reduce((sum, cycle) => sum + cycle[stage].done, 0);
  const total = cycles.reduce((sum, cycle) => sum + cycle[stage].total, 0);
  return { done, total, percent: percent(done, total), label: "" };
}

router.get("/dashboard", async (req, res) => {
  const filters = filterSchema.parse(req.query);
  const today = malaysiaToday();
  const operator = isPayrollOperator(req.user!);
  const [cycles, contracts, periods] = await Promise.all([
    db
      .select()
      .from(ecsCycles)
      .where(
        and(
          filters.year
            ? like(ecsCycles.period, `${filters.year}-%`)
            : undefined,
          filters.month
            ? like(ecsCycles.period, `%-${filters.month}`)
            : undefined,
          filters.contract
            ? eq(ecsCycles.contractNumber, filters.contract)
            : undefined,
          filters.project
            ? eq(ecsCycles.projectCode, filters.project)
            : undefined,
        ),
      )
      .orderBy(desc(ecsCycles.period), asc(ecsCycles.contractNumber)),
    db
      .select({
        ...getTableColumns(ecsContracts),
        ...(operator ? contractReferences(db) : {}),
      })
      .from(ecsContracts)
      .orderBy(asc(ecsContracts.number)),
    db
      .selectDistinct({
        period: ecsCycles.period,
        project: ecsCycles.projectCode,
      })
      .from(ecsCycles),
  ]);
  const matches = cycles
    .map((cycle) => ({
      ...rollup(cycle, today),
      canOpen: canReadCycle(req.user!, cycle),
    }))
    .filter((item) => !filters.status || item.status === filters.status);
  const active = new Set(
    contracts
      .filter((contract) => contract.active)
      .map((contract) => contract.number),
  );
  const response: Dashboard = {
    cycles: matches,
    contracts: contracts.map(
      ({ hasCycles: _cycles, hasAssignments: _assignments, ...contract }) =>
        operator
          ? contract
          : {
              ...contract,
              defaults: {
                ...contract.defaults,
                reviewerId: null,
                approverId: null,
                requiredDocs: [],
              },
            },
    ),
    ...(operator && {
      contractDeletionBlocks: Object.fromEntries(
        contracts.map(({ number, active, hasCycles, hasAssignments }) => [
          number,
          contractDeletionBlock(
            active,
            hasCycles ?? false,
            hasAssignments ?? false,
          ),
        ]),
      ),
    }),
    years: [
      ...new Set([
        today.slice(0, 4),
        ...periods.map(({ period }) => period.slice(0, 4)),
      ]),
    ]
      .sort()
      .reverse(),
    projects: [
      ...new Set(
        [
          ...contracts.map(({ projectCode }) => projectCode),
          ...periods.map(({ project }) => project),
        ].filter(Boolean),
      ),
    ].sort(),
    summary: {
      active: new Set(
        matches
          .filter((item) => active.has(item.contractNumber))
          .map((item) => item.contractNumber),
      ).size,
      completed: matches.filter((item) => item.status === "Closed").length,
      inProgress: matches.filter((item) => item.status === "In Progress")
        .length,
      attention: matches.filter((item) => item.status === "Attention Required")
        .length,
      pre: combine(matches, "pre"),
      processing: combine(matches, "processing"),
      post: combine(matches, "post"),
      costing: sumCosting(matches.map(({ costing }) => costing)),
    },
  };
  // Assignment identifiers are useful only to the recipient of a task.
  for (const entry of response.cycles)
    for (const task of entry.tasks) {
      if (task.assigneeId !== req.user!.id) delete task.assigneeId;
    }
  res.json(response);
});

router.get("/assignees", requirePayrollOperator, async (_req, res) =>
  res.json(await userOptions(db)),
);
router.put("/contracts", requirePayrollOperator, async (req, res) => {
  const { contract, version } = z
    .object({ contract: contractSchema, version: positiveId.nullable() })
    .parse(req.body);
  const result = await db.transaction(async (tx) => {
    await lockMaster(tx);
    const [previous] = await tx
      .select()
      .from(ecsContracts)
      .where(eq(ecsContracts.number, contract.number));
    if ((previous?.version ?? null) !== version)
      throw new PayrollError(
        409,
        "The contract has changed or already exists. Refresh and try again.",
      );
    await verifyAssignees(tx, contract.defaults);
    const [saved] = await tx
      .insert(ecsContracts)
      .values(contract)
      .onConflictDoUpdate({
        target: ecsContracts.number,
        set: { ...contract, version: (version ?? 0) + 1 },
      })
      .returning();
    await audit(
      tx,
      req.user!,
      previous ? "amend contract" : "register contract",
      contract.number,
      previous ?? null,
      saved,
    );
    return saved;
  });
  res.json(result);
});

router.delete("/contracts/:number", requirePayrollOperator, async (req, res) => {
  const number = code.parse(req.params.number);
  const { version } = z.object({ version: positiveId }).parse(req.body);
  await db.transaction(async (tx) => {
    await lockMaster(tx);
    const [record] = await tx
      .select({ ...getTableColumns(ecsContracts), ...contractReferences(tx) })
      .from(ecsContracts)
      .where(eq(ecsContracts.number, number))
      .for("update");
    if (!record) throw new PayrollError(404, "ECS contract not found.");
    const { hasCycles, hasAssignments, ...contract } = record;
    if (contract.version !== version)
      throw new PayrollError(
        409,
        "The contract has changed. Refresh it before deleting.",
      );

    const blocked = contractDeletionBlock(
      contract.active,
      hasCycles,
      hasAssignments,
    );
    if (blocked) throw new PayrollError(409, blocked);
    await removeContractManpower(tx, number);
    await tx.delete(ecsContracts).where(eq(ecsContracts.number, number));
    await audit(tx, req.user!, "delete contract", number, contract, null);
  });
  res.sendStatus(204);
});

router.post("/cycles", requirePayrollOperator, async (req, res) => {
  const { contractNumber, period, config } = cycleCreateSchema.parse(req.body);
  const cycle = await db.transaction(async (tx) => {
    await lockMaster(tx);
    const [contract] = await tx
      .select()
      .from(ecsContracts)
      .where(eq(ecsContracts.number, contractNumber));
    if (!contract?.active)
      throw new PayrollError(400, "Choose an active ECS contract.");
    await verifyAssignees(tx, config);
    if (
      config.reviewerId === req.user!.id ||
      config.approverId === req.user!.id
    ) {
      throw new PayrollError(
        400,
        "Choose a reviewer and approver other than the cycle initiator.",
      );
    }
    const roster = await snapshotRoster(tx, contractNumber, config);
    const [saved] = await tx
      .insert(ecsCycles)
      .values({
        contractNumber,
        contractName: contract.name,
        projectCode: contract.projectCode,
        period,
        config,
        state: { ...emptyCycle(roster), processingRuns: {} },
        createdBy: req.user!.id,
      })
      .onConflictDoNothing()
      .returning();
    if (!saved)
      throw new PayrollError(
        409,
        "A payroll cycle already exists for this contract and period.",
      );
    await audit(
      tx,
      req.user!,
      "create payroll cycle",
      period,
      null,
      { config, roster, workflow: "Draft" },
      saved.id,
    );
    return saved;
  });
  res.status(201).json(cycle);
});

router.delete("/cycles/:id", requirePayrollOperator, async (req, res) => {
  const id = cycleIdSchema.parse(req.params.id);
  const input = z
    .object({ version: positiveId, confirmation: z.string().trim().max(220) })
    .parse(req.body);
  await db.transaction(async (tx) => {
    const [cycle] = await tx
      .select()
      .from(ecsCycles)
      .where(eq(ecsCycles.id, id))
      .for("update");
    if (!cycle) throw new PayrollError(404, "Payroll tracker not found.");
    if (cycle.state.workflow === "Closed" && req.user!.role !== "super_admin")
      throw new PayrollError(
        403,
        "Only a super admin can delete a closed payroll tracker.",
      );
    if (cycle.version !== input.version)
      throw new PayrollError(
        409,
        "The payroll tracker has changed. Refresh it before deleting.",
      );
    if (input.confirmation !== trackerDeletionConfirmation(cycle))
      throw new PayrollError(
        400,
        "Enter the exact contract number and payroll month to confirm deletion.",
      );

    await tx.delete(ecsNotifications).where(eq(ecsNotifications.cycleId, id));
    await tx.delete(ecsDocuments).where(eq(ecsDocuments.cycleId, id));
    await tx.delete(ecsAudit).where(eq(ecsAudit.cycleId, id));
    await tx.delete(ecsCycles).where(eq(ecsCycles.id, id));
    await audit(
      tx,
      req.user!,
      "delete payroll tracker",
      trackerDeletionConfirmation(cycle),
      { trackerId: id, workflow: cycle.state.workflow },
      null,
    );
  });
  res.sendStatus(204);
});

router.get("/cycles/:id", async (req, res) => {
  const cycle = await findCycle(cycleIdSchema.parse(req.params.id));
  if (!canReadCycle(req.user!, cycle))
    throw new PayrollError(
      403,
      "Cycle details require Payroll HR access or assignment as reviewer or approver.",
    );
  const operator = isPayrollOperator(req.user!);
  const [users, documents] = await Promise.all([
    userOptions(db, false),
    db
      .select({ id: ecsDocuments.id, name: ecsDocuments.name })
      .from(ecsDocuments)
      .where(
        and(
          eq(ecsDocuments.cycleId, cycle.id),
          operator ? undefined : eq(ecsDocuments.scope, "preparation"),
        ),
      ),
  ]);
  const summary = rollup(cycle, malaysiaToday());
  if (!operator) restrictPostPayroll(cycle);
  for (const task of summary.tasks)
    if (task.assigneeId !== req.user!.id) delete task.assigneeId;
  res.json({
    cycle,
    summary,
    operator,
    canAuthorizeExceptions: req.user!.role === "super_admin",
    actorId: req.user!.id,
    users,
    documents,
  });
});

export default router;
