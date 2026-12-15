import { Router, type RequestHandler } from "express";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import {
  db,
  employeesTable,
  hrmsDepartmentsTable,
  hrmsGradesTable,
  hrmsSubDepartmentsTable,
  orgPositionsTable as P,
  orgAssignmentsTable as A,
  orgChangeSetsTable as C,
  orgAuditTable as H,
} from "@workspace/db";
import type {
  OrgPosition,
  OrgAssignment,
  OrgOperation,
} from "@workspace/db/org-chart";
import { requireAuth, requireModule } from "../middlewares/auth";
import {
  OrgError,
  eligible,
  ensure,
  proposalSchema,
  operationsSchema,
  proposedState,
  validateStructure,
  safePhoto,
} from "../lib/orgChart";
import { orgReference, referencePreview } from "../lib/orgChartReference";
import { z } from "zod/v4";
import { createHash, randomUUID } from "node:crypto";
import {
  matchDirectoryPositions,
  normalizedOrgTitle,
} from "../lib/orgChartMatching";
import { matchingRuleSchema } from "../lib/orgChart";
import type { OrgMatchOptions, OrgMatchReport } from "@workspace/db/org-chart";
import { tablesReady } from "../lib/schemaReady";
import { autoPlacedNodes } from "../lib/orgChartAuto";

const router = Router(),
  base = "/hrms/organisation-chart";
const admin = (user: { role: string; id: number } | undefined) =>
  !!user &&
  user.id > 0 &&
  ["super_admin", "hr_super_admin"].includes(user.role);
router.use(base, requireAuth, requireModule("hrms"));
router.use(base, (req, res, next) => {
  res.set("Cache-Control", "no-store");
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    if (!admin(req.user)) {
      res.status(403).json({
        error: "Organisation changes require an HR super admin or super admin.",
      });
      return;
    }
    const origin = req.get("origin");
    if (origin && origin !== "null") {
      try {
        if (new URL(origin).host !== req.get("host")) throw Error();
      } catch {
        res
          .status(403)
          .json({ error: "Cross-origin changes are not permitted" });
        return;
      }
    } else if (origin === "null") {
      res.status(403).json({ error: "Invalid request origin" });
      return;
    }
  }
  next();
});
const handle =
  (fn: RequestHandler): RequestHandler =>
  async (req, res, next) => {
    try {
      await fn(req, res, next);
    } catch (error) {
      if (error instanceof OrgError) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      if (error instanceof z.ZodError) {
        res
          .status(400)
          .json({ error: error.issues.map((x) => x.message).join("; ") });
        return;
      }
      // Never pass query text or values to the global error response.
      console.error(
        "[organisation-chart] request failed",
        (error as { code?: string })?.code ?? "internal",
      );
      res.status(500).json({
        error:
          "Organisation chart request could not be completed. No partial organisational change was saved.",
      });
    }
  };
