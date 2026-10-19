/**
 * Developer View QA with synthetic responses from training-attendance.integration.mjs.
 * Run with the frontend on :24452 and Chromium's debug port on :9222.
 * All /api requests are intercepted; no database or source API is accessed.
 */
import assert from "node:assert/strict";
import fs from "node:fs/promises";

const fixture = JSON.parse(
  await fs.readFile("/tmp/lenog-attendance-qa-fixtures.json", "utf8"),
);
const fixtures = { 2026: { ...fixture, canEdit: false } };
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
    `document.querySelectorAll('tbody tr').length === 2 && document.querySelector('[aria-label="Certificate status"]')`,
  );
}
async function statuses() {
  return ev(
    `[...document.querySelectorAll('tbody tr')].map(r => r.querySelector('td:nth-child(8)').textContent)`,
  );
}
async function metrics() {
  return ev(
    `[...document.querySelectorAll('tbody tr')].map(r=>[5,6,7,8].map(n=>(n===7 ? (r.querySelector('[aria-label=\"KPI completion\"]') ?? r.querySelector('td:nth-child(7)')) : r.querySelector('td:nth-child('+n+')')).textContent))`,
  );
}
async function closeHistory() {
  await ev(
    `[...document.querySelectorAll('[role="dialog"] button')].find(b=>b.textContent==='Close').click()`,
  );
  await wait(`!document.querySelector('[role="dialog"]')`);
}
async function year(value) {
  await ev(
    `(()=>{const i=document.querySelector('#training-reporting-year');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,'${value}');i.dispatchEvent(new Event('input',{bubbles:true}))})()`,
  );
  await wait(
    `document.querySelector('tbody tr td:nth-child(5)')?.textContent==='${value === 2025 ? 24 : 40}'`,
  );
}
try {
  await cmd("Runtime.enable");
  await cmd("Page.enable");
  await cmd("Fetch.enable", { patterns: [{ urlPattern: "*/api/*" }] });
  await cmd("Emulation.setDeviceMetricsOverride", {
    width: 1600,
    height: 1100,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await cmd("Page.navigate", { url: "http://127.0.0.1:24452/hrms/training" });
  await openDirectory();
  assert.deepEqual(await metrics(), [
    ["40", "13.5", "33.75% · 26.5 h remaining", "Yes"],
    ["40", "9", "22.5% · 31 h remaining", "Yes"],
  ]);
  assert.ok(
    await ev(
      `document.querySelector('tbody tr').textContent.includes('HR review: 4 potential duplicate records')`,
    ),
  );
  assert.ok(
    await ev(
      `document.querySelector('tbody tr:nth-child(2)').textContent.includes('HR review: 3 potential duplicate records')`,
    ),
  );
  await ev(`document.querySelector('tbody tr td:nth-child(2) button').click()`);
  await wait(`document.querySelector('[role="dialog"] tbody tr')`);
  assert.equal(
    await ev(`document.querySelectorAll('[role="dialog"] tbody tr').length`),
    fixture.employees[0].history.length,
  );
  assert.equal(
    await ev(
      `[...document.querySelectorAll('[role="dialog"] tbody tr')].filter(r=>r.textContent.includes('HR review: potential duplicate')).length`,
    ),
    4,
  );
  assert.equal(
    await ev(
      `[...document.querySelectorAll('[role="dialog"] tbody tr')].filter(r=>r.textContent.includes('2026-01-10')).length`,
    ),
    4,
  );
  assert.ok(
    await ev(
      `document.querySelector('[role="dialog"]').textContent.includes('historical.pdf')`,
    ),
  );
  assert.equal(
    await ev(`document.querySelectorAll('[role="dialog"] a').length`),
    2,
  );
  await new Promise((resolve) => setTimeout(resolve, 400));
  await fs.writeFile(
    "tmp/training-attendance-developer-history.png",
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
  await closeHistory();
  await new Promise((resolve) => setTimeout(resolve, 400));
  await fs.writeFile(
    "tmp/training-attendance-developer-directory.png",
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
  await reload();
  await openDirectory();
  assert.equal((await metrics())[0][1], "13.5");
  assert.deepEqual(await statuses(), ["Yes", "Yes"]);
  assert.deepEqual(errors, []);
  console.log(
    `PASS: Developer View displays real isolated route results: 13.5/9 hours, certificate Yes, separate same-day session history, HR duplicate review flags, preserved historical attachment links, and stable refresh. ${requests.length} API reads intercepted; zero source API writes or runtime errors.`,
  );
} finally {
  await cmd("Page.close");
  ws.close();
}
