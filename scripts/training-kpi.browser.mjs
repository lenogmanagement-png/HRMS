/**
 * Developer View QA with synthetic responses from training-kpi.integration.mjs.
 * Run with the frontend on :24452 and Chromium's debug port on :9222.
 * All /api requests are intercepted; no database or source API is accessed.
 */
import assert from "node:assert/strict";
import fs from "node:fs/promises";

const fixtures = JSON.parse(
  await fs.readFile("/tmp/lenog-kpi-qa-fixtures.json", "utf8"),
);
const target = await (
  await fetch("http://127.0.0.1:9222/json/new?about:blank", { method: "PUT" })
).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve) =>
  ws.addEventListener("open", resolve, { once: true }),
);
let id = 0;
const pending = new Map(),
  errors = [],
  requests = [];
function cmd(method, params = {}) {
  return new Promise((resolve, reject) => {
    const key = ++id;
    pending.set(key, { resolve, reject });
    ws.send(JSON.stringify({ id: key, method, params }));
  });
}
ws.addEventListener("message", async (event) => {
  const message = JSON.parse(event.data);
  if (message.id) {
    const p = pending.get(message.id);
    pending.delete(message.id);
    message.error ? p.reject(message.error) : p.resolve(message.result);
  }
  if (message.method === "Runtime.exceptionThrown")
    errors.push(message.params.exceptionDetails.text);
  if (message.method !== "Fetch.requestPaused") return;
  const request = message.params;
  try {
    const url = new URL(request.request.url);
    requests.push(url.pathname);
    assert.equal(
      request.request.method,
      "GET",
      "Browser QA must make no API writes",
    );
    let body;
    switch (url.pathname) {
      case "/api/auth/me":
        body = {
          user: {
            id: 1,
            firstName: "Synthetic",
            lastName: "QA",
            email: "qa@example.test",
            role: "user",
            status: "approved",
            moduleAccess: ["hrms"],
            moduleViewOnly: ["hrms"],
          },
        };
        break;
      case "/api/auth/sso/config":
        body = { enabled: false, portalUrl: null };
        break;
      case "/api/hrms/training/directory":
        body = fixtures[Number(url.searchParams.get("year"))];
        break;
      case "/api/hrms/training/matrix":
        body = { courses: [], rows: [] };
        break;
      case "/api/hrms/training/summary":
        body = { byDepartment: [], byCategory: [] };
        break;
      case "/api/hrms/courses":
      case "/api/hrms/training/sessions":
      case "/api/hrms/training/expiring":
      case "/api/hrms/employees":
      case "/api/hrms/departments":
        body = [];
        break;
      default:
        throw Error(`Unexpected API request: ${url.pathname}`);
    }
    await cmd("Fetch.fulfillRequest", {
      requestId: request.requestId,
      responseCode: 200,
      responseHeaders: [{ name: "content-type", value: "application/json" }],
      body: Buffer.from(JSON.stringify(body)).toString("base64"),
    });
  } catch (error) {
    errors.push(String(error));
    await cmd("Fetch.failRequest", {
      requestId: request.requestId,
      errorReason: "Failed",
    });
  }
});
async function ev(expression) {
  const result = await cmd("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (result.exceptionDetails)
    throw Error(JSON.stringify(result.exceptionDetails));
  return result.result.value;
}
async function wait(expression) {
  for (let i = 0; i < 150; i++) {
    if (await ev(`!!(${expression})`)) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw Error(
    `Timeout: ${expression}; ${JSON.stringify(errors)}; ${await ev("document.body.innerText")}`,
  );
}
async function reload() {
  const loaded = new Promise((resolve) => {
    const listener = (event) => {
      if (JSON.parse(event.data).method === "Page.loadEventFired") {
        ws.removeEventListener("message", listener);
        resolve();
      }
    };
    ws.addEventListener("message", listener);
  });
  await cmd("Page.reload", { ignoreCache: true });
  await loaded;
}
async function openDirectory() {
  await wait(
    `[...document.querySelectorAll('[role="tab"]')].some(b=>b.textContent==='Employee Training Directory')`,
  );
  const pos = await ev(
    `(()=>{const b=[...document.querySelectorAll('[role="tab"]')].find(b=>b.textContent==='Employee Training Directory');const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`,
  );
  await cmd("Input.dispatchMouseEvent", {
    type: "mousePressed",
    ...pos,
    button: "left",
    clickCount: 1,
  });
  await cmd("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    ...pos,
    button: "left",
    clickCount: 1,
  });
  await wait(
    `document.querySelectorAll('tbody tr').length === 10 && document.querySelector('[aria-label="Certificate status"]')`,
  );
}
async function rows() {
  return ev(`[...document.querySelectorAll('tbody tr')].map(r=>({
   name:r.querySelector('td:nth-child(2) button')?.textContent,
   required:r.querySelector('td:nth-child(5)').textContent,
   completed:r.querySelector('td:nth-child(6)').textContent,
   metric:r.querySelector('[aria-label="KPI completion"]')?.textContent ?? r.querySelector('td:nth-child(7)').textContent,
   progress:r.querySelector('progress')?.value ?? null,
   status:r.querySelector('[aria-label="KPI achievement status"]')?.textContent ?? null
 }))`);
}
async function filter(value, count) {
  await ev(
    `(()=>{const s=document.querySelector('[aria-label="KPI status"]');s.value=${JSON.stringify(value)};s.dispatchEvent(new Event('change',{bubbles:true}))})()`,
  );
  await wait(`document.querySelectorAll('tbody tr').length===${count}`);
}
const expected = [
  ["40", "0", "0% · 40 h remaining", 0, "KPI Not Achieved"],
  ["40", "13.5", "33.75% · 26.5 h remaining", 33.75, "KPI Not Achieved"],
  ["40", "39.99", "99.98% · 0.01 h remaining", 99.98, "KPI Not Achieved"],
  ["40", "40", "100% · 0 h remaining", 100, "KPI Achieved"],
  ["40", "45.25", "100% · 0 h remaining", 100, "KPI Achieved"],
  ["Not set", "1.25", "Target not set", null, null],
  ["0", "0", "100% · 0 h remaining", 100, "KPI Achieved"],
  ["0", "2.5", "100% · 0 h remaining", 100, "KPI Achieved"],
  ["1", "1", "100% · 0 h remaining", 100, "KPI Achieved"],
  ["10000", "9999.99", "99.99% · 0.01 h remaining", 99.99, "KPI Not Achieved"],
];
function verify(actual) {
  assert.deepEqual(
    actual.map((r) => [
      r.required,
      r.completed,
      r.metric,
      r.progress,
      r.status,
    ]),
    expected,
  );
  for (const row of actual)
    if (row.status === "KPI Not Achieved")
      assert.ok(row.progress < 100 && !row.metric.startsWith("100%"));
}
try {
  await cmd("Runtime.enable");
  await cmd("Page.enable");
  await cmd("Fetch.enable", { patterns: [{ urlPattern: "*/api/*" }] });
  await cmd("Emulation.setDeviceMetricsOverride", {
    width: 1600,
    height: 1200,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await cmd("Page.navigate", { url: "http://127.0.0.1:24452/hrms/training" });
  await openDirectory();
  verify(await rows());
  await filter("Complete", 5);
  assert.ok((await rows()).every((r) => r.status === "KPI Achieved"));
  await filter("Incomplete", 4);
  assert.ok(
    (await rows()).every(
      (r) => r.status === "KPI Not Achieved" && r.progress < 100,
    ),
  );
  await filter("Not set", 1);
  assert.equal((await rows())[0].metric, "Target not set");
  await filter("", 10);
  await new Promise((r) => setTimeout(r, 400));
  await fs.writeFile(
    "tmp/training-kpi-developer-desktop.png",
    Buffer.from(
      (
        await cmd("Page.captureScreenshot", {
          format: "png",
          captureBeyondViewport: true,
        })
      ).data,
      "base64",
    ),
  );
  await ev(
    `(()=>{const i=document.querySelector('#training-reporting-year');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,'2025');i.dispatchEvent(new Event('input',{bubbles:true}))})()`,
  );
  await wait(
    `[...document.querySelectorAll('tbody tr')].every(r=>r.querySelector('td:nth-child(5)').textContent==='Not set')`,
  );
  assert.ok(
    (await rows()).every(
      (r) => r.completed === "0" && r.progress === null && r.status === null,
    ),
  );
  await ev(
    `(()=>{const i=document.querySelector('#training-reporting-year');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,'2026');i.dispatchEvent(new Event('input',{bubbles:true}))})()`,
  );
  await wait(
    `document.querySelector('tbody tr td:nth-child(5)').textContent==='40'`,
  );
  verify(await rows());
  await reload();
  await openDirectory();
  verify(await rows());
  await cmd("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  });
  verify(await rows());
  await new Promise((r) => setTimeout(r, 400));
  await fs.writeFile(
    "tmp/training-kpi-developer-mobile.png",
    Buffer.from(
      (
        await cmd("Page.captureScreenshot", {
          format: "png",
          captureBeyondViewport: true,
        })
      ).data,
      "base64",
    ),
  );
  assert.deepEqual(errors, []);
  console.log(
    `PASS: Developer View: all 10 KPI cases, 99.98% with 0.01 h remaining and Not Achieved, reserved 100%/full bars for achieved targets, missing/zero targets, decimal/above-target hours, status filters, year switching, refresh, desktop/mobile; ${requests.length} intercepted reads, no writes/runtime errors.`,
  );
} finally {
  await cmd("Page.close");
  ws.close();
}
