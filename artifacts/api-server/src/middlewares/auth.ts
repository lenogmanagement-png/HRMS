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
  return new Date().toISOString().slice(0, 10);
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
 * today" for Login Monitoring — deliberately not tied to the login request
 * itself, since sessions last 7 days and most days someone is "logged in"
 * without ever hitting the login endpoint at all.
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
  department: "Operation",
  subDepartment: null,
  companyName: null,
  position: null,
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
 * Neither departmental super admin is a weaker `super_admin`: each confers
 * its own module and one specific privilege inside it, and nothing else.
 *
 * `hr_super_admin` exists for exactly one reason — compensation. Salary bands
 * are readable only by `super_admin` and `hr_super_admin`; everyone else,
 * including staff who hold the `hrms` module grant, gets them redacted. NRIC
 * is not part of this and stays visible to the whole module.
 *
 * `hse_super_admin` exists for exactly one reason — deleting HSE records
 * outright (UAUC reports, open action items). Everything else in HSE is open
 * to anyone holding the module, because those records are a documentation
 * trail: closing one is a status change, removing one destroys the record
 * that the observation or action ever existed. Only these two roles may do it.
 *
 * `dc_super_admin` (Document Control) is the widest of the three, and the one
 * that genuinely is a scoped-down `super_admin`: it confers every super-admin
 * privilege that lives *inside* Contract Management — approving an MCS or a
 * claim document, discarding all SRFs under a contract, deleting an archived
 * quotation revision or a transmittal, removing someone else's signature,
 * overriding the editing lock, and the full workspace task list. It confers
 * none of the system-wide ones: Users, account profiles, signatures
 * administration, process ownership, login monitoring, the AI assistant and
 * account search all stay `super_admin` alone, as does every other module.
 * `canAdministerContracts` below is the single predicate for the boundary.
 */
export const USER_ROLES = [
  "super_admin",
  "hr_super_admin",
  "hse_super_admin",
  "dc_super_admin",
  "user",
] as const;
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
 * May this user delete an HSE record outright, rather than close it?
 *
 * Deliberately narrow: holding the HSE module lets you file and close UAUC
 * reports and action items, but removing one erases the observation or the
 * action itself, so it stops at the two super admin roles.
 */
export function canDeleteHseRecord(user: PublicUser): boolean {
  return user.role === "super_admin" || user.role === "hse_super_admin";
}

/**
 * May this user perform the super-admin-only actions *inside* Contract
 * Management?
 *
 * The counterpart to `canReadCompensation` and `canDeleteHseRecord`, but
 * broader by design: where those name one privilege each, DC super admin is
 * meant to stand in for the super admin across the whole module, so this is
 * the predicate every contract-side super-admin gate uses. Anything outside
 * Contract Management keeps checking `role === "super_admin"` directly — that
 * difference is the entire point of the role.
 */
export function canAdministerContracts(user: PublicUser): boolean {
  return user.role === "super_admin" || user.role === "dc_super_admin";
}

/**
 * Gate for the Contract Management actions that were super-admin-only before
 * DC super admin existed: MCS and claim approval, Discard All, deleting an
 * archived quotation revision or a transmittal.
 */
export const requireContractSuperAdmin: RequestHandler = (req, res, next) => {
  if (!req.user) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }
  if (!canAdministerContracts(req.user)) {
    res.status(403).json({
      error: "Super admin access required",
    });
    return;
  }
  next();
};

export const requireHseSuperAdmin: RequestHandler = (req, res, next) => {
  if (!req.user) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }
  if (!canDeleteHseRecord(req.user)) {
    res.status(403).json({
      error: "Deleting an HSE record is restricted to HSE super admins.",
    });
    return;
  }
  next();
};

/**
 * May this user destroy an employee record outright, rather than record an
 * exit against it?
 *
 * Deliberately narrow, and narrower than who may create one. `employees` is
 * the person master: deleting a row cascades away that person's employment
 * history and every training/competency record they hold, and severs the links
 * from their HSE certificate record, worker-portal login, PPE issuances and
 * survey responses. Recording an exit is the normal way to remove someone from
 * the active workforce and keeps all of that intact — this is for the case an
 * exit cannot fix, a row created in error.
 *
 * Same shape as `canDeleteHseRecord`: the module grant lets you file and close
 * records, but erasing one stops at the role that owns the module.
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
// The grantable sidebar modules. "Admin" (Users) is intentionally not
// here — it's always super-admin-only regardless of grants, enforced by
// requireSuperAdmin instead.
export const MODULE_KEYS = [
  "contract_management",
  "hse",
  "system",
  "hr_administration",
  "hrms",
  "oebt",
  "facility_management",
] as const;
export type ModuleKey = (typeof MODULE_KEYS)[number];
// A user with moduleAccess === null has never been managed by a super admin
// under the new granting system, and keeps full access to every module —
// this is what makes rolling this feature out non-destructive: nobody who
// could already use the app loses access the moment this ships. Once a
// super admin explicitly sets a user's moduleAccess (even to []), only the
// modules actually listed apply to them from then on.
/**
 * Is this module read-only for this user?
 *
 * View-only is a *narrowing* of a grant, never a grant of its own: a key here
 * that is not also in `moduleAccess` does nothing, because the module was not
 * reachable in the first place. Super admins and the three module super-admin
 * roles are never read-only in the module they own — the role is the grant,
 * and a role that could not act would be a contradiction.
 */
