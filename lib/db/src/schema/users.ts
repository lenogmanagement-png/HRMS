import {
  pgTable,
  text,
  serial,
  integer,
  timestamp,
  boolean,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const USER_DEPARTMENTS = [
  "Operation",
  "Finance",
  "Project",
  "Sales",
  "Technical",
  "Human Resource",
] as const;

// companyType: "lenog" | "other"
// department (lenog only): "Operation" | "Finance" | "Project" | "Sales" | "Technical" | "Human Resource"
// role: "super_admin" | "hr_super_admin" | "hse_super_admin" | "dc_super_admin" | "user"
// status: "pending" | "approved" | "rejected"
export const usersTable = pgTable("users", {
  id: serial("id").primaryKey(),
  firstName: text("first_name").notNull(),
  lastName: text("last_name").notNull(),
  companyType: text("company_type").notNull(), // "lenog" | "other"
  department: text("department"), // set when companyType = "lenog"
  subDepartment: text("sub_department"), // set when the department has sub-departments defined (see sub_departments table)
  companyName: text("company_name"), // set when companyType = "other"
  // Job title / position — e.g. "Project Engineer", "COO" — shown on the
  // grouped user directory card. Free text, admin-editable, separate from
  // department/sub-department which drive access control and grouping.
  position: text("position"),
  nameEditedByAdmin: boolean("name_edited_by_admin").notNull().default(false),
  departmentEditedByAdmin: boolean("department_edited_by_admin")
    .notNull()
    .default(false),
  isManagement: boolean("is_management").notNull().default(false),
  isPayrollHr: boolean("is_payroll_hr").notNull().default(false),
  email: text("email").notNull().unique(),
  // Secondary contact address shown on the account profile. Never used to
  // log in or to identify the account — `email` alone is the unique key —
  // so this one carries no constraint and may duplicate freely.
  alternativeEmail: text("alternative_email"),
  phone: text("phone").notNull(),
  // users.id of this person's reporting manager. Plain integer with no
  // foreign key, matching approvedBy below: the column records who it was
  // at the time, and deleting that manager's account should not cascade
  // into or block deleting anyone who reported to them.
  reportingManagerId: integer("reporting_manager_id"),
  passwordHash: text("password_hash").notNull(), // "scrypt:<saltHex>:<hashHex>"
  role: text("role").notNull().default("user"), // "super_admin" | "hr_super_admin" | "hse_super_admin" | "dc_super_admin" | "user"
  // No DB constraint on this column — USER_ROLES in the API's middlewares/auth.ts
  // is the only thing that defines which values are valid.
  status: text("status").notNull().default("pending"), // "pending" | "approved" | "rejected"
  // Which sidebar modules this user can access — "contract_management" | "hse" | "system" | "hr_administration".
  // NULL means "not yet managed by a super admin", which is treated as full access so
  // existing users are never locked out the moment this feature ships. Once a super
  // admin explicitly sets this (even to an empty array), only the listed modules apply.
  // Super admins always have full access regardless of this field.
  moduleAccess: text("module_access").array(),

  /**
   * Which of the granted modules are **read-only** for this user.
   *
   * A second array rather than a value encoded into `moduleAccess` ("hse:view")
   * on purpose: every existing check is `moduleAccess.includes(key)`, and a
   * decorated value would make all of them silently wrong — the module would
   * stop being visible at all rather than becoming read-only. Keeping the two
   * apart means "can they reach it" and "can they change it" are separate
   * questions with separate answers, and the existing checks keep working
   * untouched.
   *
   * Only meaningful for keys also present in `moduleAccess`; a key here that
   * is not granted is inert. NULL and [] both mean "nothing is read-only",
   * so this is additive — no existing account changes behaviour.
   */
  moduleViewOnly: text("module_view_only").array(),
  approvedBy: integer("approved_by"), // users.id of the super admin who actioned this
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  // Account provenance, shown on the account profile page. Both are plain
  // users.id integers for the same reason as approvedBy.
  //
  // createdBy is NULL for anyone who arrived through self-registration,
  // which is currently everyone — the registration form is how accounts are
  // made. That NULL is meaningful and renders as "Self-registered" rather
  // than as missing data, so don't backfill it with an admin's id.
  createdBy: integer("created_by"),
  // Set by every super-admin write that changes this row (approve, reject,
  // role, module access, position, profile details). Stays NULL until an
  // admin first touches the account.
  updatedBy: integer("updated_by"),
  // ── Self-service password reset, gated on a super admin ────────────
  // The staff login page lets someone ask to reset their own password.
  // That only records the request (requestedAt); nothing can change until
  // a super admin flips the allowance on from the Users module, which
  // stamps allowedAt. The person then re-enters their work email, gets a
  // short-lived token, and sets the new password with it. Completing a
  // reset clears all four columns, so every reset needs its own approval.
  passwordResetRequestedAt: timestamp("password_reset_requested_at", {
    withTimezone: true,
  }),
  passwordResetAllowedAt: timestamp("password_reset_allowed_at", {
    withTimezone: true,
  }),
  passwordResetAllowedBy: integer("password_reset_allowed_by"), // users.id of the super admin, same no-FK convention as approvedBy
  // Random opaque token, only ever returned to the client that proved it
  // knows an allowed account's email. Never include it in an API response
  // for anyone else — toPublicUser strips it.
  passwordResetToken: text("password_reset_token"),
  passwordResetTokenExpiresAt: timestamp("password_reset_token_expires_at", {
    withTimezone: true,
  }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});
export const insertUserSchema = createInsertSchema(usersTable)
  .omit({
    id: true,
    passwordHash: true,
    role: true,
    isManagement: true,
    isPayrollHr: true,
    status: true,
    moduleAccess: true,
    moduleViewOnly: true,
    approvedBy: true,
    approvedAt: true,
    // Profile detail fields are filled in by a super admin after the account
    // exists, never supplied by the person registering.
    alternativeEmail: true,
    nameEditedByAdmin: true,
    departmentEditedByAdmin: true,
    reportingManagerId: true,
    createdBy: true,
    updatedBy: true,
    passwordResetRequestedAt: true,
    passwordResetAllowedAt: true,
    passwordResetAllowedBy: true,
    passwordResetToken: true,
    passwordResetTokenExpiresAt: true,
    createdAt: true,
    updatedAt: true,
  })
  .extend({
    password: z.string().min(8),
  });
export type InsertUser = z.infer<typeof insertUserSchema>;
export type User = typeof usersTable.$inferSelect;
// Safe shape for API responses — never send passwordHash to the client.
export type PublicUser = Omit<User, "passwordHash" | "passwordResetToken">;
