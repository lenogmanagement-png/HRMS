/** Developer View browser actions, confined to the synthetic local API from training-employment.integration.mjs. */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
const base = process.env.TRAINING_EMPLOYMENT_QA_API;
assert.match(base ?? "", /^http:\/\/127\.0\.0\.1:\d+$/);
const target = await (
  await fetch("http://127.0.0.1:9235/json/new?about:blank", { method: "PUT" })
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
    assert.equal(
      p.request.method,
      "GET",
      "Employment QA must never write data",
    );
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
    else if (u.pathname === "/api/hrms/dashboard")
      body = {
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
      };
    else if (u.pathname === "/api/hrms/survey/rounds") body = [];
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
    try {
      if (await ev(`!!(${expression})`)) return;
    } catch {
      /* React replaces rows while the reporting year loads. */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw Error(
    `Timeout: ${expression}; ${errors}; ${await ev("document.body.innerText")}`,
  );
}
async function select(label, value) {
  await ev(
    `(()=>{const s=document.querySelector('select[aria-label="${label}"]');s.value=${JSON.stringify(value)};s.dispatchEvent(new Event('change',{bubbles:true}))})()`,
  );
}
async function input(selector, value) {
  await ev(
    `(()=>{const i=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,${JSON.stringify(value)});i.dispatchEvent(new Event('input',{bubbles:true}))})()`,
  );
}
async function screenshot(name) {
  await new Promise((r) => setTimeout(r, 300));
  const r = await cmd("Page.captureScreenshot", { format: "png" });
  await fs.writeFile(`tmp/${name}.png`, Buffer.from(r.data, "base64"));
}
const analytics = `document.querySelector('[aria-label="Annual training analytics"]')`;
const card = (name) =>
  `[...${analytics}.querySelectorAll('h3')].find(e=>e.textContent===${JSON.stringify(name)}).parentElement.parentElement.parentElement`;
async function tab(name) {
  await ev(
    `[...document.querySelectorAll('[role=tab]')].find(t=>t.textContent.trim()===${JSON.stringify(name)}).dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}))`,
  );
}
async function rows() {
  return ev(
    `[...document.querySelectorAll('[role=tabpanel][data-state=active] tbody tr')].map(r=>r.innerText)`,
  );
}
async function history() {
  await ev(`document.querySelector('tbody tr td:nth-child(2) button').click()`);
  await wait(
    `document.querySelector('[role=dialog]')?.textContent.includes('Historical 2025')`,
  );
}
try {
  await cmd("Page.enable");
  await cmd("Runtime.enable");
  await cmd("Fetch.enable", { patterns: [{ urlPattern: "*/api/*" }] });
  await cmd("Emulation.setDeviceMetricsOverride", {
    width: 1536,
    height: 1100,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await cmd("Page.navigate", {
    url: "http://127.0.0.1:24452/hrms/training?tab=directory&year=2026",
  });
  await wait(
    `document.querySelector('select[aria-label="Employment Status"]') && document.querySelector('tbody tr td:nth-child(2) button')`,
  );
  assert.equal((await rows()).length, 3);
  await select("Employment Status", "Resigned");
  await wait(
    `document.querySelectorAll('tbody tr').length===1 && document.querySelector('tbody tr').textContent.includes('Departed Employee')`,
  );
  assert.ok((await rows())[0].includes("Resigned"));
  assert.ok((await rows())[0].includes("Historical contribution"));
  await screenshot("training-employment-directory-desktop");
  await history();
  assert.ok(
    await ev(
      `document.querySelector('[role=dialog]').innerText.includes('resigned-certificate.pdf')`,
    ),
  );
  assert.ok(
    await ev(
      `document.querySelector('[role=dialog]').innerText.includes('Outside employment')`,
    ),
  );
  assert.ok(
    await ev(
      `document.querySelector('[role=dialog]').innerText.includes('Department at training: Finance')`,
    ),
  );
  await screenshot("training-employment-resigned-history");
  await ev(
    `[...document.querySelectorAll('[role=dialog] button')].find(b=>b.textContent.trim()==='Close').click()`,
  );
  await wait(`!document.querySelector('[role=dialog]')`);
  for (const y of [2024, 2025]) {
    await input("#training-reporting-year", String(y));
    await wait(
      `document.querySelector('tbody').textContent.includes('No employees match')`,
    );
    await select("Employment Status", "Active");
    await wait(
      `document.querySelector('tbody').textContent.includes('Departed Employee')`,
    );
    const r = (await rows()).find((r) => r.includes("Departed Employee"));
    assert.ok(r.includes("Active"));
    assert.ok(!r.includes("Resigned"));
    if (y === 2024) await select("Employment Status", "Resigned");
  }
  await input("#training-reporting-year", "2026");
  await select("Employment Status", "Resigned");
  await wait(
    `document.querySelector('tbody tr').textContent.includes('Resigned')`,
  );
  await cmd("Page.navigate", { url: "http://127.0.0.1:24452/hrms/dashboard" });
  await wait(
    `[...document.querySelectorAll('[role=tab]')].some(t=>t.textContent.trim()==='Training')`,
  );
  await tab("Training");
  await wait(
    `${analytics}?.textContent.includes('Resigned 1 trained employees / 9 h')`,
  );
  assert.equal(
    await ev(
      `${analytics}.querySelector('[data-training-kpi="Total Eligible Employees"]').textContent`,
    ),
    "2",
  );
  const names = await ev(
    `[...${analytics}.querySelectorAll('.recharts-legend-item-text')].map(e=>e.textContent)`,
  );
  for (const n of [
    "Active completed hours",
    "Resigned completed hours",
    "Active trained",
    "Resigned trained",
    "Active trained employees",
    "Resigned trained employees",
  ])
    assert.ok(names.includes(n), n);
  await ev(`document.documentElement.classList.remove('dark')`);
  await wait(`${analytics}.querySelector('.recharts-bar [fill="#c2410c"]')`);
  assert.ok(
    await ev(`!!${analytics}.querySelector('.recharts-bar [fill="#15803d"]')`),
  );
  // Hover the Finance bars and verify the rendered status tooltip, not just labels.
  const hours = card("Target vs Actual Training Hours by Department");
  await ev(`(${hours}).scrollIntoView({block:'center'})`);
  const position = await ev(
    `(()=>{const c=(${hours});const paths=[...c.querySelectorAll('.recharts-bar-rectangle path')];const p=paths.find(p=>p.getAttribute('fill')==='#c2410c'&&p.getBoundingClientRect().height>0);const r=p.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`,
  );
  await cmd("Input.dispatchMouseEvent", { type: "mouseMoved", ...position });
  await wait(
    `(${hours}).querySelector('.recharts-tooltip-wrapper')?.textContent.includes('Resigned: 1 trained employees')`,
  );
  assert.ok(
    await ev(
      `(${hours}).querySelector('.recharts-tooltip-wrapper').textContent.includes('9 completed hours')`,
    ),
  );
  await screenshot("training-employment-chart-tooltip");
  for (const name of [
    "Target vs Actual Training Hours by Department",
    "Employees Trained vs Not Trained by Department",
    "Annual Training Performance Trends",
  ]) {
    const c = card(name);
    await ev(`(${c}).querySelector('button[title="Show data table"]').click()`);
    await wait(`(${c}).querySelector('table')`);
    assert.ok(await ev(`(${c}).textContent.includes('Resigned')`));
    await ev(`(${c}).querySelector('button[title="Show chart"]').click()`);
  }
  await select("Training employment status", "Resigned");
  await wait(
    `${analytics}.textContent.includes('Active 0 trained employees / 0 h; Resigned 1 trained employees / 9 h')`,
  );
  assert.equal(
    await ev(
      `${analytics}.querySelector('[data-training-kpi="Total Eligible Employees"]').textContent`,
    ),
    "2",
  );
  await input('[aria-label="Training reporting year"]', "2025");
  await wait(
    `${analytics}.textContent.includes('Resigned 0 trained employees / 0 h')`,
  );
  await input('[aria-label="Training reporting year"]', "2026");
  await select("Training employment status", "all");
  await wait(
    `${analytics}.textContent.includes('Resigned 1 trained employees / 9 h')`,
  );
  for (const dark of [false, true]) {
    await ev(
      `document.documentElement.classList.${dark ? "add" : "remove"}('dark')`,
    );
    await ev(
      `document.querySelector('[aria-label="Department Training Summary"]').scrollIntoView({block:'start'})`,
    );
    await screenshot(`training-employment-summary-${dark ? "dark" : "light"}`);
  }
  await cmd("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  });
  await ev(
    `document.querySelector('[aria-label="Department Training Summary"]').scrollIntoView({block:'start'})`,
  );
  await screenshot("training-employment-summary-mobile");
  assert.equal(
    await ev("document.documentElement.scrollWidth>innerWidth+1"),
    false,
  );
  viewer = true;
  await cmd("Page.navigate", {
    url: "http://127.0.0.1:24452/hrms/training?tab=directory&year=2026",
  });
  await wait(
    `document.querySelector('select[aria-label="Employment Status"]') && document.querySelector('tbody tr td:nth-child(2) button')`,
  );
  await select("Employment Status", "Resigned");
  await wait(`document.querySelectorAll('tbody tr').length===1`);
  await history();
  assert.equal(
    await ev(
      `[...document.querySelectorAll('[role=dialog] button')].some(b=>b.textContent==='Edit'||b.textContent==='Add training record')`,
    ),
    false,
  );
  assert.deepEqual(errors, []);
  assert.equal(writes, 0);
  console.log(
    "PASS: Developer View directory employment-status filters, historical years/certificates/departments, resigned history warnings, green/orange graph series and tooltips, all chart tables, status/year controls, active headcount unchanged, light/dark/mobile, view-only permissions; no API writes.",
  );
} finally {
  await cmd("Page.close");
  ws.close();
}
