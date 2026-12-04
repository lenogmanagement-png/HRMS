import { Router } from "express";
import { and, count, desc, eq, isNull, lt } from "drizzle-orm";
import { z } from "zod/v4";
import { db, ecsAudit, ecsCycles, ecsNotifications } from "@workspace/db";
import {
  rollup,
  type Command,
  type Cycle,
  type NotificationInbox,
} from "@workspace/db/ecs-payroll";
import { malaysiaToday } from "@workspace/db/calendar";
import {
  isPayrollOperator,
  PayrollError,
  requirePayrollOperator,
  type Transaction,
} from "../lib/ecsPayrollStore";
import { cycleIdSchema } from "./ecsPayrollCycles";

const router = Router();
const pageSize = 30;
const messages = {
  submit: "Payroll summary is ready for your review.",
  forward: "Payroll summary is ready for your approval.",
  return: "Payroll summary was returned for correction.",
  reject: "Payroll summary was rejected.",
  approve: "Payroll summary was approved. Post-payroll is open.",
} as const;

async function dueReminders(
  userId: number,
): Promise<NotificationInbox["reminders"]> {
  const today = malaysiaToday();
  const cycles = await db
    .select()
    .from(ecsCycles)
    .where(eq(ecsCycles.createdBy, userId));
  const reminders: NotificationInbox["reminders"] = [];
  for (const cycle of cycles) {
    const { state, config, contractNumber, period, id: cycleId } = cycle;
    if (state.workflow === "Closed") continue;
    const { timesheets, payments } = rollup(cycle, today);
    const missing = timesheets.total - timesheets.received;
    if (missing && config.deadline <= today && !state.exceptions.timesheets) {
      reminders.push({
        cycleId,
        contractNumber,
        period,
        section: "pre",
        message: `${missing} timesheet${missing === 1 ? "" : "s"} ${config.deadline === today ? "due today" : "overdue"}`,
      });
    }
    for (const type of config.runTypes) {
      const scheduled = config.schedule[type];
      const approved =
        state.workflow === "Approved" ||
        state.processingRuns?.[type]?.workflow === "Approved";
      if (
        approved &&
        scheduled &&
        scheduled <= today &&
        payments[type] !== "Paid" &&
        !state.exceptions.payments
      ) {
        reminders.push({
          cycleId,
          contractNumber,
          period,
          section: "post",
          message: `${type} payment confirmation ${scheduled === today ? "due today" : "overdue"}`,
        });
      }
    }
  }
  return reminders;
}

export async function recordWorkflowNotification(
  tx: Transaction,
  cycle: Cycle,
  command: Command,
) {
  const { action } = command;
  if (
    action !== "submit" &&
    action !== "forward" &&
    action !== "return" &&
    action !== "reject" &&
    action !== "approve"
  )
    return;
  const recipientId =
    action === "submit"
      ? cycle.config.reviewerId
      : action === "forward"
        ? cycle.config.approverId
        : cycle.createdBy;
  if (recipientId)
    await tx.insert(ecsNotifications).values({
      cycleId: cycle.id,
      recipientId,
      message: command.type
        ? `${command.type} · ${
            action === "approve" && cycle.state.workflow !== "Approved"
              ? "Payment run approved. Payment confirmation is open."
              : messages[action]
          }`
        : messages[action],
    });
}

router.get("/notifications", async (req, res) => {
  const recipient = eq(ecsNotifications.recipientId, req.user!.id);
  const [notifications, [unread], reminders] = await Promise.all([
    db
      .select({
        id: ecsNotifications.id,
        cycleId: ecsNotifications.cycleId,
        contractNumber: ecsCycles.contractNumber,
        period: ecsCycles.period,
        message: ecsNotifications.message,
        createdAt: ecsNotifications.createdAt,
        readAt: ecsNotifications.readAt,
      })
      .from(ecsNotifications)
      .innerJoin(ecsCycles, eq(ecsCycles.id, ecsNotifications.cycleId))
      .where(recipient)
      .orderBy(desc(ecsNotifications.id))
      .limit(pageSize),
    db
      .select({ value: count() })
      .from(ecsNotifications)
      .where(and(recipient, isNull(ecsNotifications.readAt))),
    isPayrollOperator(req.user!) ? dueReminders(req.user!.id) : [],
  ]);
  res.json({ notifications, unread: unread.value, reminders });
});

router.put("/notifications/:id/read", async (req, res) => {
  const id = cycleIdSchema.parse(req.params.id);
  const recipient = eq(ecsNotifications.recipientId, req.user!.id);
  const [notice] = await db
    .update(ecsNotifications)
    .set({ readAt: new Date() })
    .where(
      and(
        recipient,
        eq(ecsNotifications.id, id),
        isNull(ecsNotifications.readAt),
      ),
    )
    .returning({ id: ecsNotifications.id });
  if (!notice) {
    const [existing] = await db
      .select({ id: ecsNotifications.id })
      .from(ecsNotifications)
      .where(and(recipient, eq(ecsNotifications.id, id)));
    if (!existing) throw new PayrollError(404, "Notification not found.");
  }
  res.sendStatus(204);
});

router.put("/notifications/read", async (req, res) => {
  await db
    .update(ecsNotifications)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(ecsNotifications.recipientId, req.user!.id),
        isNull(ecsNotifications.readAt),
      ),
    );
  res.sendStatus(204);
});

router.get("/audit", requirePayrollOperator, async (req, res) => {
  const { cycle, before } = z
    .object({
      cycle: cycleIdSchema.optional(),
      before: cycleIdSchema.optional(),
    })
    .parse(req.query);
  const entries = await db
    .select()
    .from(ecsAudit)
    .where(
      and(
        cycle === undefined
          ? isNull(ecsAudit.cycleId)
          : eq(ecsAudit.cycleId, cycle),
        before === undefined ? undefined : lt(ecsAudit.id, before),
      ),
    )
    .orderBy(desc(ecsAudit.id))
    .limit(pageSize + 1);
  const next = entries.length > pageSize ? entries[pageSize - 1].id : null;
  res.json({ entries: entries.slice(0, pageSize), next });
});

export default router;
