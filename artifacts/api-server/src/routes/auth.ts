import { Router, type IRouter } from "express";
import { eq, gte, desc } from "drizzle-orm";
import {
  db,
  usersTable,
  loginLogsTable,
  destroySession,
} from "@workspace/db";
import { SESSION_COOKIE_NAME, requireSuperAdmin } from "../middlewares/auth";

/* Sign-in happens only through Lenog (routes/ssoAuth.ts). Password login,
   self-registration and self-service password reset were removed: this
   router now only issues/clears the session cookie that SSO hands out and
   answers who is signed in. */

const router: IRouter = Router();

const isProduction = process.env.NODE_ENV === "production";
const COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // matches SESSION_TTL_MS in session.ts

// Exported for ssoAuth, which ends a portal sign-in by issuing this cookie.
export function setSessionCookie(
  res: import("express").Response,
  token: string,
  maxAgeMs: number = COOKIE_MAX_AGE_MS,
): void {
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    secure: isProduction,
    sameSite: "lax",
    maxAge: maxAgeMs,
    path: "/",
  });
}

function clearSessionCookie(res: import("express").Response): void {
  res.clearCookie(SESSION_COOKIE_NAME, { path: "/" });
}

router.post("/auth/logout", async (req, res): Promise<void> => {
  const token = req.cookies?.[SESSION_COOKIE_NAME];
  if (token) await destroySession(token);
  clearSessionCookie(res);
  res.status(200).json({ ok: true });
});

router.get("/auth/me", async (req, res): Promise<void> => {
  if (!req.user) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }
  res.json({ user: req.user });
});

// ── Login Monitoring (super admin only) ─────────────────────────────────
// Everyone is monitored — no role/department is excluded from these views.

const STALE_AFTER_DAYS = 7;

// Per-user summary: last login time, how long it's been, and whether
// that's long enough to flag as "gone quiet".
router.get(
  "/auth/login-logs/summary",
  requireSuperAdmin,
  async (_req, res): Promise<void> => {
    const users = await db
      .select()
      .from(usersTable)
      .where(eq(usersTable.status, "approved"));
    const logs = await db
      .select({
        userId: loginLogsTable.userId,
        loggedInAt: loginLogsTable.loggedInAt,
      })
      .from(loginLogsTable)
      .orderBy(desc(loginLogsTable.loggedInAt));

    const lastLoginByUser = new Map<number, Date>();
    for (const log of logs) {
      if (!lastLoginByUser.has(log.userId))
        lastLoginByUser.set(log.userId, log.loggedInAt);
    }

    const now = Date.now();
    const result = users.map((u) => {
      const last = lastLoginByUser.get(u.id) ?? null;
      const daysSince = last
        ? Math.floor((now - last.getTime()) / 86400000)
        : null;
      return {
        id: u.id,
        firstName: u.firstName,
        lastName: u.lastName,
        email: u.email,
        department: u.department,
        lastLogin: last ? last.toISOString() : null,
        daysSinceLastLogin: daysSince,
        isStale: daysSince == null || daysSince >= STALE_AFTER_DAYS,
      };
    });

    res.json({ staleAfterDays: STALE_AFTER_DAYS, users: result });
  },
);

// Daily check-in times — for each of the last `days` days, the time of
// each user's FIRST login that day (blank if they didn't log in at all).
router.get(
  "/auth/login-logs/daily",
  requireSuperAdmin,
  async (req, res): Promise<void> => {
    const days = Math.min(31, Math.max(1, Number(req.query["days"]) || 14));
    const since = new Date();
    since.setHours(0, 0, 0, 0);
    since.setDate(since.getDate() - (days - 1));

    const users = await db
      .select()
      .from(usersTable)
      .where(eq(usersTable.status, "approved"));
    const logs = await db
      .select({
        userId: loginLogsTable.userId,
        loggedInAt: loginLogsTable.loggedInAt,
      })
      .from(loginLogsTable)
      .where(gte(loginLogsTable.loggedInAt, since))
      .orderBy(loginLogsTable.loggedInAt);

    // dateKey (YYYY-MM-DD) -> userId -> earliest login time that day
    const firstLoginByDateAndUser = new Map<string, Map<number, Date>>();
    for (const log of logs) {
      const dateKey = log.loggedInAt.toISOString().slice(0, 10);
      if (!firstLoginByDateAndUser.has(dateKey))
        firstLoginByDateAndUser.set(dateKey, new Map());
      const byUser = firstLoginByDateAndUser.get(dateKey)!;
      if (!byUser.has(log.userId)) byUser.set(log.userId, log.loggedInAt);
    }

    const dates: string[] = [];
    for (let i = 0; i < days; i++) {
      const d = new Date(since);
      d.setDate(d.getDate() + i);
      dates.push(d.toISOString().slice(0, 10));
    }

    const result = users.map((u) => ({
      id: u.id,
      firstName: u.firstName,
      lastName: u.lastName,
      checkIns: Object.fromEntries(
        dates.map((dateKey) => {
          const t = firstLoginByDateAndUser.get(dateKey)?.get(u.id);
          return [dateKey, t ? t.toISOString() : null];
        }),
      ),
    }));

    res.json({ dates, users: result });
  },
);

export default router;
