import { Router, type IRouter, type Request, type Response } from "express";
import * as oidc from "openid-client";
import { and, eq, ne, sql } from "drizzle-orm";
import {
  db,
  usersTable,
  ssoIdentitiesTable,
  createSession,
  destroySession,
  USER_DEPARTMENTS,
  type User,
} from "@workspace/db";
import { SESSION_COOKIE_NAME } from "../middlewares/auth";
import { setSessionCookie } from "./auth";
import { logger } from "../lib/logger";

/* ── Lenog single sign-on (OpenID Connect) ────────────────────────────────
   Lenog is the identity provider: it answers "who is this person" and "may
   they enter this system". This system answers "what may they do here" —
   role, HRMS edit or view-only, and approval status stay in `users` and are
   managed on the Users page.

   Routes, all public (no session exists yet):
     GET|POST /auth/sso/start  — begin a sign-in. Also the launch URL to
                                 register in Lenog: a tile pointing here signs
                                 the person straight in. Takes returnTo, and
                                 the OIDC third-party-initiated login
                                 parameters (iss, login_hint, target_link_uri).
     GET  /auth/sso/callback   — exchange the code server-to-server, validate
                                 the ID token, match the person to a `users`
                                 row, refresh their profile from Lenog, and
                                 issue this system's own session cookie.
     POST /auth/logout         — end the session here and, when Lenog
                                 publishes an end_session_endpoint, hand back
                                 the URL that ends the Lenog session too.
     GET  /auth/sso/config     — whether sign-in is configured, and the Lenog
                                 portal URL for the Home button.

   The callback ends in an ordinary `createSession` + cookie, so everything
   downstream (attachUser, Login Monitoring, module gates) works off the
   `users` row the person matched.

   Matching: (issuer, sub) in `sso_identities` once linked; before that, the
   Lenog email — but only when Lenog asserts `email_verified: true`. Without
   that rule, anyone who could get an unverified address onto Lenog would be
   linked to whichever account here owns it, super admins included.

   Lenog only issues a code to people its superadmin has given access to this
   system, so that grant is the approval: someone with no account here gets an
   approved `user` account, and a pending account is approved on sign-in.
   Either starts with HRMS view-only when it had no module grants yet — a
   Lenog grant says "may enter", not "may change records". A super admin gives
   edit access on the Users page. Rejected accounts stay blocked.

   Profile: name, phone, company, department and email follow Lenog on every
   sign-in. Name and department edits made by a super admin take precedence.
   Role, module access, position and status are managed locally.

   Sessions started here last at most 1 day, so removing someone's access in
   Lenog takes effect within a day.

   Requires SSO_ISSUER, SSO_CLIENT_ID, SSO_CLIENT_SECRET and a registered
   callback in SSO_REDIRECT_URI. Development can set SSO_PREVIEW_REDIRECT_URI
   for its own callback. Optional: SSO_PORTAL_URL is where the Home
   button sends people; SSO_POST_LOGOUT_REDIRECT_URI is where Lenog returns
   people after signing out (default: this app's /login?signed_out=1).
*/

const router: IRouter = Router();

const isProduction = process.env.NODE_ENV === "production";

const FLOW_COOKIE = "sso_flow";
const FLOW_COOKIE_PATH = "/api/auth/sso";
const FLOW_TTL_MS = 10 * 60 * 1000;
const SSO_SESSION_TTL_MS = 24 * 60 * 60 * 1000;

// The ID token from the latest sign-in, kept only to send back to Lenog as
// id_token_hint on sign-out — many providers require it, or else ask the
// person to confirm. httpOnly and scoped to /api/auth, so no page script and
// no data route ever sees it.
const ID_TOKEN_COOKIE = "sso_id_token";
const ID_TOKEN_COOKIE_PATH = "/api/auth";

// `users.password_hash` is NOT NULL, so accounts created here get a
// placeholder. Never matches the "scrypt:<salt>:<hash>" format; unused now
// that there is no password login.
const SSO_ONLY_PASSWORD_HASH = "sso-only";

