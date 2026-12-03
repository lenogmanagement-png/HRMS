import { db, ecsAudit, type PublicUser } from "@workspace/db";
import { sql } from "drizzle-orm";
import type { ErrorRequestHandler, RequestHandler } from "express";
import { logger } from "./logger";
import { cachedReady } from "./schemaReady";
import { z } from "zod/v4";

export type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export class PayrollError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export const payrollErrors: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof PayrollError) {
    res.status(error.status).json({ error: error.message });
  } else if (error instanceof z.ZodError) {
    res.status(400).json({
      error: error.issues
        .map((issue) =>
          [issue.path.join("."), issue.message].filter(Boolean).join(" — "),
        )
        .join("; "),
    });
  } else if (error?.status === 413) {
    res.status(413).json({ error: "The file or import is too large." });
  } else if (error?.status === 400 && error.type === "entity.parse.failed") {
    res.status(400).json({ error: "The request body is invalid." });
  } else {
    // Database errors can contain payroll data in the SQL parameters.
    const sqlState = error?.cause?.code;
    logger.error(
      {
        sqlState:
          typeof sqlState === "string" && /^[0-9A-Z]{5}$/.test(sqlState)
            ? sqlState
            : undefined,
      },
      "ECS payroll request failed",
    );
    res
      .status(500)
      .json({ error: "The payroll request could not be completed." });
  }
};

export function isPayrollOperator(
  user: Pick<PublicUser, "id" | "role" | "isPayrollHr">,
) {
  return user.id > 0 && (user.role === "super_admin" || user.isPayrollHr);
}

export const requirePayrollOperator: RequestHandler = (req, _res, next) => {
  if (!isPayrollOperator(req.user!))
    throw new PayrollError(403, "Payroll HR access is required.");
  next();
};

export async function lockMaster(tx: Transaction) {
  // Serializes assignment changes with collection of a cycle roster.
  await tx.execute(sql`SELECT pg_advisory_xact_lock(1702421, 1)`);
}

export async function requireAssignmentRevisions(tx: Transaction) {
  const ready = await cachedReady(
    "ecs-payroll:assignment-revisions",
    async () => {
      const result = await tx.execute(sql`
      SELECT count(*) = 2 AS ready
      FROM pg_attribute
      WHERE attrelid = to_regclass('ecs_payroll_assignments')
        AND attname IN ('revision', 'superseded')
        AND NOT attisdropped
    `);
      return result.rows[0]?.ready === true;
    },
  );
  if (!ready)
    throw new PayrollError(
      503,
      "ECS payroll assignment storage needs an update. Ask your administrator to apply migration 20261203_ecs_assignment_revisions.sql.",
    );
}

export function auditRecord(
  actor: PublicUser,
  action: string,
  subject: string,
  oldValue: unknown,
  newValue: unknown,
  cycleId: number | null = null,
  reason = "",
) {
  return {
    cycleId,
    actorId: actor.id,
    actorName: [actor.firstName, actor.lastName].filter(Boolean).join(" "),
    action,
    subject,
    oldValue,
    newValue,
    reason,
  };
}

export async function audit(
  tx: Transaction,
  ...args: Parameters<typeof auditRecord>
) {
  await tx.insert(ecsAudit).values(auditRecord(...args));
}
