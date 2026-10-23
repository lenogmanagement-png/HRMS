/** Developer View browser actions, confined to the synthetic local API from training-price.integration.mjs. */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
const base = process.env.TRAINING_PRICE_QA_API;
assert.match(base ?? "", /^http:\/\/127\.0\.0\.1:\d+$/);
const target = await (
  await fetch("http://127.0.0.1:9234/json/new?about:blank", { method: "PUT" })
).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let id = 0,
  viewer = false,
  writes = 0;
const pending = new Map(),
  errors = [];
function cmd(method, params = {}) {
  return new Promise((resolve, reject) => {
    const n = ++id;
    pending.set(n, { resolve, reject });
    ws.send(JSON.stringify({ id: n, method, params }));
  });
}
ws.addEventListener("message", async (e) => {
  const m = JSON.parse(e.data);
  if (m.id) {
    const p = pending.get(m.id);
    pending.delete(m.id);
    m.error ? p.reject(m.error) : p.resolve(m.result);
  }
  if (m.method === "Runtime.exceptionThrown")
    errors.push(m.params.exceptionDetails.text);
  if (m.method !== "Fetch.requestPaused") return;
  const p = m.params,
    u = new URL(p.request.url);
  try {
    let body,
      status = 200;
    if (u.pathname === "/api/auth/me")
      body = {
        user: {
          id: 0,
          firstName: "Developer",
          lastName: "View",
          email: "qa@example.test",
          role: "user",
          status: "approved",
          moduleAccess: ["hrms"],
          moduleViewOnly: viewer ? ["hrms"] : [],
        },
      };
    else if (u.pathname === "/api/auth/sso/config")
      body = { enabled: false, portalUrl: null };
    else if (u.pathname === "/api/hrms/training/matrix")
      body = { courses: [], rows: [] };
    else if (u.pathname === "/api/hrms/training/summary")
      body = { byDepartment: [], byCategory: [] };
    else if (u.pathname === "/api/hrms/departments")
      body = [
        { id: 10, name: "Operation" },
        { id: 20, name: "Finance" },
      ];
    else if (u.pathname === "/api/hrms/grades")
      body = [
        { id: 1, code: "QA-1" },
        { id: 2, code: "QA-2" },
      ];
    else if (
      [
        "/api/hrms/courses",
        "/api/hrms/training/sessions",
        "/api/hrms/training/expiring",
        "/api/hrms/employees",
      ].includes(u.pathname)
    )
      body = [];
    else {
      assert.ok(
        u.pathname.startsWith("/api/hrms/training/directory") ||
          u.pathname === "/api/hrms/dashboard/training",
        u.pathname,
      );
      if (p.request.method !== "GET") writes++;
      const r = await fetch(
        base + u.pathname.replace(/^\/api/, "") + u.search,
        {
          method: p.request.method,
          headers: {
            "content-type": "application/json",
            "x-qa-role": viewer ? "viewer" : "editor",
          },
          ...(p.request.method === "GET" ? {} : { body: p.request.postData }),
        },
      );
      status = r.status;
      body = await r.json();
      assert.ok(status < 400, JSON.stringify(body));
    }
    await cmd("Fetch.fulfillRequest", {
      requestId: p.requestId,
      responseCode: status,
      responseHeaders: [{ name: "content-type", value: "application/json" }],
      body: Buffer.from(JSON.stringify(body)).toString("base64"),
    });
  } catch (e) {
    errors.push(String(e));
    await cmd("Fetch.failRequest", {
      requestId: p.requestId,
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
  for (let i = 0; i < 150; i++) {
    if (await ev(`!!(${expression})`)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw Error(
    `Timeout: ${expression}; ${errors}; ${await ev("document.body.innerText")}`,
  );
}
async function labelInput(label, value) {
  await ev(
    `(()=>{const l=[...document.querySelectorAll('[role=dialog] label')].find(l=>l.textContent.trim()===${JSON.stringify(label)});const i=l.querySelector('input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,${JSON.stringify(value)});i.dispatchEvent(new Event('input',{bubbles:true}))})()`,
  );
}
async function price(value) {
  await ev(
    `(()=>{const i=document.querySelector('#training-record-price');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,${JSON.stringify(value)});i.dispatchEvent(new Event('input',{bubbles:true}))})()`,
  );
}
async function button(text) {
  await ev(
    `[...document.querySelectorAll('[role=dialog] button')].find(b=>b.textContent.trim()===${JSON.stringify(text)}).click()`,
  );
}
async function closeDialog() {
  await wait(`!document.querySelector('#training-record-price')`);
  await ev(
    `[...document.querySelectorAll('[role=dialog] button')].find(b=>b.textContent.trim()==='Close').click()`,
  );
}
async function openEmployee() {
  await wait(`document.querySelector('tbody tr td:nth-child(2) button')`);
  await ev(`document.querySelector('tbody tr td:nth-child(2) button').click()`);
  await wait(
    `document.querySelector('[role=dialog]')?.innerText.includes('Legacy Unpriced')`,
  );
}
async function edit(name) {
  await ev(
    `(()=>{const r=[...document.querySelectorAll('[role=dialog] tbody tr')].find(r=>r.cells[0].textContent===${JSON.stringify(name)});[...r.querySelectorAll('button')].find(b=>b.textContent==='Edit').click()})()`,
  );
  await wait(`document.querySelector('#training-record-price')`);
}
async function report() {
  return await (
    await fetch(base + "/hrms/dashboard/training?year=2026")
  ).json();
}
async function screenshot(name) {
  await new Promise((r) => setTimeout(r, 300));
  const r = await cmd("Page.captureScreenshot", { format: "png" });
  await fs.writeFile(`tmp/${name}.png`, Buffer.from(r.data, "base64"));
}
try {
  await cmd("Page.enable");
  await cmd("Runtime.enable");
  await cmd("Fetch.enable", { patterns: [{ urlPattern: "*/api/*" }] });
  await cmd("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 1000,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await cmd("Page.navigate", {
    url: "http://127.0.0.1:24452/hrms/training?tab=directory&year=2026",
  });
  await openEmployee();
  // Existing unassigned prices remain blank on Edit; opening/cancelling cannot invent costs.
  await edit("Legacy Unpriced");
  assert.equal(
    await ev(`document.querySelector('#training-record-price').value`),
    "",
  );
  await button("Cancel");
  await wait(`!document.querySelector('#training-record-price')`);
  await button("Add training record");
  await wait(`document.querySelector('#training-record-price')`);
  assert.equal(
    await ev(`document.querySelector('#training-record-price').value`),
    "0.00",
  );
  assert.equal(
    await ev(
      `document.querySelector('#training-record-price').parentElement.previousElementSibling.textContent.includes('Training Duration (Hours)')`,
    ),
    true,
  );
  await labelInput("Training Name", "Browser Price Test");
  await labelInput("Training Date", "2026-03-05");
  await labelInput("Training Duration (Hours)", "4");
  await price("-2");
  assert.equal(
    await ev(
      `document.querySelector('#training-record-price').checkValidity()`,
    ),
    false,
  );
  const beforeWrites = writes;
  await button("Save training");
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(writes, beforeWrites);
  await price("1,500.00");
  assert.equal(
    await ev(
      `document.querySelector('#training-record-price').checkValidity()`,
    ),
    true,
  );
  await screenshot("training-price-add-desktop");
  const before = await report();
  await button("Save training");
  await wait(
    `!document.querySelector('#training-record-price') && document.querySelector('[role=dialog]')?.innerText.includes('Browser Price Test')`,
  );
  let after = await report();
  assert.equal(
    after.summary.allocatedSpend,
    before.summary.allocatedSpend + 1500,
  );
  assert.equal(after.summary.completedHours, before.summary.completedHours + 4);
  assert.equal(
    after.departments.find((d) => d.departmentId === 10).remainingBudget,
    before.departments.find((d) => d.departmentId === 10).remainingBudget -
      1500,
  );
  await edit("Browser Price Test");
  assert.equal(
    await ev(`document.querySelector('#training-record-price').value`),
    "1500.00",
  );
  await price("250.25");
  await button("Save training");
  await wait(
    `!document.querySelector('#training-record-price') && document.querySelector('[role=dialog]')?.innerText.includes('RM 250.25')`,
  );
  after = await report();
  assert.equal(
    after.summary.allocatedSpend,
    before.summary.allocatedSpend + 250.25,
  );
  assert.equal(after.summary.completedHours, before.summary.completedHours + 4);
  await edit("Existing Session");
  assert.equal(
    await ev(`document.querySelector('#training-record-price').disabled`),
    true,
  );
  assert.ok(
    await ev(
      `document.querySelector('#training-record-price-help').textContent.includes('not charged per attendee')`,
    ),
  );
  await button("Cancel");
  await closeDialog();
  await wait(`!document.querySelector('[role=dialog]')`);
  // Return to Annual Training using existing tabs: cache invalidation reloads finance automatically.
  await ev(
    `[...document.querySelectorAll('[role=tab]')].find(t=>t.textContent==='Annual Training').dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}))`,
  );
  await wait(
    `document.querySelector('[aria-label="Annual training management"]')?.textContent.includes('No Training Attended')`,
  );
  await ev(
    `[...document.querySelectorAll('summary')].find(t=>t.textContent==='Company-wide individual training expenses').click()`,
  );
  await wait(
    `document.querySelector('[aria-label="Annual training management"]').innerText.includes('RM 250.25')`,
  );
  await screenshot("training-price-budget-source");
  await ev(
    `[...document.querySelectorAll('[role=tab]')].find(t=>t.textContent==='Employee Training Directory').dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}))`,
  );
  await openEmployee();
  await edit("Browser Price Test");
  assert.equal(
    await ev(`document.querySelector('#training-record-price').value`),
    "250.25",
  );
  await cmd("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  });
  await ev(`document.documentElement.classList.add('dark')`);
  await screenshot("training-price-edit-mobile-dark");
  assert.equal(
    await ev(
      `(()=>{const r=document.querySelector('#training-record-price').closest('[role=dialog]').getBoundingClientRect();return r.left>=-1 && r.right<=innerWidth+1})()`,
    ),
    true,
    "Edit dialog must fit the mobile viewport",
  );
  assert.equal(
    await ev("document.documentElement.scrollWidth>innerWidth+1"),
    false,
  );
  await button("Cancel");
  await closeDialog();
  viewer = true;
  await cmd("Page.navigate", {
    url: "http://127.0.0.1:24452/hrms/training?tab=directory&year=2026",
  });
  await openEmployee();
  assert.equal(
    await ev(
      `[...document.querySelectorAll('[role=dialog] button')].some(b=>b.textContent==='Edit'||b.textContent==='Add training record')`,
    ),
    false,
  );
  assert.deepEqual(errors, []);
  console.log(
    "PASS: Developer View Add/Edit field placement, default/legacy values, grouped decimal price, negative form rejection, Save persistence, budget refresh without duplicate expenses, unchanged hours on price edit, linked-session handling, view-only access, dark mobile layout. All writes confined to disposable local QA database.",
  );
} finally {
  await cmd("Page.close");
  ws.close();
}