// Where an account nobody has managed yet starts: able to open HRMS, not to
// change it.
const NEW_USER_MODULE_ACCESS = ["hrms"];
const NEW_USER_VIEW_ONLY = ["hrms"];

interface SsoSettings {
  issuer: URL;
  clientId: string;
  clientSecret: string;
  redirectUri: URL;
}

function readSettings(): SsoSettings | null {
  const { SSO_ISSUER, SSO_CLIENT_ID, SSO_CLIENT_SECRET } = process.env;
  const redirectUri =
    (!isProduction && process.env.SSO_PREVIEW_REDIRECT_URI) ||
    process.env.SSO_REDIRECT_URI;
  if (!SSO_ISSUER || !SSO_CLIENT_ID || !SSO_CLIENT_SECRET || !redirectUri)
    return null;
  try {
    return {
      issuer: new URL(SSO_ISSUER),
      clientId: SSO_CLIENT_ID,
      clientSecret: SSO_CLIENT_SECRET,
      redirectUri: new URL(redirectUri),
    };
  } catch {
    logger.error("The SSO issuer or callback is not a valid URL");
    return null;
  }
}

function previewCallbackMismatch(req: Request, settings: SsoSettings): boolean {
  if (isProduction) return false;
  // The flow cookie belongs to the host that started sign-in. The preview
  // proxy preserves Host, so a callback for the published site cannot use it.
  return (
    `${req.protocol}://${req.get("host")?.toLowerCase()}` !==
    settings.redirectUri.origin
  );
}

// Plain http is refused by openid-client; allow it only for a portal running
// on this machine during development.
function isLocalHttp(url: URL): boolean {
  return (
    url.protocol === "http:" &&
    (url.hostname === "localhost" || url.hostname === "127.0.0.1")
  );
}

let configurationPromise: Promise<oidc.Configuration> | null = null;

function getConfiguration(settings: SsoSettings): Promise<oidc.Configuration> {
  configurationPromise ??= oidc
    .discovery(
      settings.issuer,
      settings.clientId,
      undefined,
      oidc.ClientSecretBasic(settings.clientSecret),
      isLocalHttp(settings.issuer)
        ? { execute: [oidc.allowInsecureRequests] }
        : undefined,
    )
    .catch((err) => {
      // Don't cache a failure — the portal may just have been restarting.
      configurationPromise = null;
      throw err;
    });
  return configurationPromise;
}

interface Flow {
  state: string;
  nonce: string;
  codeVerifier: string;
  returnTo: string;
}

function parseFlow(value: unknown): Flow | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (
    typeof v.state !== "string" ||
    typeof v.nonce !== "string" ||
    typeof v.codeVerifier !== "string" ||
    typeof v.returnTo !== "string"
  )
    return null;
  return {
    state: v.state,
    nonce: v.nonce,
    codeVerifier: v.codeVerifier,
    returnTo: safeReturnTo(v.returnTo),
  };
}

// Same-origin paths only — an open redirect here would let a link to this
// system's sign-in forward the person anywhere.
function safeReturnTo(value: unknown): string {
  if (
    typeof value !== "string" ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\")
  )
    return "/";
  return value;
}

// `target_link_uri` from a Lenog launch may be absolute. Only this app's own
// origin is honoured, reduced to a path so safeReturnTo applies the same rules
// it applies to returnTo.
function targetLinkPath(settings: SsoSettings, value: unknown): string | undefined {
  if (typeof value !== "string" || !value) return undefined;
  try {
    const url = new URL(value, settings.redirectUri.origin);
    if (url.origin !== settings.redirectUri.origin) return undefined;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return undefined;
  }
}

function appUrl(settings: SsoSettings, path: string): string {
  return new URL(path, settings.redirectUri.origin).href;
}

function claimString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

type ProfileFields = Pick<
  User,
  "firstName" | "lastName" | "companyType" | "department" | "companyName" | "phone"
>;

/**
 * The profile fields Lenog vouches for, as far as its claims go. A field Lenog
 * didn't send is left out, so a sparse token never blanks what an account
 * already holds. `currentCompanyType` decides which of department and company
 * name apply when Lenog doesn't say.
 */
