/** Annual dashboard Developer View interactions against actual HTTP routes in a dedicated synthetic PostgreSQL schema.
 * Launched by TRAINING_ANALYTICS_QA=1 TRAINING_ANALYTICS_BROWSER=1 node scripts/training-attendance.integration.mjs.
 * Every /api request is intercepted; none reach the application database.
 */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
const base = process.env.TRAINING_FINAL_QA_API;
assert.match(base ?? "", /^http:\/\/127\.0\.0\.1:\d+$/);
const target = await (
  await fetch("http://127.0.0.1:9222/json/new?about:blank", { method: "PUT" })
).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let id = 0,
  viewer = false,
  navigations = 0;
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
const jsonHeaders = [{ name: "content-type", value: "application/json" }];
ws.addEventListener("message", async (event) => {
  const message = JSON.parse(event.data);
  if (message.id) {
    const p = pending.get(message.id);
    pending.delete(message.id);
    message.error ? p.reject(message.error) : p.resolve(message.result);
  }
  if (message.method === "Runtime.exceptionThrown")
    errors.push(message.params.exceptionDetails.text);
  if (
    message.method === "Page.frameNavigated" &&
    !message.params.frame.parentId
  )
    navigations++;
  if (message.method !== "Fetch.requestPaused") return;
  const paused = message.params,
    request = paused.request,
    url = new URL(request.url);
  requests.push({ path: url.pathname + url.search, method: request.method });
  try {
    let body,
      headers = jsonHeaders,
      status = 200;
    if (url.pathname === "/api/auth/me")
      body = Buffer.from(
        JSON.stringify({
          user: {
            id: 1,
            firstName: "Synthetic",
            lastName: "QA",
            email: "qa@example.test",
            role: viewer ? "user" : "hr_super_admin",
            status: "approved",
            moduleAccess: ["hrms"],
            moduleViewOnly: viewer ? ["hrms"] : [],
          },
        }),
      );
    else if (url.pathname === "/api/auth/sso/config")
      body = Buffer.from(JSON.stringify({ enabled: false, portalUrl: null }));
    else if (url.pathname === "/api/hrms/dashboard")
      body = Buffer.from(
        JSON.stringify({
          filters: { active: false, unfiltered: [] },
          headline: {
            total: 0,
            fte: 0,
            ics: 0,
            intern: 0,
            exited: 0,
            avg_age: null,
            attrition_rate: null,
          },
          demographics: {
            byDepartment: [],
            byGender: [],
            byLocation: [],
            byEducation: [],
            byGrade: [],
            byAgeBand: [],
            gradeByDepartment: [],
          },
          headcount: {
            headcountByYear: [],
            hiresByYear: [],
            exitsByYear: [],
            onboardingByDeptYear: [],
          },
          hiring: { byStatus: [], byDepartment: [] },
          training: {
            byDepartment: [],
            byCategory: [],
            budget: [],
            targets: [],
            summary: {},
            plannedSessions: [],
            recentSessions: [],
          },
          satisfaction: { trend: [], byDepartment: [], latest: null },
        }),
      );
    else if (url.pathname === "/api/hrms/grades")
      body = Buffer.from(
        JSON.stringify([
          { id: 1, code: "QA-1" },
          { id: 2, code: "QA-2" },
        ]),
      );
    else if (url.pathname === "/api/hrms/survey/rounds")
      body = Buffer.from("[]");
    else if (url.pathname === "/api/hrms/employees")
      body = Buffer.from(
        JSON.stringify([
          {
            id: 1,
            empCode: "QA-01",
            fullName: "Isolated repeat attendance",
            departmentName: "Synthetic QA",
          },
          {
            id: 2,
            empCode: "QA-02",
            fullName: "Isolated separate employee",
            departmentName: "Synthetic QA",
          },
          {
            id: 3,
            empCode: "QA-03",
            fullName: "Alice Tan",
            departmentName: "Technical QA",
          },
          {
            id: 4,
            empCode: "QA-04",
            fullName: "Unassigned Learner",
            departmentName: null,
          },
        ]),
      );
    else if (url.pathname === "/api/hrms/departments")
      body = Buffer.from(
        JSON.stringify([
          { id: 10, name: "Synthetic QA" },
          { id: 20, name: "Technical QA" },
        ]),
      );
    else {
      assert.match(
        url.pathname,
        /^\/api\/hrms\/(?:training(?:\/|$)|courses(?:\/|$)|dashboard\/(?:targets|training(?:\/.*)?)$)/,
        "Only isolated training API access is allowed",
      );
      const postBody =
        request.postData ??
        (request.hasPostData
          ? (
              await cmd("Network.getRequestPostData", {
                requestId: paused.networkId,
              })
            ).postData
          : undefined);
      const contentType = Object.entries(request.headers).find(
        ([k]) => k.toLowerCase() === "content-type",
      )?.[1];
      const response = await fetch(
        base + url.pathname.replace(/^\/api/, "") + url.search,
        {
          method: request.method,
          headers: {
            ...(contentType ? { "content-type": contentType } : {}),
            "x-qa-role": viewer ? "viewer" : "hr-admin",
          },
          ...(["GET", "HEAD"].includes(request.method)
            ? {}
            : { body: postBody }),
        },
      );
      status = response.status;
      body = Buffer.from(await response.arrayBuffer());
      headers = [
        {
          name: "content-type",
          value: response.headers.get("content-type") ?? "application/json",
        },
        {
          name: "cache-control",
          value: response.headers.get("cache-control") ?? "no-store",
        },
      ];
      if (url.pathname === "/api/hrms/training/directory")
        assert.match(
          response.headers.get("cache-control") ?? "",
          /private, no-store/,
        );
      if (status >= 400 && !(viewer && status === 403) && status !== 409)
        throw Error(
          `Isolated API ${status}: ${url.pathname}: ${body.toString()}`,
        );
    }
    await cmd("Fetch.fulfillRequest", {
      requestId: paused.requestId,
      responseCode: status,
      responseHeaders: headers,
      body: body.toString("base64"),
    });
  } catch (error) {
    errors.push(String(error));
    await cmd("Fetch.failRequest", {
      requestId: paused.requestId,
      errorReason: "Failed",
    });
  }
});
async function ev(expression) {
  const r = await cmd("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (r.exceptionDetails) throw Error(JSON.stringify(r.exceptionDetails));
  return r.result.value;
}
async function wait(expression) {
  for (let i = 0; i < 120; i++) {
    if (await ev(`!!(${expression})`)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw Error(
    `Timeout: ${expression}; ${JSON.stringify(errors)}; ${await ev("document.body.innerText")}`,
  );
}
async function clickText(text, scope = "document") {
  await ev(
    `(()=>{const b=[...${scope}.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(text)});if(!b)throw Error('Missing button '+${JSON.stringify(text)});b.click()})()`,
  );
}
async function tab(name) {
  await wait(
    `[...document.querySelectorAll('[role="tab"]')].some(b=>b.textContent===${JSON.stringify(name)})`,
  );
  await ev(
    `[...document.querySelectorAll('[role="tab"]')].find(b=>b.textContent===${JSON.stringify(name)}).focus()`,
  );
  await cmd("Input.dispatchKeyEvent", {
    type: "keyDown",
    key: "Enter",
    code: "Enter",
    windowsVirtualKeyCode: 13,
    nativeVirtualKeyCode: 13,
  });
  await cmd("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "Enter",
    code: "Enter",
    windowsVirtualKeyCode: 13,
    nativeVirtualKeyCode: 13,
  });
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
async function directory() {
  await tab("Employee Training Directory");
  await wait(
    `document.querySelector('[aria-label="Training Name"]')&&document.querySelector('table tbody tr td')`,
  );
}
async function select(label, value) {
  await ev(
    `(()=>{const s=document.querySelector('[aria-label=${JSON.stringify(label)}]');s.value=${JSON.stringify(value)};s.dispatchEvent(new Event('change',{bubbles:true}))})()`,
  );
}
async function input(selector, value) {
  await ev(
    `(()=>{const i=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,${JSON.stringify(value)});i.dispatchEvent(new Event('input',{bubbles:true}))})()`,
  );
}
async function codes() {
  return ev(
    `[...(document.querySelector('table tbody')?.rows ?? [])].filter(r=>r.cells.length===11).map(r=>r.cells[0].textContent)`,
  );
}
async function expectCodes(expected) {
  await wait(
    `document.querySelector('table tbody') && JSON.stringify([...(document.querySelector('table tbody')?.rows ?? [])].filter(r=>r.cells.length===11).map(r=>r.cells[0].textContent))===${JSON.stringify(JSON.stringify(expected))}`,
  );
  assert.deepEqual(await codes(), expected);
}
const row = (code) =>
  `[...(document.querySelector('table tbody')?.rows ?? [])].find(r=>r.cells[0].textContent===${JSON.stringify(code)})`;
async function hours(code, value) {
  await wait(
    `${row(code)}?.cells[5].textContent===${JSON.stringify(String(value))}`,
  );
}
async function history(code) {
  await ev(`${row(code)}.cells[1].querySelector('button').click()`);
  await wait(`document.querySelector('[role="dialog"] tbody tr')`);
}
async function closeHistory() {
  await clickText("Close", `document.querySelector('[role="dialog"]')`);
  await wait(`!document.querySelector('[role="dialog"]')`);
}
async function field(label, value) {
  await ev(
    `(()=>{const l=[...document.querySelector('form').querySelectorAll('label')].find(l=>l.textContent.trim().startsWith(${JSON.stringify(label)}));const i=l.querySelector('input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,${JSON.stringify(value)});i.dispatchEvent(new Event('input',{bubbles:true}))})()`,
  );
}
async function getJson(path) {
  return (await fetch(base + path)).json();
}
const reads = (path) =>
  requests.filter((r) => r.method === "GET" && r.path.startsWith(path)).length;
const analytics = `document.querySelector('[aria-label="Annual training analytics"]')`;
const card = (name) =>
  `[...document.querySelectorAll('.report-surface')].find(c=>c.querySelector('h3')?.textContent===${JSON.stringify(name)})`;
async function trainingTab() {
  await wait(
    `[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Training')`,
  );
  await ev(
    `(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Training');b.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}));b.click()})()`,
  );
  await wait(analytics);
}
async function disclosure(title) {
  await ev(
    `[...${analytics}.querySelectorAll('details')].find(d=>d.querySelector('summary')?.textContent===${JSON.stringify(title)}).open=true`,
  );
}
async function reportYear(y) {
  await input('[aria-label="Training reporting year"]', String(y));
  await wait(
    `${analytics}&&${analytics}?.textContent.includes('recorded session costs in ${y}')`,
  );
}
try {
  await cmd("Runtime.enable");
  await cmd("Page.enable");
  await cmd("Network.enable");
  await cmd("Fetch.enable", { patterns: [{ urlPattern: "*/api/*" }] });
  await cmd("Emulation.setDeviceMetricsOverride", {
    width: 1700,
    height: 1200,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await cmd("Page.navigate", { url: "http://127.0.0.1:24452/hrms/dashboard" });
  await cmd("Page.bringToFront");
  await trainingTab();
  await wait(`${analytics}?.textContent.includes('No Training Employee')`);
  const expectedTitles = [
    "Budget Utilisation by Department",
    "Target vs Actual Training Hours by Department",
    "Employees Trained vs Not Trained by Department",
    "Annual Training Performance Trends",
  ];
  for (const name of expectedTitles) {
    assert.ok(await ev(`!!(${card(name)})`));
    await ev(
      `(${card(name)}).querySelector('button[title="Show data table"]').click()`,
    );
    await wait(`(${card(name)}).querySelector('table')`);
  }
  assert.ok(
    await ev(
      `(${card("Department Training Summary")}).textContent.includes('22.5')`,
    ),
  );
  assert.ok(
    await ev(`(${card("No Training Attended")}).textContent.includes('QA-03')`),
  );
  assert.ok(
    await ev(
      `!(${card("No Training Attended")}).textContent.includes('QA-01')`,
    ),
  );
  await disclosure("Annual department budget allocations");
  await input('[aria-label="Annual budget for department 10"]', "2000.75");
  await clickText("Save budget");
  await wait(`${analytics}?.textContent.includes('RM 2,000.75')`);
  await disclosure(
    "Company-wide recorded session costs and department allocations",
  );
  await select("Cost department for session 1", "10");
  await input('[aria-label="Department cost for session 1"]', "70.25");
  await ev(
    `document.querySelector('[aria-label="Department cost for session 1"]').closest('form').querySelector('button').click()`,
  );
  await wait(`${analytics}?.textContent.includes('RM 30.25')`);
  assert.ok(
    await ev(
      `(${card("Department Training Summary")}).textContent.includes('RM 1,930.50')`,
    ),
  );
  // An attempted over-allocation is rejected without changing spending or existing source costs.
  await input('[aria-label="Department cost for session 1"]', "100.51");
  await ev(
    `document.querySelector('[aria-label="Department cost for session 1"]').closest('form').querySelector('button').click()`,
  );
  await wait(
    `document.body.textContent.includes('cannot exceed the existing session cost')`,
  );
  assert.ok(await ev(`${analytics}?.textContent.includes('RM 30.25')`));
  await reportYear(2024);
  assert.ok(await ev(`${analytics}?.textContent.includes('Not Set')`));
  assert.ok(
    await ev(`(${card("No Training Attended")}).textContent.includes('QA-01')`),
  );
  await ev(
    `document.querySelector('[aria-label="Search employee training"]').closest('.space-y-3').querySelector('tbody tr td:nth-child(2) button').click()`,
  );
  await wait(`document.querySelector('[role="dialog"]')`);
  assert.ok(
    await ev(
      `document.querySelector('[role="dialog"]').textContent.includes('Reporting year 2024')`,
    ),
  );
  assert.ok(
    await ev(
      `document.querySelector('[role="dialog"]').textContent.includes('No training history recorded')`,
    ),
  );
  await closeHistory();
  await reportYear(2027);
  assert.ok(
    await ev(
      `(${card("Department Training Summary")}).textContent.includes('0')`,
    ),
  );
  await reportYear(2026);
  await wait(`${analytics}?.textContent.includes('22.5')`);
  // Existing dashboard filters drive the annual endpoint too.
  await ev(
    `(()=>{const b=[...document.querySelectorAll('label')].find(l=>l.textContent.includes('Department')).querySelector('button[role="combobox"]');b.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,pointerType:'mouse',ctrlKey:false}))})()`,
  );
  await wait(`document.querySelector('[role="option"]')`);
  await ev(
    `[...document.querySelectorAll('[role="option"]')].find(o=>o.textContent==='Technical QA').click()`,
  );
  await wait(
    `${analytics}?.textContent.includes('No eligible employees match')`,
  );
  assert.ok(
    requests.some(
      (r) =>
        r.path.includes("/dashboard/training?") &&
        r.path.includes("departmentId=20"),
    ),
  );
  await ev(
    `(()=>{const b=[...document.querySelectorAll('label')].find(l=>l.textContent.includes('Department')).querySelector('button[role="combobox"]');b.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,pointerType:'mouse',ctrlKey:false}))})()`,
  );
  await wait(`document.querySelector('[role="option"]')`);
  await ev(
    `[...document.querySelectorAll('[role="option"]')].find(o=>o.textContent==='All Departments').click()`,
  );
  await wait(`${analytics}?.textContent.includes('22.5')`);
  await fs.writeFile(
    "tmp/training-analytics-developer-desktop.png",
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
  await cmd("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 900,
    deviceScaleFactor: 1,
    mobile: true,
  });
  assert.ok(
    await ev(`document.documentElement.scrollWidth<=window.innerWidth`),
    "Dashboard should not overflow on mobile",
  );
  await fs.writeFile(
    "tmp/training-analytics-developer-mobile.png",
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
  viewer = true;
  await reload();
  await trainingTab();
  await disclosure("Annual department budget allocations");
  assert.equal(
    await ev(
      `${analytics}.querySelectorAll('[aria-label^="Annual budget for department"]').length`,
    ),
    0,
  );
  assert.equal(
    await ev(
      `${analytics}.querySelectorAll('[aria-label^="Department cost for session"]').length`,
    ),
    0,
  );
  // No source APIs are allowed; the only expected failure was the deliberate over-allocation check.
  assert.deepEqual(
    errors.filter((e) => !e.includes("409") || !e.includes("cannot exceed")),
    [],
  );
  console.log(
    `PASS: Developer View existing Dashboard Training tab: live isolated annual calculations; budgets/save refresh, cost splits/over-allocation, 2024/2026/future and empty scopes, shared directory, no-training list, all four Chart/Table toggles, department filter, mobile layout and view-only finance permissions. ${requests.length} intercepted requests; no Live database access.`,
  );
} finally {
  await cmd("Page.close");
  ws.close();
}
