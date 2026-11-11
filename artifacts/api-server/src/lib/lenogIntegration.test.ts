import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { createHmac } from "node:crypto";
import {
  SignJWT,
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  type JWK,
  type CryptoKey,
} from "jose";
import express from "express";
import type { PublicUser } from "@workspace/db";
import { createInboundVerifier, createLenogClient } from "./lenogIntegration";
import lenogIntegrationRouter from "../routes/lenogIntegration";

/* Run with `pnpm --filter @workspace/api-server run test`. Lenog is played by
   a local server; nothing here touches the network or the database. */

const CLIENT_ID = "sys_test_client";
const CLIENT_SECRET = "s3cret/with+odd=chars";
const AUDIENCE = `lenog-integration:${CLIENT_ID}`;

// ─── A stand-in Lenog ─────────────────────────────────────────────────────

let lenogKey: CryptoKey;
let foreignKey: CryptoKey;
let jwks: { keys: JWK[] };
let lenog: http.Server;
let issuer: string;
const lenogState = {
  tokenCalls: 0,
  statusCalls: 0,
  lastBasic: "",
  lastBody: "",
  tokenError: null as null | { status: number; error: string },
  // Tokens the status endpoint rejects with 401, to exercise the retry.
  revoked: new Set<string>(),
};

function resetLenog() {
  Object.assign(lenogState, {
    tokenCalls: 0,
    statusCalls: 0,
    lastBasic: "",
    lastBody: "",
    tokenError: null,
  });
  lenogState.revoked.clear();
}

before(async () => {
  const lenogPair = await generateKeyPair("ES256");
  lenogKey = lenogPair.privateKey;
  foreignKey = (await generateKeyPair("ES256")).privateKey;
  jwks = { keys: [{ ...(await exportJWK(lenogPair.publicKey)), kid: "k1", alg: "ES256" }] };

  lenog = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const send = (status: number, payload: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(payload));
      };
      if (req.url === "/api/sso/jwks.json") return send(200, jwks);
      if (req.url === "/api/oidc/token" && req.method === "POST") {
        lenogState.tokenCalls++;
        lenogState.lastBasic = req.headers.authorization ?? "";
        lenogState.lastBody = body;
        if (lenogState.tokenError)
          return send(lenogState.tokenError.status, { error: lenogState.tokenError.error });
        return send(200, {
          access_token: `opaque-${lenogState.tokenCalls}`,
          token_type: "Bearer",
          expires_in: 600,
          scope: "los:integration",
        });
      }
      if (req.url === "/api/integration/v1/status") {
        lenogState.statusCalls++;
        const token = (req.headers.authorization ?? "").replace(/^Bearer /, "");
        if (!token.startsWith("opaque-") || lenogState.revoked.has(token))
          return send(401, { error: "invalid_token" });
        return send(200, {
          ok: true,
          issuer,
          system: { id: "sys1", name: "HRMS" },
          time: new Date().toISOString(),
        });
      }
      send(404, { error: "not_found" });
    });
  });
  await new Promise<void>((r) => lenog.listen(0, "127.0.0.1", r));
  issuer = `http://127.0.0.1:${(lenog.address() as AddressInfo).port}/api`;
});

after(() => lenog.close());

const settings = () => ({ issuer, clientId: CLIENT_ID, clientSecret: CLIENT_SECRET });

function lenogToken(
  overrides: {
    typ?: string;
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number | null;
    key?: CryptoKey;
  } = {},
) {
  const now = Math.floor(Date.now() / 1000);
  const jwt = new SignJWT({})
    .setProtectedHeader({ alg: "ES256", kid: "k1", typ: overrides.typ ?? "los-integration+jwt" })
    .setIssuer(overrides.iss ?? issuer)
    .setAudience(overrides.aud ?? AUDIENCE)
    .setSubject(overrides.sub ?? "lenog")
    .setIssuedAt(now);
  if (overrides.exp !== null) jwt.setExpirationTime(overrides.exp ?? now + 60);
  return jwt.sign(overrides.key ?? lenogKey);
}

function b64url(value: unknown) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

// ─── Lenog → HRMS: token verification ────────────────────────────────────

