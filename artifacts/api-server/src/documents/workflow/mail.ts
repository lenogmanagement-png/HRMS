import nodemailer from "nodemailer";
import { pool } from "@workspace/db";

const events = new Set([
  "Pending HOD review",
  "Returned for correction",
  "HOD reviewed",
  "Pending CEO approval",
  "Batch rejected / closed",
  "Batch approved",
]);

export function notification(event: string) {
  if (event === "Pending CEO approval")
    event = "A monthly batch was submitted for CEO approval";
  if (event === "Pending HOD review")
    event = "A payroll summary was submitted for HOD review";
  return {
    subject: "FTE & ICS payroll update",
    text:
      event + ". Sign in to FTE & ICS Administration to review the details.",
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
        await deliver(async (to, event) => {
          if (!to.endsWith("@example.invalid")) throw Error("Not synthetic");
          const message = await sink.sendMail({
            from: "test@example.invalid",
            to,
            ...notification(event),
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
      await deliver(async (to, event) => {
        await mail.sendMail({
          from,
          to,
          ...notification(event),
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
  send: (to: string, event: string) => Promise<void>,
) {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const {
      rows: [job],
    } =
      await db.query(`SELECT q.notice,t.email,t.event FROM fte_private.mail_queue q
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
          await send(job.email, job.event);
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
