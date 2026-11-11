import { Router, type RequestHandler } from "express";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import {
  db,
  employeesTable,
  hrmsDepartmentsTable,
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
const ready = async () => {
  const r = await db.execute(
    sql`select (to_regclass('hrms_org_positions') is not null and to_regclass('hrms_org_assignments') is not null and to_regclass('hrms_org_change_sets') is not null and to_regclass('hrms_org_audit_events') is not null) as ready`,
  );
  return r.rows[0]?.ready === true;
};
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
  const departments = await tx
    .select({ id: hrmsDepartmentsTable.id, name: hrmsDepartmentsTable.name })
    .from(hrmsDepartmentsTable);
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
    departments,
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
  };
}
function chart(s: State) {
  return s.positions
    .filter((p) => p.status === "active")
    .map((p) => {
      const occupants = s.assignments
        .filter(
          (a) =>
            a.positionId === p.id &&
            eligible(
              s.employees.find((e) => e.id === a.employeeId),
              p,
            ),
        )
        .map((a) => {
          // Suppress stale manager identity after exit/transfer/reassignment.
          const manager = s.assignments.find(
            (m) =>
              m.employeeId === a.managerEmployeeId &&
              m.positionId === p.parentId &&
              eligible(
                s.employees.find((e) => e.id === m.employeeId),
                s.positions.find((p) => p.id === m.positionId),
              ),
          );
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
        vacant: occupants.length === 0,
        openPlaces: Math.max(0, p.capacity - occupants.length),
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
    res.json({
      ready: true,
      version: s.version,
      canAdmin: admin(req.user),
      positions: chart(s),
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
        const issues: {
          employeeId: number;
          employeeName: string;
          reason: string;
          kind: "unassigned" | "ineligible" | "manager";
        }[] = [];
        for (const e of s.employees) {
          const a = s.assignments.find((a) => a.employeeId === e.id),
            p = s.positions.find((p) => p.id === a?.positionId);
          let reason =
            !e.exitDate && !a
              ? "No approved position assignment"
              : a && !eligible(e, p)
                ? e.exitDate
                  ? "Inactive employee retained in assignment history; position shown vacant"
                  : "Employee department/subdepartment or position status differs from approved placement; reassignment required"
                : "";
          if (!reason && a?.managerEmployeeId) {
            const m = s.assignments.find(
              (m) => m.employeeId === a.managerEmployeeId,
            );
            if (
              !m ||
              m.positionId !== p?.parentId ||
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
                : !eligible(e, p)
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
              !s.assignments.some(
                (a) =>
                  a.employeeId === e.id &&
                  eligible(
                    e,
                    s.positions.find((p) => p.id === a.positionId),
                  ),
              ),
          )
          .map((e) => employeeView(s, e));
        const visiblePositions = chart(s);
        const assignedPositions = visiblePositions.filter(
          (p) => p.occupants.length > 0,
        ).length;
        return {
          version: s.version,
          summary: {
            totalPositions: visiblePositions.length,
            assignedPositions,
            vacantPositions: visiblePositions.length - assignedPositions,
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