function profileFromClaims(
  claims: Record<string, unknown>,
  currentCompanyType: string,
): Partial<ProfileFields> {
  const profile: Partial<ProfileFields> = {};

  const fullName = claimString(claims.name);
  const firstName = claimString(claims.given_name) ?? fullName?.split(/\s+/)[0];
  // A one-word `name` says nothing about the last name, so it isn't blanked.
  const nameRest = fullName?.split(/\s+/).slice(1).join(" ");
  const lastName = claimString(claims.family_name) ?? (nameRest || undefined);
  if (firstName) profile.firstName = firstName;
  if (lastName !== undefined) profile.lastName = lastName;

  const phone = claimString(claims.phone_number);
  if (phone) profile.phone = phone;

  const claimedType =
    claims.company_type === "lenog" || claims.company_type === "other"
      ? claims.company_type
      : undefined;
  if (claimedType) profile.companyType = claimedType;
  if ((claimedType ?? currentCompanyType) === "lenog") {
    const department = claimString(claims.department);
    if (USER_DEPARTMENTS.some((name) => name === department)) {
      profile.department = department;
    }
    if (claimedType) profile.companyName = null;
  } else {
    const companyName = claimString(claims.company_name);
    if (companyName) profile.companyName = companyName;
    if (claimedType) profile.department = null;
  }
  return profile;
}

