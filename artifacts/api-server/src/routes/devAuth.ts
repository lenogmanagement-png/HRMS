import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { Router, type IRouter } from "express";
import { eq } from "drizzle-orm";
import {
  db,
  usersTable,
  createSession,
  destroySession,
  type User,
} from "@workspace/db";
import { SESSION_COOKIE_NAME } from "../middlewares/auth";
import { setSessionCookie } from "./auth";
import { logger } from "../lib/logger";

/* ── Dev-preview login (code, no Lenog) ───────────────────────────────────
   DEV PREVIEW ONLY. A way into the system while working in the Replit
   workspace, where Lenog sign-in is usually not configured (and where
   configuring it against published Lenog would send the callback to the
   published domain, not here).

   Off whenever NODE_ENV is "production", which the published site always
   runs with — so the published app has no second way in, whatever its
   secrets say. There is no flag that turns this on in production.

   The code: `DEV_LOGIN_CODE` in Secrets. Left unset, one is generated at
   startup and printed to the workflow console, so the preview is usable with
   no setup — but it changes every time the API server restarts (which the dev
   workflow does on every code change). Set the secret to pin it.

   Unlike PREVIEW_OPEN_ACCESS in middlewares/auth.ts — a sessionless guest
   that is not a `users` row, so writes that record who made them fail — this
   issues an ordinary session against a real account, so the whole app works,
   writes included.

   Routes, both public (no session exists yet):
     GET  /auth/dev/config — whether dev login is available here.
     POST /auth/dev/login  — { code, email? }. Signs in as `email` when
                             given (any existing approved account — handy for
                             checking view-only or hr_super_admin), otherwise
                             as the dev super admin account described below.

   Signing out is the ordinary POST /auth/logout.
*/

const router: IRouter = Router();

const isProduction = process.env.NODE_ENV === "production";

// Short on purpose: a dev session is a convenience, not something to leave
// lying around for a week.
const DEV_SESSION_TTL_MS = 12 * 60 * 60 * 1000;

// `users.password_hash` is NOT NULL and there is no password login; this
// placeholder never matches the "scrypt:<salt>:<hash>" format, same as the
// one SSO-created accounts get.
const DEV_ONLY_PASSWORD_HASH = "dev-login-only";

// The account dev login lands on when no email is given. A real `users` row
// (so writes work), super admin (so every page is reachable), with
// moduleAccess left NULL, which means full access. It shows up on the Users
// page and in Login Monitoring like anyone else — that's deliberate, it is a
// real account and should be visible as one.
const DEV_ACCOUNT_EMAIL = (
  process.env.DEV_LOGIN_EMAIL || "dev-login@localhost"
).toLowerCase();

function resolveCode(): string | null {
  if (isProduction) return null;
  const configured = process.env.DEV_LOGIN_CODE?.trim();
  if (configured) {
    if (configured.length < 6)
      logger.warn(
        "DEV_LOGIN_CODE is shorter than 6 characters — the preview URL is reachable by anyone who has it",
      );
    return configured;
  }
  const generated = randomBytes(4).toString("hex");
  logger.warn(
    { devLoginCode: generated },
    `Dev login is on with a generated code: ${generated} — it changes on every restart. Set DEV_LOGIN_CODE in Secrets to pin it.`,
  );
  return generated;
}

const devCode = resolveCode();

/** The default dev login account, only while dev login is on (never in
    production). Modules that need an explicit grant, such as FTE & ICS, open
    fully for it so the preview can reach every screen. Signing in with
    someone's email keeps that person's real access. */
export function isDevLoginAccount(user: { email: string } | undefined | null): boolean {
  return devCode !== null && !isProduction && !!user && user.email.toLowerCase() === DEV_ACCOUNT_EMAIL;
}

// Compare digests, not the strings: equal-length buffers, so neither the code
// nor its length leaks through how long the comparison takes.
function codeMatches(supplied: string): boolean {
  if (!devCode) return false;
  return timingSafeEqual(
    createHash("sha256").update(supplied).digest(),
    createHash("sha256").update(devCode).digest(),
  );
}

/* A workspace preview URL is reachable by anyone who learns it, and a
   generated code is only 8 hex characters, so wrong codes are counted per IP
   and throttled. In-memory: a restart forgets them, which is fine — a
   restart also rotates a generated code. */
