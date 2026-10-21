/** Frontend Developer View QA. Every API request is intercepted; no database is accessed. */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
const require = createRequire(
  process.cwd() + "/artifacts/api-server/package.json",
);
const built = await require("esbuild").build({
  stdin: {
    contents:
      "export {calculateSurveySections, ORIGINAL_QUESTIONS} from './lib/db/src/survey-sections';",
    resolveDir: process.cwd(),
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  write: false,
});
const { calculateSurveySections, ORIGINAL_QUESTIONS } = await import(
  "data:text/javascript;base64," +
    Buffer.from(built.outputFiles[0].text).toString("base64")
);
const fixtureRows = Array.from({ length: 10 }, (_, i) => ({
  npsScore: i < 6 ? 10 : i < 9 ? 8 : 4,
  sectionAnswers: Object.fromEntries(
    ORIGINAL_QUESTIONS.map((q) => [q.id, i < 8 ? 5 : 3]),
  ),
}));
const scores = {
  populated: calculateSurveySections(fixtureRows),
  sparse: calculateSurveySections(fixtureRows.slice(0, 3), 4),
  empty: calculateSurveySections([]),
};
const common = {
  status: "open",
  name: "Synthetic executive QA",
  startDate: "2026-01-05",
  endDate: "2026-01-30",
  source: "computed",
  computed: true,
  suppressedReason: null,
  recordedNps: null,
  recordedEsi: null,
  recordedRespondents: null,
  notes: null,
};
const rounds = [
  {
    ...common,
    id: 1,
    periodLabel: "Round One",
    nps: 50,
    esi: 3.93,
    esiPercentage: 78.6,
    responses: 10,
    promoters: 6,
    passives: 3,
    detractors: 1,
    enpsResponses: 10,
    esiResponses: 10,
    uniqueRespondents: 10,
    eligibleWorkforce: 20,
    responseRate: 50,
  },
  {
    ...common,
    id: 2,
    periodLabel: "Round Two",
    nps: -50,
    esi: 3,
    esiPercentage: 60,
    responses: 8,
    promoters: 1,
    passives: 2,
    detractors: 5,
    enpsResponses: 8,
    esiResponses: 8,
    uniqueRespondents: null,
    eligibleWorkforce: null,
    responseRate: null,
    responseRateReason:
      "No verified eligible-workforce denominator is recorded for this survey round.",
  },
  {
    ...common,
    id: 3,
    periodLabel: "Historical",
    source: "recorded",
    computed: false,
    nps: -22,
    esi: 3.5,
    responses: 0,
    promoters: 0,
    passives: 0,
    detractors: 0,
    enpsResponses: 0,
    esiResponses: 0,
    uniqueRespondents: null,
    eligibleWorkforce: null,
    responseRate: null,
  },
  {
    ...common,
    id: 4,
    periodLabel: "Empty",
    nps: null,
    esi: null,
    responses: 0,
    promoters: 0,
    passives: 0,
    detractors: 0,
    enpsResponses: 0,
    esiResponses: 0,
    uniqueRespondents: 0,
    eligibleWorkforce: null,
    responseRate: null,
  },
];
let viewer = false,
  importConfirmed = false;
const requests = [],
  errors = [];
const target = await (
  await fetch("http://127.0.0.1:9222/json/new?about:blank", { method: "PUT" })
).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let id = 0;
const pending = new Map();
function cmd(method, params = {}) {
  return new Promise((resolve, reject) => {
    const n = ++id;
    pending.set(n, { resolve, reject });
    ws.send(JSON.stringify({ id: n, method, params }));
  });
}
function summaryFor(url) {
  const r =
    rounds.find(
      (r) => r.id === Number(url.searchParams.get("surveyRoundId")),
    ) ?? rounds[3];
  return url.searchParams.has("departmentId")
    ? {
        ...r,
        nps: null,
        esi: null,
        esiPercentage: null,
        promoters: null,
        passives: null,
        detractors: null,
        enpsResponses: null,
        esiResponses: null,
        uniqueRespondents: null,
        suppressedReason:
          "Department scores and breakdowns require at least 4 valid responses per measure. Results withheld to protect respondent anonymity.",
      }
    : r;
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
  requests.push({ path: u.pathname, method: p.request.method });
  try {
    let body;
    if (u.pathname === "/api/auth/me")
      body = {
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
      };
    else if (u.pathname === "/api/auth/sso/config")
      body = { enabled: false, portalUrl: null };
    else if (u.pathname === "/api/hrms/survey/rounds") body = rounds;
    else if (/\/rounds\/\d+\/actions$/.test(u.pathname)) body = {storageReady: false, canManage: !viewer, actions: []};
    else if (u.pathname === "/api/hrms/departments")
      body = [{ id: 1, name: "Confidential QA" }];
    else if (u.pathname === "/api/hrms/grades") body = [];
    else if (/\/rounds\/\d+\/sections$/.test(u.pathname)) {
      const n = Number(u.pathname.match(/rounds\/(\d+)/)[1]);
      body = u.searchParams.has("departmentId")
        ? scores.sparse
        : n <= 2
          ? scores.populated
          : scores.empty;
    } else if (/\/rounds\/\d+\/(by-department|outstanding)$/.test(u.pathname))
      body = [];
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
        satisfaction: { latest: summaryFor(u), byDepartment: [], trend: [] },
      };
    else if (u.pathname === "/api/hrms/survey/import/preview") {
      const input = JSON.parse(p.request.postData);
      assert.equal(input.roundId, 1);
      assert.equal(input.rows.length, 18);
      body = {
        roundId: 1,
        token: "synthetic-ui-preview",
        total: 18,
        valid: 18,
        duplicates: 0,
        invalid: 0,
        nps: 50,
        esi: 3.93,
        esiPercentage: 78.6,
        sections: scores.populated,
        issues: [],
      };
    } else if (u.pathname === "/api/hrms/survey/import/confirm") {
      importConfirmed = true;
      body = { imported: 18, duplicates: 0, invalid: 0 };
    } else if (
      u.pathname === "/api/hrms/survey/import/preview/synthetic-ui-preview"
    )
      body = { ok: true };
    else throw Error("Unexpected API access " + u.pathname);
    await cmd("Fetch.fulfillRequest", {
      requestId: p.requestId,
      responseCode: 200,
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
    `Timeout ${expression}\n${JSON.stringify(errors)}\n${await ev("document.body.innerText")}`,
  );
}
async function click(expression) {
  await ev(`(${expression}).scrollIntoView({block:'center'})`);
  const pos = await ev(
    `(()=>{const r=(${expression}).getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
  );
  for (const type of ["mousePressed", "mouseReleased"])
    await cmd("Input.dispatchMouseEvent", {
      type,
      ...pos,
      button: "left",
      clickCount: 1,
    });
}
async function select(selector, text) {
  await ev(`document.querySelector(${JSON.stringify(selector)}).focus()`);
  await cmd("Input.dispatchKeyEvent", {
    type: "keyDown",
    key: "Enter",
    code: "Enter",
    windowsVirtualKeyCode: 13,
  });
  await cmd("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "Enter",
    code: "Enter",
    windowsVirtualKeyCode: 13,
  });
  await wait(
    `[...document.querySelectorAll('[role=option]')].some(o=>o.textContent.includes(${JSON.stringify(text)}))`,
  );
  await ev(
    `[...document.querySelectorAll('[role=option]')].find(o=>o.textContent.includes(${JSON.stringify(text)})).click()`,
  );
  await wait(`!document.querySelector('[role=option]')`);
}
async function metric(name, value) {
  await wait(
    `document.querySelector('[data-metric="${name}"]')?.textContent===${JSON.stringify(value)}`,
  );
}
async function shot(name) {
  await ev(
    `document.querySelector('[aria-label="Satisfaction executive summary"]').scrollIntoView({block:'start'})`,
  );
  await fs.writeFile(
    `tmp/satisfaction-summary-${name}.png`,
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
}
async function summaryChecks() {
  assert.equal(
    await ev(`document.querySelectorAll('[data-summary]').length`),
    2,
  );
  assert.equal(
    await ev(`document.querySelectorAll('[data-section]').length`),
    9,
  );
}
try {
  await cmd("Runtime.enable");
  await cmd("Page.enable");
  await cmd("Fetch.enable", { patterns: [{ urlPattern: "*/api/*" }] });
  await cmd("Network.enable");
  await cmd("Page.addScriptToEvaluateOnNewDocument", {
    source: `localStorage.setItem('lenog-theme','light')`,
  });
  await cmd("Emulation.setDeviceMetricsOverride", {
    width: 1536,
    height: 1100,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await cmd("Page.navigate", {
    url: "http://127.0.0.1:24452/hrms/satisfaction",
  });
  await wait(`document.querySelector('[data-summary]')`);
  await select("main [role=combobox]", "Round One");
  await metric("promoter-percentage", "60%");
  await metric("traditional-enps", "+50");
  await metric("promoters", "60% (6)");
  await metric("passives", "30% (3)");
  await metric("detractors", "10% (1)");
  await metric("enps-responses", "10");
  await metric("esi-percentage", "78.6%");
  await metric("esi-responses", "10");
  await metric("response-rate", "50%");
  await metric("respondent-workforce", "10 / 20");
  await summaryChecks();
  assert.ok(
    await ev(
      `(()=>{const [a,b]=[...document.querySelectorAll('[data-summary]')].map(e=>e.getBoundingClientRect());return Math.abs(a.width-b.width)<1&&Math.abs(a.y-b.y)<1})()`,
    ),
  );
  await shot("sidebar-light-desktop");
  await ev(`document.documentElement.classList.replace('light','dark')`);
  await shot("sidebar-dark-desktop");
  await select("main [role=combobox]", "Round Two");
  await metric("promoter-percentage", "12.5%");
  await metric("traditional-enps", "-50");
  await metric("esi-percentage", "60%");
  await metric("response-rate", "No Data Available");
  await metric("respondent-workforce", "Unknown / Unknown");
  await select("main [role=combobox]", "Historical");
  await metric("promoter-percentage", "No Data Available");
  await metric("traditional-enps", "-22");
  await metric("esi-percentage", "70%");
  await select("main [role=combobox]", "Empty");
  await metric("promoter-percentage", "No Data Available");
  await metric("esi-percentage", "No Data Available");
  await select("main [role=combobox]", "Round One");
  // Exercise the existing Excel drop/preview/confirm flow. All writes terminate in this interceptor.
  const workbook = (
    await fs.readFile(
      "employee-satisfaction-data/2025 LENOG Employee Net Promoter Score (eNPS) Survey Response.xlsx",
    )
  ).toString("base64");
  await ev(
    `(()=>{const file=new File([Uint8Array.from(atob(${JSON.stringify(workbook)}),c=>c.charCodeAt(0))],'synthetic-import.xlsx',{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});const transfer=new DataTransfer();transfer.items.add(file);document.querySelector('[aria-label="Excel survey import"] .border-dashed').dispatchEvent(new DragEvent('drop',{bubbles:true,dataTransfer:transfer}));})()`,
  );
  await wait(`document.body.innerText.includes('Confirm import (18)')`);
  await ev(
    `[...document.querySelectorAll('button')].find(b=>b.textContent.includes('Confirm import (18)')).click()`,
  );
  await wait(
    `document.body.innerText.includes('18 records successfully imported')`,
  );
  assert.equal(importConfirmed, true);
  await cmd("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  });
  assert.ok(
    await ev(
      `(()=>{const [a,b]=[...document.querySelectorAll('[data-summary]')].map(e=>e.getBoundingClientRect());return b.y>=a.bottom})()`,
    ),
  );
  assert.ok(await ev(`document.documentElement.scrollWidth<=innerWidth`));
  await shot("sidebar-dark-mobile");
  await ev(`document.documentElement.classList.replace('dark','light')`);
  await shot("sidebar-light-mobile");
  await cmd("Emulation.setDeviceMetricsOverride", {
    width: 1536,
    height: 1100,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await ev(`document.querySelector('a[href="/hrms/dashboard"]').click()`);
  await wait(`document.querySelector('[role=tab]')`);
  await ev(
    `[...document.querySelectorAll('[role=tab]')].find(t=>t.textContent.includes('Satisfaction')).dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}))`,
  );
  await metric("promoter-percentage", "60%");
  await summaryChecks();
  await metric("esi-percentage", "78.6%");
  await shot("dashboard-light-desktop");
  await select("#dashboard-survey-round", "Round Two");
  await metric("promoter-percentage", "12.5%");
  await metric("traditional-enps", "-50");
  await metric("esi-percentage", "60%");
  await ev(
    `[...document.querySelectorAll('label')].find(l=>l.textContent.includes('Department')).setAttribute('data-qa-dept','true')`,
  );
  await select("[data-qa-dept] [role=combobox]", "Confidential QA");
  await metric("promoter-percentage", "No Data Available");
  await metric("traditional-enps", "No Data Available");
  await metric("esi-percentage", "No Data Available");
  await metric("enps-responses", "No Data Available");
  assert.ok(
    await ev(
      `document.body.innerText.includes('protect respondent anonymity')`,
    ),
  );
  await summaryChecks();
  await shot("department-withheld");
  await cmd("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  });
  assert.ok(await ev(`document.documentElement.scrollWidth<=innerWidth`));
  await shot("dashboard-mobile");
  viewer = true;
  await cmd("Page.navigate", {
    url: "http://127.0.0.1:24452/hrms/satisfaction",
  });
  await wait(`document.querySelector('[data-summary]')`);
  assert.equal(
    await ev(`!!document.querySelector('[aria-label="Excel survey import"]')`),
    false,
  );
  assert.ok(
    await ev(
      `[...document.querySelectorAll('button')].find(b=>b.textContent.includes('Record Response')).disabled`,
    ),
  );
  await summaryChecks();
  assert.deepEqual(errors, []);
  console.log(
    `PASS: two shared executive panels; dynamic counts/percentages, separate signed eNPS, original ESI/legacy fallback, response rate and unknown workforce, round changes on both pages, 9 section charts, anonymous department withholding, Excel drop/preview/confirm wiring, view-only permissions, equal desktop widths, mobile stacking, light/dark. ${requests.length} intercepted requests, zero database access.`,
  );
} finally {
  await cmd("Page.close");
  ws.close();
}