function normalizeName(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Brings an account's profile in line with Lenog. Writes only what actually
 * differs, so an unchanged sign-in doesn't bump updatedAt. The email follows
 * too, unless another account here already holds the new address — then it
 * stays, and the clash is logged for a super admin to untangle.
 *
 * Lenog advertises only `name` and `email` today; the other fields refresh
 * only if it starts sending them.
 *
 * Never blocks sign-in: a failed refresh just keeps the profile as it was.
 */
async function syncProfile(
  user: User,
  claims: Record<string, unknown>,
): Promise<User> {
  const profile = profileFromClaims(claims, user.companyType);
  // With only `name` to go on, the first/last split is a guess. When the
  // whole name already matches, keep the account's own split (e.g. "Mohd Ali"
  // / "bin Abu" from ODOS) instead of rewriting it on every sign-in.
  const fullName = claimString(claims.name);
  if (
    !claimString(claims.given_name) &&
    !claimString(claims.family_name) &&
    fullName !== undefined &&
    normalizeName(`${user.firstName} ${user.lastName}`) === normalizeName(fullName)
  ) {
    delete profile.firstName;
    delete profile.lastName;
  }
  if (user.nameEditedByAdmin) {
    delete profile.firstName;
    delete profile.lastName;
  }
  if (user.departmentEditedByAdmin) delete profile.department;

  const changes: Partial<ProfileFields & { email: string }> = {};
  for (const key of Object.keys(profile) as (keyof ProfileFields)[]) {
    if (profile[key] !== user[key]) Object.assign(changes, { [key]: profile[key] });
  }

  const email = claimString(claims.email)?.toLowerCase();
  if (email && claims.email_verified === true && email !== user.email) {
    const [holder] = await db
      .select({ id: usersTable.id })
      .from(usersTable)
      .where(and(eq(usersTable.email, email), ne(usersTable.id, user.id)));
    if (holder)
      logger.warn(
        { userId: user.id, holderId: holder.id },
        "Lenog email already belongs to another account here — email not updated",
      );
    else changes.email = email;
  }

  if (Object.keys(changes).length === 0) return user;
  try {
    const [updated] = await db
      .update(usersTable)
      .set({
        ...changes,
        // Check the flags again in the update in case an admin saved after
        // sign-in loaded the user.
        firstName:
          changes.firstName === undefined
            ? undefined
            : sql`case when ${usersTable.nameEditedByAdmin}
                  then ${usersTable.firstName} else ${changes.firstName} end`,
        lastName:
          changes.lastName === undefined
            ? undefined
            : sql`case when ${usersTable.nameEditedByAdmin}
                  then ${usersTable.lastName} else ${changes.lastName} end`,
        department:
          changes.department === undefined
            ? undefined
            : sql`case when ${usersTable.departmentEditedByAdmin}
                  then ${usersTable.department} else ${changes.department} end`,
      })
      .where(eq(usersTable.id, user.id))
      .returning();
    return updated ?? user;
  } catch (err) {
    logger.warn({ err, userId: user.id }, "Profile refresh from Lenog failed");
    return user;
  }
}

type Resolution =
  | { kind: "user"; user: User }
  | { kind: "unverified" }
  | { kind: "conflict" };

async function resolveUser(
  issuer: string,
  claims: Record<string, unknown> & { sub: string },
): Promise<Resolution> {
  const subject = claims.sub;

  const [linked] = await db
    .select({ user: usersTable })
    .from(ssoIdentitiesTable)
    .innerJoin(usersTable, eq(usersTable.id, ssoIdentitiesTable.userId))
    .where(
      and(
        eq(ssoIdentitiesTable.issuer, issuer),
        eq(ssoIdentitiesTable.subject, subject),
      ),
    );
  if (linked) return { kind: "user", user: linked.user };

  const email = claimString(claims.email)?.toLowerCase();
  if (!email || claims.email_verified !== true) return { kind: "unverified" };

  const [existing] = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.email, email));

  if (existing) {
    const [inserted] = await db
      .insert(ssoIdentitiesTable)
      .values({ userId: existing.id, issuer, subject })
      .onConflictDoNothing()
      .returning();
    if (inserted)
      return { kind: "user", user: existing };
    // Either a concurrent callback for the same person linked it a moment
    // ago (fine), or this account is already tied to a different portal
    // identity (not fine — a super admin has to untangle it).
    const [identity] = await db
      .select()
      .from(ssoIdentitiesTable)
      .where(eq(ssoIdentitiesTable.userId, existing.id));
    if (identity?.issuer === issuer && identity.subject === subject)
      return { kind: "user", user: existing };
    return { kind: "conflict" };
  }

  const profile = profileFromClaims(claims, "lenog");
  const created = await db.transaction(async (tx) => {
    const [user] = await tx
      .insert(usersTable)
      .values({
        firstName: profile.firstName ?? email.split("@")[0],
        lastName: profile.lastName ?? "",
        companyType: profile.companyType ?? "lenog",
        department: profile.department ?? null,
        companyName: profile.companyName ?? null,
        email,
        phone: profile.phone ?? "",
        passwordHash: SSO_ONLY_PASSWORD_HASH,
        role: "user",
        status: "approved",
        approvedAt: new Date(),
        moduleAccess: NEW_USER_MODULE_ACCESS,
        moduleViewOnly: NEW_USER_VIEW_ONLY,
      })
      .onConflictDoNothing({ target: usersTable.email })
      .returning();
    if (!user) return null;
    await tx
      .insert(ssoIdentitiesTable)
      .values({ userId: user.id, issuer, subject });
    return user;
  });
  // Lost a race with another callback creating the same account.
  if (!created) return { kind: "conflict" };

  logger.info(
    { userId: created.id },
    "Lenog sign-in with no account here — account created with HRMS view-only",
  );
  return { kind: "user", user: created };
}

// Approves a pending account on the strength of Lenog's access grant. Guarded
// on status so a super admin rejecting it at the same moment wins.
async function approvePending(user: User): Promise<User> {
  const unmanaged = user.moduleAccess == null;
  const [approved] = await db
    .update(usersTable)
    .set({
      status: "approved",
      approvedAt: new Date(),
      moduleAccess: unmanaged ? NEW_USER_MODULE_ACCESS : user.moduleAccess,
      moduleViewOnly: unmanaged ? NEW_USER_VIEW_ONLY : user.moduleViewOnly,
    })
    .where(and(eq(usersTable.id, user.id), eq(usersTable.status, "pending")))
    .returning();
  if (approved) {
    logger.info({ userId: user.id }, "Pending account approved by Lenog access grant");
    return approved;
  }
  const [current] = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.id, user.id));
  return current ?? user;
}

router.get("/auth/sso/config", (req, res): void => {
  const settings = readSettings();
  const callbackMismatch =
    settings !== null && previewCallbackMismatch(req, settings);
  res.json({
    enabled: settings !== null && !callbackMismatch,
    ...(callbackMismatch ? { previewCallbackMismatch: true } : {}),
    portalUrl: process.env.SSO_PORTAL_URL || null,
  });
});

