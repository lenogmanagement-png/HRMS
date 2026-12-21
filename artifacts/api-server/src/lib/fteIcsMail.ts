import { eq } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";
import {
  FTE_COMPANIES,
  fteDepartmentName,
  formatFteRm,
  ftePeriodLabel,
  type FteCompany,
  type FteSummary,
} from "@workspace/db/fte-ics";
import { escapeHtml, sendMailInBackground } from "./mailer";

/* FTE & ICS payroll emails, in the same style and from the same SMTP sender
   as the Independent Contractor payroll emails (lib/payrollNotifications.ts).
   Sent after the change is saved; a failure never fails the request.
   - A department is sent to its reviewer → the reviewer.
   - Every department is reviewed → the CEO.
   - A reviewer returns a department, or the CEO rejects or approves → HR. */

export interface MailCycle {
  id: number;
  reference: string;
  company: string;
  period: string;
}

async function recipient(userId: number | null | undefined) {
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

async function send(
  cycle: MailCycle,
  appUrl: string,
  userId: number | null | undefined,
  subject: string,
  lines: string[],
  facts: [string, string][],
  action: string,
) {
  const to = await recipient(userId);
  if (!to) return;
  const link = `${appUrl}/fte-ics/cycles/${cycle.id}`;
  const allFacts: [string, string][] = [
    ["Reference", cycle.reference],
    ["Company", FTE_COMPANIES[cycle.company as FteCompany] ?? cycle.company],
    ["Payroll month", ftePeriodLabel(cycle.period)],
    ...facts,
  ];
  const text = [
    `Hi ${to.firstName},`,
    "",
    ...lines,
    "",
    ...allFacts.map(([k, v]) => `${k}: ${v}`),
    "",
    `${action}: ${link}`,
    "",
    "Lenog HRMS · FTE & ICS Payroll",
  ].join("\n");
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#1f2937;line-height:1.5">
<p>Hi ${escapeHtml(to.firstName)},</p>
${lines.map((l) => `<p>${escapeHtml(l)}</p>`).join("\n")}
<table style="border-collapse:collapse;margin:12px 0">${allFacts
    .map(
      ([k, v]) =>
        `<tr><td style="padding:4px 16px 4px 0;color:#6b7280">${escapeHtml(k)}</td><td style="padding:4px 0;font-weight:600">${escapeHtml(v)}</td></tr>`,
    )
    .join("")}</table>
<p><a href="${escapeHtml(link)}" style="display:inline-block;background:#0f766e;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:6px;font-weight:600">${escapeHtml(action)}</a></p>
<p style="color:#6b7280;font-size:12px">Lenog HRMS · FTE &amp; ICS Payroll</p>
</div>`;
  sendMailInBackground(
    { to: to.email, subject, text, html },
    { fteIcsCycleId: cycle.id, subject },
  );
}

const rm = (sen: number) => `RM ${formatFteRm(sen)}`;
const totalFacts = (t: FteSummary, label = "Grand total"): [string, string][] => [
  [`${label} (Nett Wages)`, `${t.pax} pax · ${rm(t.figures.nett)}`],
  ["Total Cost + HRDF", rm(t.costWithHrdf)],
];

export function mailReviewRequest(
  cycle: MailCycle,
  appUrl: string,
  reviewerId: number,
  department: string,
  totals: FteSummary,
  sentBy: string,
) {
  return send(
    cycle,
    appUrl,
    reviewerId,
    `FTE & ICS payroll ${cycle.reference} needs your review (${fteDepartmentName(department)})`,
    [
      `${sentBy} sent the ${fteDepartmentName(department)} FTE & ICS payroll to you for review.`,
      "Please check every employee line and the totals, then sign your review or return it to HR with a reason.",
    ],
    [["Department", fteDepartmentName(department)], ...totalFacts(totals, "Department total")],
    "Review the payroll",
  );
}

export function mailCeoRequest(
  cycle: MailCycle,
  appUrl: string,
  ceoId: number,
  totals: FteSummary,
) {
  return send(
    cycle,
    appUrl,
    ceoId,
    `FTE & ICS payroll ${cycle.reference} needs your approval`,
    [
      "Every department reviewer has signed, and the company payroll report is ready for you.",
      "Please check the report and sign to approve it, or reject it with a reason and the departments to correct.",
    ],
    totalFacts(totals),
    "Approve the payroll",
  );
}

export function mailReturnedByReviewer(
  cycle: MailCycle,
  appUrl: string,
  hrId: number,
  department: string,
  reviewer: string,
  reason: string,
) {
  return send(
    cycle,
    appUrl,
    hrId,
    `FTE & ICS payroll ${cycle.reference} was returned (${fteDepartmentName(department)})`,
    [
      `${reviewer} returned the ${fteDepartmentName(department)} payroll you sent.`,
      `Reason: ${reason}`,
    ],
    [["Department", fteDepartmentName(department)]],
    "Open the payroll",
  );
}

export function mailRejectedByCeo(
  cycle: MailCycle,
  appUrl: string,
  hrId: number,
  departments: string[],
  ceo: string,
  reason: string,
) {
  return send(
    cycle,
    appUrl,
    hrId,
    `FTE & ICS payroll ${cycle.reference} was rejected by the CEO`,
    [
      `${ceo} rejected the company payroll report and sent these departments back to HR to correct: ${departments.map(fteDepartmentName).join(", ")}.`,
      `Reason: ${reason}`,
      "The other departments keep their review. Once the corrected departments are reviewed again, a new report goes to the CEO.",
    ],
    [],
    "Open the payroll",
  );
}

/** HR pulled a department back from its reviewer: the reviewer need not act on it. */
export function mailRecalledFromReviewer(
  cycle: MailCycle,
  appUrl: string,
  reviewerId: number,
  department: string,
  hr: string,
  reason: string,
  wasSigned: boolean,
) {
  return send(
    cycle,
    appUrl,
    reviewerId,
    `FTE & ICS payroll ${cycle.reference} was recalled by HR (${fteDepartmentName(department)})`,
    [
      `${hr} recalled the ${fteDepartmentName(department)} payroll to correct it.`,
      `Reason: ${reason}`,
      wasSigned
        ? "Your signed review of that version no longer counts. You will get a new request when HR sends it again."
        : "There is nothing for you to review until HR sends it again.",
    ],
    [["Department", fteDepartmentName(department)]],
    "Open the payroll",
  );
}

/** HR pulled the company report back from the CEO before a decision. */
export function mailRecalledFromCeo(cycle: MailCycle, appUrl: string, ceoId: number, hr: string, reason: string) {
  return send(
    cycle,
    appUrl,
    ceoId,
    `FTE & ICS payroll ${cycle.reference} was recalled by HR`,
    [
      `${hr} recalled the company payroll report before your decision, to correct it.`,
      `Reason: ${reason}`,
      "There is nothing for you to approve until every department is reviewed again.",
    ],
    [],
    "Open the payroll",
  );
}

export function mailApproved(
  cycle: MailCycle,
  appUrl: string,
  hrId: number,
  ceo: string,
  totals: FteSummary,
) {
  return send(
    cycle,
    appUrl,
    hrId,
    `FTE & ICS payroll ${cycle.reference} was approved`,
    [`${ceo} approved and signed the company payroll report.`],
    totalFacts(totals),
    "Open the payroll",
  );
}
