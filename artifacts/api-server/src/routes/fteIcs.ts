import { confidentialAccess } from "../middlewares/confidentialAccess";
import { Router, type IRouter } from "express";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod/v4";
import {
  db,
  fteAudit,
  fteHodDepartments,
  fteIcsReviewers,
  ftePermissions,
  hrmsDepartmentsTable as departments,
  usersTable,
} from "@workspace/db";
import {
  FTE_DEPARTMENTS,
  FTE_DEPARTMENT_KEYS,
  isFteDepartment,
  type FteDepartment,
} from "@workspace/db/fte-ics";
import {
  requireSuperAdmin,
  isMutatingMethod,
  VIEW_ONLY_ERROR,
} from "../middlewares/auth";
import payrollRouter, { FtePayrollError } from "./fteIcsPayroll";
import { isDevLoginAccount } from "./devAuth";

/* FTE & ICS Administration: who may use it (Admin → Users) and the gate in
   front of the payroll workflow (routes/fteIcsPayroll.ts).
   Roles: HR (initiator) prepares; one reviewer per payroll department
   (fte_ics_reviewers); one CEO approves. */

const router: IRouter = Router();
const adminPath = "/admin/users/:id/fte-ics";

// Mounted before requireAuth so anonymous denials are visible too. Only numeric
// identifiers are recorded. Never retain raw request paths, queries or bodies.
export const auditFteDenials: import("express").RequestHandler = (
  req,
  res,
  next,
) => {
  const event = req.baseUrl.includes("/admin/users/")
    ? "permissions.denied"
    : "module.denied";
  res.once("finish", () => {
    if (res.statusCode < 400 || res.statusCode === 404 || res.statusCode === 409) return;
    db.insert(fteAudit)
      .values({
        actorId: req.user?.id ?? 0,
        event,
        details: { status: res.statusCode },
      })
      .catch(() => console.error("FTE denial audit unavailable"));
  });
  next();
};

