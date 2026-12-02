import { malaysiaToday } from "@workspace/db/calendar";
import type { Request, Response, NextFunction, RequestHandler } from "express";
import {
  getUserBySessionToken,
  db,
  loginLogsTable,
  type PublicUser,
} from "@workspace/db";
const SESSION_COOKIE = "session";
declare global {
  namespace Express {
    interface Request {
      user?: PublicUser;
    }
  }
}
function toPublicUser<
  T extends { passwordHash: string; passwordResetToken?: string | null },
>(user: T): Omit<T, "passwordHash" | "passwordResetToken"> {
  // The reset token is a credential in its own right — it never leaves
  // the one response that mints it.
  const { passwordHash, passwordResetToken, ...rest } = user;
  return rest;
}

// In-memory "already checked in today" cache — userId -> date string
// (YYYY-MM-DD, server-local time). This exists purely so attachUser (which
// runs on every single authenticated request) doesn't hit the database on
// every request just to check whether today's row already exists; it only
// writes once per user per day, the very first time they're seen. A server
// restart just clears this cache, which is harmless — the next request
// after a restart re-checks and writes at most once more than strictly
// necessary, then goes back to being free again for the rest of the day.
const lastCheckInDate = new Map<number, string>();

function todayKey(): string {
  return malaysiaToday();
}

function recordDailyCheckIn(userId: number): void {
  const today = todayKey();
  if (lastCheckInDate.get(userId) === today) return;
  // Set optimistically before the write finishes — a burst of near-
  // simultaneous requests from the same user (very normal, a page loads
  // several API calls at once) would otherwise all race to insert before
  // any of them see the cache updated.
  lastCheckInDate.set(userId, today);
  db.insert(loginLogsTable)
    .values({ userId })
    .catch(() => {
      // Never let check-in logging affect the actual request. If this
      // fails, the in-memory flag is already set for today regardless —
      // worst case is one missed day of monitoring data, not a broken app.
    });
}

/**
 * Reads the session cookie, if present, and attaches the corresponding
 * approved-or-not user to `req.user`. Never blocks the request — routes
 * that need to require auth use `requireAuth` / `requireSuperAdmin` below.
 *
 * Also doubles as the single place that records "this person was active
 * today" for Login Monitoring — deliberately not tied to the sign-in request
 * itself, since most days someone is "signed in" without ever passing
 * through Lenog at all.
 */
export const attachUser: RequestHandler = async (
  req: Request,
  _res: Response,
  next: NextFunction,
) => {
  const token = req.cookies?.[SESSION_COOKIE];
  const user = token ? await getUserBySessionToken(token) : null;
  if (user) {
    req.user = toPublicUser(user);
    recordDailyCheckIn(user.id);
  } else if (PREVIEW_OPEN_ACCESS) {
    req.user = PREVIEW_GUEST;
  }
  next();
};

/**
 * PREVIEW ONLY — no-login, full-access guest, for looking at the app in the
 * development workspace while the production database is unreachable.
 *
 * On only when PREVIEW_OPEN_ACCESS=true AND NODE_ENV is not "production", so
 * the published site (which always runs with NODE_ENV=production) can never
 * serve it, whatever its secrets say. Anyone without a valid session becomes
 * this guest super admin; a real signed-in user is still themselves.
 *
 * The guest is not a row in `users` (id 0), so reads work but writes that
 * record who made them (activity log, updatedBy, signatures…) may fail.
 * Nothing is written to `users`, and it is not recorded in Login Monitoring.
 */
const PREVIEW_OPEN_ACCESS =
  process.env.PREVIEW_OPEN_ACCESS === "true" &&
  process.env.NODE_ENV !== "production";

const PREVIEW_GUEST: PublicUser = {
  id: 0,
  firstName: "Preview",
  lastName: "Guest",
  companyType: "lenog",
  department: "Human Resource",
  subDepartment: null,
  companyName: null,
  position: null,
  nameEditedByAdmin: false,
  departmentEditedByAdmin: false,
  isManagement: false,
  isPayrollHr: false,
  email: "preview-guest@localhost",
  alternativeEmail: null,
  phone: "",
  reportingManagerId: null,
  role: "super_admin",
  status: "approved",
  moduleAccess: null,
  moduleViewOnly: null,
  approvedBy: null,
  approvedAt: null,
  createdBy: null,
  updatedBy: null,
  passwordResetRequestedAt: null,
  passwordResetAllowedAt: null,
  passwordResetAllowedBy: null,
  passwordResetTokenExpiresAt: null,
  createdAt: new Date(0),
  updatedAt: new Date(0),
};
export const requireAuth: RequestHandler = (req, res, next) => {
  if (!req.user) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }
  if (req.user.status !== "approved") {
    res.status(403).json({ error: "Account is not approved" });
    return;
  }
  next();
};
export const requireSuperAdmin: RequestHandler = (req, res, next) => {
  if (!req.user) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }
  if (req.user.role !== "super_admin") {
    res.status(403).json({ error: "Super admin access required" });
    return;
  }
  next();
};

