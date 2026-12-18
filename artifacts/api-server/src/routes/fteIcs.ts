import { ftePreflight } from "../lib/ftePreflight";
import { logger } from "../lib/logger";
import { releaseApproved, validPayrollOrigins } from "../lib/fteRelease";
import { createHash, randomBytes } from "node:crypto";
import { confidentialAccess } from "../middlewares/confidentialAccess";
import { Router, type IRouter } from "express";
import { and, eq, sql, inArray } from "drizzle-orm";
import { z } from "zod/v4";
import {
  db,
  fteAudit,
  fteHodDepartments,
  ftePermissions,
  hrmsDepartmentsTable as departments,
  usersTable,
} from "@workspace/db";
import {
  SESSION_COOKIE_NAME,
  requireSuperAdmin,
  isMutatingMethod,
  VIEW_ONLY_ERROR,
} from "../middlewares/auth";
import {
  permitted,
  decision,
  type Action,
  type Summary,
  type Batch,
  type Grant,
} from "../lib/fteIcsPolicy";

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
    if (res.statusCode < 400) return;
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

const settings = z
  .strictObject({
    mode: z.enum(["none", "view", "edit"]),
    initiator: z.boolean(),
    hod: z.boolean(),
    ceo: z.boolean(),
    departmentIds: z
      .array(z.number().int().positive().max(2147483647))
      .refine((ids) => new Set(ids).size === ids.length),
    revision: z.number().int().nonnegative(),
  })
  .refine(
    (g) =>
      g.hod === g.departmentIds.length > 0 &&
      (g.mode !== "none" || !(g.initiator || g.ceo || g.hod)),
  );

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function loadGrant(userId: number, tx?: Tx): Promise<Grant> {
  const query = (tx ?? db)
    .select({
      userId: ftePermissions.userId,
      mode: ftePermissions.mode,
      revision: ftePermissions.revision,
      initiator: ftePermissions.initiator,
      hod: ftePermissions.hod,
      ceo: ftePermissions.ceo,
      departmentIds: sql<
        number[]
      >`ARRAY(SELECT d.department_id FROM public.fte_ics_hod_departments d WHERE d.user_id = fte_ics_permissions.user_id ORDER BY d.department_id)`,
    })
    .from(ftePermissions)
    .where(eq(ftePermissions.userId, userId));
  const [grant] = await (tx ? query.for("share") : query);
  return (
    grant ?? {
      userId,
      mode: "none",
      initiator: false,
      hod: false,
      ceo: false,
      departmentIds: [],
      revision: 0,
    }
  );
}

class PayrollAccessDenied extends Error {}

// Metadata and workflow actions only. Resolve resources in the same transaction.
export async function authorizePayroll(
  tx: Tx,
  actorId: number,
  action: Exclude<Action, "preview" | "download">,
  resourceId: string,
  summary?: Summary,
  batch?: Batch,
  reason?: string,
) {
  const grant = await loadGrant(actorId, tx);
  if (
    ["preview", "download"].includes(action) ||
    resourceId !== (summary?.id ?? batch?.id ?? resourceId) ||
    !permitted(grant, action, summary, batch, reason)
  ) {
    throw new PayrollAccessDenied();
  }
  await tx.insert(fteAudit).values({
    actorId,
    event: action,
    resourceId,
    details: { version: summary?.version, batchId: batch?.id },
  });
  switch (action) {
    case "correct":
    case "return":
    case "forward":
    case "reject":
    case "approve":
    case "restart":
      return decision(grant, action, summary, batch, reason);
    default:
      return null;
  }
}

router.use([adminPath, "/fte-ics", "/auth/fte-ics-access"], confidentialAccess);

router.get("/auth/fte-ics-access", async (req, res) => {
  const { mode } = await loadGrant(req.user!.id);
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
  const options = await db
    .select({ id: departments.id, name: departments.name })
    .from(departments)
    .where(eq(departments.active, 1))
    .orderBy(departments.name);
  await db
    .insert(fteAudit)
    .values({ actorId: req.user!.id, subjectId, event: "permissions.view" });
  const { userId, ...permissions } = grant;
  res.json({ userId, permissions, departments: options });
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
    return void res
      .status(400)
      .json({ error: "Check permissions and HOD department." });
  const { revision, ...values } = parsed.data;
  const result = await db.transaction(async (tx) => {
    const [target] = await tx
      .select({ id: usersTable.id })
      .from(usersTable)
      .where(eq(usersTable.id, subjectId))
      .for("update");
    if (!target) return { error: "User not found", status: 404 };
    const before = await loadGrant(subjectId, tx);
    if (revision !== before.revision)
      return { error: "Access has changed. Reopen this profile.", status: 409 };
    const { departmentIds, ...roles } = values;
    if (departmentIds.length) {
      const active = await tx
        .select({ id: departments.id })
        .from(departments)
        .where(
          and(
            inArray(departments.id, departmentIds),
            eq(departments.active, 1),
          ),
        )
        .for("share");
      if (active.length !== departmentIds.length)
        return { error: "Select an active department.", status: 400 };
    }
    // The compatibility trigger writes the first selection for legacy readers.
    await tx
      .delete(fteHodDepartments)
      .where(eq(fteHodDepartments.userId, subjectId));
    const update = {
      ...roles,
      departmentId: departmentIds[0] ?? null,
      revision: revision + 1,
    };
    const [saved] = await tx
      .insert(ftePermissions)
      .values({ userId: subjectId, ...update })
      .onConflictDoUpdate({ target: ftePermissions.userId, set: update })
      .returning();
    if (!saved || saved.userId !== subjectId)
      throw new Error("Permission update failed");
    if (departmentIds.length > 1)
      await tx
        .insert(fteHodDepartments)
        .values(
          departmentIds
            .slice(1)
            .map((departmentId) => ({ userId: subjectId, departmentId })),
        );
    const { userId, ...after } = await loadGrant(subjectId, tx);
    await tx.insert(fteAudit).values({
      actorId,
      subjectId,
      event: "permissions.update",
      details: { before, after },
    });
    return { userId, permissions: after, status: 200 };
  });
  res.status(result.status).json(result);
});

