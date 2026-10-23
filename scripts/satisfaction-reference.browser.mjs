import assert from "node:assert/strict";
import fs from "node:fs/promises";
const target = await (
  await fetch("http://127.0.0.1:9226/json/new?about:blank", { method: "PUT" })
).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let id = 0;
const pending = new Map(),
  errors = [];
function cmd(method, params = {}) {
  return new Promise((resolve, reject) => {
    const n = ++id;
    pending.set(n, { resolve, reject });
    ws.send(JSON.stringify({ id: n, method, params }));
  });
}
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.id) {
    const p = pending.get(m.id);
    pending.delete(m.id);
    m.error ? p.reject(m.error) : p.resolve(m.result);
  }
  if (m.method === "Runtime.exceptionThrown")
    errors.push(m.params.exceptionDetails.text);
});
async function ev(expression) {
  const r = await cmd("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (r.exceptionDetails) throw Error(r.exceptionDetails.text);
  return r.result.value;
}
async function wait(expression) {
  for (let i = 0; i < 150; i++) {
    try {
      if (await ev(expression)) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw Error("Timed out: " + expression);
}
async function screenshot(name) {
  const r = await cmd("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: true,
  });
  await fs.writeFile("tmp/" + name + ".png", Buffer.from(r.data, "base64"));
}
try {
  await cmd("Runtime.enable");
  await cmd("Page.enable");
  await cmd("Network.enable");
  await cmd("Emulation.setDeviceMetricsOverride", {
    width: 1536,
    height: 1100,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await cmd("Page.navigate", { url: "http://127.0.0.1:24456/hrms/dashboard" });
  await wait(
    `!![...document.querySelectorAll('[role=tab]')].find(e=>e.textContent.includes('Satisfaction'))`,
  );
  await ev(
    `[...document.querySelectorAll('[role=tab]')].find(e=>e.textContent.includes('Satisfaction')).dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}))`,
  );
  await wait(`document.body.innerText.includes('Overall eNPS Advocacy')`);
  await ev(`document.querySelector('#dashboard-survey-round').click()`);
  await wait(
    `!![...document.querySelectorAll('[role=option]')].find(e=>e.textContent.includes('Reference eNPS'))`,
  );
  await ev(
    `[...document.querySelectorAll('[role=option]')].find(e=>e.textContent.includes('Reference eNPS')).click()`,
  );
  await wait(
    `document.querySelector('[data-section="enps-culture"]')?.innerText.includes('%') && document.body.innerText.includes('Survey round: eNPS QA') && document.body.innerText.includes('+72')`,
  );
  const headings = await ev(
    `[...document.querySelector('[role=tabpanel][data-state=active]').querySelectorAll('h2')].map(e=>e.innerText)`,
  );
  assert.equal(headings.filter((h) => /^[1-7]/.test(h)).length, 7);
  assert.equal(
    await ev(`document.querySelectorAll('[data-section]').length`),
    9,
  );
  assert.equal(await ev(`!!document.querySelector('input[type=file]')`), false);
  assert.equal(
    await ev(
      `document.querySelector('[role=tabpanel][data-state=active]').innerText.includes('Yet to Respond')`,
    ),
    false,
  );
  assert.equal(
    await ev(
      `document.querySelector('[role=tabpanel][data-state=active]').innerText.includes('PRIVATE')`,
    ),
    false,
  );
  assert.equal(
    await ev(
      `document.querySelector('[data-metric=\"enps-responses\"]').textContent==='18' && document.querySelector('[data-metric=\"esi-responses\"]').textContent==='18'`,
    ),
    true,
  );
  assert.equal(
    await ev(
      `Array.from(document.querySelectorAll('[data-section]')).every(e=>e.innerText.includes('%')&&!e.innerText.includes('No valid question-level'))`,
    ),
    true,
  );
  assert.equal(
    await ev(
      `document.querySelector('[role=tabpanel][data-state=active]').innerText.includes('Anonymous questionnaire submissions cannot establish unique employees.')`,
    ),
    true,
  );
  assert.equal(
    await ev(
      `document.querySelector('[role=tabpanel][data-state=active]').innerText.includes('No verified eligible workforce is recorded for this survey period')`,
    ),
    true,
  );
  await screenshot("satisfaction-reference-desktop");
  await cmd("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  });
  await screenshot("satisfaction-reference-mobile");
  assert.equal(
    await ev(`document.documentElement.scrollWidth > innerWidth+1`),
    false,
  );
  await ev(`document.querySelector('#dashboard-survey-round').click()`);
  await wait(
    `!![...document.querySelectorAll('[role=option]')].find(e=>e.textContent.includes('Department QA'))`,
  );
  await ev(
    `[...document.querySelectorAll('[role=option]')].find(e=>e.textContent.includes('Department QA')).click()`,
  );
  await wait(
    `document.querySelector('[role=tabpanel][data-state=active]').innerText.includes('At least two category scores are needed')`,
  );
  assert.equal(
    await ev(
      `document.querySelector('[role=tabpanel][data-state=active]').innerText.includes('Highest recorded satisfaction')`,
    ),
    false,
  );
  assert.equal(
    await ev(
      `document.querySelector('[role=tabpanel][data-state=active]').innerText.includes('Lowest recorded satisfaction')`,
    ),
    false,
  );
  await cmd("Page.navigate", {
    url: "http://127.0.0.1:24456/hrms/satisfaction",
  });
  await wait(
    `document.body?.innerText.includes('Import satisfaction results')`,
  );
  assert.equal(
    await ev(`document.querySelectorAll('input[type=file]').length`),
    1,
  );
  await ev(`document.querySelector('[role=combobox]').click()`);
  await wait(
    `!![...document.querySelectorAll('[role=option]')].find(e=>e.textContent.includes('Reference eNPS'))`,
  );
  await ev(
    `[...document.querySelectorAll('[role=option]')].find(e=>e.textContent.includes('Reference eNPS')).click()`,
  );
  const root = await cmd("DOM.getDocument");
  const input = await cmd("DOM.querySelector", {
    nodeId: root.root.nodeId,
    selector: "input[type=file]",
  });
  await cmd("DOM.setFileInputFiles", {
    nodeId: input.nodeId,
    files: [
      process.cwd() +
        "/employee-satisfaction-data/LENOG_eNPS_Organized_Import_Data.xlsx",
    ],
  });
  await wait(`document.body.innerText.includes('18 duplicates')`);
  assert.equal(
    await ev(
      `[...document.querySelectorAll('button')].find(e=>e.textContent.includes('Confirm import'))?.disabled`,
    ),
    true,
  );
  await screenshot("satisfaction-reference-import-duplicates");
  await ev(
    `[...document.querySelectorAll('button')].find(e=>e.textContent.includes('Cancel preview')).click()`,
  );
  await ev(
    `[...document.querySelectorAll('button')].find(e=>e.textContent.includes('Record Response')).click()`,
  );
  await wait(
    `document.querySelector('[role=dialog]')?.innerText.includes('Department')`,
  );
  assert.equal(
    await ev(
      `document.querySelector('[role=dialog]').innerText.includes('Employee identity is never collected')`,
    ),
    true,
  );
  assert.equal(
    await ev(
      `document.querySelector('[role=dialog]').innerText.includes('Synthetic QA')`,
    ),
    false,
  );
  assert.equal(
    await ev(
      `document.querySelector('[role=dialog]').innerText.includes('I am proud to work for our company')`,
    ),
    true,
  );
  await screenshot("satisfaction-reference-anonymous-form");
  assert.deepEqual(errors, []);
  console.log(
    "PASS: Chromium desktop/mobile; seven dashboard sections; nine donuts; sidebar-only import; Department-only original questionnaire form; confidential text absent; no page overflow or runtime errors.",
  );
} catch (e) {
  await screenshot("satisfaction-reference-failure");
  console.error((await ev("document.body.innerText")).slice(-1800));
  throw e;
} finally {
  await cmd("Page.close").catch(() => {});
  ws.close();
}
