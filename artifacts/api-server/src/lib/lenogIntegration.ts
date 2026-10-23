import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";

/* ── Lenog ⇄ HRMS server-to-server data connection ──────────────────────
   Two directions, both authenticated without any person signed in, and both
   using the SSO client this system already holds in Lenog — no new secrets.

   HRMS → Lenog: a client_credentials grant at Lenog's token endpoint (scope
   los:integration) yields a short-lived opaque Bearer token for Lenog's
   /integration/v1/* API. Cached until a minute before it expires; a 401 from
   the API refetches it once.

   Lenog → HRMS: Lenog calls /api/lenog-integration/v1/* with a 60-second
   ES256 JWT signed by its SSO key (published at /sso/jwks.json), addressed to
   `lenog-integration:<our client id>`, typ los-integration+jwt, sub "lenog".

   Lenog decides per system whether the connection is on: until it is ticked
   for HRMS there, the token request answers 400 unauthorized_client.

   Neither token nor the client secret is ever logged or sent to a browser.
*/

export const INTEGRATION_SCOPE = "los:integration";
export const INBOUND_TYP = "los-integration+jwt";
export const INBOUND_SUBJECT = "lenog";

const REQUEST_TIMEOUT_MS = 10_000;
// Refetch this long before the token's stated expiry, so a token is never
// presented in the last moments of its life.
const EXPIRY_MARGIN_MS = 60_000;

export interface IntegrationSettings {
  /** Exactly as configured — compared verbatim with the inbound `iss`. */
  issuer: string;
  clientId: string;
  clientSecret: string;
}

/** The SSO client's issuer, ID and secret; null when any is missing. */
export function readIntegrationSettings(): IntegrationSettings | null {
  const { SSO_ISSUER, SSO_CLIENT_ID, SSO_CLIENT_SECRET } = process.env;
  if (!SSO_ISSUER || !SSO_CLIENT_ID || !SSO_CLIENT_SECRET) return null;
  return { issuer: SSO_ISSUER, clientId: SSO_CLIENT_ID, clientSecret: SSO_CLIENT_SECRET };
}

function issuerUrl(issuer: string, path: string): string {
  return `${issuer.replace(/\/+$/, "")}${path}`;
}

// ─── HRMS → Lenog ─────────────────────────────────────────────────────────

/** A refusal from Lenog's token endpoint, carrying its OAuth error code. */
export class LenogTokenError extends Error {
  constructor(
    readonly httpStatus: number,
    readonly error: string,
  ) {
    super(`Lenog token endpoint answered ${httpStatus} ${error}`);
  }
}

export interface LenogStatus {
  ok: true;
  issuer: string;
  system: { id: string; name: string };
  time: string;
}

export type StatusCheck =
  | { ok: true; status: LenogStatus }
  | {
      ok: false;
      stage: "token" | "status" | "network";
      httpStatus?: number;
      error: string;
      message: string;
    };

const TOKEN_ERROR_MESSAGES: Record<string, string> = {
  invalid_client:
    "Lenog did not accept HRMS's client ID and secret. Check SSO_CLIENT_ID and SSO_CLIENT_SECRET.",
  unauthorized_client:
    "The credentials are accepted, but the data connection isn't ticked for HRMS in Lenog yet (Systems → Edit → Data connection).",
  invalid_scope: `Lenog refused the scope — HRMS asks only for ${INTEGRATION_SCOPE}.`,
};

type FetchLike = typeof fetch;

