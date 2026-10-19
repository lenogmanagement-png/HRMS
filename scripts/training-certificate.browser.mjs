/**
 * Developer View QA with synthetic responses computed by the real summarizer.
 * Run with the frontend on :24452 and Chromium's debug port on :9222.
 * All /api requests are intercepted; no database or source API is accessed.
 */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { summarizeTraining } from "../artifacts/api-server/src/lib/trainingDirectory.ts";

const year = new Date().getFullYear();
const record = {
  id: 2,
  courseId: null,
  sessionId: 10,
  sessionStatus: "completed",
  sessionDate: `${year}-01-01`,
  status: "completed",
  completedDate: `${year}-01-01`,
  hours: "2.50",
  certificateRequired: true,
  certificateReceived: true,
  trainingName: "Synthetic safety training",
  fileName: "received.pdf",
};
const histories = [
  [
    record,
    {
      ...record,
      id: 1,
      certificateReceived: false,
      fileName: "historical.pdf",
    },
  ],
  [record, { ...record, id: 1, sessionId: 11, certificateReceived: false }],
  [
    { ...record, certificateReceived: false },
    { ...record, id: 1 },
  ],
  [{ ...record, sessionStatus: "planned", certificateReceived: false }],
  [{ ...record, certificateRequired: false, certificateReceived: false }],
];
const names = [
  "Duplicate received",
  "Separate certificate missing",
  "Current certificate missing",
  "Session transition",
  "Certificate not required",
];
const snapshot = structuredClone(histories);
function directory() {
  return {
    year,
    canEdit: false,
    employees: histories.map((history, i) => ({
      id: i + 1,
      empCode: `TEST-${i + 1}`,
      fullName: names[i],
      departmentName: "Synthetic QA",
      position: "Test fixture",
      requiredHours: 10,
      history,
      ...summarizeTraining(history, year, 10),
    })),
  };
}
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
        body = directory();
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
try {
  await cmd("Runtime.enable");
  await cmd("Page.enable");
  await cmd("Fetch.enable", { patterns: [{ urlPattern: "*/api/*" }] });
  await cmd("Emulation.setDeviceMetricsOverride", {
    width: 1600,
    height: 1000,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await cmd("Page.navigate", { url: "http://127.0.0.1:24452/hrms/training" });
  await openDirectory();
  assert.deepEqual(await statuses(), [
    "Yes",
    "No",
    "No",
    "Not Applicable",
    "Not Applicable",
  ]);
  assert.deepEqual(
    await ev(
      `[...document.querySelectorAll('tbody tr')].map(r=>r.querySelector('td:nth-child(6)').textContent)`,
    ),
    ["2.5", "5", "2.5", "0", "2.5"],
  );
  await ev(`document.querySelector('tbody tr td:nth-child(2) button').click()`);
  await wait(`document.querySelector('[role="dialog"] tbody tr')`);
  assert.equal(
    await ev(`document.querySelectorAll('[role="dialog"] tbody tr').length`),
    2,
  );
  assert.deepEqual(
    await ev(
      `[...document.querySelectorAll('[role="dialog"] tbody tr')].map(r=>r.querySelector('td:nth-child(6)').textContent)`,
    ),
    ["Yes", "No"],
  );
  for (const name of ["received.pdf", "historical.pdf"]) {
    assert.ok(
      await ev(
        `document.querySelector('[role="dialog"]').textContent.includes(${JSON.stringify(name)})`,
      ),
    );
  }
  assert.equal(
    await ev(`document.querySelectorAll('[role="dialog"] a').length`),
    4,
  );
  await ev(
    `[...document.querySelectorAll('[role="dialog"] button')].find(b=>b.textContent==='Close').click()`,
  );
  await wait(`!document.querySelector('[role="dialog"]')`);
  await ev(
    `(()=>{const s=document.querySelector('[aria-label="Certificate status"]');s.value='No';s.dispatchEvent(new Event('change',{bubbles:true}))})()`,
  );
  await wait(`document.querySelectorAll('tbody tr').length===2`);
  assert.deepEqual(await statuses(), ["No", "No"]);
  await reload();
  await openDirectory();
  assert.deepEqual(await statuses(), [
    "Yes",
    "No",
    "No",
    "Not Applicable",
    "Not Applicable",
  ]);
  assert.deepEqual(histories, snapshot);
  await fs.mkdir("tmp", { recursive: true });
  await fs.writeFile(
    "tmp/training-certificate-developer-view.png",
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
  // Change only the synthetic response fixture to test completion transitions.
  histories[3][0].sessionStatus = "completed";
  await reload();
  await openDirectory();
  assert.equal((await statuses())[3], "No");
  histories[3][0].certificateReceived = true;
  await reload();
  await openDirectory();
  assert.equal((await statuses())[3], "Yes");
  assert.deepEqual(errors, []);
  console.log(
    `PASS: Developer View shows correct duplicate, missing, current, and non-required certificate statuses; session completion transitions; unchanged hours; original history and attachment links; No filter and refresh. ${requests.length} API reads intercepted with synthetic data, zero API writes or runtime errors.`,
  );
} finally {
  await cmd("Page.close");
  ws.close();
}
