import { ecsPath } from "@workspace/db/ecs-payroll";
import { periodLabel, sopPhaseLabels, type SopPhase } from "@workspace/db/ecs-sop";
import { escapeHtml, sendMailInBackground } from "./mailer";
import { usersById, type Submission } from "./ecsSop";

/* Email is notification only (SOP page 2): every action happens in HRMS.
   Sent after the change commits, never waited on, and never carries salary
   figures or attachments. */

export type SopNotice =
  | "submitted"
  | "forwarded"
  | "returned"
  | "approved"
  | "rejected";

const subjects: Record<SopNotice, (ref: string) => string> = {
  submitted: (r) => `ECS payroll ${r} is waiting for your review`,
  forwarded: (r) => `ECS payroll ${r} is waiting for your approval`,
  returned: (r) => `ECS payroll ${r} was returned for correction`,
  approved: (r) => `ECS payroll ${r} is approved`,
  rejected: (r) => `ECS payroll ${r} was rejected`,
};

export async function notifySop(
  sub: Submission,
  notice: SopNotice,
  appUrl: string,
  comment = "",
  pax?: number,
) {
  const recipients: { id: number | null; lines: string[]; action: string }[] = [];
  const fix = "Please sign in to HRMS to act on it. Replies to this email are not read.";
  switch (notice) {
    case "submitted":
      recipients.push({
        id: sub.reviewerId,
        lines: [
          "An ECS payroll summary has been submitted and you are the assigned Reviewer.",
          "Check the payroll month, contract, pax and nett wages against the source report, then choose Reviewed & Forward or Reject & Return.",
        ],
        action: "Review the submission",
      });
      break;
    case "forwarded":
      recipients.push({
        id: sub.approverId,
        lines: [
          "An ECS payroll summary has been reviewed and forwarded to you as the assigned Approver.",
          "Review the final summary, then Approve or Reject it.",
        ],
        action: "Open for approval",
      });
      break;
    case "returned":
      recipients.push({
        id: sub.initiatorId,
        lines: [
          "The Reviewer returned your ECS payroll summary for correction.",
          `Comments: ${comment}`,
          "Correct it, confirm Prepared By again if the content changed, and resubmit.",
        ],
        action: "Open the returned submission",
      });
      break;
    case "approved":
      for (const id of [sub.initiatorId, sub.reviewerId])
        recipients.push({
          id,
          lines: [
            "This ECS payroll summary is approved. The signed PDF is locked and archived, and the totals are now eligible for costing.",
          ],
          action: "View the final PDF",
        });
      break;
    case "rejected":
      for (const id of [sub.initiatorId, sub.reviewerId])
        recipients.push({
          id,
          lines: [
            "The Approver rejected this ECS payroll summary. This approval cycle is closed.",
            `Reason: ${comment}`,
            "If the payroll is to be resubmitted, the Initiator creates a new linked submission.",
          ],
          action: "Open the submission",
        });
      break;
  }
  const users = await usersById(recipients.map((r) => r.id));
  const link = `${appUrl}${ecsPath}/submission/${sub.id}`;
  const facts = [
    ["Reference", sub.reference],
    ["Payroll month", periodLabel(sub.period)],
    ["Phase", sopPhaseLabels[sub.phase as SopPhase]],
    ["Contract", `${sub.contractCode} · ${sub.contractName}`],
    ...(pax != null ? [["Total pax", String(pax)]] : []),
  ];
  const sent = new Set<number>();
  for (const r of recipients) {
    const u = r.id ? users.get(r.id) : undefined;
    if (!u || u.status !== "approved" || !u.email || sent.has(u.id)) continue;
    sent.add(u.id);
    const text = [
      `Hi ${u.firstName},`,
      "",
      ...r.lines,
      "",
      ...facts.map(([k, v]) => `${k}: ${v}`),
      "",
      `${r.action}: ${link}`,
      "",
      fix,
      "Lenog HRMS · ECS Payroll Review & Approval",
    ].join("\n");
    const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#1f2937;line-height:1.5">
<p>Hi ${escapeHtml(u.firstName)},</p>
${r.lines.map((l) => `<p>${escapeHtml(l)}</p>`).join("\n")}
<table style="border-collapse:collapse;margin:12px 0">${facts
      .map(
        ([k, v]) =>
          `<tr><td style="padding:4px 16px 4px 0;color:#6b7280">${escapeHtml(k)}</td><td style="padding:4px 0;font-weight:600">${escapeHtml(v)}</td></tr>`,
      )
      .join("")}</table>
<p><a href="${escapeHtml(link)}" style="display:inline-block;background:#0f766e;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:6px;font-weight:600">${escapeHtml(r.action)}</a></p>
<p style="color:#6b7280;font-size:12px">${escapeHtml(fix)}<br>Lenog HRMS · ECS Payroll Review &amp; Approval</p>
</div>`;
    sendMailInBackground(
      { to: u.email, subject: subjects[notice](sub.reference), text, html },
      { ecsSubmission: sub.id, notice },
    );
  }
}