/**
 * The account roles. `role` is a plain text column with no database
 * constraint, so this list is the only thing defining what is valid — keep
 * the check in `PATCH /admin/users/:id/role` in step with it.
 *
 * Lenog decides who may enter this system; these roles, set on the Users
 * page, decide what people may do once inside.
 *
 * `hr_super_admin` is not a weaker `super_admin`: it always holds HRMS with
 * edit access, and is the only other role that may read salary bands, import
 * employees or delete one permanently. It cannot open the Users page.
 *
 * ODOS also had `hse_super_admin` and `dc_super_admin`. Neither module exists
 * here, and scripts/import-hrms-data.sh turns both into `user`.
 */
export const USER_ROLES = ["super_admin", "hr_super_admin", "user"] as const;
export type UserRole = (typeof USER_ROLES)[number];

/**
 * May this user see grade salary bands and anything derived from them?
 *
 * Used both to redact fields and to withhold whole response sections. Any new
 * endpoint that returns `hrms_grades.monthly_band`, or a figure computed from
 * it, must gate on this — the module grant alone is not sufficient.
 */
export function canReadCompensation(user: PublicUser): boolean {
  return user.role === "super_admin" || user.role === "hr_super_admin";
}

/**
 * May this user destroy an employee record outright, rather than record an
 * exit against it?
 *
 * Deliberately narrow, and narrower than who may create one. `employees` is
 * the person master: deleting a row cascades away that person's employment
 * history and every training/competency record they hold, and severs the links
 * from their survey responses. Recording an exit is the normal way to remove
 * someone from the active workforce and keeps all of that intact — this is for
 * the case an exit cannot fix, a row created in error.
 */
export function canDeleteEmployee(user: PublicUser): boolean {
  return user.role === "super_admin" || user.role === "hr_super_admin";
}

/**
 * Gate for the destructive and history-rewriting HRMS operations: permanent
 * employee deletion, and editing an employment period after the fact.
 */
export const requireHrSuperAdmin: RequestHandler = (req, res, next) => {
  if (!req.user) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }
  if (!canDeleteEmployee(req.user)) {
    res.status(403).json({
      error:
        "This is restricted to HR super admins. Recording an exit is available to everyone who holds the HRMS module.",
    });
    return;
  }
  next();
};

export const requireCompensation: RequestHandler = (req, res, next) => {
  if (!req.user) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }
  if (!canReadCompensation(req.user)) {
    res.status(403).json({
      error: "Salary information is restricted to HR super admins.",
    });
    return;
  }
  next();
};
// The grantable modules. "Admin"
// (Users) is intentionally not here — it's always super-admin-only
// regardless of grants, enforced by requireSuperAdmin instead.
export const MODULE_KEYS = ["hrms", "hr-administration"] as const;
export type ModuleKey = (typeof MODULE_KEYS)[number];
// A user with moduleAccess === null has never been managed by a super admin
// and keeps full access — this is how accounts imported from ODOS keep the
// access they already had. Once a super admin explicitly sets a user's
// moduleAccess (even to []), only the modules actually listed apply to them
// from then on. Accounts created at a Lenog sign-in start managed, with HRMS
// view-only (see routes/ssoAuth.ts).
/**
 * Is this module read-only for this user?
 *
 * View-only is a *narrowing* of a grant, never a grant of its own: a key here
 * that is not also in `moduleAccess` does nothing, because the module was not
 * reachable in the first place. Super admins, and HR super admins in HRMS, are
 * never read-only — the role is the grant, and a role that could not act
 * would be a contradiction.
 */
export function isModuleViewOnly(
  user: PublicUser,
  moduleKey: ModuleKey,
): boolean {
  if (user.role === "super_admin") return false;
  if (user.role === "hr_super_admin" && moduleKey === "hrms") return false;
  return user.moduleViewOnly?.includes(moduleKey) ?? false;
}

/** Anything that can change data. Everything else is a read. */
export function isMutatingMethod(method: string): boolean {
  return method !== "GET" && method !== "HEAD" && method !== "OPTIONS";
}

/**
 * The message a blocked write returns. One string so the client can recognise
 * it, and so it reads the same wherever the block happened.
 */
export const VIEW_ONLY_ERROR =
  "You have view-only access to this module. Ask a super admin for edit access.";

export function hasModuleAccess(
  user: PublicUser,
  moduleKey: ModuleKey,
): boolean {
  if (user.role === "super_admin") return true;
  // An HR super admin always holds HRMS — that is what the role is.
  if (user.role === "hr_super_admin" && moduleKey === "hrms") return true;
  if (user.moduleAccess == null) return true;
  return user.moduleAccess.includes(moduleKey);
}
export function requireModule(moduleKey: ModuleKey): RequestHandler {
  return (req, res, next) => {
    if (!req.user) {
      res.status(401).json({ error: "Not authenticated" });
      return;
    }
    if (!hasModuleAccess(req.user, moduleKey)) {
      res.status(403).json({
        error:
          "You don't have access to this module. Ask a super admin to grant it.",
      });
      return;
    }
    // View-only is enforced here rather than route by route, so it applies to
    // every endpoint mounted behind this gate — including ones added later,
    // which is the whole point of putting it at the gate.
    if (isMutatingMethod(req.method) && isModuleViewOnly(req.user, moduleKey)) {
      res.status(403).json({ error: VIEW_ONLY_ERROR });
      return;
    }
    next();
  };
}
export const SESSION_COOKIE_NAME = SESSION_COOKIE;