export interface FteGrant {
  userId: number;
  mode: "none" | "view" | "edit";
  initiator: boolean;
  ceo: boolean;
  reviewerDepartments: FteDepartment[];
  revision: number;
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function loadGrant(userId: number, tx?: Tx): Promise<FteGrant> {
  const q = tx ?? db;
  const [row] = await q
    .select({
      mode: ftePermissions.mode,
      initiator: ftePermissions.initiator,
      ceo: ftePermissions.ceo,
      revision: ftePermissions.revision,
    })
    .from(ftePermissions)
    .where(eq(ftePermissions.userId, userId));
  const reviews = row
    ? await q
        .select({ department: fteIcsReviewers.department })
        .from(fteIcsReviewers)
        .where(eq(fteIcsReviewers.userId, userId))
    : [];
  const mode = row?.mode ?? "none";
  const on = mode !== "none";
  return {
    userId,
    mode,
    initiator: on && !!row?.initiator,
    ceo: on && !!row?.ceo,
    reviewerDepartments: on
      ? FTE_DEPARTMENT_KEYS.filter((k) => reviews.some((r) => r.department === k))
      : [],
    revision: row?.revision ?? 0,
  };
}

/** The signed in person's grant. The dev login account (development only)
    gets edit and HR initiator rights on top of any seats it really holds;
    reviewer signing and CEO approval still need the real seat, so the
    separation of duties behaves exactly as in production. */
async function grantFor(user: { id: number; email: string }): Promise<FteGrant> {
  const grant = await loadGrant(user.id);
  if (!isDevLoginAccount(user)) return grant;
  return { ...grant, mode: "edit", initiator: true };
}

const settings = z
  .strictObject({
    mode: z.enum(["none", "view", "edit"]),
    initiator: z.boolean(),
    ceo: z.boolean(),
    reviewerDepartments: z
      .array(z.string())
      .max(FTE_DEPARTMENT_KEYS.length)
      .refine((ids) => ids.every(isFteDepartment) && new Set(ids).size === ids.length),
    revision: z.number().int().nonnegative(),
  })
  .refine(
    (g) => g.mode !== "none" || !(g.initiator || g.ceo || g.reviewerDepartments.length),
  );

const fullName = (u: { firstName: string; lastName: string; email: string }) =>
  [u.firstName, u.lastName].filter(Boolean).join(" ") || u.email;

/** Who holds each reviewer seat and the CEO seat now. */
async function holders(q: Tx | typeof db) {
  const reviewers = await q
    .select({
      department: fteIcsReviewers.department,
      id: usersTable.id,
      firstName: usersTable.firstName,
      lastName: usersTable.lastName,
      email: usersTable.email,
    })
    .from(fteIcsReviewers)
    .innerJoin(usersTable, eq(usersTable.id, fteIcsReviewers.userId));
  const ceos = await q
    .select({
      id: usersTable.id,
      firstName: usersTable.firstName,
      lastName: usersTable.lastName,
      email: usersTable.email,
    })
    .from(ftePermissions)
    .innerJoin(usersTable, eq(usersTable.id, ftePermissions.userId))
    .where(and(eq(ftePermissions.ceo, true), ne(ftePermissions.mode, "none")));
  return {
    departments: FTE_DEPARTMENTS.map((d) => {
      const r = reviewers.find((x) => x.department === d.key);
      return { key: d.key, name: d.name, reviewer: r ? { id: r.id, name: fullName(r) } : null };
    }),
    ceos: ceos.map((c) => ({ id: c.id, name: fullName(c) })),
  };
}

router.use([adminPath, "/fte-ics", "/auth/fte-ics-access"], confidentialAccess);

router.get("/auth/fte-ics-access", async (req, res) => {
  const { mode } = await grantFor(req.user!);
  res.json({ mode });
});

router.get(adminPath, requireSuperAdmin, async (req, res) => {
  const subjectId = Number(req.params.id);
  if (!Number.isSafeInteger(subjectId) || subjectId <= 0)
    return void res.sendStatus(400);
  const [target] = await db
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(eq(usersTable.id, subjectId));
  if (!target) return void res.status(404).json({ error: "User not found" });
  const grant = await loadGrant(subjectId);
  // Reviewer seats from before 18 Dec 2026 were HRMS departments; show them
  // so an administrator can move them to the payroll departments.
  const legacy = await db
    .select({ name: departments.name })
    .from(fteHodDepartments)
    .innerJoin(departments, eq(departments.id, fteHodDepartments.departmentId))
    .where(eq(fteHodDepartments.userId, subjectId));
  await db
    .insert(fteAudit)
    .values({ actorId: req.user!.id, subjectId, event: "permissions.view" });
  const { userId, ...permissions } = grant;
  res.json({
    userId,
    permissions,
    ...(await holders(db)),
    legacyDepartments: legacy.map((l) => l.name),
  });
});

router.put(adminPath, requireSuperAdmin, async (req, res) => {
  const actorId = req.user!.id;
  const subjectId = Number(req.params.id);
  if (subjectId === actorId)
    return void res.status(403).json({
      error: "Another administrator must manage your payroll access.",
    });
  const parsed = settings.safeParse(req.body);
  if (!parsed.success || !Number.isSafeInteger(subjectId) || subjectId <= 0)
    return void res.status(400).json({ error: "Check the FTE & ICS roles." });
  const { revision, reviewerDepartments, ...roles } = parsed.data;
  if (roles.ceo && reviewerDepartments.length)
    return void res.status(400).json({
      error: "The CEO approves every report, so the CEO can't also review a department.",
    });
  const result = await db.transaction(async (tx) => {
    // One change to the reviewer and CEO seats at a time.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('fte_ics_roles'))`);
    const [target] = await tx
      .select({ id: usersTable.id })
      .from(usersTable)
      .where(eq(usersTable.id, subjectId))
      .for("update");
    if (!target) return { error: "User not found", status: 404 };
    const before = await loadGrant(subjectId, tx);
    if (revision !== before.revision)
      return { error: "Access has changed. Reopen this profile.", status: 409 };
    const seatsBefore = await holders(tx);
    // The CEO seat moves here from whoever held it.
    if (roles.ceo) {
      const others = seatsBefore.ceos.filter((c) => c.id !== subjectId);
      if (others.length)
        await tx
          .update(ftePermissions)
          .set({ ceo: false, revision: sql`${ftePermissions.revision} + 1` })
          .where(inArray(ftePermissions.userId, others.map((c) => c.id)));
    }
    // A reviewer seat moves here from whoever held it.
    const moved = seatsBefore.departments.filter(
      (d) => reviewerDepartments.includes(d.key) && d.reviewer && d.reviewer.id !== subjectId,
    );
    await tx.delete(fteIcsReviewers).where(eq(fteIcsReviewers.userId, subjectId));
    if (reviewerDepartments.length) {
      await tx
        .delete(fteIcsReviewers)
        .where(inArray(fteIcsReviewers.department, reviewerDepartments));
      await tx.insert(fteIcsReviewers).values(
        reviewerDepartments.map((department) => ({ department, userId: subjectId, assignedBy: actorId })),
      );
    }
    if (moved.length)
      await tx
        .update(ftePermissions)
        .set({ revision: sql`${ftePermissions.revision} + 1` })
        .where(inArray(ftePermissions.userId, [...new Set(moved.map((d) => d.reviewer!.id))]));
    // The old HRMS department reviewer columns are no longer used.
    await tx.delete(fteHodDepartments).where(eq(fteHodDepartments.userId, subjectId));
    const update = { ...roles, hod: false, departmentId: null, revision: revision + 1 };
    const [saved] = await tx
      .insert(ftePermissions)
      .values({ userId: subjectId, ...update })
      .onConflictDoUpdate({ target: ftePermissions.userId, set: update })
      .returning();
    if (!saved || saved.userId !== subjectId) throw new Error("Permission update failed");
    const { userId, ...after } = await loadGrant(subjectId, tx);
    if (after.reviewerDepartments.length !== reviewerDepartments.length)
      throw new Error("Reviewer seats were not saved");
    await tx.insert(fteAudit).values({
      actorId,
      subjectId,
      event: "permissions.update",
      details: {
        before,
        after,
        ceoMovedFrom: roles.ceo ? seatsBefore.ceos.filter((c) => c.id !== subjectId).map((c) => c.id) : [],
        reviewerSeatsMoved: moved.map((d) => ({ department: d.key, from: d.reviewer!.id })),
      },
    });
    return { userId, permissions: after, status: 200 };
  });
  res.status(result.status).json(result);
});

router.use("/fte-ics", async (req, res, next) => {
  const grant = await grantFor(req.user!);
  if (
    grant.mode === "none" ||
    (grant.mode === "view" && isMutatingMethod(req.method))
  ) {
    return void res.status(403).json({
      error: grant.mode === "view" ? VIEW_ONLY_ERROR : "Access denied",
    });
  }
  res.locals.grant = grant;
  next();
});

router.get("/fte-ics/session", async (_req, res) => {
  const grant: FteGrant = res.locals.grant;
  await db.insert(fteAudit).values({ actorId: grant.userId, event: "module.open" });
  const seats = await holders(db);
  res.json({
    mode: grant.mode,
    workflow: {
      initiator: grant.initiator,
      ceo: grant.ceo,
      reviewerDepartments: grant.reviewerDepartments,
      departments: seats.departments,
      ceos: seats.ceos,
    },
  });
});

router.use(payrollRouter);

router.use("/fte-ics", (_req, res) => {
  res.sendStatus(404);
});
router.use(
  [adminPath, "/fte-ics", "/auth/fte-ics-access"],
  (
    err: unknown,
    _req: import("express").Request,
    res: import("express").Response,
    _next: import("express").NextFunction,
  ) => {
    if (err instanceof FtePayrollError) {
      res.status(err.status).json({ error: err.message, ...(err.details ? { details: err.details } : {}) });
      return;
    }
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: "Check the details and try again." });
      return;
    }
    const e = err as { code?: string; cause?: { code?: string } };
    const code = e?.code ?? e?.cause?.code;
    if (code === "42P01" || code === "42703") {
      console.error("FTE & ICS payroll tables missing", err);
      res.status(503).json({
        error:
          "FTE & ICS payroll tables are missing in this database. Run lib/db/migrations/20261218_fte_ics_payroll.sql in its SQL console.",
      });
      return;
    }
    console.error("FTE & ICS payroll error", err);
    res.status(503).json({ error: "Payroll is unavailable. Try again shortly." });
  },
);
export default router;
