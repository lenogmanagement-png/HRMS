import { pgTable, serial, integer, timestamp } from "drizzle-orm/pg-core";

// One row per successful login — deliberately minimal (just who, and when).
// Everything else (last-login flags, daily check-in patterns) is derived
// from this raw log rather than stored redundantly.
export const loginLogsTable = pgTable("login_logs", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull(),
  loggedInAt: timestamp("logged_in_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export type LoginLog = typeof loginLogsTable.$inferSelect;
