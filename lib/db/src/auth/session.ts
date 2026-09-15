import { randomBytes } from "node:crypto";
import { eq, lt } from "drizzle-orm";
import { db } from "../client";
import { sessionsTable } from "../schema/sessions";
import { usersTable, type User } from "../schema/users";

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days — absolute cap
const INACTIVITY_TIMEOUT_MS = 12 * 60 * 60 * 1000; // 12 hours — auto-logout if idle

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
 * On success, lastActiveAt is bumped to now — this is what makes the
 * 12-hour window a sliding one tied to actual activity, not a fixed
 * countdown from login.
 */
export async function getUserBySessionToken(
  token: string,
): Promise<User | null> {
  const [session] = await db
    .select()
    .from(sessionsTable)
    .where(eq(sessionsTable.token, token));
  if (!session) return null;

  const now = Date.now();
  const inactiveFor = now - session.lastActiveAt.getTime();
  if (
    session.expiresAt.getTime() < now ||
    inactiveFor > INACTIVITY_TIMEOUT_MS
  ) {
    await db.delete(sessionsTable).where(eq(sessionsTable.token, token));
    return null;
  }

  await db
    .update(sessionsTable)
    .set({ lastActiveAt: new Date() })
    .where(eq(sessionsTable.token, token));

  const [user] = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.id, session.userId));
  return user ?? null;
}

export async function destroySession(token: string): Promise<void> {
  await db.delete(sessionsTable).where(eq(sessionsTable.token, token));
}

/** Best-effort cleanup of expired sessions. Safe to call opportunistically. */
export async function pruneExpiredSessions(): Promise<void> {
  await db.delete(sessionsTable).where(lt(sessionsTable.expiresAt, new Date()));
}
