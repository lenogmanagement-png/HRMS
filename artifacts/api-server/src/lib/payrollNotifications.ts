import type { Request } from "express";
import { eq } from "drizzle-orm";
import {
  db,
  freelancePayrollBatchesTable as batches,
  usersTable,
} from "@workspace/db";
import {
  payrollReviewRequired,
  type PayrollAssignee,
} from "@workspace/db/freelance-payroll";
import { escapeHtml, sendMailInBackground } from "./mailer";

/* Payroll batch emails, sent after the change is saved:
   - Prepared by signed → the assigned reviewer, or the approver when there is
     no reviewer ("please review" / "please approve").
   - Reviewed by signed → the approver.
   - Approved by signed, or the batch rejected → whoever prepared it.
   Batches from before reviewers and approvers were assigned name nobody, so
   only the preparer emails apply to them. */

type Batch = typeof batches.$inferSelect;

const batchNumber = (id: number) => `IC-${String(id).padStart(6, "0")}`;

/** The app's address for links: APP_URL, else the one the request used. */
export function appUrlFrom(req: Request) {
  return (
    process.env.APP_URL || `${req.protocol}://${req.get("host")}`
  ).replace(/\/+$/, "");
}

async function emailOf(userId: number | null | undefined) {
  if (!userId) return null;
  const [u] = await db
    .select({
      email: usersTable.email,
      firstName: usersTable.firstName,
      status: usersTable.status,
    })
    .from(usersTable)
    .where(eq(usersTable.id, userId));
  return u && u.status === "approved" && u.email ? u : null;
}

function send(
  batch: Batch,
  appUrl: string,
  to: { email: string; firstName: string },
  subject: string,
  lines: string[],
  action: string,
) {
  const link = `${appUrl}/hr-administration/payroll-batches/${batch.id}/report`;
  const facts = [
    ["Batch", `${batchNumber(batch.id)} · ${batch.name}`],
    ["Entries", String(batch.records.length)],
    [
      "Total",
      `RM ${Number(batch.total).toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
    ],
    ["Prepared by", batch.workflow.prepared?.name ?? batch.preparedBy],
  ];
  const text = [
    `Hi ${to.firstName},`,
    "",
    ...lines,
    "",
    ...facts.map(([k, v]) => `${k}: ${v}`),
    "",
    `${action}: ${link}`,
    "",
    "Lenog HRMS · Independent Contractor Payroll",
  ].join("\n");
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#1f2937;line-height:1.5">
<p>Hi ${escapeHtml(to.firstName)},</p>
${lines.map((l) => `<p>${escapeHtml(l)}</p>`).join("\n")}
<table style="border-collapse:collapse;margin:12px 0">${facts
    .map(
      ([k, v]) =>
        `<tr><td style="padding:4px 16px 4px 0;color:#6b7280">${escapeHtml(k)}</td><td style="padding:4px 0;font-weight:600">${escapeHtml(v)}</td></tr>`,
    )
    .join("")}</table>
<p><a href="${escapeHtml(link)}" style="display:inline-block;background:#0f766e;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:6px;font-weight:600">${escapeHtml(action)}</a></p>
<p style="color:#6b7280;font-size:12px">Lenog HRMS · Independent Contractor Payroll</p>
</div>`;
  sendMailInBackground(
    { to: to.email, subject, text, html },
    { batchId: batch.id, subject },
  );
}

async function askToSign(
  batch: Batch,
  appUrl: string,
  assignee: PayrollAssignee,
  role: "review" | "approve",
) {
  const to = await emailOf(assignee.userId);
  if (!to) return;
  send(
    batch,
    appUrl,
    to,
    `Payroll batch ${batchNumber(batch.id)} needs your ${role === "review" ? "review" : "approval"}`,
    [
      `You've been assigned as the ${role === "review" ? "reviewer" : "approver"} for this payroll batch, and it's ready for you.`,
      role === "review"
        ? "Please check the report and sign Reviewed by, or reject it with a reason."
        : "Please check the report and sign Approved by, or reject it with a reason.",
    ],
    role === "review" ? "Review the batch" : "Approve the batch",
  );
}

/** After a signature is saved: tell whoever is next. */
export async function notifyAfterSign(
  batch: Batch,
  step: "prepared" | "reviewed" | "approved",
  appUrl: string,
) {
  const assigned = batch.workflow.assigned;
  if (step === "prepared" && assigned) {
    if (payrollReviewRequired(batch.workflow) && assigned.reviewer)
      await askToSign(batch, appUrl, assigned.reviewer, "review");
    else await askToSign(batch, appUrl, assigned.approver, "approve");
  } else if (step === "reviewed" && assigned) {
    await askToSign(batch, appUrl, assigned.approver, "approve");
  } else if (step === "approved") {
    const to = await emailOf(
      batch.workflow.prepared?.userId ?? batch.createdBy,
    );
    if (!to) return;
    const by = batch.workflow.approved?.name ?? "Management";
    send(
      batch,
      appUrl,
      to,
      `Payroll batch ${batchNumber(batch.id)} was approved`,
      [
        `${by} approved the payroll batch you prepared.`,
        "It can now be finalised and sent for payment.",
      ],
      "Open the batch",
    );
  }
}

/** After a rejection is saved: tell the preparer, unless they rejected it. */
export async function notifyRejected(batch: Batch, appUrl: string) {
  const rejection = batch.workflow.rejected;
  const preparerId = batch.workflow.prepared?.userId ?? batch.createdBy;
  if (!rejection || preparerId === rejection.userId) return;
  const to = await emailOf(preparerId);
  if (!to) return;
  const step = {
    prepared: "Prepared by",
    reviewed: "Reviewed by",
    approved: "Approved by",
    finalisation: "Finalisation",
  }[rejection.step];
  send(
    batch,
    appUrl,
    to,
    `Payroll batch ${batchNumber(batch.id)} was rejected`,
    [
      `${rejection.name} rejected the payroll batch you prepared, at the ${step} step.`,
      `Reason: ${rejection.reason}`,
    ],
    "Open the batch",
  );
}
