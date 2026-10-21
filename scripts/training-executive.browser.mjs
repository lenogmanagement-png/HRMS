import assert from "node:assert/strict";
import fs from "node:fs/promises";
const target = await (
  await fetch("http://127.0.0.1:9228/json/new?about:blank", { method: "PUT" })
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
  throw Error("Timeout: " + expression);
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
    width: 1440,
    height: 1000,
    deviceScaleFactor: 1,
    mobile: false,
  });
  for (const year of [2024, 2025, 2026, 2027, 2030]) {
    await cmd("Page.navigate", {
      url: `http://127.0.0.1:24458/hrms/training?tab=targets&year=${year}`,
    });
    await wait(
      `document.querySelector('[role=tabpanel][data-state=active] tbody')?.innerText.includes('C-Level')`,
    );
    const rows = await ev(
      `[...document.querySelectorAll('[role=tabpanel][data-state=active] tbody tr')].map(r=>({name:r.cells[0].innerText,value:r.querySelector('input')?.value}))`,
    );
    assert.equal(
      rows.some((r) => r.name === "CEO"),
      false,
    );
    assert.equal(rows.filter((r) => r.name === "C-Level").length, 1);
    assert.equal(rows.find((r) => r.name === "C-Level").value, "40");
    assert.equal(
      await ev(
        `document.querySelector('[role=tabpanel][data-state=active] [role=combobox]').innerText.trim()`,
      ),
      String(year),
    );
    if (year === 2026) await screenshot("training-executive-targets");
  }
  await cmd("Page.navigate", { url: "http://127.0.0.1:24458/hrms/dashboard" });
  await wait(
    `!![...document.querySelectorAll('[role=tab]')].find(t=>t.textContent.includes('Training'))`,
  );
  await ev(
    `[...document.querySelectorAll('[role=tab]')].find(t=>t.textContent.includes('Training')).dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}))`,
  );
  await wait(
    `document.body.innerText.toLowerCase().includes('target vs actual training hours by department') && document.querySelectorAll('.recharts-wrapper').length>0`,
  );
  await wait(
    `!![...document.querySelectorAll('.recharts-cartesian-axis-tick text')].find(t=>t.textContent==='C-Level')`,
  );
  assert.equal(
    await ev(
      `[...document.querySelectorAll('.recharts-cartesian-axis-tick text')].some(t=>t.textContent==='CEO')`,
    ),
    false,
  );
  assert.equal(
    await ev(
      `[...document.querySelectorAll('.recharts-wrapper')].every(chart=>[...chart.querySelectorAll('.recharts-xAxis .recharts-cartesian-axis-tick text')].filter(t=>t.textContent==='C-Level').length<=1)`,
    ),
    true,
  );
  await screenshot("training-executive-dashboard");
  await cmd("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  });
  await screenshot("training-executive-mobile");
  assert.equal(
    await ev("document.documentElement.scrollWidth > innerWidth+1"),
    false,
  );
  await cmd("Network.setExtraHTTPHeaders", {
    headers: { "x-qa-role": "viewer" },
  });
  await cmd("Page.navigate", {
    url: "http://127.0.0.1:24458/hrms/training?tab=targets&year=2026",
  });
  await wait(
    `document.querySelector('[role=tabpanel][data-state=active] tbody')?.innerText.includes('C-Level')`,
  );
  assert.equal(
    await ev(
      `[...document.querySelectorAll('[role=tabpanel][data-state=active] tbody input')].every(e=>e.disabled)`,
    ),
    true,
  );
  assert.deepEqual(errors, []);
  console.log(
    "PASS: Developer View targets in 2024/2025/2026/2027/2030; one C-Level row, no CEO row, retained 40-hour target; dashboard executive chart labels once per chart; view-only access; mobile layout; no runtime exceptions.",
  );
} catch (e) {
  await screenshot("training-executive-failure");
  console.error((await ev("document.body?.innerText")).slice(-1700));
  throw e;
} finally {
  await cmd("Page.close").catch(() => {});
  ws.close();
}
