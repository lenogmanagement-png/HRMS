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
    else if (/\/rounds\/\d+\/actions(?:\/\d+)?$/.test(u.pathname)) {
      const response = await fetch(process.env.SATISFACTION_ACTION_QA_API + u.pathname.replace(/^\/api/, ''), {method:p.request.method,headers:{'content-type':'application/json','x-qa-role':viewer?'viewer':'hr'},...(p.request.postData?{body:p.request.postData}:{})});
      assert.ok(response.ok, 'Action API '+response.status);
      if(response.status===204){await cmd('Fetch.fulfillRequest',{requestId:p.requestId,responseCode:204});return;}
      body=await response.json();
    }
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
  await wait(`document.querySelector(${JSON.stringify(selector)})`);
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

const tracker = `document.querySelector('[data-satisfaction-actions]')`;
async function clickText(text,scope='document') {
  await ev(`[...${scope}.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(text)}).click()`);
}
async function setField(selector,value) {
  await ev(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(e.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
}
async function fillAction(issue,status='not_started') {
  await setField('#action-issue',issue);await setField('#action-description','Synthetic improvement to be reviewed by the responsible team');await setField('#action-owner','HR team');await setField('#action-target','2026-12-20');
  await ev(`(()=>{const e=document.querySelector('#action-status');e.value=${JSON.stringify(status)};e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
}
async function trackerShot(name) {
  await ev(`${tracker}.scrollIntoView({block:'center'})`);
  await fs.writeFile(`tmp/satisfaction-actions-${name}.png`,Buffer.from((await cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:true})).data,'base64'));
}
try {
  assert.ok(process.env.SATISFACTION_ACTION_QA_API?.startsWith('http://127.0.0.1:'));
  await cmd('Runtime.enable');await cmd('Page.enable');await cmd('Network.enable');await cmd('Fetch.enable',{patterns:[{urlPattern:'*/api/*'}]});
  await cmd('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
  await cmd('Page.navigate',{url:'http://127.0.0.1:24452/hrms/satisfaction'});await wait(tracker);
  await select('main [role=combobox]','Round One');
  await wait(`${tracker}.textContent.includes('No improvement actions recorded')`);
  assert.deepEqual(await ev(`[...${tracker}.querySelectorAll('thead th')].map(e=>e.textContent)`),['Key Feedback / Issue','Improvement Action','Owner','Target Date','Status']);
  await clickText('Add Action',tracker);await wait(`document.querySelector('#action-issue')`);
  await fillAction('Synthetic current survey finding');await clickText('Save Action',`document.querySelector('[role=dialog]')`);
  await wait(`${tracker}.textContent.includes('Synthetic current survey finding') && !document.querySelector('[role=dialog]')`);
  await wait(`${tracker}.textContent.includes('Not Started')`);
  for(const [status,label] of [['in_progress','In Progress'],['completed','Completed'],['on_hold','On Hold']]) {
    await clickText('Edit',tracker);await wait(`document.querySelector('#action-issue')`);await fillAction('Synthetic current survey finding',status);
    await setField('#action-owner','Operations team');await setField('#action-target','2027-01-15');
    await clickText('Save Action',`document.querySelector('[role=dialog]')`);await wait(`!document.querySelector('[role=dialog]') && ${tracker}.textContent.includes('${label}')`);
  }
  assert.ok(await ev(`${tracker}.textContent.includes('Operations team') && ${tracker}.textContent.includes('15 Jan 2027')`));
  await clickText('Delete',tracker);await wait(`document.querySelector('[role=dialog]')`);await clickText('Cancel',`document.querySelector('[role=dialog]')`);
  assert.ok(await ev(`${tracker}.textContent.includes('Synthetic current survey finding')`));
  await select('main [role=combobox]','Round Two');await wait(`${tracker}.textContent.includes('Synthetic historical finding')`);
  assert.equal(await ev(`${tracker}.textContent.includes('Synthetic current survey finding')`),false);
  await select('main [role=combobox]','Round One');await wait(`${tracker}.textContent.includes('Synthetic current survey finding')`);
  await cmd('Page.reload',{ignoreCache:true});await wait(tracker);await select('main [role=combobox]','Round One');await wait(`${tracker}.textContent.includes('Synthetic current survey finding')`);
  assert.equal(await ev(`document.querySelectorAll('[data-summary]').length`),2);assert.equal(await ev(`document.querySelectorAll('[data-section]').length`),9);
  await ev(`document.documentElement.classList.remove('dark');document.documentElement.classList.add('light')`);await trackerShot('light-desktop');
  await ev(`document.documentElement.classList.replace('light','dark')`);await trackerShot('dark-desktop');
  await cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});await trackerShot('dark-mobile');
  assert.ok(await ev(`document.documentElement.scrollWidth<=innerWidth`));
  assert.ok(await ev(`${tracker}.querySelector('.overflow-x-auto').scrollWidth>${tracker}.querySelector('.overflow-x-auto').clientWidth`));
  await clickText('Add Action',tracker);await wait(`document.querySelector('#action-issue')`);await fillAction('Synthetic mobile draft');await clickText('Cancel',`document.querySelector('[role=dialog]')`);
  await cmd('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
  await ev(`document.querySelector('a[href="/hrms/dashboard"]').click()`);await wait(`document.querySelector('[role=tab]')`);
  await ev(`[...document.querySelectorAll('[role=tab]')].find(t=>t.textContent.includes('Satisfaction')).dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}))`);
  await wait(`${tracker}?.textContent.includes('Synthetic current survey finding')`);await metric('promoter-percentage','60%');await summaryChecks();await trackerShot('dashboard');
  await clickText('Delete',tracker);await wait(`document.querySelector('[role=dialog]')`);await clickText('Delete Action',`document.querySelector('[role=dialog]')`);await wait(`${tracker}.textContent.includes('No improvement actions recorded')`);
  await select('#dashboard-survey-round','Round Two');await wait(`${tracker}.textContent.includes('Synthetic historical finding')`);
  viewer=true;await cmd('Page.navigate',{url:'http://127.0.0.1:24452/hrms/satisfaction'});await wait(tracker);await select('main [role=combobox]','Round Two');await wait(`${tracker}.textContent.includes('Synthetic historical finding')`);
  assert.equal(await ev(`${tracker}.querySelectorAll('button').length`),0);
  assert.deepEqual(errors,[]);
  console.log('PASS: Developer View Section 10 five-column table, HR add/save/edit/owner/date/all statuses, delete confirmation and cancellation, reload retention, round filtering and historical preservation, both satisfaction views, view-only reads, light/dark desktop and mobile, unchanged two summary panels and nine donut charts. All action API requests used the isolated memory store; no migration or database writes.');
} finally {await cmd('Page.close');ws.close();}