export function isModuleViewOnly(
  user: PublicUser,
  moduleKey: ModuleKey,
): boolean {
  if (user.role === "super_admin") return false;
  if (user.role === "hr_super_admin" && moduleKey === "hrms") return false;
  if (user.role === "hse_super_admin" && moduleKey === "hse") return false;
  if (user.role === "dc_super_admin" && moduleKey === "contract_management")
    return false;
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
  // An HR super admin always holds HRMS — that is what the role is — but
  // gains nothing elsewhere, so the normal rules still decide every other
  // module for them.
  if (user.role === "hr_super_admin" && moduleKey === "hrms") return true;
  // Same bargain for HSE: the role carries its own module and nothing more.
  if (user.role === "hse_super_admin" && moduleKey === "hse") return true;
  // And for Contract Management. A DC super admin owns that module outright;
  // every other module is still decided by their explicit grants below.
  if (user.role === "dc_super_admin" && moduleKey === "contract_management")
    return true;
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
// HSE is a sub-department of Operation. Everyone else stays out, super
// admin always has access regardless of their own department. Also allows
// through anyone explicitly granted the "hse" module, so a super admin can
// grant HSE access to someone outside the Operation department too.
export const requireOperationOrSuperAdmin: RequestHandler = (
  req,
  res,
  next,
) => {
  if (!req.user) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }
  if (req.user.role === "super_admin") {
    next();
    return;
  }
  // View-only applies however the user reached HSE — through an explicit
  // grant or through being in Operation. Checked before both paths below, or
  // an Operation user marked read-only would be let straight through on
  // department alone.
  if (isMutatingMethod(req.method) && isModuleViewOnly(req.user, "hse")) {
    res.status(403).json({ error: VIEW_ONLY_ERROR });
    return;
  }
  if (hasModuleAccess(req.user, "hse")) {
    next();
    return;
  }
  if (req.user.companyType !== "lenog" || req.user.department !== "Operation") {
    res
      .status(403)
      .json({ error: "This module is restricted to the Operation department" });
    return;
  }
  next();
};

/**
 * View-only enforcement for module surfaces that have no module gate of their
 * own.
 *
 * Contract Management is the case this exists for: its routers are mounted
 * behind `requireAuth` and nothing else, so every signed-in user can reach
 * them. Adding `requireModule("contract_management")` there would *remove*
 * access from anyone whose grants do not list it, which is a different and
 * much larger change than the one being asked for. So this guard blocks
 * writes without touching who can read.
 *
 * Matched on path prefix, which means it is only as complete as the map below.
 * That is a deliberate trade: `requireModule` and `requireOperationOrSuperAdmin`
 * already cover every module that has a gate, and this catches the rest by the
 * one thing they reliably share — their URL. A prefix that is missing here
 * fails *open* (the write is allowed), so the map is the thing to extend when
 * a new top-level contract-side route appears.
 */
const VIEW_ONLY_PATH_PREFIXES: [string, ModuleKey][] = [
  ["/contracts", "contract_management"],
  ["/srf", "contract_management"],
  ["/sor", "contract_management"],
  ["/direct-sor", "contract_management"],
  ["/support-services", "contract_management"],
  ["/initial-quotations", "contract_management"],
  ["/quotation-running-numbers", "contract_management"],
  ["/proposals", "contract_management"],
  ["/manpower", "contract_management"],
  ["/timesheets", "contract_management"],
  ["/transmittals", "contract_management"],
  ["/attachments", "contract_management"],
  ["/signatures", "contract_management"],
  ["/jct-signatures", "contract_management"],
  ["/contacts", "contract_management"],
  ["/workspace", "contract_management"],
  ["/activity", "system"],
];

export const enforceViewOnly: RequestHandler = (req, res, next) => {
  if (!req.user || !isMutatingMethod(req.method)) {
    next();
    return;
  }
  const entry = VIEW_ONLY_PATH_PREFIXES.find(
    ([prefix]) => req.path === prefix || req.path.startsWith(`${prefix}/`),
  );
  if (entry && isModuleViewOnly(req.user, entry[1])) {
    res.status(403).json({ error: VIEW_ONLY_ERROR });
    return;
  }
  next();
};
export const SESSION_COOKIE_NAME = SESSION_COOKIE;
