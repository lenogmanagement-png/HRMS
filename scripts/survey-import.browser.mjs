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
const browserId = "browser-anon-" + Date.now();
const beforeDashboard = await (
  await fetch("http://127.0.0.1:8083/hrms/dashboard?surveyRoundId=2")
).json();
const section = `document.querySelector('[aria-label="Excel survey import"]')`;
async function browse(path) {
  const root = await cmd("DOM.getDocument");
  const node = await cmd("DOM.querySelector", {
    nodeId: root.root.nodeId,
    selector: 'input[aria-label="Upload satisfaction Excel file"]',
  });
  await cmd("DOM.setFileInputFiles", { nodeId: node.nodeId, files: [path] });
}
function sheetData() {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    book,
    XLSX.utils.json_to_sheet([
      {
        responseId: browserId,
        npsScore: 10,
        esiScore: 4,
        enps_culture_v1: 4,
        enps_teamwork_v1: 4,
        enps_growth_v1: 4,
        enps_rewards_v1: 4,
        esi_leadership_v1: 4,
        esi_environment_v1: 4,
        esi_client_v1: 4,
        esi_role_v1: 4,
      },
      { responseId: "browser-invalid", npsScore: 15, esiScore: 4 },
    ]),
    "Responses",
  );
  return XLSX.write(book, { bookType: "xlsx", type: "buffer" });
}
try {
  await fs.mkdir("tmp/survey-import-downloads", { recursive: true });
  await fs.writeFile("tmp/survey-import-browser.xlsx", sheetData());
  await fs.writeFile("tmp/survey-import-wrong.txt", "bad");
  await cmd("Runtime.enable");
  await cmd("Page.enable");
  await cmd("DOM.enable");
  await cmd("Fetch.enable", { patterns: [{ urlPattern: "*/api/*" }] });
  await cmd("Browser.setDownloadBehavior", {
    behavior: "allow",
    downloadPath: process.cwd() + "/tmp/survey-import-downloads",
  });
  await cmd("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 1100,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await cmd("Page.navigate", { url: "http://127.0.0.1:24453/hrms/dashboard" });
  await wait(`document.querySelector('[role="tab"]')`);
  await ev(
    `[...document.querySelectorAll('[role="tab"]')].find(b=>b.textContent.includes('Satisfaction')).dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0,ctrlKey:false}))`,
  );
  await wait(`document.querySelector('#dashboard-survey-round')`);
  await selectRound("Import QA");
  await wait(`${section}`);
  assert.equal(
    await ev(`document.querySelectorAll('[data-section]').length`),
    9,
  );
  await ev(
    `[...${section}.querySelectorAll('button')].find(b=>b.textContent.includes('Download Excel Template')).click()`,
  );
  for (let i = 0; i < 50; i++) {
    if (
      (await fs.readdir("tmp/survey-import-downloads")).includes(
        "LENOG_Satisfaction_Template.xlsx",
      )
    )
      break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const template = XLSX.readFile(
    "tmp/survey-import-downloads/LENOG_Satisfaction_Template.xlsx",
  );
  assert.equal(template.SheetNames[0], "Responses");
  assert.equal(
    XLSX.utils.sheet_to_json(template.Sheets.Responses, { header: 1 })[0]
      .length,
    13,
  );
  await browse(process.cwd() + "/tmp/survey-import-wrong.txt");
  await wait(`${section}.textContent.includes('Choose an Excel')`);
  await browse(process.cwd() + "/tmp/survey-import-browser.xlsx");
  await wait(`${section}.textContent.includes('1 ready')`);
  assert.ok(await ev(`${section}.textContent.includes('1 invalid')`));
  assert.equal(
    requests.filter((r) => r.path.endsWith("/confirm")).length,
    0,
    "Preview must not confirm",
  );
  assert.ok(await ev(`${section}.textContent.includes('Traditional eNPS')`));
  await shot("developer-preview");
  await cmd("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 1000,
    deviceScaleFactor: 1,
    mobile: true,
  });
  assert.ok(
    await ev(`document.documentElement.scrollWidth<=window.innerWidth`),
  );
  await shot("developer-mobile");
  await ev(
    `[...${section}.querySelectorAll('button')].find(b=>b.textContent.includes('Confirm import')).click()`,
  );
  await wait(
    `${section}.textContent.includes('1 records successfully imported')`,
  );
  const expectedSections = await (
    await fetch("http://127.0.0.1:8083/hrms/survey/rounds/2/sections")
  ).json();
  const expectedAdvocacy = expectedSections.find(
    (s) => s.id === "enps-advocacy",
  ).percentage;
  await wait(
    `document.querySelector('[data-section="enps-advocacy"]').textContent.includes('${expectedAdvocacy}%')`,
  );
  const updated = await (
    await fetch("http://127.0.0.1:8083/hrms/dashboard?surveyRoundId=2")
  ).json();
  assert.equal(
    updated.satisfaction.latest.responses,
    beforeDashboard.satisfaction.latest.responses + 1,
  );
  await browse(process.cwd() + "/tmp/survey-import-browser.xlsx");
  await wait(`${section}.textContent.includes('0 ready')`);
  assert.ok(
    await ev(
      `[...${section}.querySelectorAll('button')].find(b=>b.textContent.includes('Confirm import')).disabled`,
    ),
  );
  // Exercise the actual drag/drop event with Excel bytes.
  const b64 = sheetData().toString("base64");
  await ev(
    `(()=>{const bytes=Uint8Array.from(atob(${JSON.stringify(b64)}),c=>c.charCodeAt(0));const transfer=new DataTransfer();transfer.items.add(new File([bytes],'drop.xlsx',{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));${section}.querySelector('[class*="border-dashed"]').dispatchEvent(new DragEvent('drop',{bubbles:true,dataTransfer:transfer}));})()`,
  );
  await wait(`${section}.textContent.includes('Preview: drop.xlsx')`);
  await selectRound("Historical QA");
  assert.ok(await ev(`${section}.querySelector('input').disabled`));
  assert.ok(!(await ev(`${section}.textContent.includes('Confirm import')`)));
  role = "viewer";
  await cmd("Page.navigate", { url: "http://127.0.0.1:24453/hrms/dashboard" });
  await wait(`document.querySelector('[role="tab"]')`);
  await ev(
    `[...document.querySelectorAll('[role="tab"]')].find(b=>b.textContent.includes('Satisfaction')).dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0,ctrlKey:false}))`,
  );
  await wait(`document.querySelectorAll('[data-section]').length===9`);
  assert.equal(await ev(`!!${section}`), false);
  assert.deepEqual(errors, []);
  console.log(
    "PASS: Developer View Excel template download, browse and drag/drop, errors, preview-before-confirm, real save and chart refresh, repeat upload prevention, closed round guard, mobile layout and view-only UI. All API calls used synthetic local QA storage.",
  );
} finally {
  ws.close();
}
