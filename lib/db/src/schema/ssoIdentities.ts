import {
  pgTable,
  serial,
  integer,
  text,
  timestamp,
  unique,
} from "drizzle-orm/pg-core";
import { usersTable } from "./users";

/**
 * Links a staff account to its identity on the company SSO portal.
 *
 * A separate table rather than a column on `users` so that linking never
 * rewrites an existing account row — the first SSO sign-in only inserts here.
 *
 * `subject` is the portal's stable id for the person (the OIDC `sub` claim).
 * The first sign-in matches on email, because that is all the two systems
 * share; every sign-in after that matches on (issuer, subject), so the link
 * survives an email change on either side.
 *
 * A row may point at a `pending` user: that is how an access request made
 * through SSO looks (see `routes/ssoAuth.ts`). Deleting the user deletes the
 * link with it, so the email can be requested again.
 */
export const ssoIdentitiesTable = pgTable(
  "sso_identities",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .unique()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    issuer: text("issuer").notNull(),
    subject: text("subject").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
  },
  // Name pinned: drizzle derives the default from column order, see the
  // unique-constraint note in replit.md.
  (t) => [unique("sso_identities_issuer_subject_unique").on(t.issuer, t.subject)],
);

export type SsoIdentity = typeof ssoIdentitiesTable.$inferSelect;
