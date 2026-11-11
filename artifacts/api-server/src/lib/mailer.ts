import nodemailer, { type Transporter } from "nodemailer";
import { logger } from "./logger";

/* Outgoing email over SMTP (Microsoft 365, Gmail or any other provider).
   Off until SMTP_HOST, SMTP_USER and SMTP_PASS are set; while off, messages
   are skipped and logged, never queued. Optional: SMTP_PORT (587), SMTP_SECURE
   ("true" for port 465), MAIL_FROM (defaults to SMTP_USER) and APP_URL (the
   address used in links; otherwise the address the request came in on). */

export interface MailSettings {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
}

export function readMailSettings(): MailSettings | null {
  const { SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS, MAIL_FROM } =
    process.env;
  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASS) return null;
  const port = Number(SMTP_PORT || 587);
  return {
    host: SMTP_HOST,
    port: Number.isInteger(port) && port > 0 ? port : 587,
    secure: SMTP_SECURE === "true" || port === 465,
    user: SMTP_USER,
    pass: SMTP_PASS,
    from: MAIL_FROM || SMTP_USER,
  };
}

let transport: { key: string; transporter: Transporter } | null = null;
function transporterFor(s: MailSettings) {
  const key = `${s.host}:${s.port}:${s.secure}:${s.user}:${s.pass}`;
  if (transport?.key !== key)
    transport = {
      key,
      transporter: nodemailer.createTransport({
        host: s.host,
        port: s.port,
        secure: s.secure,
        auth: { user: s.user, pass: s.pass },
        connectionTimeout: 15_000,
        greetingTimeout: 15_000,
        socketTimeout: 30_000,
      }),
    };
  return transport.transporter;
}

export interface MailMessage {
  attachments?: { filename: string; content: Buffer; contentType: string }[];
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** Send one message. Resolves to null on success, or the reason it failed. */
export async function sendMail(message: MailMessage): Promise<string | null> {
  const settings = readMailSettings();
  if (!settings) return "Email isn't set up (SMTP_HOST, SMTP_USER, SMTP_PASS).";
  try {
    await transporterFor(settings).sendMail({
      from: settings.from,
      ...message,
    });
    return null;
  } catch (err) {
    return (err as Error).message;
  }
}

/** Fire and forget: the caller's work never waits on, or fails with, email. */
export function sendMailInBackground(message: MailMessage, context: object) {
  void sendMail(message).then((error) => {
    if (error)
      logger.warn({ ...context, to: message.to, error }, "Email not sent");
    else logger.info({ ...context, to: message.to }, "Email sent");
  });
}

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
export const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);