async function startSignIn(req: Request, res: Response): Promise<void> {
  const settings = readSettings();
  if (!settings) {
    res.status(404).json({ error: "Single sign-on is not configured" });
    return;
  }
  if (previewCallbackMismatch(req, settings)) {
    res.status(409).json({
      error: "Lenog sign-in requires a callback registered for this preview URL.",
    });
    return;
  }

  let config: oidc.Configuration;
  try {
    config = await getConfiguration(settings);
  } catch (err) {
    logger.error({ err }, "SSO portal discovery failed");
    res.redirect(appUrl(settings, "/login?sso_error=unavailable"));
    return;
  }

  // On the query string for a link or a redirect; as a form post when Lenog
  // launches this system with third-party-initiated login.
  const params: Record<string, unknown> = {
    ...(typeof req.body === "object" && req.body ? req.body : {}),
    ...req.query,
  };

  // Third-party-initiated login names the issuer that started it. Anyone can
  // craft such a link, so one naming a different issuer is refused.
  if (params.iss !== undefined && params.iss !== config.serverMetadata().issuer) {
    logger.warn("SSO start named an unexpected issuer — refused");
    res.redirect(appUrl(settings, "/login?sso_error=failed"));
    return;
  }

  const flow: Flow = {
    state: oidc.randomState(),
    nonce: oidc.randomNonce(),
    codeVerifier: oidc.randomPKCECodeVerifier(),
    returnTo: safeReturnTo(
      params.returnTo ?? targetLinkPath(settings, params.target_link_uri),
    ),
  };
  res.cookie(FLOW_COOKIE, flow, {
    httpOnly: true,
    secure: isProduction || req.secure,
    // Lax, not Strict: the callback arrives as a top-level redirect from the
    // portal's origin, and Strict would withhold the cookie from exactly it.
    sameSite: "lax",
    maxAge: FLOW_TTL_MS,
    path: FLOW_COOKIE_PATH,
  });

  // Only ever passed on to Lenog, which uses it to pre-select the account.
  const loginHint =
    typeof params.login_hint === "string" && params.login_hint.length <= 256
      ? params.login_hint
      : undefined;

  const authorizationUrl = oidc.buildAuthorizationUrl(config, {
    redirect_uri: settings.redirectUri.href,
    scope: "openid email profile phone",
    code_challenge: await oidc.calculatePKCECodeChallenge(flow.codeVerifier),
    code_challenge_method: "S256",
    state: flow.state,
    nonce: flow.nonce,
    ...(loginHint ? { login_hint: loginHint } : {}),
  });
  res.redirect(authorizationUrl.href);
}

router.get("/auth/sso/start", startSignIn);
router.post("/auth/sso/start", startSignIn);

