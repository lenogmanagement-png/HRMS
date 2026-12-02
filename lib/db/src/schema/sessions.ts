import { pgTable, text, integer, timestamp } from "drizzle-orm/pg-core";

export const sessionsTable = pgTable("sessions", {
  token: text("token").primaryKey(), // random opaque token, stored as the session cookie value
  userId: integer("user_id").notNull(),

  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  // Refreshed by authenticated requests, at most once a minute (see getUserBySessionToken).
  // A session is invalidated if this goes stale for 12 hours, even if
  // expiresAt (the absolute 7-day cap) hasn't been reached yet — whichever
  // limit hits first wins.
  lastActiveAt: timestamp("last_active_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export type Session = typeof sessionsTable.$inferSelect;
export type InsertSession = typeof sessionsTable.$inferInsert;
