/** Public, anonymous authentication configuration checks. No account creation,
 * password handling, token exchange, user session creation or portal changes.
 * A successful redirect is explicitly NOT a successful human sign-in.
 */
import assert from "node:assert/strict";
import { mkdir, chmod, writeFile } from "node:fs/promises";
const issuer = process.env.SSO_ISSUER,
  callback = process.env.SSO_REDIRECT_URI;
const output = ".local/org-chart-release/auth-preflight.json";
async function get(url) {
  return fetch(url, {
    redirect: "manual",
    signal: AbortSignal.timeout(15000),
    headers: { accept: "application/json" },
  });
}
const checks = [];
function check(name, condition, details) {
  checks.push({ name, status: condition ? "PASSED" : "FAILED", details });
}
try {
  assert.ok(
    issuer &&
      callback &&
      process.env.SSO_CLIENT_ID &&
      process.env.SSO_CLIENT_SECRET,
    "Required OIDC settings are incomplete",
  );
  const origin = new URL(callback).origin,
    discovery = await get(
      issuer.replace(/\/+$/, "") + "/.well-known/openid-configuration",
    );
  const metadata = await discovery.json();
  check(
    "OIDC discovery and exact issuer",
    discovery.status === 200 && metadata.issuer === issuer,
    { httpStatus: discovery.status, issuer: metadata.issuer },
  );
  check(
    "HTTPS callback and production callback path",
    new URL(callback).protocol === "https:" &&
      new URL(callback).pathname === "/api/auth/sso/callback",
    { callbackOrigin: origin, callbackPath: new URL(callback).pathname },
  );
  check(
    "Authorization Code and S256 support",
    metadata.response_types_supported?.includes("code") &&
      metadata.code_challenge_methods_supported?.includes("S256"),
    { responseType: "code", pkce: "S256" },
  );
  const keysResponse = await get(metadata.jwks_uri),
    keys = await keysResponse.json();
  check(
    "Public signing keys reachable",
    keysResponse.status === 200 &&
      Array.isArray(keys.keys) &&
      keys.keys.some((k) => k.kty && !k.d),
    { httpStatus: keysResponse.status, publicKeyCount: keys.keys?.length ?? 0 },
  );
  const health = await get(origin + "/api/healthz"),
    configResponse = await get(origin + "/api/auth/sso/config"),
    config = await configResponse.json();
  check(
    "Published HRMS health and SSO configuration",
    health.status === 200 &&
      configResponse.status === 200 &&
      config.enabled === true,
    {
      health: health.status,
      ssoEnabled: config.enabled,
      portalOrigin: config.portalUrl ? new URL(config.portalUrl).origin : null,
    },
  );
  const start = await get(
    origin +
      "/api/auth/sso/start?returnTo=" +
      encodeURIComponent("/hrms/organisation-chart"),
  );
  const location = start.headers.get("location"),
    authorization = location ? new URL(location, origin) : null;
  check(
    "Live HRMS sends the configured client and callback to LOS",
    [302, 303].includes(start.status) &&
      authorization?.origin ===
        new URL(metadata.authorization_endpoint).origin &&
      authorization?.pathname ===
        new URL(metadata.authorization_endpoint).pathname &&
      authorization?.searchParams.get("client_id") ===
        process.env.SSO_CLIENT_ID &&
      authorization?.searchParams.get("redirect_uri") === callback,
    {
      httpStatus: start.status,
      authorizationOrigin: authorization?.origin,
      authorizationPath: authorization?.pathname,
    },
  );
  check(
    "Live authorization request uses state nonce and S256",
    authorization?.searchParams.get("code_challenge_method") === "S256" &&
      !!authorization?.searchParams.get("code_challenge") &&
      !!authorization?.searchParams.get("state") &&
      !!authorization?.searchParams.get("nonce"),
    {
      pkce: authorization?.searchParams.get("code_challenge_method"),
      statePresent: !!authorization?.searchParams.get("state"),
      noncePresent: !!authorization?.searchParams.get("nonce"),
    },
  );
  const cookies = start.headers.getSetCookie();
  check(
    "Live flow cookie is HTTP-only secure and SameSite Lax",
    cookies.some(
      (c) =>
        c.startsWith("sso_flow=") &&
        /HttpOnly/i.test(c) &&
        /Secure/i.test(c) &&
        /SameSite=Lax/i.test(c),
    ),
    { flowCookiePresent: cookies.some((c) => c.startsWith("sso_flow=")) },
  );
  if (authorization) {
    const portal = await get(authorization.href);
    const portalLocation = portal.headers.get("location");
    check(
      "Anonymous LOS authorization is gated",
      [200, 302, 303, 401, 403].includes(portal.status),
      {
        httpStatus: portal.status,
        redirectPath: portalLocation
          ? new URL(portalLocation, authorization.origin).pathname
          : null,
        scope:
          "Anonymous request only; no credentials or authorization code supplied",
      },
    );
  }
  const anonymous = await get(origin + "/api/hrms/employees"),
    devConfig = await get(origin + "/api/auth/dev/config"),
    dev = await devConfig.json();
  check("Published employee API requires a session", anonymous.status === 401, {
    httpStatus: anonymous.status,
  });
  check("Development login disabled on published HRMS", dev.enabled === false, {
    developmentLoginEnabled: dev.enabled,
  });
  const badCallback = await get(
      origin + "/api/auth/sso/callback?error=access_denied",
    ),
    badLocation = badCallback.headers.get("location");
  check(
    "Unsolicited callback does not authenticate",
    [302, 303, 400, 401].includes(badCallback.status) &&
      (!badLocation || new URL(badLocation, origin).pathname === "/login"),
    {
      httpStatus: badCallback.status,
      redirectPath: badLocation ? new URL(badLocation, origin).pathname : null,
    },
  );
  checks.push({
    name: "Genuine LOS user sign-in callback and HRMS session",
    status: "BLOCKED",
    details:
      "No designated authorized test account or authenticated browser session available. Anonymous redirects do not verify code exchange, identity mapping or a successful user session.",
  });
  checks.push({
    name: "LOS global logout propagation",
    status: "NOT RUN",
    details: metadata.end_session_endpoint
      ? "Requires the authorized live test-account session"
      : "Provider discovery currently has no end_session_endpoint; existing local logout behaviour is unchanged",
  });
} catch (error) {
  checks.push({
    name: "Authentication preflight execution",
    status: "BLOCKED",
    details: error.code
      ? `Network/configuration check failed (${error.code})`
      : error.name,
  });
}
await mkdir(".local/org-chart-release", { recursive: true, mode: 0o700 });
await chmod(".local/org-chart-release", 0o700);
await writeFile(
  output,
  JSON.stringify({ generatedAt: new Date().toISOString(), checks }, null, 2) +
    "\n",
  { mode: 0o600 },
);
await chmod(output, 0o600);
console.log(JSON.stringify({ checks, evidence: output }, null, 2));
if (checks.some((c) => c.status === "FAILED")) process.exitCode = 1;
else if (checks.some((c) => c.status === "BLOCKED")) process.exitCode = 2;
