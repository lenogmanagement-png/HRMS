/** Read-only Developer View QA. TRAINING_VISUAL_QA_API must serve existing HRMS GET routes.
 * Run Chromium on :9233 and the frontend on :24452. No application API writes.
 */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
const base = process.env.TRAINING_VISUAL_QA_API;
assert.match(base ?? "", /^http:\/\/127\.0\.0\.1:\d+$/);
const target = await (
  await fetch("http://127.0.0.1:9233/json/new?about:blank", { method: "PUT" })
).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let id = 0,
  report,
  reports = 0;
const pending = new Map(),
  errors = [],
  reads = [];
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
    assert.equal(p.request.method, "GET");
    reads.push(u.pathname + u.search);
    let body;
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
          moduleViewOnly: ["hrms"],
        },
      };
    else if (u.pathname === "/api/auth/sso/config")
      body = { enabled: false, portalUrl: null };
    else if (u.pathname === "/api/hrms/survey/rounds") body = [];
    else {
      assert.ok(
        [
          "/api/hrms/dashboard",
          "/api/hrms/dashboard/training",
          "/api/hrms/departments",
          "/api/hrms/grades",
        ].includes(u.pathname),
        u.pathname,
      );
      const response = await fetch(
        base + u.pathname.replace(/^\/api/, "") + u.search,
      );
      assert.equal(response.status, 200, `${u.pathname} must load`);
      body = await response.json();
      if (u.pathname === "/api/hrms/dashboard/training") {
        report = body;
        reports++;
      }
    }
    await cmd("Fetch.fulfillRequest", {
      requestId: p.requestId,
      responseCode: 200,
      responseHeaders: [{ name: "content-type", value: "application/json" }],
      body: Buffer.from(JSON.stringify(body)).toString("base64"),
    });
  } catch (error) {
    errors.push(String(error));
    await cmd("Fetch.failRequest", {
      requestId: p.requestId,
      errorReason: "Failed",
    });
  }
});
async function ev(expression) {
  const r = await cmd("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (r.exceptionDetails) throw Error(JSON.stringify(r.exceptionDetails));
  return r.result.value;
}
async function wait(expression) {
  for (let i = 0; i < 200; i++) {
    if (await ev(`!!(${expression})`)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw Error(`Timeout: ${expression}; ${errors}`);
}
const summary = `document.querySelector('[aria-label="Department Training Summary"]')`;
const number = (n) => n.toLocaleString("en-MY", { maximumFractionDigits: 2 });
async function verify() {
  await wait(
    `${summary} && !document.body.innerText.includes('Updating training analytics')`,
  );
  const actual = await ev(
    `(()=>{const s=${summary};return {cards:[...s.querySelectorAll('[data-training-kpi]')].map(e=>e.textContent),completion:[...s.querySelectorAll('[data-completion-department]')].map(e=>({name:e.dataset.completionDepartment,text:e.innerText,progress:e.querySelector('[role=progressbar]')?.getAttribute('aria-valuenow')??null})),hours:[...s.querySelectorAll('[data-hours-department]')].map(e=>({name:e.dataset.hoursDepartment,labels:[...e.querySelectorAll('[aria-label]')].map(x=>x.getAttribute('aria-label'))})),insights:s.querySelector('aside').innerText}})()`,
  );
  assert.deepEqual(
    actual.cards,
    [
      report.summary.eligibleEmployees,
      report.summary.employeesTrained,
      report.summary.employeesNotTrained,
    ].map(number),
  );
  assert.equal(
    report.summary.eligibleEmployees,
    report.summary.employeesTrained + report.summary.employeesNotTrained,
  );
  assert.equal(actual.completion.length, report.departments.length);
  for (const [i, d] of report.departments.entries()) {
    const c = actual.completion[i];
    assert.equal(c.name, d.name);
    assert.equal(
      c.progress,
      d.completionPercentage === null ? null : String(d.completionPercentage),
    );
    if (d.requiredHours === null) assert.ok(c.text.includes("Target not set"));
    assert.deepEqual(actual.hours[i].labels, [
      `${d.name}: Active ${number(d.activeTrainingHours)} hours`,
      `${d.name}: Resigned ${number(d.resignedTrainingHours)} hours`,
      `${d.name}: Required ${d.requiredHours === null ? "target not set" : `${number(d.requiredHours)} hours`}`,
    ]);
    if (d.eligibleEmployees && d.completionPercentage === 0)
      assert.ok(actual.insights.includes(d.name));
  }
  const gaps = report.departments
    .filter((d) => d.remainingHours > 0)
    .sort((a, b) => b.remainingHours - a.remainingHours);
  for (const d of gaps.slice(0, 2))
    assert.ok(
      actual.insights.includes(`${d.name} (${number(d.remainingHours)} h)`),
    );
  assert.equal(await ev(`${summary}.querySelectorAll('table').length`), 0);
  assert.equal(
    await ev(
      `!!(${summary}.compareDocumentPosition(document.querySelector('.recharts-wrapper')) & Node.DOCUMENT_POSITION_PRECEDING) && ${summary}.parentElement.lastElementChild === ${summary}`,
    ),
    true,
  );
}
async function year(y) {
  const n = reports;
  await ev(
    `(()=>{const i=document.querySelector('[aria-label="Training reporting year"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,'${y}');i.dispatchEvent(new Event('input',{bubbles:true}))})()`,
  );
  for (let i = 0; i < 100 && reports === n; i++)
    await new Promise((r) => setTimeout(r, 100));
  assert.ok(reports > n);
  assert.equal(report.year, y);
  await verify();
}
async function filter(label, option) {
  const n = reports;
  await ev(
    `(()=>{const l=[...document.querySelectorAll('label')].find(l=>l.querySelector('span')?.textContent===${JSON.stringify(label)});l.querySelector('[role=combobox]').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,pointerType:'mouse',ctrlKey:false}))})()`,
  );
  await wait(`document.querySelector('[role=option]')`);
  await ev(
    `[...document.querySelectorAll('[role=option]')].find(e=>e.textContent===${JSON.stringify(option)}).click()`,
  );
  for (let i = 0; i < 100 && reports === n; i++)
    await new Promise((r) => setTimeout(r, 100));
  assert.ok(reports > n);
  await verify();
}
async function screenshot(name) {
  await ev(`${summary}.scrollIntoView({block:'start'})`);
  const s = await cmd("Page.captureScreenshot", { format: "png" });
  await fs.writeFile(`tmp/${name}.png`, Buffer.from(s.data, "base64"));
}
try {
  await cmd("Runtime.enable");
  await cmd("Page.enable");
  await cmd("Fetch.enable", { patterns: [{ urlPattern: "*/api/*" }] });
  await cmd("Emulation.setDeviceMetricsOverride", {
    width: 1536,
    height: 1200,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await cmd("Page.navigate", { url: "http://127.0.0.1:24452/hrms/dashboard" });
  await wait(
    `[...document.querySelectorAll('[role=tab]')].some(t=>t.textContent.includes('Training'))`,
  );
  await ev(
    `[...document.querySelectorAll('[role=tab]')].find(t=>t.textContent.includes('Training')).dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}))`,
  );
  await verify();
  assert.equal(
    await ev(
      `document.querySelectorAll('[aria-label="Annual training analytics"] .recharts-wrapper').length`,
    ),
    4,
  );
  await ev(`document.documentElement.classList.remove('dark')`);
  await screenshot("department-training-light-desktop");
  await ev(`document.documentElement.classList.add('dark')`);
  await screenshot("department-training-dark-desktop");
  for (const y of [2025, 2027, 2026]) await year(y);
  const departments = await (await fetch(base + "/hrms/departments")).json();
  await filter("Department", departments[0].name);
  assert.ok(
    reads.at(-1).includes("departmentId=") ||
      reads.some(
        (x) => x.includes("departmentId=") && x.includes("/training?"),
      ),
  );
  await filter("Employment Type", "FTE");
  const grades = await (await fetch(base + "/hrms/grades")).json();
  if (grades.length) await filter("Position Grade", grades[0].code);
  await ev(
    `[...document.querySelectorAll('button')].find(b=>b.textContent.includes('Reset')).click()`,
  );
  await wait(`${summary}`);
  await new Promise((r) => setTimeout(r, 300));
  await verify();
  for (const width of [768, 390]) {
    await cmd("Emulation.setDeviceMetricsOverride", {
      width,
      height: 1000,
      deviceScaleFactor: 1,
      mobile: width < 500,
    });
    await verify();
    assert.equal(
      await ev("document.documentElement.scrollWidth>innerWidth+1"),
      false,
    );
    for (const dark of [false, true]) {
      await ev(
        `document.documentElement.classList.${dark ? "add" : "remove"}('dark')`,
      );
      await screenshot(
        `department-training-${dark ? "dark" : "light"}-${width}`,
      );
    }
  }
  assert.deepEqual(errors, []);
  console.log(
    `PASS: Developer View matches existing HRMS analytics for all KPI cards, department percentages and hours, priority gaps, 2025/2026/2027, department/employment/grade filters, four preserved charts, light/dark, desktop/tablet/mobile. ${reads.length} GET reads; no writes or runtime exceptions.`,
  );
} finally {
  await cmd("Page.close");
  ws.close();
}
