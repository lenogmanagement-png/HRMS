import { releaseApproved } from "../../lib/fteRelease";
import { readPackage } from "./assets";
import express from "express";
import { createServer, type ServerOptions } from "node:https";
import { type TLSSocket } from "node:tls";
import { randomBytes, createHash } from "node:crypto";
import { join } from "node:path";
import { pool } from "@workspace/db";
import { Denied, identity } from "../access";
import { open, seal, type KeyService } from "../envelope";
import { Invalid } from "./pdf";
import { actor, audit, readFileBytes } from "./store";
import { command, execute, type Command } from "./engine";

const token = () => randomBytes(32).toString("base64url");
const hash = (x: string) => createHash("sha256").update(x).digest("hex");
function requireAccess(ok: unknown): asserts ok {
  if (!ok) throw new Denied();
}
type Session = {
  actor: number;
  fp: string;
  digest: string;
  expires: number;
  revision: number;
};
type Ticket = { session: Session; input: Command; expires: number };
export function workspaceServer(
  tls: ServerOptions,
  registry: string,
  keys: KeyService,
  origin: string,
  disposable = false,
) {
  if (new URL(origin).origin !== origin || !origin.startsWith("https://"))
    throw Error("Invalid workspace origin");
  const sessions = new Map<string, Session>(),
    tickets = new Map<string, Ticket>();
  setInterval(() => {
    for (const map of [sessions, tickets])
      for (const [k, v] of map) if (v.expires <= Date.now()) map.delete(k);
    pool
      .query("DELETE FROM public.fte_ics_launch WHERE expires<=now()")
      .catch(() => console.error("Launch cleanup unavailable"));
  }, 30000).unref();
  const app = express();
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    res.set({
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy":
        "default-src 'self'; frame-src blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
    });
    next();
  });
  app.use(async (req, res, next) => {
    const fp = (req.socket as TLSSocket).getPeerCertificate().fingerprint256;
    res.locals.fp = fp;
    requireAccess(fp);
    requireAccess(disposable || (await releaseApproved()));
    res.locals.who = await identity(registry, fp);
    if (req.method === "GET") {
      const db = await pool.connect();
      try {
        await actor(db, res.locals.who);
      } finally {
        db.release();
      }
      return next();
    }
    requireAccess(req.method === "POST" && req.get("Origin") === origin);
    next();
  });
  // The certificate, enrollment and current grant checks above also protect readiness.
  app.get("/workspace/healthz", async (_req, res) => {
    try {
      await pool.query(
        "SELECT 1 FROM fte_private.renditions, fte_private.objects, fte_private.packages, fte_private.stamp_versions, fte_private.stamp_master, fte_private.active_sessions LIMIT 0",
      );
    } catch {
      return void res.status(503).json({ status: "storage_unavailable" });
    }
    try {
      const probe = randomBytes(32);
      const binding = Buffer.from("workflow/readiness");
      const envelope = await seal(keys, probe, binding);
      requireAccess((await open(keys, envelope, binding)).equals(probe));
      res.json({ status: "ready" });
    } catch {
      res.status(503).json({ status: "encryption_unavailable" });
    }
  });
  for (const file of ["index.html", "app.js", "style.css"])
    app.get(file === "index.html" ? "/workspace" : "/" + file, (_, res) =>
      res.sendFile(join(__dirname, "workspace", file)),
    );
  app.use(
    express.json({ limit: "512kb", inflate: false }),
    express.raw({ limit: "16mb", inflate: false, type: "application/pdf" }),
  );
  app.post(
    [
      "/workspace/start",
      "/workspace/action",
      "/workspace/upload",
      "/workspace/file",
    ],
    async (req, res) => {
      const who = res.locals.who;
      const db = await pool.connect();
      try {
        await db.query("BEGIN");
        const g = await actor(db, who);
        const ctx = { db, who, g, keys };
        const start = req.path === "/workspace/start";
        const key = start
          ? token()
          : req.get("Authorization")?.match(/^Bearer (\S+)$/)?.[1];
        requireAccess(key);
        let session = sessions.get(key);
        if (start) {
          requireAccess(typeof req.body?.code === "string");
          const {
            rows: [entry],
          } = await db.query(
            "DELETE FROM public.fte_ics_launch WHERE digest=$1 AND actor=$2 AND expires>now() RETURNING session_digest",
            [hash(req.body.code), g.userId],
          );
          requireAccess(entry);
          session = {
            actor: g.userId,
            fp: who.fingerprint,
            digest: entry.session_digest,
            expires: Date.now() + 900000,
            revision: g.revision,
          };
        }
        requireAccess(
          session &&
            session.actor === g.userId &&
            session.fp === who.fingerprint &&
            session.expires > Date.now() &&
            session.revision === g.revision,
        );
        requireAccess(
          (
            await db.query(
              "SELECT 1 FROM fte_private.active_sessions WHERE actor=$1 AND digest=$2",
              [g.userId, session.digest],
            )
          ).rowCount,
        );
        if (start) {
          await audit(ctx, "workspace.open");
          await db.query("COMMIT");
          sessions.set(key, session);
          return void res.json({ key });
        }
        const upload = req.path === "/workspace/upload",
          file = req.path === "/workspace/file";
        let data = req.body;
        if (file) {
          const ticket = tickets.get(data?.ticket);
          requireAccess(
            ticket && ticket.session === session && ticket.expires > Date.now(),
          );
          tickets.delete(data.ticket);
          data = ticket.input;
        }
        if (upload) {
          requireAccess(Buffer.isBuffer(req.body));
          data = JSON.parse(req.get("X-FTE-Command") || "null");
        }
        const parsed = command.safeParse(data);
        if (!parsed.success)
          throw new Invalid(
            "Check the payroll month, amount and required selections.",
          );
        const input = parsed.data;
        requireAccess(upload === (input.action === "upload"));
        const result = await execute(
          ctx,
          input,
          upload ? req.body : undefined,
          file,
        );
        // Fail closed if a grant, login or enrollment changed during parsing or Vault I/O.
        async function recheck() {
          const fresh = await identity(registry, who.fingerprint);
          requireAccess(
            fresh.actorId === who.actorId &&
              JSON.stringify(fresh.scope) === JSON.stringify(who.scope),
          );
          requireAccess((await actor(db, fresh)).revision === g.revision);
          requireAccess(
            session &&
              session.expires > Date.now() &&
              (
                await db.query(
                  "SELECT 1 FROM fte_private.active_sessions WHERE actor=$1 AND digest=$2",
                  [g.userId, session.digest],
                )
              ).rowCount,
          );
        }
        if ("file" in result && result.file && input.kind) {
          if (file) {
            const bytes =
              "packageCycle" in result && result.packageCycle
                ? await readPackage(ctx, result.packageCycle)
                : await readFileBytes(ctx, result.file, input.kind);
            res.once("close", () => bytes.fill(0));
            await recheck();
            await audit(ctx, input.action, result.file, input.kind);
            await db.query("COMMIT");
            res.set(
              "Content-Disposition",
              input.action === "download" ? "attachment" : "inline",
            );
            return void res.type("application/pdf").end(bytes);
          }
          const ticket = token();
          await db.query("COMMIT");
          tickets.set(ticket, { input, session, expires: Date.now() + 30000 });
          return void res.json({ ticket });
        }
        await recheck();
        if (input.action === "dashboard") await audit(ctx, "dashboard");
        await db.query("COMMIT");
        res.json(result);
      } catch (e) {
        await db.query("ROLLBACK");
        throw e;
      } finally {
        if (Buffer.isBuffer(req.body)) req.body.fill(0);
        db.release();
      }
    },
  );
  app.use(() => {
    throw new Denied();
  });
  const errors: express.ErrorRequestHandler = async (err, _req, res, _next) => {
    const status =
      err instanceof Denied
        ? 403
        : err instanceof Invalid
          ? 422
          : err.code === "23505"
            ? 409
            : err.status === 413
              ? 413
              : 503;
    await pool
      .query(
        "INSERT INTO fte_private.audit(actor_id,event,fingerprint) VALUES($1,$2,$3)",
        [
          res.locals.who?.actorId,
          status === 503 ? "error" : "denied",
          res.locals.fp,
        ],
      )
      .catch(() => console.error("Audit unavailable"));
    res.status(status).json({
      error:
        status === 422
          ? err.message
          : status === 403
            ? "Access denied or expired. Reopen from HRMS."
            : status === 409
              ? "This record already exists."
              : status === 413
                ? "PDF exceeds 16 MB."
                : "Payroll service unavailable.",
    });
  };
  app.use(errors);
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
    void pool
      .query("INSERT INTO fte_private.audit(event) VALUES('tls.denied')")
      .catch(() => console.error("Audit unavailable"));
  });
  return server;
}
