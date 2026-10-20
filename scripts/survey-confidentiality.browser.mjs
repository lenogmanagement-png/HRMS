import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
const requireApp = createRequire(
  process.cwd() + "/artifacts/data-app/package.json",
);
const XLSX = requireApp("xlsx");
const target = await (
  await fetch("http://127.0.0.1:9223/json/new?about:blank", { method: "PUT" })
).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let id = 0,
  role = "hr";
const pending = new Map(),
  errors = [],
  requests = [];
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
  if (m.method === "Fetch.requestPaused") {
    const p = m.params;
    try {
      const u = new URL(p.request.url);
      requests.push({ path: u.pathname + u.search, method: p.request.method });
      let response;
      if (u.pathname === "/api/auth/sso/config")
        response = new Response(
          JSON.stringify({ enabled: false, portalUrl: null }),
          { status: 200 },
        );
      else
        response = await fetch(
          "http://127.0.0.1:8083" + u.pathname.replace(/^\/api/, "") + u.search,
          {
            method: p.request.method,
            headers: {
              "content-type": "application/json",
              "x-test-role": role,
            },
            ...(p.request.postData ? { body: p.request.postData } : {}),
          },
        );
      const body = await response.text();
      if (response.status >= 500)
        errors.push(`${response.status}: ${u.pathname} ${body.slice(0, 160)}`);
      await cmd("Fetch.fulfillRequest", {
        requestId: p.requestId,
        responseCode: response.status,
        responseHeaders: [{ name: "content-type", value: "application/json" }],
        body: Buffer.from(body).toString("base64"),
      });
    } catch (e) {
      errors.push(String(e));
      await cmd("Fetch.failRequest", {
        requestId: p.requestId,
        errorReason: "Failed",
      });
    }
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
  throw Error("Timeout " + expression + "\n" + JSON.stringify(errors));
}
async function shot(name) {
  await fs.writeFile(
    `tmp/satisfaction-import-${name}.png`,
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
async function selectRound(text) {
  await ev(`document.querySelector('#dashboard-survey-round').click()`);
  await wait(`document.querySelector('[role="option"]')`);
  await ev(
    `[...document.querySelectorAll('[role="option"]')].find(o=>o.textContent.includes(${JSON.stringify(text)})).click()`,
  );
  await wait(
    `document.querySelector('#dashboard-survey-round').textContent.includes(${JSON.stringify(text)})`,
  );
}

const section = `document.querySelector('[aria-label="Excel survey import"]')`;
async function browse(path) {
  const root = await cmd("DOM.getDocument");
  const node = await cmd("DOM.querySelector", {
    nodeId: root.root.nodeId,
    selector: 'input[aria-label="Upload satisfaction Excel file"]',
  });
  await cmd("DOM.setFileInputFiles", { nodeId: node.nodeId, files: [path] });
}
const keys = [
  "enps_culture_v1",
  "enps_teamwork_v1",
  "enps_growth_v1",
  "enps_rewards_v1",
  "esi_leadership_v1",
  "esi_environment_v1",
  "esi_client_v1",
  "esi_role_v1",
];
function file(id, nps, rating, type) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet([
      {
        responseId: id,
        npsScore: nps,
        esiScore: rating,
        ...Object.fromEntries(keys.map((k) => [k, rating])),
      },
    ]),
    "Responses",
  );
  return XLSX.write(wb, { bookType: type, type: "buffer" });
}
async function tab() {
  await wait(`document.querySelector('[role="tab"]')`);
  await ev(
    `[...document.querySelectorAll('[role="tab"]')].find(b=>b.textContent.includes('Satisfaction')).dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0,ctrlKey:false}))`,
  );
  await wait(`document.querySelector('#dashboard-survey-round')`);
}
try {
  await cmd("Runtime.enable");
  await cmd("Page.enable");
  await cmd("DOM.enable");
  await cmd("Network.deleteCookies", { name: "session", url: "http://127.0.0.1:24454" });
  // No Fetch interception: browser uses Vite's isolated runtime proxy and real Express sessions.
  await cmd("Page.navigate", { url: "http://127.0.0.1:24454/dev-login" });
  await wait(`document.querySelector('#dev-code')`);
  const login = await ev(
    `(async()=>{const r=await fetch('/api/auth/dev/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({code:'isolated-verification-only',email:'hr@verification.example.test'})});return r.status})()`,
  );
  assert.equal(login, 200);
  const round = await ev(
    `(async()=>{const r=await fetch('/api/hrms/survey/rounds',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:'Full Session E2E',periodLabel:'FullE2E',status:'open'})});return await r.json()})()`,
  );
  assert.ok(round.id);
  await cmd("Page.navigate", { url: "http://127.0.0.1:24454/hrms/dashboard" });
  await tab();
  await selectRound("Full Session E2E");
  await wait(`${section}`);
  const xlsx = file("real-browser-xlsx", 10, 5, "xlsx").toString("base64");
  await ev(
    `(()=>{window.__fullNoReload='same';const d=new DataTransfer();d.items.add(new File([Uint8Array.from(atob(${JSON.stringify(xlsx)}),c=>c.charCodeAt(0))],'real.xlsx'));${section}.querySelector('[class*="border-dashed"]').dispatchEvent(new DragEvent('drop',{bubbles:true,dataTransfer:d}));})()`,
  );
  await wait(`${section}.textContent.includes('1 ready')`);
  await ev(
    `[...${section}.querySelectorAll('button')].find(b=>b.textContent.includes('Confirm import')).click()`,
  );
  await wait(
    `${section}.textContent.includes('1 records successfully imported')`,
  );
  await wait(
    `[...document.querySelectorAll('[data-section]')].every(c=>c.textContent.includes('100%'))`,
  );
  const path = "/tmp/lenog-import-verification/real.xls";
  await fs.writeFile(path, file("real-browser-xls", 0, 1, "xls"));
  await browse(path);
  await wait(`${section}.textContent.includes('1 ready')`);
  await ev(
    `[...${section}.querySelectorAll('button')].find(b=>b.textContent.includes('Confirm import')).click()`,
  );
  await wait(
    `${section}.textContent.includes('1 records successfully imported')`,
  );
  await wait(
    `document.querySelector('[data-section="enps-advocacy"]').textContent.includes('50%')`,
  );
  await wait(
    `[...document.querySelectorAll('[data-section]')].filter(c=>c.textContent.includes('60%')).length===8`,
  );
  for (const [label, value] of [
    ["ENP Score", "0"],
    ["ESI Score", "3.0"],
    ["Respondents", "2"],
    ["Response Rate", "20%"],
    ["Promoters", "1"],
    ["Detractors", "1"],
  ])
    await wait(
      `(()=>{const p=[...document.querySelectorAll('[role="tabpanel"][data-state="active"] p')].find(p=>p.textContent.trim()===${JSON.stringify(label)});return p?.nextElementSibling?.textContent.trim()===${JSON.stringify(value)}})()`,
    );
  assert.equal(await ev(`window.__fullNoReload`), "same");
  await browse(path);
  await wait(`${section}.textContent.includes('0 ready')`);
  assert.ok(
    await ev(
      `[...${section}.querySelectorAll('button')].find(b=>b.textContent.includes('Confirm import')).disabled`,
    ),
  );
  assert.equal(await ev(`(async()=>{const r=await fetch('/api/hrms/survey/rounds',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:'Sparse section answers',periodLabel:'Sparse section answers',status:'open'})});const round=await r.json();for(let i=0;i<4;i++){const response=await fetch('/api/hrms/survey/responses',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({roundId:round.id,departmentId:1,npsScore:10,esiScore:4,sectionAnswers:i===0?{esi_role_v1:5}:{}})});if(response.status!==201)return response.status;}return 201})()`), 201);
  const viewer = await ev(
    `(async()=>{const r=await fetch('/api/auth/dev/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({code:'isolated-verification-only',email:'viewer@verification.example.test'})});return r.status})()`,
  );
  assert.equal(viewer, 200);
  await cmd("Page.navigate", { url: "http://127.0.0.1:24454/hrms/dashboard" });
  await tab();
  assert.equal(await ev(`!!${section}`), false);
  await selectRound("Privacy 1");
  await ev(
    `document.querySelector('label:has(span) [role="combobox"]').click()`,
  );
  await wait(`document.querySelector('[role="option"]')`);
  await ev(
    `[...document.querySelectorAll('[role="option"]')].find(o=>o.textContent.includes('Synthetic QA')).click()`,
  );
  await wait(
    `[...document.querySelectorAll('[data-section]')].every(c=>c.textContent.includes('No data available.'))`,
  );
  const exposed = await ev(
    `Object.fromEntries(['ENP Score','ESI Score','Respondents','Promoters','Detractors'].map(label=>{const p=[...document.querySelectorAll('[role="tabpanel"][data-state="active"] p')].find(p=>p.textContent.trim()===label);return [label,p?.nextElementSibling?.textContent.trim()]}))`,
  );
  console.log(
    "PASS: actual Developer View browser with real session cookies, no API interception, NEW .xlsx drag/drop and .xls browse imports both saved, all nine charts and six cards update without reload, duplicates blocked, actual view-only account cannot see importer.",
  );
  for (const label of Object.keys(exposed))
    assert.equal(
      exposed[label],
      "—",
      label + " must not expose a sparse department",
    );
  assert.ok(
    await ev(
      `document.body.textContent.includes('at least 4 valid responses per measure')`,
    ),
  );
  for (const [roundName, expected] of [
    [
      "Privacy 0",
      {
        "ENP Score": "—",
        "ESI Score": "—",
        Respondents: "—",
        "Response Rate": "—",
        Promoters: "—",
        Detractors: "—",
      },
    ],
    [
      "Privacy 3",
      {
        "ENP Score": "—",
        "ESI Score": "—",
        Respondents: "—",
        "Response Rate": "—",
        Promoters: "—",
        Detractors: "—",
      },
    ],
    [
      "Privacy 4",
      {
        "ENP Score": "100",
        "ESI Score": "4.0",
        Respondents: "4",
        "Response Rate": "40%",
        Promoters: "4",
        Detractors: "0",
      },
    ],
    [
      "Sparse NPS",
      {
        "ENP Score": "—",
        "ESI Score": "4.0",
        Respondents: "4",
        Promoters: "—",
        Detractors: "—",
      },
    ],
    [
      "Sparse ESI",
      {
        "ENP Score": "100",
        "ESI Score": "—",
        Respondents: "4",
        Promoters: "4",
        Detractors: "0",
      },
    ],
  ]) {
    await selectRound(roundName);
    for (const [label, value] of Object.entries(expected))
      await wait(
        `(()=>{const p=[...document.querySelectorAll('[role="tabpanel"][data-state="active"] p')].find(p=>p.textContent.trim()===${JSON.stringify(label)});return p?.nextElementSibling?.textContent.trim()===${JSON.stringify(value)}})()`,
      );
  }
  // Verify each donut independently, with both real account permission sets.
  for (const email of ["hr@verification.example.test", "viewer@verification.example.test"]) {
    assert.equal(await ev(`(async()=>{const r=await fetch('/api/auth/dev/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({code:'isolated-verification-only',email:${JSON.stringify(email)}})});return r.status})()`), 200);
    await cmd("Page.navigate", { url: "http://127.0.0.1:24454/hrms/dashboard" });
    await tab();
    assert.equal(await ev(`!!${section}`), email.startsWith("hr@"));
    await ev(`document.querySelector('label:has(span) [role="combobox"]').click()`);
    await wait(`document.querySelector('[role="option"]')`);
    await ev(`[...document.querySelectorAll('[role="option"]')].find(o=>o.textContent.includes('Synthetic QA')).click()`);
    for (const [name, nps, esi, respondents, advocacy, roleScore] of [
      ["Privacy 0", "—", "—", "—", null, null],
      ["Privacy 1", "—", "—", "—", null, null],
      ["Privacy 3", "—", "—", "—", null, null],
      ["Privacy 4", "100", "4.0", "4", 100, 80],
      ["Sparse NPS", "—", "4.0", "4", null, 80],
      ["Sparse ESI", "100", "—", "4", 100, 80],
      ["Sparse section answers", "100", "4.0", "4", 100, null],
      ["Historical aggregate", "—", "—", "—", null, null],
    ]) {
      await selectRound(name);
      for (const [label, value] of [["ENP Score", nps], ["ESI Score", esi], ["Respondents", respondents], ["Response Rate", respondents === "—" ? "—" : "40%"], ["Promoters", nps === "—" ? "—" : "4"], ["Detractors", nps === "—" ? "—" : "0"]])
        await wait(`(()=>{const p=[...document.querySelectorAll('[role="tabpanel"][data-state="active"] p')].find(p=>p.textContent.trim()===${JSON.stringify(label)});return p?.nextElementSibling?.textContent.trim()===${JSON.stringify(value)}})()`);
      await wait(`(()=>{const cards=[...document.querySelectorAll('[data-section]')];return cards.length===9&&cards.every(c=>{const value=c.dataset.section==='enps-advocacy'?${JSON.stringify(advocacy)}:c.dataset.section==='esi-role'?${JSON.stringify(roleScore)}:null;return value===null?c.textContent.includes('No data available.')&&!c.querySelector('circle[pathLength]'):c.textContent.includes(value+'%')&&!!c.querySelector('circle[pathLength]')})})()`);
      const api = await ev(`(async()=>{const rounds=await(await fetch('/api/hrms/survey/rounds')).json();const r=rounds.find(r=>r.name===${JSON.stringify(name)});return await(await fetch('/api/hrms/survey/rounds/'+r.id+'/sections?departmentId=1')).json()})()`);
      assert.ok(api.filter(s=>!s.reportable).every(s=>s.percentage===null&&s.respondents===null&&s.answers===null));
      if (name === "Privacy 1") await shot(email.startsWith("hr@") ? "confidentiality-hr" : "confidentiality-viewer");
    }
  }
  await cmd("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 1000,
    deviceScaleFactor: 1,
    mobile: true,
  });
  assert.ok(
    await ev(`document.documentElement.scrollWidth<=window.innerWidth`),
  );
  await shot("confidentiality-mobile");
  console.log(
    "PASS: real-session HR and view-only confidentiality at 0/1/3/4 responses, sparse answers, historical results, six summary cards, all nine donut charts and redacted API metadata; mobile layout.",
  );
  assert.deepEqual(errors, []);
} finally {
  ws.close();
}