router.get("/auth/sso/callback", async (req, res): Promise<void> => {
  const settings = readSettings();
  if (!settings) {
    res.status(404).json({ error: "Single sign-on is not configured" });
    return;
  }
  if (previewCallbackMismatch(req, settings)) {
    res.status(409).json({
      error: "Lenog sign-in requires a callback registered for this preview URL.",
    });
    return;
  }

  const flow = parseFlow(req.cookies?.[FLOW_COOKIE]);
  res.clearCookie(FLOW_COOKIE, { path: FLOW_COOKIE_PATH });
  const fail = (reason: string) =>
    res.redirect(appUrl(settings, `/login?sso_error=${reason}`));
  if (!flow) {
    fail("expired");
    return;
  }

  let issuer: string;
  let claims: (Record<string, unknown> & { sub: string }) | undefined;
  let idToken: string | undefined;
  try {
    const config = await getConfiguration(settings);
    // Rebuilt from the configured redirect URI rather than from the request:
    // behind Replit's proxy the request's own host and scheme are not
    // guaranteed to be the public ones, and openid-client derives the
    // redirect_uri it sends to the token endpoint from this URL.
    const currentUrl = new URL(settings.redirectUri.href);
    currentUrl.search = new URL(req.originalUrl, settings.redirectUri.origin).search;
    const tokens = await oidc.authorizationCodeGrant(config, currentUrl, {
      pkceCodeVerifier: flow.codeVerifier,
      expectedState: flow.state,
      expectedNonce: flow.nonce,
      idTokenExpected: true,
    });
    issuer = config.serverMetadata().issuer;
    claims = tokens.claims();
    idToken = tokens.id_token;
  } catch (err) {
    logger.warn({ err }, "SSO callback rejected");
    // Lenog answers error=access_denied for someone it hasn't given access to
    // this system; openid-client surfaces that as the error's `error` field.
    fail(
      (err as { error?: unknown }).error === "access_denied" ? "no_access" : "failed",
    );
    return;
  }
  if (!claims) {
    fail("failed");
    return;
  }

  const resolution = await resolveUser(issuer, claims);
  if (resolution.kind !== "user") {
    logger.warn({ reason: resolution.kind }, "SSO sign-in could not be matched");
    fail(resolution.kind);
    return;
  }
  const matched = await syncProfile(resolution.user, claims);
  const user =
    matched.status === "pending" ? await approvePending(matched) : matched;

  // The portal just vouched for this person, so whoever held a session in
  // this browser before is no longer who is at the keyboard — end it, or a
  // rejected account would be shown the previous person's data.
  await endExistingSession(req, res);

  if (user.status !== "approved") {
    res.redirect(appUrl(settings, "/account-status?status=rejected"));
    return;
  }

  const { token } = await createSession(user.id, { ttlMs: SSO_SESSION_TTL_MS });
  setSessionCookie(res, token, SSO_SESSION_TTL_MS);
  if (idToken) {
    res.cookie(ID_TOKEN_COOKIE, idToken, {
      httpOnly: true,
      secure: isProduction || req.secure,
      sameSite: "lax",
      maxAge: SSO_SESSION_TTL_MS,
      path: ID_TOKEN_COOKIE_PATH,
    });
  }
  await db
    .update(ssoIdentitiesTable)
    .set({ lastLoginAt: new Date() })
    .where(eq(ssoIdentitiesTable.userId, user.id));
  res.redirect(appUrl(settings, flow.returnTo));
});

/* Signing out ends this system's session and, when Lenog supports
   RP-initiated logout, the Lenog session too — otherwise Lenog would sign the
   person straight back in on their next visit. The client follows
   `redirectTo` when it is set, and goes to /login?signed_out=1 when not. */
router.post("/auth/logout", async (req, res): Promise<void> => {
  const token = req.cookies?.[SESSION_COOKIE_NAME];
  if (token) await destroySession(token);
  res.clearCookie(SESSION_COOKIE_NAME, { path: "/" });
  const idToken = req.cookies?.[ID_TOKEN_COOKIE];
  res.clearCookie(ID_TOKEN_COOKIE, { path: ID_TOKEN_COOKIE_PATH });
  res.json({
    ok: true,
    redirectTo: isProduction || idToken ? await lenogSignOutUrl(idToken) : null,
  });
});

async function lenogSignOutUrl(idToken: unknown): Promise<string | null> {
  const settings = readSettings();
  if (!settings) return null;
  let config: oidc.Configuration;
  try {
    config = await getConfiguration(settings);
  } catch (err) {
    // Signing out here still has to work while Lenog is unreachable.
    logger.warn({ err }, "SSO portal discovery failed during sign-out");
    return null;
  }
  if (!config.serverMetadata().end_session_endpoint) return null;
  const params: Record<string, string> = {
    client_id: settings.clientId,
    post_logout_redirect_uri:
      process.env.SSO_POST_LOGOUT_REDIRECT_URI ||
      appUrl(settings, "/login?signed_out=1"),
  };
  if (typeof idToken === "string" && idToken) params.id_token_hint = idToken;
  return oidc.buildEndSessionUrl(config, params).href;
}

async function endExistingSession(req: Request, res: Response): Promise<void> {
  const previous = req.cookies?.[SESSION_COOKIE_NAME];
  if (!previous) return;
  await destroySession(previous);
  res.clearCookie(SESSION_COOKIE_NAME, { path: "/" });
}

export default router;