const ready = () =>
  tablesReady(
    "hrms_org_positions",
    "hrms_org_assignments",
    "hrms_org_change_sets",
    "hrms_org_audit_events",
  );
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
async function state(tx: Tx) {
  const positions = (await tx.select().from(P)) as OrgPosition[];
  const assignments = await tx
    .select({
      id: A.id,
      positionId: A.positionId,
      employeeId: A.employeeId,
      managerEmployeeId: A.managerEmployeeId,
    })
    .from(A)
    .where(isNull(A.endedAt));
  const employees = await tx
    .select({
      id: employeesTable.id,
      empCode: employeesTable.empCode,
      fullName: employeesTable.fullName,
      position: employeesTable.position,
      departmentId: employeesTable.departmentId,
      subDepartmentId: employeesTable.subDepartmentId,
      employmentType: employeesTable.employmentType,
      photo: employeesTable.photo,
      exitDate: employeesTable.exitDate,
    })
    .from(employeesTable);
  // Display only: grades place cards on the chart's grade rows. Kept out of
  // `employees` so the matching fingerprint does not move when HR regrades.
  const gradeRows = await tx
    .select({ id: employeesTable.id, code: hrmsGradesTable.code })
    .from(employeesTable)
    .innerJoin(hrmsGradesTable, eq(employeesTable.gradeId, hrmsGradesTable.id));
  const grades = new Map(gradeRows.map((g) => [g.id, g.code]));
  const departmentRows = await tx
    .select({
      id: hrmsDepartmentsTable.id,
      name: hrmsDepartmentsTable.name,
      reportsToEmployeeId: hrmsDepartmentsTable.reportsToEmployeeId,
    })
    .from(hrmsDepartmentsTable);
  // `departments` keeps its { id, name } shape (it feeds the matching
  // fingerprint and the chart response); leaders travel separately.
  const departments = departmentRows.map(({ id, name }) => ({ id, name }));
  const subDepartments = await tx
    .select({
      id: hrmsSubDepartmentsTable.id,
      departmentId: hrmsSubDepartmentsTable.departmentId,
      name: hrmsSubDepartmentsTable.name,
    })
    .from(hrmsSubDepartmentsTable);
  const r = await tx
    .select({ version: sql<number>`coalesce(max(${H.id}), 0)::integer` })
    .from(H)
    .where(eq(H.action, "apply"));
  return {
    positions: positions.map(
      ({
        id,
        title,
        departmentId,
        subDepartmentId,
        parentId,
        displayOrder,
        capacity,
        status,
      }) => ({
        id,
        title,
        departmentId,
        subDepartmentId,
        parentId,
        displayOrder,
        capacity,
        status,
      }),
    ),
    assignments,
    employees,
    grades,
    departments,
    departmentLeaders: departmentRows,
    subDepartments,
    version: r[0].version,
  };
}
type State = Awaited<ReturnType<typeof state>>;
function employeeView(s: State, e: State["employees"][number]) {
  return {
    id: e.id,
    empCode: e.empCode,
    fullName: e.fullName,
    position: e.position,
    departmentId: e.departmentId,
    departmentName:
      s.departments.find((d) => d.id === e.departmentId)?.name ?? null,
    subDepartmentId: e.subDepartmentId,
    subDepartmentName:
      s.subDepartments.find((d) => d.id === e.subDepartmentId)?.name ?? null,
    employmentType: e.employmentType,
    employmentStatus: e.exitDate ? ("inactive" as const) : ("active" as const),
    photo: safePhoto(e.photo),
    gradeCode: s.grades.get(e.id) ?? null,
  };
}
function placementCandidates(s: State, p: OrgPosition) {
  return s.assignments.filter(
    (a) =>
      a.positionId === p.id &&
      eligible(
        s.employees.find((e) => e.id === a.employeeId),
        p,
      ),
  );
}
function chart(s: State) {
  return s.positions
    .filter((p) => p.status === "active")
    .map((p) => {
      const candidates = placementCandidates(s, p);
      const requiresReview = candidates.length > p.capacity;
      const occupants = (requiresReview ? [] : candidates).map((a) => {
        // Suppress stale manager identity after exit/transfer/reassignment.
        const manager = s.assignments.find((m) => {
          const parent = s.positions.find((p) => p.id === m.positionId);
          return (
            m.employeeId === a.managerEmployeeId &&
            m.positionId === p.parentId &&
            !!parent &&
            placementCandidates(s, parent).length <= parent.capacity &&
            eligible(
              s.employees.find((e) => e.id === m.employeeId),
              parent,
            )
          );
        });
        return {
          ...employeeView(
            s,
            s.employees.find((e) => e.id === a.employeeId)!,
          ),
          assignmentId: a.id,
          managerEmployeeId: manager?.employeeId ?? null,
        };
      });
      return {
        ...p,
        departmentName:
          s.departments.find((d) => d.id === p.departmentId)?.name ?? null,
        subDepartmentName:
          s.subDepartments.find((d) => d.id === p.subDepartmentId)?.name ??
          null,
        occupants,
        vacant: candidates.length === 0,
        requiresReview,
        openPlaces: Math.max(0, p.capacity - candidates.length),
      };
    });
}
router.get(
  base,
  handle(async (req, res) => {
    if (!(await ready())) {
      res.json({
        ready: false,
        version: 0,
        canAdmin: admin(req.user),
        positions: [],
        departments: [],
        generatedAt: new Date().toISOString(),
      });
      return;
    }
    const s = await db.transaction(state, {
      isolationLevel: "repeatable read",
      accessMode: "read only",
    });
    const official = chart(s);
    // Held capacity conflicts stay with HR review; everyone else active appears.
    const held = new Set(
      official
        .filter((n) => n.requiresReview)
        .flatMap((n) => placementCandidates(s, n).map((a) => a.employeeId)),
    );
    res.json({
      ready: true,
      version: s.version,
      canAdmin: admin(req.user),
      positions: [
        ...official,
        ...autoPlacedNodes(
          official,
          s.employees.map((e) => employeeView(s, e)),
          held,
          s.departmentLeaders,
        ),
      ],
      departments: s.departments,
      generatedAt: new Date().toISOString(),
    });
  }),
);
router.get(base + "/reference-preview", (_req, res) => {
  if (process.env.NODE_ENV !== "development") {
    res.status(404).json({ error: "Reference preview is development-only" });
    return;
  }
  res.json(referencePreview());
});
router.use(base + "/admin", (req, res, next) => {
  if (!admin(req.user)) {
    res.status(403).json({ error: "HR administration permission required" });
    return;
  }
  next();
});
router.get(
  base + "/admin",
  handle(async (_req, res) => {
    if (!(await ready()))
      throw new OrgError(
        503,
        "Organisation tables have not been installed in this environment",
      );
    const result = await db.transaction(
      async (tx) => {
        const s = await state(tx);
        const visiblePositions = chart(s);
        const issues: {
          employeeId: number;
          employeeName: string;
          reason: string;
          kind: "unassigned" | "ineligible" | "manager";
        }[] = [];
        for (const e of s.employees) {
          const a = s.assignments.find((a) => a.employeeId === e.id),
            p = s.positions.find((p) => p.id === a?.positionId);
          const capacityConflict =
            !!p &&
            eligible(e, p) &&
            placementCandidates(s, p).length > p.capacity;
          let reason =
            !e.exitDate && !a
              ? "No approved position assignment"
              : a && !eligible(e, p)
                ? e.exitDate
                  ? "Inactive employee retained in assignment history; position shown vacant"
                  : "Employee department/subdepartment or position status differs from approved placement; reassignment required"
                : capacityConflict
                  ? "Position capacity conflict after a Directory update; HR must review retained assignments"
                  : "";
          if (!reason && a?.managerEmployeeId) {
            const m = s.assignments.find(
              (m) => m.employeeId === a.managerEmployeeId,
            );
            if (
              !m ||
              m.positionId !== p?.parentId ||
              visiblePositions.find((p) => p.id === m.positionId)
                ?.requiresReview ||
              !eligible(
                s.employees.find((e) => e.id === m.employeeId),
                s.positions.find((p) => p.id === m.positionId),
              )
            )
              reason = "Reporting manager assignment needs review";
          }
          if (reason)
            issues.push({
              employeeId: e.id,
              employeeName: e.fullName,
              reason,
              kind: !a
                ? "unassigned"
                : !eligible(e, p) || capacityConflict
                  ? "ineligible"
                  : "manager",
            });
        }
        const changes = await tx
          .select()
          .from(C)
          .orderBy(desc(C.createdAt))
          .limit(100);
        const activeEmployees = s.employees.filter((e) => !e.exitDate);
        const unassignedEmployees = activeEmployees
          .filter(
            (e) =>
              !visiblePositions.some((p) =>
                p.occupants.some((occupant) => occupant.id === e.id),
              ),
          )
          .map((e) => employeeView(s, e));
        const assignedPositions = visiblePositions.filter(
          (p) => p.occupants.length > 0,
        ).length;
        return {
          version: s.version,
          summary: {
            totalPositions: visiblePositions.length,
            assignedPositions,
            vacantPositions: visiblePositions.filter((p) => p.vacant).length,
            unassignedEligibleEmployees: unassignedEmployees.length,
            assignmentsRequiringReview: issues.filter(
              (i) => i.kind !== "unassigned",
            ).length,
          },
          unassignedEmployees,
          positions: s.positions,
          assignments: s.assignments,
          employees: activeEmployees.map((e) => employeeView(s, e)),
          subDepartments: s.subDepartments,
          issues,
          changes,
        };
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    );
    res.json(result);
  }),
);
const matchingOptionsSchema = z
  .object({
    departmentMapping: z
      .record(z.string().max(80), z.number().int().positive().nullable())
      .optional(),
    subDepartmentMapping: z
      .record(z.uuid(), z.number().int().positive().nullable())
      .optional(),
    titleMappings: z.array(matchingRuleSchema).max(100).optional(),
  })
  .strict();
const previewBodySchema = z
  .object({ options: matchingOptionsSchema.default({}) })
  .strict();
function referenceId(key: string) {
  const h = createHash("sha256")
    .update("lenog-org-structure-v1:" + key)
    .digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
function matchingReport(s: State, options: OrgMatchOptions): OrgMatchReport {
  const initialStructure = s.positions.length === 0;
  ensure(
    initialStructure ||
      (!Object.keys(options.departmentMapping ?? {}).length &&
        !Object.keys(options.subDepartmentMapping ?? {}).length),
    "Approved position context cannot be changed by automatic matching. Use HR position review.",
  );
  const mapping: Record<string, number | null> = {},
    invalid: Record<string, string> = {},
    labels: Record<string, string | null> = {};
  if (initialStructure)
    for (const name of [...orgReference.departments, "$leadership"]) {
      const title = name === "$leadership" ? "C-Level" : name;
      const exact = s.departments.filter(
        (d) => normalizedOrgTitle(d.name) === normalizedOrgTitle(title),
      );
      mapping[name] = Object.prototype.hasOwnProperty.call(
        options.departmentMapping ?? {},
        name,
      )
        ? options.departmentMapping![name]
        : exact.length === 1
          ? exact[0].id
          : null;
    }
  const positions: OrgPosition[] = initialStructure
    ? orgReference.nodes.map((n, displayOrder) => {
        const id = referenceId(n.key),
          departmentId = mapping[n.department ?? "$leadership"] ?? null;
        const team = options.subDepartmentMapping?.[id] ?? null;
        if (
          departmentId === null ||
          !s.departments.some((d) => d.id === departmentId)
        )
          invalid[id] =
            `Department mapping missing: ${n.department ?? "company leadership (C-Level)"}`;
        if (
          team !== null &&
          !s.subDepartments.some(
            (d) => d.id === team && d.departmentId === departmentId,
          )
        )
          invalid[id] =
            "Subdepartment must belong to the reviewed position department";
        labels[id] = n.department;
        return {
          id,
          title: n.title,
          parentId: n.parentKey ? referenceId(n.parentKey) : null,
          departmentId,
          subDepartmentId: team,
          displayOrder,
          capacity: 1,
          status: "active",
        };
      })
    : s.positions;
  for (const rule of options.titleMappings ?? []) {
    const p = positions.find((p) => p.id === rule.positionId);
    ensure(
      p && normalizedOrgTitle(p.title) === normalizedOrgTitle(rule.targetTitle),
      "A title mapping refers to a different or outdated position",
    );
    ensure(
      (p.departmentId === null || rule.departmentId === p.departmentId) &&
        (p.subDepartmentId === null ||
          rule.subDepartmentId === p.subDepartmentId),
      "A title mapping cannot bypass approved department/team context",
    );
  }
  const report = matchDirectoryPositions({
    positions,
    official: chart(s),
    employees: s.employees.map((e) => employeeView(s, e)),
    assignments: s.assignments,
    departments: s.departments,
    subDepartments: s.subDepartments,
    invalidPositions: invalid,
    options,
    version: s.version,
    initialStructure,
    departmentMapping: mapping,
    referenceLabels: labels,
  });
  // Unmapped reference departments retain a navigable virtual label in a preview only.
  if (initialStructure)
    for (const [i, name] of orgReference.departments.entries())
      if (!mapping[name]) {
        const virtualId = -(i + 1);
        report.chart.departments = [
          ...report.chart.departments,
          { id: virtualId, name },
        ];
        for (const n of report.chart.positions)
          if (labels[n.id] === name) n.departmentId = virtualId;
      }
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify({
        positions: [...s.positions].sort((a, b) => a.id.localeCompare(b.id)),
        assignments: [...s.assignments].sort((a, b) =>
          a.id.localeCompare(b.id),
        ),
        employees: [...s.employees].sort((a, b) => a.id - b.id),
        departments: [...s.departments].sort((a, b) => a.id - b.id),
        subDepartments: [...s.subDepartments].sort((a, b) => a.id - b.id),
        options,
        version: s.version,
      }),
    )
    .digest("hex");
  return { ...report, fingerprint };
}
router.post(
  base + "/admin/matching/preview",
  handle(async (req, res) => {
    if (!(await ready()))
      throw new OrgError(503, "Organisation storage is not available");
    const { options } = previewBodySchema.parse(req.body);
    const report = await db.transaction(
      async (tx) => matchingReport(await state(tx), options),
      { isolationLevel: "repeatable read", accessMode: "read only" },
    );
    res.json(report);
  }),
);
router.post(
  base + "/admin/matching/draft",
  handle(async (req, res) => {
    if (!(await ready()))
      throw new OrgError(503, "Organisation storage is not available");
    const body = z
      .object({
        options: matchingOptionsSchema.default({}),
        fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
        confirmed: z.literal(true),
        employeeIds: z
          .array(z.number().int().positive())
          .min(1)
          .max(100)
          .optional(),
      })
      .strict()
      .parse(req.body);
    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(1819240301)`);
      await tx
        .select({ id: employeesTable.id })
        .from(employeesTable)
        .orderBy(employeesTable.id)
        .for("share");
      const s = await state(tx),
        report = matchingReport(s, body.options);
      if (report.fingerprint !== body.fingerprint)
        throw new OrgError(
          409,
          "Employee or organisational data changed. Refresh the matching preview before confirming.",
        );
      ensure(!report.blockers.length, report.blockers.join("; "));
      ensure(
        report.matches.length > 0,
        "There are no unambiguous new employee matches to apply",
      );
      const selectedIds =
        body.employeeIds ?? report.matches.map((m) => m.employee.id);
      ensure(
        new Set(selectedIds).size === selectedIds.length,
        "Duplicate employee selection",
      );
      ensure(
        selectedIds.every((id) =>
          report.matches.some((m) => m.employee.id === id),
        ),
        "Only current unambiguous proposed matches can be approved. Refresh and review conflicting employees individually.",
      );
      const selectedMatches = report.matches.filter((m) =>
        selectedIds.includes(m.employee.id),
      );
      const operations: OrgOperation[] = [];
      if (report.initialStructure)
        for (const p of report.chart.positions) {
          const {
            id,
            title,
            departmentId,
            subDepartmentId,
            parentId,
            displayOrder,
            capacity,
            status,
          } = p;
          operations.push({
            type: "position",
            position: {
              id,
              title,
              departmentId,
              subDepartmentId,
              parentId,
              displayOrder,
              capacity,
              status,
            },
          });
        }
      for (const match of selectedMatches)
        operations.push({
          type: "assign",
          assignment: {
            id: randomUUID(),
            employeeId: match.employee.id,
            positionId: match.positionId,
            managerEmployeeId: null,
          },
          matchingRule: match.matchingRule ?? {
            positionId: match.positionId,
            targetTitle: match.positionTitle,
            sourceTitle: match.employee.position!,
            departmentId: match.employee.departmentId,
            subDepartmentId: match.employee.subDepartmentId,
          },
        });
      const checked = operationsSchema.parse(operations) as OrgOperation[];
      const next = proposedState(s.positions, s.assignments, checked);
      validateStructure(
        next.positions,
        next.assignments,
        s.employees,
        s.departments,
        s.subDepartments,
        checked,
      );
      const [change] = await tx
        .insert(C)
        .values({
          title: "Employee Directory bulk matching — HR confirmation recorded",
          baseVersion: s.version,
          operations: checked,
          createdBy: req.user!.id,
        })
        .returning();
      await tx.insert(H).values({
        changeSetId: change.id,
        actorId: req.user!.id,
        action: "draft",
        before: {},
        after: {
          fingerprint: report.fingerprint,
          summary: report.summary,
          options: body.options,
          employeeIds: selectedIds,
        },
      });
      return change;
    });
    res.status(201).json(result);
  }),
);
router.get(
  base + "/admin/reference",
  handle(async (_req, res) => {
    res.json(orgReference);
  }),
);
router.get(
  base + "/admin/audit",
  handle(async (_req, res) => {
    if (!(await ready()))
      throw new OrgError(503, "Organisation tables not installed");
    res.json(await db.select().from(H).orderBy(desc(H.id)).limit(100));
  }),
);
router.post(
  base + "/admin/changes",
  handle(async (req, res) => {
    if (!(await ready()))
      throw new OrgError(503, "Organisation tables not installed");
    const input = proposalSchema.parse(req.body);
    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(1819240301)`);
      const s = await state(tx);
      if (s.version !== input.baseVersion)
        throw new OrgError(
          409,
          "The official structure changed. Refresh and prepare a new proposal.",
        );
      const next = proposedState(s.positions, s.assignments, input.operations);
      validateStructure(
        next.positions,
        next.assignments,
        s.employees,
        s.departments,
        s.subDepartments,
        input.operations,
      );
      const [change] = await tx
        .insert(C)
        .values({ ...input, createdBy: req.user!.id })
        .returning();
      await tx.insert(H).values({
        changeSetId: change.id,
        actorId: req.user!.id,
        action: "draft",
        before: {},
        after: input,
      });
      return change;
    });
    res.status(201).json(result);
  }),
);
router.post(
  base + "/admin/changes/:id/:action",
  handle(async (req, res) => {
    if (!(await ready()))
      throw new OrgError(503, "Organisation tables not installed");
    const id = z.uuid().parse(req.params.id),
      action = z.enum(["approve", "reject"]).parse(req.params.action);
    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(1819240301)`);
      const [change] = await tx
        .select()
        .from(C)
        .where(eq(C.id, id))
        .for("update");
      if (!change) throw new OrgError(404, "Change set not found");
      if (change.status !== "draft")
        throw new OrgError(409, "This change set has already been reviewed");
      const now = new Date();
      if (action === "reject") {
        await tx
          .update(C)
          .set({
            status: "rejected",
            reviewedBy: req.user!.id,
            reviewedAt: now,
          })
          .where(eq(C.id, id));
        await tx.insert(H).values({
          changeSetId: id,
          actorId: req.user!.id,
          action: "reject",
          before: { status: "draft" },
          after: { status: "rejected" },
        });
        return { ok: true };
      }
      // Employee locks ensure validation cannot race with normal HRMS saves.
      await tx
        .select({ id: employeesTable.id })
        .from(employeesTable)
        .orderBy(employeesTable.id)
        .for("share");
      const s = await state(tx);
      if (s.version !== change.baseVersion)
        throw new OrgError(
          409,
          "Stale change set. Reject it and prepare a new proposal against the latest structure.",
        );
      const operations = operationsSchema.parse(
        change.operations,
      ) as OrgOperation[];
      const next = proposedState(s.positions, s.assignments, operations);
      validateStructure(
        next.positions,
        next.assignments,
        s.employees,
        s.departments,
        s.subDepartments,
        operations,
      );
      // Persist parents before new children, independent of request operation order.
      const pending = operations
        .filter((x) => x.type === "position")
        .map((x) => x.position);
      const written = new Set(s.positions.map((p) => p.id));
      while (pending.length) {
        const index = pending.findIndex(
          (p) => !p.parentId || written.has(p.parentId),
        );
        ensure(index >= 0, "Unresolved position parent");
        const p = pending.splice(index, 1)[0];
        await tx
          .insert(P)
          .values(p)
          .onConflictDoUpdate({ target: P.id, set: { ...p, updatedAt: now } });
        written.add(p.id);
      }
      for (const a of s.assignments)
        if (!next.assignments.some((n) => n.id === a.id))
          await tx.update(A).set({ endedAt: now }).where(eq(A.id, a.id));
      for (const a of next.assignments)
        if (!s.assignments.some((n) => n.id === a.id))
          await tx.insert(A).values(a);
      await tx
        .update(C)
        .set({ status: "approved", reviewedBy: req.user!.id, reviewedAt: now })
        .where(eq(C.id, id));
      await tx.insert(H).values({
        changeSetId: id,
        actorId: req.user!.id,
        action: "apply",
        before: { positions: s.positions, assignments: s.assignments },
        after: next,
      });
      return { ok: true };
    });
    res.json(result);
  }),
);
export default router;