router.use("/fte-ics", async (req, res, next) => {
  const actorId = req.user!.id;
  const grant = await loadGrant(actorId);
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
// The HRMS process issues a one-use handoff. Only the independent
// workspace can redeem it, using the same person's enrolled certificate.
function developmentLink() {
  if (process.env.NODE_ENV === "production") return undefined;
  const origin = process.env.FTE_DEVELOPMENT_ORIGIN;
  return origin && /^https:\/\/[a-z0-9.-]+\.replit\.dev$/.test(origin)
    ? origin + "/fte-ics/preview"
    : undefined;
}

async function workspaceConfiguration() {
  const reasons: string[] = [];
  const origin = process.env.FTE_WORKSPACE_ORIGIN;
  if (process.env.NODE_ENV !== "production")
    reasons.push("Development is isolated from live payroll.");
  if (!(await releaseApproved()))
    reasons.push("Independent security approval is missing, expired or unverifiable.");
  if (!validPayrollOrigins(origin, process.env.FTE_MODULE_ORIGIN))
    reasons.push("Dedicated payroll and HRMS HTTPS origins are missing or invalid.");
  const {
    rows: [access],
  } = await db.execute(sql`
    SELECT to_regclass('public.fte_ics_launch') IS NOT NULL AS launch,
      to_regnamespace('fte_private') IS NOT NULL AS storage,
      to_regclass('public.fte_disposable_test') IS NOT NULL AS synthetic,
      CASE WHEN to_regnamespace('fte_private') IS NOT NULL
        THEN has_schema_privilege('fte_private','USAGE')
          OR (SELECT rolsuper OR rolcreaterole OR rolcreatedb FROM pg_roles WHERE rolname=current_user)
          OR EXISTS (SELECT FROM pg_roles WHERE rolname IN ('fte_owner','fte_workflow','fte_processor','fte_security','pg_read_all_data','pg_write_all_data')
                     AND pg_has_role(oid,'MEMBER'))
          ELSE false END AS exposed,
      CASE WHEN to_regclass('public.fte_ics_launch') IS NOT NULL THEN
        NOT has_table_privilege('public.fte_ics_launch','SELECT,UPDATE,DELETE,TRUNCATE') AND
        NOT has_column_privilege('public.fte_ics_launch','expires','INSERT') AND
        has_column_privilege('public.fte_ics_launch','actor','INSERT') AND
        has_column_privilege('public.fte_ics_launch','digest','INSERT') AND
        has_column_privilege('public.fte_ics_launch','session_digest','INSERT')
        ELSE false END AS can_launch`);
  if (!access.storage || !access.launch)
    reasons.push(
      "Private document storage or the launch table has not been provisioned.",
    );
  else if (!access.can_launch || access.exposed || access.synthetic)
    reasons.push(
      "The database failed the production isolation or handoff permission check.",
    );
  return { origin: reasons.length ? undefined : origin, reasons };
}

router.get("/fte-ics/launch", async (req, res) => {
  const { origin } = await workspaceConfiguration();
  const session = req.cookies?.[SESSION_COOKIE_NAME];
  const grant: Grant = res.locals.grant;
  if (!session || !(grant.initiator || grant.hod || grant.ceo))
    return void res.sendStatus(403);
  if (!origin) return void res.sendStatus(503);
  const token = randomBytes(32).toString("base64url");
  const hash = (value: string) =>
    createHash("sha256").update(value).digest("hex");
  await db.transaction(async (tx) => {
    await tx.execute(sql`INSERT INTO public.fte_ics_launch(digest,actor,session_digest)
        VALUES(${hash(token)},${grant.userId},${hash(session)})`);
    await tx
      .insert(fteAudit)
      .values({ actorId: grant.userId, event: "workspace.launch" });
  });
  res.set("Referrer-Policy", "no-referrer");
  res.redirect(303, origin + "/workspace#" + token);
});
router.get("/fte-ics/session", async (req, res) => {
  const grant: Grant = res.locals.grant;
  await db
    .insert(fteAudit)
    .values({ actorId: grant.userId, event: "module.open" });
  const assigned =
    grant.hod && grant.departmentIds.length
      ? await db
          .select({ name: departments.name })
          .from(departments)
          .where(inArray(departments.id, grant.departmentIds))
          .orderBy(departments.name)
      : [];
  const configuration = await workspaceConfiguration();
  res.json({
    mode: grant.mode,
    workflow: {
      workspaceReady: !!configuration.origin,
      workspaceIssues: configuration.reasons,
      developmentUrl:
        (grant.initiator || grant.hod || grant.ceo)
          ? developmentLink()
          : undefined,
      initiator: grant.initiator,
      canCreate: permitted(grant, "create"),
      reviewerDepartment: assigned.map((d) => d.name).join(", ") || null,
      ceo: grant.ceo,
    },
  });
});
// The main web process never proxies files or offers a fallback document route.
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
    if (err instanceof PayrollAccessDenied) {
      res.status(403).json({ error: "Payroll action denied" });
      return;
    }
    res.status(503).json({ error: "Payroll access unavailable" });
  },
);
export default router;

if (process.env.NODE_ENV === "production" && process.env.FTE_LOG_PREFLIGHT === "true") {
  void ftePreflight()
    .then((checks) => logger.info({ checks }, "FTE payroll preflight"))
    .catch(() => logger.warn("FTE payroll preflight unavailable"));
}
