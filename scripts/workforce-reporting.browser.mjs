/** Browser QA intercepts every API request and forwards year requests only to
 * the SELECT-only local fixture server from workforce-reporting.integration.
 */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
const require = createRequire(
  process.cwd() + "/artifacts/api-server/package.json",
);
const build = await require("esbuild").build({
  entryPoints: ["artifacts/api-server/src/lib/trainingAnalytics.ts"],
  bundle: true,
  write: false,
  platform: "node",
  format: "cjs",
});
const module = { exports: {} };
new Function("require", "module", "exports", build.outputFiles[0].text)(
  require,
  module,
  module.exports,
);
const training = module.exports.annualTrainingAnalytics(
  {
    employees: [],
    periods: [],
    records: [],
    departments: [],
    targets: [],
    sessions: [],
    budgets: [],
    allocations: [],
  },
  2026,
  {},
  "2026-10-28",
);
assert.match(process.env.WORKFORCE_QA_API ?? "", /^http:\/\/127.0.0.1:\d+$/);
const target = await (
  await fetch("http://127.0.0.1:9222/json/new?about:blank", { method: "PUT" })
).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let sequence = 0,
  report,
  delay = false,
  fail = false;
const pending = new Map(),
  errors = [],
  requests = [];
function cmd(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
const overview = {
  filters: { active: false, unfiltered: [] },
  headline: {
    total: 99,
    fte: 60,
    ics: 39,
    intern: 4,
    exited: 10,
    attrition_exited: 9,
    avg_age: "38",
    avg_tenure_years: "5.2",
    attrition_rate: "9.1",
  },
  demographics: {
    byDepartment: [
      { name: "Engineering", value: 2 },
      { name: "Other Departments", value: 60 },
      { name: "Operations", value: 20 },
      { name: "Finance", value: 4 },
      { name: "Administration", value: 2 },
      { name: "IT", value: 1 },
      { name: "Safety", value: 1 },
    ],
    byGender: [{ name: "Female", value: 99 }],
    byLocation: [{ name: "Sabah", value: 99 }],
    byEducation: [],
    byEducationLevel: [{ name: "Bachelor's Degree", value: 99 }],
    byGrade: [
      { name: "G12", value: 20 },
      { name: "G1", value: 19 },
      { name: "G2", value: 18 },
      { name: "G3", value: 17 },
      { name: "G4", value: 15 },
      { name: "G5", value: 10 },
    ],
    byAgeBand: [{ band: "35-39", employment_type: "FTE", value: 99 }],
    gradeByDepartment: [
      {
        department: "Engineering",
        level: "Non Executive",
        value: 12,
        grades: [{ code: "G1", value: 12 }],
      },
      {
        department: "Engineering",
        level: "Executive",
        value: 8,
        grades: [{ code: "G2", value: 8 }],
      },
      {
        department: "Operations",
        level: "Executive",
        value: 30,
        grades: [{ code: "G12", value: 30 }],
      },
      {
        department: "Operations",
        level: "Management",
        value: 49,
        grades: [{ code: "G14", value: 49 }],
      },
    ],
  },
  headcount: {
    headcountByYear: [{ year: 2026, value: 99 }],
    hiresByYear: [],
    exitsByYear: [],
    onboardingByDeptYear: [],
    hiresByMonth: [],
    headcountByDeptMonth: [],
    headcountByDeptYear: [],
  },
  hiring: {
    byStatus: [],
    byDepartment: [],
    byWorkBase: [
      { name: "Office", value: 60 },
      { name: "Labuan", value: 25 },
      { name: "Bintulu", value: 14 },
    ],
    completedByYear: [2021, 2022, 2023, 2024, 2025, 2026].map((year, i) => ({
      year,
      hires: [1, 4, 7, 5, 10, 20][i],
      requests: [1, 2, 4, 3, 5, 10][i],
    })),
    openRequisitions: [
      {
        rrf_no: "QA-001",
        position: "Synthetic Engineer",
        work_location: "Labuan",
        company: "QA",
        department: "Historical Operations",
        level: "Executive",
        grade: "G1",
        headcount: 4,
        status: "open",
        requested_date: "2026-01-01",
        deadline: null,
        closed_date: null,
        requested_by: "QA",
        filled_by: null,
        age_days: 10,
        delayed: false,
      },
    ],
  },
  training: {
    byDepartment: [],
    byCategory: [],
    budget: [],
    targets: [],
    summary: {},
    plannedSessions: [],
    recentSessions: [],
  },
  satisfaction: { latest: null, byDepartment: [], trend: [] },
};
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
  requests.push(u.pathname + u.search);
  try {
    assert.equal(p.request.method, "GET");
    let body,
      status = 200;
    if (u.pathname === "/api/auth/me")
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
    else if (u.pathname === "/api/auth/sso/config")
      body = { enabled: false, portalUrl: null };
    else if (u.pathname === "/api/hrms/survey/rounds") body = [];
    else if (u.pathname === "/api/hrms/departments")
      body = [
        { id: 1, name: "Historical Operations" },
        { id: 2, name: "Current Engineering" },
      ];
    else if (u.pathname === "/api/hrms/grades")
      body = [
        { id: 1, code: "G1" },
        { id: 2, code: "G2" },
      ];
    else if (
      u.pathname === "/api/hrms/dashboard" &&
      u.searchParams.has("reportingYear")
    ) {
      if (delay) await new Promise((r) => setTimeout(r, 700));
      if (fail) {
        status = 500;
        body = { error: "Synthetic unavailable response" };
      } else {
        const r = await fetch(
          process.env.WORKFORCE_QA_API + u.pathname + u.search,
        );
        assert.equal(r.status, 200);
        body = await r.json();
        report = body;
      }
    } else if (u.pathname === "/api/hrms/dashboard") body = overview;
    else if (u.pathname === "/api/hrms/dashboard/training")
      body = {
        ...training,
        trend: [],
        storageReady: true,
        canManageBudgets: false,
        departmentOptions: [],
      };
    else throw Error("Unexpected API request " + u.pathname);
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
  for (let i = 0; i < 200; i++) {
    if (await ev(`!!(${expression})`)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw Error(
    "Timeout " +
      expression +
      " " +
      JSON.stringify(errors) +
      " " +
      (await ev("document.body.innerText")),
  );
}
async function select(selector, text) {
  await ev(`document.querySelector(${JSON.stringify(selector)}).focus()`);
  for (const type of ["keyDown", "keyUp"])
    await cmd("Input.dispatchKeyEvent", {
      type,
      key: "Enter",
      code: "Enter",
      windowsVirtualKeyCode: 13,
    });
  await wait(`document.querySelector('[role=option]')`);
  await ev(
    `[...document.querySelectorAll('[role=option]')].find(e=>e.textContent===${JSON.stringify(text)}).click()`,
  );
  await wait(`!document.querySelector('[role=option]')`);
}
async function tab(text) {
  await ev(
    `[...document.querySelectorAll('[role=tab]')].find(e=>e.textContent===${JSON.stringify(text)}).dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}))`,
  );
  await wait(
    `[...document.querySelectorAll('[role=tab]')].find(e=>e.textContent===${JSON.stringify(text)})?.getAttribute('aria-selected')==='true'`,
  );
}
const card = (title) =>
  `[...document.querySelectorAll('[role=tabpanel][data-state=active] .report-surface')].find(e=>e.querySelector('h3')?.textContent===${JSON.stringify(title)})`;
const kpi = (label) =>
  `[...document.querySelectorAll('[role=tabpanel][data-state=active] .report-surface')].find(e=>e.querySelector('p')?.textContent===${JSON.stringify(label)})?.querySelector('p.font-display')?.textContent`;
async function year(value) {
  await select("#workforce-reporting-year", value);
  await wait(
    `${kpi("Total Headcount")}!==undefined && !(${kpi("Total Headcount")}).includes('Loading')`,
  );
  if (value !== "Overview")
    await wait(
      `document.querySelector('[data-workforce-reporting]').textContent.includes(${JSON.stringify(value === "2027" ? "future" : value === "2026" ? new Date().toISOString().slice(0, 10) : value + "-12-31")})`,
    );
}
async function verifyKpis() {
  for (const [label, key] of [
    ["Total Headcount", "total"],
    ["Active FTE", "fte"],
    ["Active ICS", "ics"],
    ["Active Interns", "intern"],
  ])
    assert.equal(
      await ev(kpi(label)),
      report.reporting.unavailable.includes("headline")
        ? "Historical Data Unavailable"
        : String(report.headline[key]),
    );
}
async function filter(label, option) {
  await ev(
    `[...document.querySelectorAll('label')].find(e=>e.querySelector('span')?.textContent===${JSON.stringify(label)}).setAttribute('data-qa-filter','true')`,
  );
  await select("[data-qa-filter] [role=combobox]", option);
  await ev(
    `document.querySelector('[data-qa-filter]').removeAttribute('data-qa-filter')`,
  );
  await wait(`!(${kpi("Total Headcount")}).includes('Loading')`);
}
async function table(title) {
  await ev(`(${card(title)}).querySelector('button').click()`);
  await wait(`(${card(title)}).textContent.includes('Chart')`);
}
async function shot(name) {
  await ev(
    `document.querySelector('[data-workforce-reporting]').scrollIntoView({block:'start'})`,
  );
  await fs.writeFile(
    `tmp/workforce-year-${name}.png`,
    Buffer.from(
      (await cmd("Page.captureScreenshot", { format: "png" })).data,
      "base64",
    ),
  );
}
try {
  await cmd("Runtime.enable");
  await cmd("Page.enable");
  await cmd("Fetch.enable", { patterns: [{ urlPattern: "*/api/*" }] });
  await cmd("Emulation.setDeviceMetricsOverride", {
    width: 1536,
    height: 1100,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await cmd("Page.navigate", { url: "http://127.0.0.1:24452/hrms/dashboard" });
  await wait(`document.querySelector('#workforce-reporting-year')`);
  assert.equal(
    await ev(`document.querySelector('#workforce-reporting-year').textContent`),
    "Overview",
  );
  assert.equal(await ev(kpi("Total Headcount")), "99");
  const mainChartStyle = await ev(
    `(()=>{const e=(${card("Department Headcount")}),s=getComputedStyle(e);return {height:e.getBoundingClientRect().height,padding:s.padding,border:s.borderWidth,radius:s.borderRadius,font:getComputedStyle(e.querySelector('h3')).fontFamily,fontSize:getComputedStyle(e.querySelector('h3')).fontSize}})()`,
  );
  // Engineering remains visible even below the 6% inline-label threshold.
  for (const width of [1920, 1536, 1280, 1024, 768, 390, 320]) {
    await cmd("Emulation.setDeviceMetricsOverride", {
      width,
      height: 1100,
      deviceScaleFactor: 1,
      mobile: width < 640,
    });
    for (const dark of [false, true]) {
      await ev(
        `document.documentElement.classList.${dark ? "add" : "remove"}('dark')`,
      );
      await wait(
        `(${card("Department Headcount")}).querySelector('.recharts-default-legend')?.textContent.includes('Engineering 2.2%')`,
      );
      const visible = await ev(
        `(()=>{const card=(${card("Department Headcount")});const item=[...card.querySelectorAll('.recharts-legend-item')].find(e=>e.textContent.includes('Engineering'));const r=item.getBoundingClientRect(),c=card.getBoundingClientRect();return r.width>0&&r.height>0&&r.left>=c.left&&r.right<=c.right+1&&r.top>=c.top&&r.bottom<=c.bottom+1})()`,
      );
      assert.ok(
        visible,
        "Engineering share fits the card at " + width + " " + dark,
      );
      await wait(
        `(${card("Department Headcount")}).querySelectorAll('[data-department-label]').length===7`,
      );
      const labels = await ev(
        `(()=>{const card=(${card("Department Headcount")}),svg=card.querySelector('.recharts-surface').getBoundingClientRect();return [...card.querySelectorAll('[data-department-label]')].map(g=>{const t=g.querySelector('text'),r=t.getBoundingClientRect();return {name:g.dataset.departmentLabel,text:t.textContent,placement:g.dataset.placement,connector:!!g.querySelector('polyline'),left:r.left,right:r.right,top:r.top,bottom:r.bottom,inside:r.left>=svg.left&&r.right<=svg.right&&r.top>=svg.top&&r.bottom<=svg.bottom}});})()`,
      );
      assert.equal(labels.length, overview.demographics.byDepartment.length);
      for (const [i, row] of overview.demographics.byDepartment.entries()) {
        const label = labels.find((l) => l.name === row.name);
        assert.equal(label.text, ((row.value / 90) * 100).toFixed(1) + "%");
        assert.ok(
          label.inside,
          "Department label fits: " + row.name + " " + width + " " + dark,
        );
        if (row.value / 90 < 0.06) {
          assert.equal(label.placement, "outside");
          assert.ok(label.connector);
        } else assert.equal(label.placement, "inside");
        for (const other of labels.slice(i + 1))
          assert.ok(
            label.right <= other.left ||
              label.left >= other.right ||
              label.bottom <= other.top ||
              label.top >= other.bottom,
            "No label overlap: " +
              row.name +
              " / " +
              other.name +
              " " +
              width +
              " " +
              dark,
          );
      }

      assert.ok(await ev("document.documentElement.scrollWidth<=innerWidth"));
      if ([1536, 390].includes(width)) {
        await ev(
          `(${card("Department Headcount")}).scrollIntoView({block:'center'})`,
        );
        await new Promise((r) => setTimeout(r, 400));
        await fs.writeFile(
          `tmp/department-headcount-share-${dark ? "dark" : "light"}-${width}.png`,
          Buffer.from(
            (await cmd("Page.captureScreenshot", { format: "png" })).data,
            "base64",
          ),
        );
      }
    }
  }
  await cmd("Emulation.setDeviceMetricsOverride", {
    width: 1536,
    height: 1100,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await tab("Demographics");
  for (const width of [1536, 1280, 390, 320]) {
    await cmd("Emulation.setDeviceMetricsOverride", {
      width,
      height: 1100,
      deviceScaleFactor: 1,
      mobile: width < 640,
    });
    for (const dark of [false, true]) {
      await ev(
        `document.documentElement.classList.${dark ? "add" : "remove"}('dark')`,
      );
      await wait(
        `(${card("Position Grade Distribution")}).querySelectorAll('.recharts-label-list text').length===6`,
      );
      await new Promise((r) => setTimeout(r, 900));
      const chart = await ev(
        `(()=>{const c=(${card("Position Grade Distribution")}),svg=c.querySelector('.recharts-surface'),bounds=svg.getBoundingClientRect();return {labels:[...c.querySelectorAll('.recharts-label-list text')].map(e=>{const r=e.getBoundingClientRect();return {text:e.textContent,inside:r.top>=bounds.top&&r.bottom<=bounds.bottom&&r.left>=bounds.left&&r.right<=bounds.right,top:r.top};}),ticks:[...c.querySelectorAll('.recharts-yAxis .recharts-cartesian-axis-tick-value')].map(e=>Number(e.textContent))};})()`,
      );
      assert.ok(chart.labels.some((e) => e.text === "20"));
      assert.ok(
        chart.labels.every((e) => e.inside),
        "All grade count labels fit at " + width + " " + dark,
      );
      assert.ok(Math.max(...chart.ticks) > 20, "Axis reserves space above G12");
      const expectedLabels = {
        "Position Grade Distribution": [20, 19, 18, 17, 15, 10],
        "Employee Locality by State": [99],
        "Grade Level by Department": [20, 79],
        "Education Level": [99],
        "Employment Type": [60, 39],
        "Department Distribution": overview.demographics.byDepartment.map(
          (r) => r.value,
        ),
        "Work Location Distribution": [60, 25, 14],
      };
      for (const [title, values] of Object.entries(expectedLabels)) {
        await wait(
          `(${card(title)}).querySelectorAll('.recharts-label-list text').length===${values.length}`,
        );
        const labels = await ev(
          `(()=>{const c=(${card(title)}),bounds=c.querySelector('.recharts-surface').getBoundingClientRect();return [...c.querySelectorAll('.recharts-label-list text')].map(e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return {value:Number(e.textContent),size:s.fontSize,weight:s.fontWeight,fill:s.fill,inside:r.top>=bounds.top+1&&r.bottom<=bounds.bottom&&r.left>=bounds.left&&r.right<=bounds.right,left:r.left,right:r.right,top:r.top,bottom:r.bottom}})})()`,
        );
        assert.deepEqual(
          labels.map((l) => l.value),
          values,
          title + " data preserved",
        );
        for (const [index, label] of labels.entries()) {
          assert.equal(label.size, "12px");
          assert.equal(label.weight, "700");
          assert.ok(
            label.inside,
            title + " label fits at " + width + " " + dark,
          );
          for (const other of labels.slice(index + 1))
            assert.ok(
              label.right <= other.left ||
                label.left >= other.right ||
                label.bottom <= other.top ||
                label.top >= other.bottom,
              title + " labels do not overlap",
            );
        }
        assert.equal(
          new Set(labels.map((l) => l.fill)).size,
          1,
          title + " consistent contrast",
        );
        const labelContrast = await ev(
          `(()=>{const c=(${card(title)}),label=c.querySelector('.recharts-label-list text'),s=getComputedStyle(c);const probe=document.createElement('span');probe.style.color='hsl('+s.getPropertyValue('--foreground')+')';c.appendChild(probe);const expected=getComputedStyle(probe).color;probe.remove();return getComputedStyle(label).fill===expected})()`,
        );
        assert.ok(labelContrast, title + " uses theme foreground");
      }

      if ([1536, 390].includes(width)) {
        await ev(
          `(${card("Position Grade Distribution")}).scrollIntoView({block:'center'})`,
        );
        await fs.writeFile(
          `tmp/position-grade-headroom-${dark ? "dark" : "light"}-${width}.png`,
          Buffer.from(
            (await cmd("Page.captureScreenshot", { format: "png" })).data,
            "base64",
          ),
        );
        for (const title of [
          "Employee Locality by State",
          "Grade Level by Department",
          "Education Level",
          "Employment Type",
          "Department Distribution",
          "Work Location Distribution",
        ]) {
          await ev(`(${card(title)}).scrollIntoView({block:'center'})`);
          await fs.writeFile(
            `tmp/demographic-values-${title.toLowerCase().replaceAll(" ", "-")}-${dark ? "dark" : "light"}-${width}.png`,
            Buffer.from(
              (await cmd("Page.captureScreenshot", { format: "png" })).data,
              "base64",
            ),
          );
        }
      }
    }
  }
  await tab("Main Summary");
  await cmd("Emulation.setDeviceMetricsOverride", {
    width: 1536,
    height: 1100,
    deviceScaleFactor: 1,
    mobile: false,
  });
  delay = true;
  await select("#workforce-reporting-year", "2024");
  await wait(`(${kpi("Total Headcount")}).includes('Loading')`);
  assert.notEqual(await ev(kpi("Total Headcount")), "99");
  delay = false;
  await wait(`(${kpi("Total Headcount")})==='2'`);
  await verifyKpis();
  assert.equal(await ev(kpi("Average Age")), "34");
  assert.equal(await ev(kpi("Average Employee Tenure")), "1.0 yrs");
  await table("New Hires by Month");
  assert.equal(
    await ev(
      `(${card("New Hires by Month")}).querySelectorAll('tbody tr').length`,
    ),
    12,
  );
  assert.ok(
    await ev(
      `(${card("Department Headcount")}).querySelector('.recharts-default-legend').textContent.includes('Current Engineering 50.0%')`,
    ),
  );
  await wait(
    `(${card("Department Headcount")}).querySelectorAll('[data-department-label]').length===2`,
  );
  const filteredLabels = await ev(
    `[...(${card("Department Headcount")}).querySelectorAll('[data-department-label]')].map(g=>({text:g.querySelector('text').textContent,placement:g.dataset.placement}))`,
  );
  assert.deepEqual(filteredLabels, [
    { text: "50.0%", placement: "inside" },
    { text: "50.0%", placement: "inside" },
  ]);
  await table("Department Headcount");
  assert.ok(
    await ev(
      `(${card("Department Headcount")}).textContent.includes('Historical Operations')`,
    ),
  );
  assert.ok(
    await ev(
      `(${card("Employee Education Level")}).textContent.includes('Historical Data Unavailable')`,
    ),
  );
  await table("Employee Education Level");
  assert.ok(
    await ev(
      `(${card("Employee Education Level")}).textContent.includes('Historical Data Unavailable')`,
    ),
  );
  await tab("Demographics");
  assert.equal(
    await ev(`document.querySelectorAll('#workforce-reporting-year').length`),
    1,
  );
  assert.equal(
    await ev(`document.querySelector('#workforce-reporting-year').textContent`),
    "2024",
  );
  for (const title of [
    "Gender Distribution",
    "Education Level",
    "Employee Locality by State",
    "Work Location Distribution",
  ])
    assert.ok(
      await ev(
        `(${card(title)}).textContent.includes('Historical Data Unavailable')`,
      ),
    );
  await new Promise((r) => setTimeout(r, 900));
  const filteredGradeAxis = await ev(
    `[...(${card("Position Grade Distribution")}).querySelectorAll('.recharts-yAxis .recharts-cartesian-axis-tick-value')].map(e=>Number(e.textContent))`,
  );
  assert.ok(
    Math.max(...filteredGradeAxis) > 1 && Math.max(...filteredGradeAxis) < 25,
    "Axis recalculates for filtered counts",
  );
  await table("Position Grade Distribution");
  assert.ok(
    await ev(
      `(${card("Position Grade Distribution")}).textContent.includes('G1')`,
    ),
  );
  await select("#workforce-reporting-year", "2025");
  await wait(
    `document.querySelector('[data-workforce-reporting]').textContent.includes('2025-12-31')`,
  );
  await tab("Main Summary");
  await verifyKpis();
  assert.equal(await ev(kpi("Attrition Rate")), "100%");
  await year("2026");
  await verifyKpis();
  assert.equal(await ev(kpi("Average Age")), "36");
  assert.equal(await ev(kpi("Attrition Rate")), "0%");
  await year("2027");
  await verifyKpis();
  assert.ok(
    await ev(
      `(${card("New Hires by Month")}).textContent.includes('Historical Data Unavailable')`,
    ),
  );
  for (const width of [390, 320]) {
    await cmd("Emulation.setDeviceMetricsOverride", {
      width,
      height: 1000,
      deviceScaleFactor: 1,
      mobile: true,
    });
    assert.ok(await ev("document.documentElement.scrollWidth<=innerWidth"));
    const fits = await ev(
      `(()=>{const cards=[...document.querySelectorAll('[role=tabpanel][data-state=active] .report-surface')].filter(e=>e.querySelector('p.font-display'));return cards.every(c=>{const p=c.querySelector('p.font-display'),caption=p.nextElementSibling;return p.getBoundingClientRect().bottom<=caption.getBoundingClientRect().top+1 && caption.getBoundingClientRect().bottom<=c.getBoundingClientRect().bottom;})})()`,
    );
    assert.ok(fits, "Unavailable KPI text fits at " + width);
    await shot("future-summary-" + width);
  }
  await cmd("Emulation.setDeviceMetricsOverride", {
    width: 1536,
    height: 1100,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await year("2024");
  await filter("Department", "Historical Operations");
  await filter("Employment Type", "ICS");
  await filter("Position Grade", "G1");
  await verifyKpis();
  assert.equal(await ev(kpi("Total Headcount")), "1");
  await filter("Position Grade", "G2");
  await verifyKpis();
  assert.equal(await ev(kpi("Total Headcount")), "0");
  await ev(
    `[...document.querySelectorAll('button')].find(e=>e.textContent.includes('Reset')).click()`,
  );
  await wait(`(${kpi("Total Headcount")})==='99'`);
  assert.equal(
    await ev(`document.querySelector('#workforce-reporting-year').textContent`),
    "Overview",
  );
  await year("2024");
  for (const title of ["Hiring Pipeline", "Satisfaction", "Training"]) {
    await tab(title);
    if (title === "Hiring Pipeline") {
      for (const width of [1920, 1536, 1280, 1024, 768, 390, 320]) {
        await cmd("Emulation.setDeviceMetricsOverride", {
          width,
          height: 1100,
          deviceScaleFactor: 1,
          mobile: width < 640,
        });
        for (const dark of [false, true]) {
          await ev(
            `document.documentElement.classList.${dark ? "add" : "remove"}('dark')`,
          );
          await new Promise((r) => setTimeout(r, 200));
          const layout = await ev(
            `(()=>{const cards=[(${card("Employees by Current Work Location")}),(${card("Successful Hires per Year")})];return {cards:cards.map(e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return {x:r.x,y:r.y,bottom:r.bottom,width:r.width,height:r.height,padding:s.padding,border:s.borderWidth,radius:s.borderRadius,font:getComputedStyle(e.querySelector('h3')).fontFamily,fontSize:getComputedStyle(e.querySelector('h3')).fontSize}}),sameRow:cards[0].parentElement===cards[1].parentElement,noOverflow:document.documentElement.scrollWidth<=innerWidth};})()`,
          );
          assert.ok(layout.sameRow);
          assert.ok(layout.noOverflow);
          const [left, right] = layout.cards;
          assert.ok(Math.abs(left.width - right.width) < 1);
          assert.ok(Math.abs(left.height - right.height) < 1);
          if (width >= 1024) {
            assert.equal(left.y, right.y);
            assert.ok(right.x > left.x);
          } else assert.ok(right.y >= left.bottom);
          for (const c of layout.cards)
            for (const key of Object.keys(mainChartStyle))
              assert.equal(
                c[key],
                mainChartStyle[key],
                width + " " + dark + " " + key,
              );
          if ([1536, 390].includes(width)) {
            await ev(
              `(${card("Employees by Current Work Location")}).scrollIntoView({block:'start'})`,
            );
            await new Promise((r) => setTimeout(r, 500));
            await fs.writeFile(
              `tmp/hiring-chart-pair-${dark ? "dark" : "light"}-${width}.png`,
              Buffer.from(
                (await cmd("Page.captureScreenshot", { format: "png" })).data,
                "base64",
              ),
            );
          }
        }
      }
      await cmd("Emulation.setDeviceMetricsOverride", {
        width: 1536,
        height: 1100,
        deviceScaleFactor: 1,
        mobile: false,
      });
      for (const title of [
        "Employees by Current Work Location",
        "Successful Hires per Year",
      ]) {
        await ev(`(${card(title)}).scrollIntoView({block:'center'})`);
        const selector =
          title === "Successful Hires per Year"
            ? ".recharts-line-dots circle"
            : ".recharts-bar-rectangle path";
        await wait(
          `(${card(title)}).querySelector(${JSON.stringify(selector)})`,
        );
        const pos = await ev(
          `(()=>{const r=(${card(title)}).querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
        );
        await cmd("Input.dispatchMouseEvent", { type: "mouseMoved", ...pos });
        await wait(
          `getComputedStyle((${card(title)}).querySelector('.recharts-tooltip-wrapper')).visibility==='visible'`,
        );
        assert.ok(
          await ev(
            `(${card(title)}).querySelector('.recharts-tooltip-wrapper').textContent.includes(${JSON.stringify(title === "Successful Hires per Year" ? "Hires" : "Current Employees")})`,
          ),
        );
        await table(title);
      }
      const locationText = await ev(
        `(${card("Employees by Current Work Location")}).textContent`,
      );
      for (const value of [
        "Office",
        "60",
        "Labuan",
        "25",
        "4",
        "Bintulu",
        "14",
      ])
        assert.ok(locationText.includes(value));
      const hiresText = await ev(
        `(${card("Successful Hires per Year")}).textContent`,
      );
      for (const value of ["2021", "2026", "20", "10"])
        assert.ok(hiresText.includes(value));
      const heights = await ev(
        `[(${card("Employees by Current Work Location")}),(${card("Successful Hires per Year")})].map(e=>e.getBoundingClientRect().height)`,
      );
      assert.equal(heights[0], heights[1]);
      for (const title of [
        "Employees by Current Work Location",
        "Successful Hires per Year",
      ])
        await ev(`(${card(title)}).querySelector('button').click()`);
    }
    assert.equal(
      await ev(`document.querySelectorAll('#workforce-reporting-year').length`),
      0,
    );
  }
  await wait(
    `document.querySelector('[aria-label="Training reporting year"]')`,
  );
  assert.equal(
    await ev(
      `document.querySelector('[aria-label="Training reporting year"]').value`,
    ),
    "2026",
  );
  assert.ok(
    requests.some(
      (p) =>
        p.includes("/dashboard/training?year=2026") &&
        !p.includes("reportingYear"),
    ),
  );
  await tab("Demographics");
  assert.equal(
    await ev(`document.querySelector('#workforce-reporting-year').textContent`),
    "2024",
  );
  for (const width of [1536, 1280, 768, 390, 320]) {
    await cmd("Emulation.setDeviceMetricsOverride", {
      width,
      height: 1000,
      deviceScaleFactor: 1,
      mobile: width < 640,
    });
    for (const dark of [false, true]) {
      await ev(
        `document.documentElement.classList.${dark ? "add" : "remove"}('dark')`,
      );
      assert.ok(await ev("document.documentElement.scrollWidth<=innerWidth"));
      assert.equal(
        await ev(
          `document.querySelectorAll('#workforce-reporting-year').length`,
        ),
        1,
      );
      if ([1536, 390].includes(width))
        await shot(`${dark ? "dark" : "light"}-${width}`);
    }
  }
  await tab("Main Summary");
  fail = true;
  await filter("Department", "Current Engineering");
  await wait(`(${kpi("Total Headcount")}).includes('Unable to load')`);
  assert.notEqual(await ev(kpi("Total Headcount")), "99");
  fail = false;
  await ev(
    `[...document.querySelectorAll('[data-workforce-reporting] button')].find(e=>e.textContent==='Try again').click()`,
  );
  await wait(`(${kpi("Total Headcount")})==='1'`);
  await verifyKpis();
  await ev(
    `[...document.querySelectorAll('button')].find(e=>e.textContent.includes('Reset')).click()`,
  );
  await wait(`(${kpi("Total Headcount")})==='99'`);
  assert.equal(await ev(kpi("Total Headcount")), "99");
  assert.equal(await ev(kpi("Average Employee Tenure")), "5.2 yrs");
  assert.deepEqual(errors, []);
  console.log(
    "PASS: Overview + 2024/2025/2026/2027, shared tab selection, all workforce KPIs, chart/table values, historical unavailable states, combined department/type/grade filters and reset, loading isolation, no selector on other tabs, unchanged Training year, five widths/light/dark, zero runtime exceptions or API writes.",
  );
} finally {
  await cmd("Page.close");
  ws.close();
}