describe("inbound verifier", () => {
  const verifier = () => createInboundVerifier(settings(), createLocalJWKSet(jwks));
  const accepts = async (header: string | undefined) => {
    await verifier()(header);
  };

  test("accepts a valid Lenog token", async () => {
    await accepts(`Bearer ${await lenogToken()}`);
  });

  const rejected: [string, () => Promise<string | undefined>][] = [
    ["no Authorization header", async () => undefined],
    ["a non-Bearer scheme", async () => `Basic ${await lenogToken()}`],
    ["wrong typ", async () => `Bearer ${await lenogToken({ typ: "JWT" })}`],
    ["wrong aud", async () => `Bearer ${await lenogToken({ aud: "lenog-integration:other" })}`],
    ["wrong aud (bare client id)", async () => `Bearer ${await lenogToken({ aud: CLIENT_ID })}`],
    ["wrong iss", async () => `Bearer ${await lenogToken({ iss: "https://evil.example/api" })}`],
    ["iss with trailing slash", async () => `Bearer ${await lenogToken({ iss: `${issuer}/` })}`],
    ["wrong sub", async () => `Bearer ${await lenogToken({ sub: "someone" })}`],
    [
      "expired",
      async () =>
        `Bearer ${await lenogToken({ exp: Math.floor(Date.now() / 1000) - 5 })}`,
    ],
    ["missing exp", async () => `Bearer ${await lenogToken({ exp: null })}`],
    ["a foreign key", async () => `Bearer ${await lenogToken({ key: foreignKey })}`],
    [
      "alg none",
      async () => {
        const now = Math.floor(Date.now() / 1000);
        const header = b64url({ alg: "none", typ: "los-integration+jwt" });
        const payload = b64url({ iss: issuer, aud: AUDIENCE, sub: "lenog", iat: now, exp: now + 60 });
        return `Bearer ${header}.${payload}.`;
      },
    ],
    [
      "HS256 keyed with the public JWK",
      async () => {
        const now = Math.floor(Date.now() / 1000);
        const header = b64url({ alg: "HS256", kid: "k1", typ: "los-integration+jwt" });
        const payload = b64url({ iss: issuer, aud: AUDIENCE, sub: "lenog", iat: now, exp: now + 60 });
        const sig = createHmac("sha256", JSON.stringify(jwks.keys[0]))
          .update(`${header}.${payload}`)
          .digest("base64url");
        return `Bearer ${header}.${payload}.${sig}`;
      },
    ],
    ["garbage", async () => "Bearer not.a.jwt"],
  ];
  for (const [name, header] of rejected) {
    test(`rejects ${name}`, async () => {
      await assert.rejects(accepts(await header()));
    });
  }
});

// ─── HRMS → Lenog: token client ──────────────────────────────────────────

describe("outbound client", () => {
  test("client_credentials with client_secret_basic, then status", async () => {
    resetLenog();
    const result = await createLenogClient(settings()).checkStatus();
    assert.equal(result.ok, true);
    assert.equal(lenogState.tokenCalls, 1);
    const params = new URLSearchParams(lenogState.lastBody);
    assert.equal(params.get("grant_type"), "client_credentials");
    assert.equal(params.get("scope"), "los:integration");
    assert.equal(params.has("client_secret"), false);
    const [id, secret] = Buffer.from(lenogState.lastBasic.replace(/^Basic /, ""), "base64")
      .toString()
      .split(":")
      .map(decodeURIComponent);
    assert.equal(id, CLIENT_ID);
    assert.equal(secret, CLIENT_SECRET);
  });

  test("caches the token until 60 s before expiry", async () => {
    resetLenog();
    let clock = 1_000_000;
    const client = createLenogClient(settings(), fetch, () => clock);
    await client.checkStatus();
    clock += 539_000; // 600 s token, 61 s left
    await client.checkStatus();
    assert.equal(lenogState.tokenCalls, 1);
    clock += 1_000; // 60 s left — refetch
    await client.checkStatus();
    assert.equal(lenogState.tokenCalls, 2);
  });

  test("concurrent callers share one token request", async () => {
    resetLenog();
    const client = createLenogClient(settings());
    await Promise.all([client.getToken(), client.getToken(), client.getToken()]);
    assert.equal(lenogState.tokenCalls, 1);
  });

  test("a 401 from the API refetches the token once and retries", async () => {
    resetLenog();
    const client = createLenogClient(settings());
    lenogState.revoked.add(await client.getToken());
    const result = await client.checkStatus();
    assert.equal(result.ok, true);
    assert.equal(lenogState.tokenCalls, 2);
    assert.equal(lenogState.statusCalls, 2);
  });

  test("a second 401 is reported, not retried again", async () => {
    resetLenog();
    const client = createLenogClient(settings());
    lenogState.revoked.add("opaque-1").add("opaque-2");
    const result = await client.checkStatus();
    assert.deepEqual(result.ok === false && [result.stage, result.httpStatus], ["status", 401]);
    assert.equal(lenogState.tokenCalls, 2);
    assert.equal(lenogState.statusCalls, 2);
  });

  for (const [status, error] of [
    [401, "invalid_client"],
    [400, "unauthorized_client"],
    [400, "invalid_scope"],
  ] as const) {
    test(`reports ${status} ${error} from the token endpoint`, async () => {
      resetLenog();
      lenogState.tokenError = { status, error };
      const result = await createLenogClient(settings()).checkStatus();
      assert.equal(result.ok, false);
      if (result.ok) return;
      assert.equal(result.stage, "token");
      assert.equal(result.httpStatus, status);
      assert.equal(result.error, error);
      assert.equal(lenogState.statusCalls, 0);
    });
  }

  test("an unreachable Lenog is a network failure", async () => {
    const result = await createLenogClient({
      ...settings(),
      issuer: "http://127.0.0.1:1/api",
    }).checkStatus();
    assert.deepEqual(result.ok === false && result.stage, "network");
  });
});