export function createLenogClient(
  settings: IntegrationSettings,
  fetchImpl: FetchLike = fetch,
  now: () => number = Date.now,
) {
  let cached: { token: string; refreshAt: number } | null = null;
  let inflight: Promise<string> | null = null;

  async function requestToken(): Promise<string> {
    // client_secret_basic: RFC 6749 §2.3.1 form-encodes both parts first.
    const basic = Buffer.from(
      `${encodeURIComponent(settings.clientId)}:${encodeURIComponent(settings.clientSecret)}`,
    ).toString("base64");
    const res = await fetchImpl(issuerUrl(settings.issuer, "/oidc/token"), {
      method: "POST",
      headers: {
        authorization: `Basic ${basic}`,
        "content-type": "application/x-www-form-urlencoded",
        accept: "application/json",
      },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        scope: INTEGRATION_SCOPE,
      }).toString(),
      redirect: "manual",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok) {
      throw new LenogTokenError(
        res.status,
        typeof body?.error === "string" ? body.error : "unexpected_response",
      );
    }
    const token = body?.access_token;
    const expiresIn = body?.expires_in;
    if (typeof token !== "string" || !token || typeof expiresIn !== "number") {
      throw new LenogTokenError(res.status, "malformed_token_response");
    }
    cached = { token, refreshAt: now() + expiresIn * 1000 - EXPIRY_MARGIN_MS };
    return token;
  }

  /** A cached token while it has over a minute left; otherwise a fresh one. */
  function getToken(forceRefresh = false): Promise<string> {
    if (forceRefresh) cached = null;
    if (cached && now() < cached.refreshAt) return Promise.resolve(cached.token);
    // Concurrent callers share one token request.
    inflight ??= requestToken().finally(() => {
      inflight = null;
    });
    return inflight;
  }

  /** GET an /integration/v1 path, refetching the token once on a 401. */
  async function get(path: string): Promise<Response> {
    const call = async (token: string) =>
      fetchImpl(issuerUrl(settings.issuer, `/integration/v1${path}`), {
        headers: { authorization: `Bearer ${token}`, accept: "application/json" },
        redirect: "manual",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    const res = await call(await getToken());
    if (res.status !== 401) return res;
    return call(await getToken(true));
  }

  async function checkStatus(): Promise<StatusCheck> {
    let res: Response;
    try {
      res = await get("/status");
    } catch (err) {
      if (err instanceof LenogTokenError) {
        return {
          ok: false,
          stage: "token",
          httpStatus: err.httpStatus,
          error: err.error,
          message:
            TOKEN_ERROR_MESSAGES[err.error] ??
            `Lenog's token endpoint answered ${err.httpStatus} ${err.error}.`,
        };
      }
      return {
        ok: false,
        stage: "network",
        error: err instanceof Error && err.name === "TimeoutError" ? "timeout" : "unreachable",
        message: "Could not reach Lenog.",
      };
    }
    const body = (await res.json().catch(() => null)) as LenogStatus | null;
    if (res.status === 200 && body?.ok === true) return { ok: true, status: body };
    return {
      ok: false,
      stage: "status",
      httpStatus: res.status,
      error: "unexpected_response",
      message: `Lenog's status endpoint answered ${res.status}.`,
    };
  }

  return { getToken, get, checkStatus };
}

export type LenogClient = ReturnType<typeof createLenogClient>;

let sharedClient: { key: string; client: LenogClient } | null = null;

/** One client (and so one token cache) per configured credential set. */
export function lenogClient(settings: IntegrationSettings): LenogClient {
  const key = `${settings.issuer}\n${settings.clientId}\n${settings.clientSecret}`;
  if (sharedClient?.key !== key) sharedClient = { key, client: createLenogClient(settings) };
  return sharedClient.client;
}

// ─── Lenog → HRMS ─────────────────────────────────────────────────────────

export function createInboundVerifier(
  settings: IntegrationSettings,
  keys: JWTVerifyGetKey = createRemoteJWKSet(
    new URL(issuerUrl(settings.issuer, "/sso/jwks.json")),
  ),
) {
  /** Resolves when the Authorization header carries a valid Lenog token. */
  return async function verify(authorization: string | undefined): Promise<void> {
    const match = /^Bearer\s+(\S+)$/i.exec(authorization ?? "");
    if (!match) throw new Error("missing bearer token");
    await jwtVerify(match[1], keys, {
      issuer: settings.issuer,
      audience: `lenog-integration:${settings.clientId}`,
      typ: INBOUND_TYP,
      algorithms: ["ES256"],
      subject: INBOUND_SUBJECT,
      requiredClaims: ["exp"],
    });
  };
}

let sharedVerifier: { key: string; verify: ReturnType<typeof createInboundVerifier> } | null =
  null;

/** One verifier (and so one cached JWKS) per issuer and client ID. */
export function inboundVerifier(settings: IntegrationSettings) {
  const key = `${settings.issuer}\n${settings.clientId}`;
  if (sharedVerifier?.key !== key)
    sharedVerifier = { key, verify: createInboundVerifier(settings) };
  return sharedVerifier.verify;
}
