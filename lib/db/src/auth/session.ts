import { randomBytes } from "node:crypto";
import { eq, lt, or } from "drizzle-orm";
import { db } from "../client";
import { sessionsTable } from "../schema/sessions";
import { usersTable, type User } from "../schema/users";

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days — absolute cap
const INACTIVITY_TIMEOUT_MS = 12 * 60 * 60 * 1000; // 12 hours — auto-logout if idle
const ACTIVITY_WRITE_INTERVAL_MS = 60 * 1000; // refresh lastActiveAt at most once a minute
const PRUNE_INTERVAL_MS = 60 * 60 * 1000; // sweep dead sessions at most hourly

/**
 * `ttlMs` shortens the absolute cap for this one session (it can never
 * lengthen it) — Lenog sign-ins use 1 day so that removing someone's access
 * in Lenog takes effect here within a day.
 */
export async function createSession(
  userId: number,
  options: { ttlMs?: number } = {},
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString("hex");
  const ttlMs = Math.min(options.ttlMs ?? SESSION_TTL_MS, SESSION_TTL_MS);
  const expiresAt = new Date(Date.now() + ttlMs);

  await db.insert(sessionsTable).values({ token, userId, expiresAt });

  return { token, expiresAt };
}

/**
 * Looks up a session token and returns the associated user if the session
 * exists and neither limit has been hit: the absolute 7-day expiresAt cap,
 * or 12 hours since the last authenticated request (lastActiveAt). Either
 * one alone is enough to invalidate the session — this does not
 * distinguish which reason to the caller, since the handling is
 * identical: treat as unauthenticated.
 *
 * On success, lastActiveAt is bumped to now (at most once a minute) — this is what makes the
 * 12-hour window a sliding one tied to actual activity, not a fixed
 * countdown from login.
 */
export async function getUserBySessionToken(
  token: string,
): Promise<User | null> {
  // One round trip for the common case: the session and its user together.
  // This runs on every authenticated request, so it is worth keeping lean.
  const [row] = await db
    .select({
      expiresAt: sessionsTable.expiresAt,
      lastActiveAt: sessionsTable.lastActiveAt,
      user: usersTable,
    })
    .from(sessionsTable)
    .innerJoin(usersTable, eq(usersTable.id, sessionsTable.userId))
    .where(eq(sessionsTable.token, token));
  if (!row) return null;

  const now = Date.now();
  const inactiveFor = now - row.lastActiveAt.getTime();
  if (
    row.expiresAt.getTime() < now ||
    inactiveFor > INACTIVITY_TIMEOUT_MS
  ) {
    await db.delete(sessionsTable).where(eq(sessionsTable.token, token));
    return null;
  }

  // Sliding window, but written at most once a minute per session rather
  // than on every request. A page load fires several API calls at once; the
  // 12-hour inactivity limit does not need second-level precision.
  if (inactiveFor > ACTIVITY_WRITE_INTERVAL_MS) {
    await db
      .update(sessionsTable)
      .set({ lastActiveAt: new Date(now) })
      .where(eq(sessionsTable.token, token));
    maybePruneSessions(now);
  }

  return row.user;
}

// Expired sessions are otherwise only removed when their own cookie comes
// back, so a session whose browser never returns would stay forever.
let lastPruneAt = 0;
function maybePruneSessions(now: number): void {
  if (now - lastPruneAt < PRUNE_INTERVAL_MS) return;
  lastPruneAt = now;
  pruneExpiredSessions().catch(() => {
    // Housekeeping only; never let it affect the request.
  });
}

export async function destroySession(token: string): Promise<void> {
  await db.delete(sessionsTable).where(eq(sessionsTable.token, token));
}

/**
 * Best-effort cleanup of dead sessions: past the absolute cap, or idle past
 * the inactivity limit. Either one already makes the session unusable.
 * Safe to call opportunistically.
 */
export async function pruneExpiredSessions(): Promise<void> {
  const now = Date.now();
  await db
    .delete(sessionsTable)
    .where(
      or(
        lt(sessionsTable.expiresAt, new Date(now)),
        lt(sessionsTable.lastActiveAt, new Date(now - INACTIVITY_TIMEOUT_MS)),
      ),
    );
}
