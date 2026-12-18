import { releaseApproved } from "../../lib/fteRelease";
import nodemailer from "nodemailer";
import { pool } from "@workspace/db";

const events = new Set([
  "Pending HOD review",
  "Returned for correction",
  "HOD reviewed",
  "Pending CEO approval",
  "Batch rejected / closed",
  "Batch approved",
  "Corrected submission pending HOD review",
  "All HOD reviews complete",
]);

export function notification(event: string, meta: Record<string, string>) {
  if (event === "Pending CEO approval")
    event = "A monthly batch was submitted for CEO approval";
  if (event === "Pending HOD review")
    event = "A payroll summary was submitted for HOD review";
  return {
    subject: "FTE & ICS payroll update",
    text: [
      event,
      meta.company,
      meta.month,
      meta.department,
      meta.reference,
      "Sign in to FTE & ICS Administration",
      process.env.FTE_TEST_CLUSTER === "disposable"
        ? "/fte-ics/preview"
        : process.env.FTE_MODULE_ORIGIN + "/fte-ics",
    ]
      .filter(Boolean)
      .join("\n"),
  };
}

export function startMail(test: boolean) {
  const {
    FTE_SMTP_HOST: host,
    FTE_SMTP_USER: user,
    FTE_SMTP_PASS: pass,
    FTE_MAIL_FROM: from,
  } = process.env;
  if (test) {
    const sink = nodemailer.createTransport({
      streamTransport: true,
      buffer: true,
    });
    const timer = setInterval(async () => {
      try {
        await deliver(async (to, event, meta) => {
          if (!to.endsWith("@example.invalid")) throw Error("Not synthetic");
          const message = await sink.sendMail({
            from: "test@example.invalid",
            to,
            ...notification(event, meta),
          });
          if (!message.message.toString().includes("Sign in"))
            throw Error("Invalid notification");
        });
      } catch {
        console.error("Test mail unavailable");
      }
    }, 500);
    timer.unref();
    return;
  }
  const origin = process.env.FTE_MODULE_ORIGIN;
  if (!origin?.startsWith("https://") || new URL(origin).origin !== origin)
    throw Error("Set FTE_MODULE_ORIGIN to the HTTPS HRMS origin");
  if (!host || !user || !pass || !from)
    throw Error("Missing dedicated FTE notification settings");
  const mail = nodemailer.createTransport({
    host,
    port: 465,
    secure: true,
    auth: { user, pass },
    connectionTimeout: 10000,
    socketTimeout: 15000,
  });
  async function poll() {
    try {
      if (!(await releaseApproved())) throw Error("Release approval unavailable");
      await deliver(async (to, event, meta) => {
        await mail.sendMail({
          from,
          to,
          ...notification(event, meta),
          disableFileAccess: true,
          disableUrlAccess: true,
        });
      });
    } catch {
      console.error("FTE notification queue unavailable");
    }
    setTimeout(poll, 3000).unref();
  }
  void poll();
}

export async function deliver(
  send: (
    to: string,
    event: string,
    meta: Record<string, string>,
  ) => Promise<void>,
) {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const {
      rows: [job],
    } = await db.query(`SELECT q.notice,t.* FROM fte_private.mail_queue q
      LEFT JOIN fte_private.notification_targets t ON t.id=q.notice
      WHERE q.due<=now() ORDER BY q.notice LIMIT 1 FOR UPDATE OF q SKIP LOCKED`);
    if (job) {
      let sent = false,
        retry = false;
      if (
        events.has(job.event) &&
        /^[^\s@,;<>"]+@[^\s@,;<>"]+$/.test(job.email)
      ) {
        try {
          await send(job.email, job.event, job);
          sent = true;
        } catch {
          retry = true;
          console.error("FTE notification deferred");
        }
      }
      await db.query(
        `UPDATE fte_private.mail_queue SET attempts=attempts+1,
        sent_at=CASE WHEN $2 THEN now() END,
        due=CASE WHEN $3 THEN now()+interval '1 minute'*least(60,attempts+1) END
        WHERE notice=$1`,
        [job.notice, sent, retry],
      );
    }
    await db.query("COMMIT");
  } catch (e) {
    await db.query("ROLLBACK");
    throw e;
  } finally {
    db.release();
  }
}
