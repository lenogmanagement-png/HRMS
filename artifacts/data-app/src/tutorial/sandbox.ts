/**
 * The tutorial's fake server.
 *
 * While a lesson runs, every request the app makes to `/api/...` is answered
 * here, in the browser, from dummy data held in memory. Nothing reaches the
 * real API except the handful of read-only identity calls in PASSTHROUGH and
 * the learner's own tutorial progress. Writes change the in-memory copy only,
 * so the real screens behave as if the save worked, and the whole copy is
 * thrown away when the lesson ends.
 *
 * Three layers keep real records safe, and each one alone is enough:
 *   1. `fetch`, `XMLHttpRequest` and `sendBeacon` are replaced, so requests
 *      are answered locally instead of being sent.
 *   2. The `hrms_tutorial` cookie is set for the whole lesson. Cookies ride on
 *      every request the browser makes, however a screen makes it.
 *   3. The server refuses any write that carries that cookie
 *      (api-server `middlewares/tutorial.ts`).
 *
 * HRMS holds real staff records, so the dummy data (`fixtures/`) is invented
 * throughout: every person is named "DEMO ...", every id is 900000 or above.
 */
import type { SandboxRequest } from "./types";
import { Routes, type SandboxContext, type SandboxResponse } from "./sandbox-kit";
import { registerFixtures, type FixtureData } from "./fixtures";
import { toast } from "@/hooks/use-toast";

export const TUTORIAL_COOKIE = "hrms_tutorial";

/** Read-only calls that still go to the real server, so the signed-in identity stays real. */
const PASSTHROUGH: { method: string; path: RegExp }[] = [
  { method: "GET", path: /^\/api\/auth\/me$/ },
  { method: "GET", path: /^\/api\/auth\/sso\/config$/ },
  { method: "GET", path: /^\/api\/auth\/dev\/config$/ },
  { method: "POST", path: /^\/api\/auth\/logout$/ },
  { method: "GET", path: /^\/api\/tutorial\// },
  { method: "POST", path: /^\/api\/tutorial\// },
];

type Json = Record<string, unknown>;

export type { SandboxResponse };

export interface SandboxHooks {
  /** Return a refusal to make the fake server answer with that error instead. */
  before?: (req: SandboxRequest) => SandboxResponse | null;
  after?: (req: SandboxRequest, res: SandboxResponse) => void;
}

/** What the sandbox saw. Read by the automated lesson test through `window`. */
export interface SandboxLog {
  handled: string[];
  unknown: string[];
  blocked: string[];
}

class FakeServer {
  routes = new Routes();
  ctx: SandboxContext;

  constructor(user: Json, data: FixtureData, lessonId: string) {
    const userName = [user.firstName, user.lastName].filter(Boolean).join(" ") || String(user.email ?? "You");
    this.ctx = { user, userName, lessonId };
    registerFixtures(this.routes, this.ctx, data);
  }

  handle(req: SandboxRequest): SandboxResponse | null {
    return this.routes.handle(req);
  }
}

// ─── Installing over the browser's own network calls ────────────────────────

let server: FakeServer | null = null;
let hooks: SandboxHooks = {};
let originalFetch: typeof window.fetch | null = null;
let originalXhrOpen: typeof XMLHttpRequest.prototype.open | null = null;
let originalXhrSend: typeof XMLHttpRequest.prototype.send | null = null;
let originalBeacon: typeof navigator.sendBeacon | null = null;
export const sandboxLog: SandboxLog = { handled: [], unknown: [], blocked: [] };

export function isSandboxInstalled(): boolean {
  return server !== null;
}

function isApi(url: URL): boolean {
  return url.origin === window.location.origin && url.pathname.startsWith("/api/");
}

function parseBody(raw: unknown): Json | null {
  if (raw == null) return null;
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? (parsed as Json) : { value: parsed };
    } catch {
      return { raw };
    }
  }
  // File uploads: keep the plain fields and the file names, never the file
  // contents (the dummy server does not keep files).
  if (typeof FormData !== "undefined" && raw instanceof FormData) {
    const out: Json = { formData: true };
    raw.forEach((value, key) => {
      out[key] = typeof value === "string" ? value : { fileName: (value as File).name, size: (value as File).size };
    });
    return out;
  }
  return { nonJsonBody: true };
}

function toResponse(res: SandboxResponse): Response {
  if (res.status === 204) return new Response(null, { status: 204 });
  if (res.contentType) {
    return new Response(res.body as BodyInit, {
      status: res.status,
      headers: { "Content-Type": res.contentType, ...(res.headers ?? {}) },
    });
  }
  return new Response(JSON.stringify(res.body), {
    status: res.status,
    headers: { "Content-Type": "application/json" },
  });
}