// ─── Routes ───────────────────────────────────────────────────────────────

describe("routes", () => {
  let app: http.Server;
  let base: string;
  let currentUser: Partial<PublicUser> | undefined;

  before(async () => {
    process.env.SSO_ISSUER = issuer;
    process.env.SSO_CLIENT_ID = CLIENT_ID;
    process.env.SSO_CLIENT_SECRET = CLIENT_SECRET;
    const e = express();
    e.use((req, _res, next) => {
      req.user = currentUser as PublicUser | undefined;
      next();
    });
    e.use("/api", lenogIntegrationRouter);
    app = e.listen(0, "127.0.0.1");
    await new Promise((r) => app.once("listening", r));
    base = `http://127.0.0.1:${(app.address() as AddressInfo).port}/api`;
  });
  after(() => app.close());

  test("status answers 200 ok with no-store for a valid Lenog token", async () => {
    currentUser = undefined;
    const res = await fetch(`${base}/lenog-integration/v1/status`, {
      headers: { authorization: `Bearer ${await lenogToken()}` },
      redirect: "manual",
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.deepEqual(await res.json(), { ok: true, system: "HRMS" });
  });

  test("status answers 401 invalid_token for a bad token, with no redirect", async () => {
    for (const headers of [
      {},
      { authorization: `Bearer ${await lenogToken({ sub: "x" })}` },
      { authorization: `Bearer ${await lenogToken({ key: foreignKey })}` },
    ]) {
      const res = await fetch(`${base}/lenog-integration/v1/status`, {
        headers,
        redirect: "manual",
      });
      assert.equal(res.status, 401);
      assert.equal(res.headers.get("cache-control"), "no-store");
      assert.deepEqual(await res.json(), { error: "invalid_token" });
    }
  });

  test("admin test is refused without a session and for non-super-admins", async () => {
    resetLenog();
    for (const [user, status] of [
      [undefined, 401],
      [{ role: "user", status: "approved" }, 403],
      [{ role: "hr_super_admin", status: "approved" }, 403],
      [{ role: "super_admin", status: "pending" }, 403],
    ] as const) {
      currentUser = user;
      const res = await fetch(`${base}/admin/lenog-integration/test`, { method: "POST" });
      assert.equal(res.status, status, `${user?.role} ${user?.status}`);
    }
    assert.equal(lenogState.tokenCalls, 0);
  });

  test("admin test runs for a super admin and never returns the token", async () => {
    resetLenog();
    currentUser = { role: "super_admin", status: "approved" };
    const res = await fetch(`${base}/admin/lenog-integration/test`, { method: "POST" });
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.equal(JSON.parse(text).ok, true);
    assert.equal(text.includes("opaque-"), false);
    assert.equal(text.includes(CLIENT_SECRET), false);
  });

  test("admin test reports unauthorized_client", async () => {
    resetLenog();
    // A fresh client: the earlier test left a cached token in the shared one.
    process.env.SSO_CLIENT_SECRET = `${CLIENT_SECRET}-rotated`;
    lenogState.tokenError = { status: 400, error: "unauthorized_client" };
    currentUser = { role: "super_admin", status: "approved" };
    const res = await fetch(`${base}/admin/lenog-integration/test`, { method: "POST" });
    const body = await res.json() as { ok: boolean; stage: string; error: string };
    assert.deepEqual([body.ok, body.stage, body.error], [false, "token", "unauthorized_client"]);
    process.env.SSO_CLIENT_SECRET = CLIENT_SECRET;
  });
});