const MAX_ATTEMPTS = 10;
const ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
const attempts = new Map<string, { count: number; firstAt: number }>();

function isThrottled(ip: string): boolean {
  const entry = attempts.get(ip);
  if (!entry) return false;
  if (Date.now() - entry.firstAt > ATTEMPT_WINDOW_MS) {
    attempts.delete(ip);
    return false;
  }
  return entry.count >= MAX_ATTEMPTS;
}

function recordFailure(ip: string): void {
  const entry = attempts.get(ip);
  if (!entry || Date.now() - entry.firstAt > ATTEMPT_WINDOW_MS) {
    attempts.set(ip, { count: 1, firstAt: Date.now() });
    return;
  }
  entry.count += 1;
}

function toPublicUser<
  T extends { passwordHash: string; passwordResetToken?: string | null },
>(user: T): Omit<T, "passwordHash" | "passwordResetToken"> {
  const { passwordHash, passwordResetToken, ...rest } = user;
  return rest;
}

async function ensureDevAccount(): Promise<User | null> {
  const [existing] = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.email, DEV_ACCOUNT_EMAIL));
  if (existing) return existing;

  await db
    .insert(usersTable)
    .values({
      firstName: "Dev",
      lastName: "Login",
      companyType: "lenog",
      department: "Human Resource",
      email: DEV_ACCOUNT_EMAIL,
      phone: "",
      passwordHash: DEV_ONLY_PASSWORD_HASH,
      role: "super_admin",
      status: "approved",
      approvedAt: new Date(),
    })
    // Lost a race with another dev login creating it — the select below
    // picks up whichever row won.
    .onConflictDoNothing({ target: usersTable.email });

  const [created] = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.email, DEV_ACCOUNT_EMAIL));
  if (created) logger.info({ userId: created.id }, "Dev login account created");
  return created ?? null;
}

router.get("/auth/dev/config", (_req, res): void => {
  res.json({
    enabled: devCode !== null,
    defaultEmail: devCode ? DEV_ACCOUNT_EMAIL : null,
  });
});

router.post("/auth/dev/login", async (req, res): Promise<void> => {
  if (!devCode) {
    res.status(404).json({ error: "Dev login is not available here" });
    return;
  }

  const ip = req.ip ?? "unknown";
  if (isThrottled(ip)) {
    res.status(429).json({
      error:
        "Too many wrong codes. Wait 15 minutes, or restart the API server.",
    });
    return;
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const code = typeof body.code === "string" ? body.code.trim() : "";
  if (!code || !codeMatches(code)) {
    recordFailure(ip);
    logger.warn({ ip }, "Dev login refused — wrong code");
    res.status(401).json({ error: "That dev login code isn't right." });
    return;
  }
  attempts.delete(ip);

  const requestedEmail =
    typeof body.email === "string" ? body.email.trim().toLowerCase() : "";

  let user: User | null;
  if (requestedEmail) {
    const [found] = await db
      .select()
      .from(usersTable)
      .where(eq(usersTable.email, requestedEmail));
    if (!found) {
      res
        .status(404)
        .json({ error: `No account here with the email ${requestedEmail}.` });
      return;
    }
    if (found.status !== "approved") {
      res.status(403).json({
        error: `That account is ${found.status}, not approved. Dev login only opens approved accounts.`,
      });
      return;
    }
    user = found;
  } else {
    user = await ensureDevAccount();
    if (!user) {
      res.status(500).json({ error: "Couldn't create the dev login account." });
      return;
    }
  }

  // Whoever held a session in this browser before is not who is signing in
  // now — end it, the same way the Lenog callback does.
  const previous = req.cookies?.[SESSION_COOKIE_NAME];
  if (previous) {
    await destroySession(previous);
    res.clearCookie(SESSION_COOKIE_NAME, { path: "/" });
  }

  const { token } = await createSession(user.id, { ttlMs: DEV_SESSION_TTL_MS });
  setSessionCookie(res, token, DEV_SESSION_TTL_MS);
  logger.info(
    { userId: user.id, email: user.email, role: user.role },
    "Dev login signed in",
  );
  res.json({ user: toPublicUser(user) });
});

export default router;