async function answer(method: string, url: URL, rawBody: unknown): Promise<Response> {
  const req: SandboxRequest = {
    method,
    path: url.pathname.replace(/\/+$/, ""),
    query: url.searchParams,
    body: parseBody(rawBody),
  };
  const label = `${method} ${req.path}`;
  // A short pause so loading states show, as they do against the real API.
  await new Promise((r) => setTimeout(r, 120));
  const refusal = hooks.before?.(req) ?? null;
  if (refusal) {
    sandboxLog.blocked.push(label);
    return toResponse(refusal);
  }
  const handled = server?.handle(req) ?? null;
  const res: SandboxResponse =
    handled ??
    (method === "GET"
      ? { status: 404, body: { error: "This screen does not have tutorial data yet." } }
      : {
          status: 403,
          body: { error: "Tutorial mode: this action is not part of the lesson, so nothing happened." },
        });
  (handled ? sandboxLog.handled : sandboxLog.unknown).push(label);
  hooks.after?.(req, res);
  return toResponse(res);
}

export function installSandbox(user: Json, data: FixtureData, nextHooks: SandboxHooks, lessonId = ""): void {
  server = new FakeServer(user, data, lessonId);
  hooks = nextHooks;
  sandboxLog.handled = [];
  sandboxLog.unknown = [];
  sandboxLog.blocked = [];
  (window as unknown as { __hrmsTutorialSandbox?: SandboxLog }).__hrmsTutorialSandbox = sandboxLog;
  if (originalFetch) return;

  // Links to files and PDFs (`<a href="/api/...">`) are opened by the browser
  // itself, not through fetch, so they would reach the real server. During a
  // lesson they open nothing; the fake server has no files to give.
  document.addEventListener("click", stopApiLinks, true);
  originalFetch = window.fetch;
  const passthroughFetch = originalFetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = input instanceof Request ? input : null;
    const url = new URL(request ? request.url : String(input), window.location.href);
    if (!server || !isApi(url)) return passthroughFetch(input, init);
    const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
    const path = url.pathname.replace(/\/+$/, "");
    if (PASSTHROUGH.some((p) => p.method === method && p.path.test(path))) {
      return passthroughFetch(input, init);
    }
    const body = init?.body ?? (request && method !== "GET" ? await request.clone().text() : null);
    return answer(method, url, body);
  };

  // Nothing in HRMS uses XHR or beacons for /api today. If a screen ever
  // does, the request fails here instead of reaching the real server.
  originalXhrOpen = XMLHttpRequest.prototype.open;
  originalXhrSend = XMLHttpRequest.prototype.send;
  const open = originalXhrOpen;
  const send = originalXhrSend;
  XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
    (this as unknown as { __tutorialUrl?: URL }).__tutorialUrl = new URL(String(url), window.location.href);
    return (open as (...a: unknown[]) => void).call(this, method, url, ...rest);
  } as typeof XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.send = function (this: XMLHttpRequest, body?: Document | XMLHttpRequestBodyInit | null) {
    const url = (this as unknown as { __tutorialUrl?: URL }).__tutorialUrl;
    if (server && url && isApi(url)) {
      sandboxLog.blocked.push(`XHR ${url.pathname}`);
      setTimeout(() => this.dispatchEvent(new ProgressEvent("error")), 0);
      return;
    }
    return send.call(this, body);
  };
  if (navigator.sendBeacon) {
    originalBeacon = navigator.sendBeacon.bind(navigator);
    const beacon = originalBeacon;
    navigator.sendBeacon = (url: string | URL, data?: BodyInit | null) => {
      if (server && isApi(new URL(String(url), window.location.href))) {
        sandboxLog.blocked.push(`beacon ${String(url)}`);
        return false;
      }
      return beacon(url, data);
    };
  }
}

/** Stops a click on a link to `/api/...` while a lesson runs, and says why. */
function stopApiLinks(e: MouseEvent): void {
  if (!server) return;
  const link = e.target instanceof Element ? e.target.closest("a[href]") : null;
  if (!link) return;
  const url = new URL(link.getAttribute("href")!, window.location.href);
  if (!isApi(url)) return;
  e.preventDefault();
  e.stopPropagation();
  sandboxLog.blocked.push(`link ${url.pathname}`);
  toast({
    title: "Tutorial mode",
    description: "Files and PDFs do not open during a lesson. At work, this opens the real document.",
  });
}

export function uninstallSandbox(): void {
  document.removeEventListener("click", stopApiLinks, true);
  server = null;
  hooks = {};
  if (originalFetch) window.fetch = originalFetch;
  if (originalXhrOpen) XMLHttpRequest.prototype.open = originalXhrOpen;
  if (originalXhrSend) XMLHttpRequest.prototype.send = originalXhrSend;
  if (originalBeacon) navigator.sendBeacon = originalBeacon;
  originalFetch = null;
  originalXhrOpen = null;
  originalXhrSend = null;
  originalBeacon = null;
}

// ─── The cookie the server checks ───────────────────────────────────────────

export function setTutorialCookie(): void {
  document.cookie = `${TUTORIAL_COOKIE}=1; path=/; SameSite=Lax`;
}

export function clearTutorialCookie(): void {
  document.cookie = `${TUTORIAL_COOKIE}=; path=/; SameSite=Lax; max-age=0`;
}
