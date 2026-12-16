import { createServer } from "node:https";
import type { TLSSocket } from "node:tls";
import { randomBytes, createHash } from "node:crypto";
import express from "express";
import { pool } from "@workspace/db";
import {
  access,
  Denied,
  identity,
  operation,
  type Identity,
  type Operation,
} from "./access";
import { open, seal, type KeyService, type Envelope } from "./envelope";

type Ticket = { who: Identity; op: Operation; expires: number; state: string };
const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");

async function audit(
  event: string,
  who?: Identity,
  op?: Operation,
  fingerprint?: string,
) {
  await pool.query(
    `INSERT INTO fte_private.audit(actor_id,event,summary_id,version,kind,fingerprint)
     VALUES($1,$2,$3,$4,$5,$6)`,
    [
      who?.actorId,
      event,
      op?.summaryId,
      op?.version,
      op?.kind,
      who?.fingerprint ?? fingerprint,
    ],
  );
}

export function documentServer(
  tls: { key: Buffer; cert: Buffer; ca: Buffer },
  registry: string,
  keys: KeyService,
) {
  const tickets = new Map<string, Ticket>();
  const app = express();
  app.disable("x-powered-by");
  app.disable("etag");
  app.use(async (req, res, next) => {
    res.set({
      "Cache-Control": "private, no-store, max-age=0",
      Pragma: "no-cache",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy":
        "default-src 'none'; frame-ancestors 'none'; sandbox",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Referrer-Policy": "no-referrer",
    });
    const socket = req.socket as TLSSocket;
    const fp = socket.getPeerCertificate().fingerprint256;
    if (!socket.authorized || !fp) throw new Denied();
    res.locals.fingerprint = fp;
    res.locals.who = await identity(registry, fp);
    // Dedicated managed clients only. No cookies, redirects, proxy identity or query tokens.
    if (
      req.get("origin") ||
      req.get("sec-fetch-site") ||
      req.url.includes("?") ||
      req.method !== "POST"
    )
      throw new Denied();
    next();
  });
  app.post(
    "/v1/tickets",
    express.json({ limit: "2kb", inflate: false }),
    async (req, res) => {
      const who: Identity = res.locals.who;
      const parsed = operation.safeParse(req.body);
      if (!parsed.success) throw new Denied();
      const op = (res.locals.op = parsed.data);
      const { snapshot } = await access(who, op);
      const now = Date.now();
      for (const [k, t] of tickets) if (t.expires <= now) tickets.delete(k);
      if (tickets.size >= 4096) throw new Denied();
      const token = randomBytes(32).toString("base64url");
      await audit("ticket." + op.action, who, op);
      tickets.set(digest(token), {
        op,
        who,
        expires: now + 30000,
        state: digest(snapshot),
      });
      res.json({ token, expiresIn: 30 });
    },
  );
  let active = 0;
  app.post(
    "/v1/transfer",
    async (req, res, next) => {
      const token = /^Bearer ([a-zA-Z0-9_-]{43})$/.exec(
        req.get("authorization") ?? "",
      )?.[1];
      if (!token) throw new Denied();
      const ticket = tickets.get(digest(token));
      if (!ticket || ticket.who.fingerprint !== res.locals.who.fingerprint)
        throw new Denied();
      tickets.delete(digest(token));
      res.locals.ticket = ticket;
      res.locals.op = ticket.op;
      if (ticket.expires <= Date.now()) throw new Denied();
      if (active >= 8) throw new Denied();
      active++;
      res.once("close", () => {
        active--;
      });
      if (ticket.op.action === "upload") {
        if (!req.is("application/pdf")) throw new Denied();
        express.raw({ type: "application/pdf", limit: "16mb", inflate: false })(
          req,
          res,
          next,
        );
      } else next();
    },
    async (req, res) => {
      const { who, op, expires, state }: Ticket = res.locals.ticket;
      async function recheck() {
        const fresh = await identity(registry, who.fingerprint);
        const checked = await access(fresh, op);
        if (Date.now() >= expires || digest(checked.snapshot) !== state)
          throw new Denied();
        return checked;
      }
      if (op.action === "upload") {
        const pdf = req.body;
        if (!Buffer.isBuffer(pdf)) throw new Denied();
        try {
          if (
            !pdf.subarray(0, 5).equals(Buffer.from("%PDF-")) ||
            !pdf.subarray(-1024).includes("%%EOF")
          )
            throw new Denied();
          const { binding, fileId } = await recheck();
          const sealed = await seal(keys, pdf, binding);
          await recheck();
          // Store the ciphertext and audit record atomically. There is no overwrite.
          await pool.query(
            `WITH saved AS (
          INSERT INTO fte_private.objects(file_id,summary_id,version,kind,uploader,ciphertext,nonce,tag,wrapped)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING summary_id,version,kind,uploader)
          INSERT INTO fte_private.audit(actor_id,event,summary_id,version,kind,fingerprint)
          SELECT uploader,'upload',summary_id,version,kind,$10 FROM saved`,
            [
              fileId,
              op.summaryId,
              op.version,
              op.kind,
              who.actorId,
              sealed.ciphertext,
              sealed.nonce,
              sealed.tag,
              sealed.wrapped,
              who.fingerprint,
            ],
          );
          res.sendStatus(201);
        } finally {
          pdf.fill(0);
        }
        return;
      }
      const { fileId, binding } = await recheck();
      const {
        rows: [envelope],
      } = await pool.query<Envelope>(
        `SELECT ciphertext,nonce,tag,wrapped
      FROM fte_private.objects WHERE file_id=$1 AND summary_id=$2 AND version=$3 AND kind=$4`,
        [fileId, op.summaryId, op.version, op.kind],
      );
      if (!envelope) throw new Denied();
      await recheck();
      const pdf = await open(keys, envelope, binding);
      try {
        await recheck();
        await audit(op.action, who, op);
        res.set({
          "Content-Type": "application/pdf",
          "Content-Disposition":
            (op.action === "download" ? "attachment" : "inline") +
            '; filename="payroll.pdf"',
        });
        res.once("close", () => pdf.fill(0));
        res.end(pdf);
      } catch (e) {
        pdf.fill(0);
        throw e;
      }
    },
  );
  app.use(() => {
    throw new Denied();
  });
  app.use(
    async (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      try {
        await audit(
          err instanceof Denied ? "denied" : "error",
          res.locals.who,
          res.locals.op,
          res.locals.fingerprint,
        );
      } catch {
        console.error("FTE audit unavailable");
      }
      if (!res.headersSent) res.status(err instanceof Denied ? 403 : 503).end();
      else res.destroy();
    },
  );
  const server = createServer(
    {
      ...tls,
      minVersion: "TLSv1.3",
      requestCert: true,
      rejectUnauthorized: true,
      requestTimeout: 30000,
      headersTimeout: 10000,
    },
    app,
  );
  server.on("tlsClientError", () => {
    void audit("tls.denied").catch(() =>
      console.error("FTE audit unavailable"),
    );
  });
  return server;
}
