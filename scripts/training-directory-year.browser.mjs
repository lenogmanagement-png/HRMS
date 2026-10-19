/**
 * Developer View QA with synthetic responses from training-directory-year.integration.mjs.
 * Run with the frontend on :24452 and Chromium's debug port on :9222.
 * All /api requests are intercepted; no database or source API is accessed.
 */
import assert from "node:assert/strict";
import fs from "node:fs/promises";

const fixtures = JSON.parse(
  await fs.readFile(
    process.env.TRAINING_YEAR_QA_FIXTURES || "/tmp/lenog-step2a-fixtures.json",
    "utf8",
  ),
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
    `document.querySelectorAll('tbody tr').length === 5 && document.querySelector('[aria-label="Certificate status"]')`,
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
    ["40", "0", "0% · 40 h remaining", "Not Applicable"],
    ["40", "0", "0% · 40 h remaining", "Not Applicable"],
    ["48", "0", "0% · 48 h remaining", "Not Applicable"],
    ["40", "2.5", "6.25% · 37.5 h remaining", "Yes"],
    ["48", "1.25", "2.6% · 46.75 h remaining", "Not Applicable"],
  ]);
  assert.ok(
    await ev(
      `document.querySelector('tbody tr').textContent.includes('HR review: 1 attendance date issue')`,
    ),
  );
  assert.ok(
    await ev(
      `document.querySelector('tbody tr:nth-child(3)').textContent.includes('HR review: 2 attendance date issue')`,
    ),
  );
  await ev(`document.querySelector('tbody tr td:nth-child(2) button').click()`);
  await wait(`document.querySelector('[role="dialog"] tbody tr')`);
  assert.equal(
    await ev(`document.querySelectorAll('[role="dialog"] tbody tr').length`),
    2,
  );
  for (const text of [
    "2026-01-01",
    "2025-12-31",
    "Official session: 2025-12-31",
    "Annual totals use the official session date",
    "received.pdf",
    "historical.pdf",
  ])
    assert.ok(
      await ev(
        `document.querySelector('[role="dialog"]').textContent.includes(${JSON.stringify(text)})`,
      ),
    );
  assert.equal(
    await ev(`document.querySelectorAll('[role="dialog"] a').length`),
    4,
  );
  await closeHistory();
  await ev(
    `document.querySelector('tbody tr:nth-child(3) td:nth-child(2) button').click()`,
  );
  await wait(`document.querySelector('[role="dialog"] tbody tr')`);
  assert.equal(
    await ev(
      `[...document.querySelectorAll('[role="dialog"] tbody tr')].filter(r=>r.textContent.includes('Excluded from annual totals until verified')).length`,
    ),
    2,
  );
  await closeHistory();
  await fs.mkdir("tmp", { recursive: true });
  await fs.writeFile(
    "tmp/training-year-developer-2026.png",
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
  await year(2025);
  assert.deepEqual(await metrics(), [
    ["24", "2.5", "10.42% · 21.5 h remaining", "Yes"],
    ["24", "7", "29.17% · 17 h remaining", "Not Applicable"],
    ["32", "0", "0% · 32 h remaining", "Not Applicable"],
    ["24", "2.5", "10.42% · 21.5 h remaining", "Yes"],
    ["32", "0", "0% · 32 h remaining", "Not Applicable"],
  ]);
  await fs.writeFile(
    "tmp/training-year-developer-2025.png",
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
  await year(2026);
  assert.equal((await metrics())[0][1], "0");
  await reload();
  await openDirectory();
  assert.equal((await metrics())[0][1], "0");
  assert.equal((await metrics())[3][1], "2.5");
  assert.deepEqual(errors, []);
  console.log(
    `PASS: Developer View official reporting dates; corrected 2025/2026 totals, targets, remaining hours and percentages; separate employees and repeat sessions; missing/invalid date exclusions; visible HR flags and original dates/attachments; certificate Yes/No behavior; year switching and refresh. ${requests.length} API reads intercepted, zero API writes or runtime errors.`,
  );
} finally {
  await cmd("Page.close");
  ws.close();
}
