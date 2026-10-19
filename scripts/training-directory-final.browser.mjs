/** Full Developer View interactions against actual HTTP routes in a dedicated synthetic PostgreSQL schema.
 * Launched by TRAINING_FINAL_BROWSER=1 node scripts/training-attendance.integration.mjs.
 * Every /api request is intercepted; none reach the application database.
 */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
const base = process.env.TRAINING_FINAL_QA_API;
assert.match(base ?? "", /^http:\/\/127\.0\.0\.1:\d+$/);
const target = await (
  await fetch("http://127.0.0.1:9222/json/new?about:blank", { method: "PUT" })
).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let id = 0,
  viewer = false,
  navigations = 0;
const pending = new Map(),
  errors = [],
  requests = [];
function cmd(method, params = {}) {
  return new Promise((resolve, reject) => {
    const key = ++id;
    pending.set(key, { resolve, reject });
    ws.send(JSON.stringify({ id: key, method, params }));
  });
}
const jsonHeaders = [{ name: "content-type", value: "application/json" }];
ws.addEventListener("message", async (event) => {
  const message = JSON.parse(event.data);
  if (message.id) {
    const p = pending.get(message.id);
    pending.delete(message.id);
    message.error ? p.reject(message.error) : p.resolve(message.result);
  }
  if (message.method === "Runtime.exceptionThrown")
    errors.push(message.params.exceptionDetails.text);
  if (
    message.method === "Page.frameNavigated" &&
    !message.params.frame.parentId
  )
    navigations++;
  if (message.method !== "Fetch.requestPaused") return;
  const paused = message.params,
    request = paused.request,
    url = new URL(request.url);
  requests.push({ path: url.pathname + url.search, method: request.method });
  try {
    let body,
      headers = jsonHeaders,
      status = 200;
    if (url.pathname === "/api/auth/me")
      body = Buffer.from(
        JSON.stringify({
          user: {
            id: 1,
            firstName: "Synthetic",
            lastName: "QA",
            email: "qa@example.test",
            role: "user",
            status: "approved",
            moduleAccess: ["hrms"],
            moduleViewOnly: viewer ? ["hrms"] : [],
          },
        }),
      );
    else if (url.pathname === "/api/auth/sso/config")
      body = Buffer.from(JSON.stringify({ enabled: false, portalUrl: null }));
    else if (url.pathname === "/api/hrms/employees")
      body = Buffer.from(
        JSON.stringify([
          {
            id: 1,
            empCode: "QA-01",
            fullName: "Isolated repeat attendance",
            departmentName: "Synthetic QA",
          },
          {
            id: 2,
            empCode: "QA-02",
            fullName: "Isolated separate employee",
            departmentName: "Synthetic QA",
          },
          {
            id: 3,
            empCode: "QA-03",
            fullName: "Alice Tan",
            departmentName: "Technical QA",
          },
          {
            id: 4,
            empCode: "QA-04",
            fullName: "Unassigned Learner",
            departmentName: null,
          },
        ]),
      );
    else if (url.pathname === "/api/hrms/departments")
      body = Buffer.from(
        JSON.stringify([
          { id: 10, name: "Synthetic QA" },
          { id: 20, name: "Technical QA" },
        ]),
      );
    else {
      assert.match(
        url.pathname,
        /^\/api\/hrms\/(?:training(?:\/|$)|courses(?:\/|$)|dashboard\/targets$)/,
        "Only isolated training API access is allowed",
      );
      const postBody =
        request.postData ??
        (request.hasPostData
          ? (
              await cmd("Network.getRequestPostData", {
                requestId: paused.networkId,
              })
            ).postData
          : undefined);
      const contentType = Object.entries(request.headers).find(
        ([k]) => k.toLowerCase() === "content-type",
      )?.[1];
      const response = await fetch(
        base + url.pathname.replace(/^\/api/, "") + url.search,
        {
          method: request.method,
          headers: {
            ...(contentType ? { "content-type": contentType } : {}),
            "x-qa-role": viewer ? "viewer" : "hr",
          },
          ...(["GET", "HEAD"].includes(request.method)
            ? {}
            : { body: postBody }),
        },
      );
      status = response.status;
      body = Buffer.from(await response.arrayBuffer());
      headers = [
        {
          name: "content-type",
          value: response.headers.get("content-type") ?? "application/json",
        },
        {
          name: "cache-control",
          value: response.headers.get("cache-control") ?? "no-store",
        },
      ];
      if (url.pathname === "/api/hrms/training/directory")
        assert.match(
          response.headers.get("cache-control") ?? "",
          /private, no-store/,
        );
      if (status >= 400 && !(viewer && status === 403))
        throw Error(
          `Isolated API ${status}: ${url.pathname}: ${body.toString()}`,
        );
    }
    await cmd("Fetch.fulfillRequest", {
      requestId: paused.requestId,
      responseCode: status,
      responseHeaders: headers,
      body: body.toString("base64"),
    });
  } catch (error) {
    errors.push(String(error));
    await cmd("Fetch.failRequest", {
      requestId: paused.requestId,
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
  for (let i = 0; i < 120; i++) {
    if (await ev(`!!(${expression})`)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw Error(
    `Timeout: ${expression}; ${JSON.stringify(errors)}; ${await ev("document.body.innerText")}`,
  );
}
async function clickText(text, scope = "document") {
  await ev(
    `(()=>{const b=[...${scope}.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(text)});if(!b)throw Error('Missing button '+${JSON.stringify(text)});b.click()})()`,
  );
}
async function tab(name) {
  await wait(
    `[...document.querySelectorAll('[role="tab"]')].some(b=>b.textContent===${JSON.stringify(name)})`,
  );
  await ev(`[...document.querySelectorAll('[role="tab"]')].find(b=>b.textContent===${JSON.stringify(name)}).focus()`);
  await cmd("Input.dispatchKeyEvent", {type:"keyDown",key:"Enter",code:"Enter",windowsVirtualKeyCode:13,nativeVirtualKeyCode:13});
  await cmd("Input.dispatchKeyEvent", {type:"keyUp",key:"Enter",code:"Enter",windowsVirtualKeyCode:13,nativeVirtualKeyCode:13});

}
async function reload() {
  const loaded = new Promise((resolve) => {
    const listener = (event) => {
      if (JSON.parse(event.data).method === "Page.loadEventFired") {
        ws.removeEventListener("message", listener);
        resolve();
      }
    };
    ws.addEventListener("message", listener);
  });
  await cmd("Page.reload", { ignoreCache: true });
  await loaded;
}
async function directory() {
  await tab("Employee Training Directory");
  await wait(
    `document.querySelector('[aria-label="Training Name"]')&&document.querySelector('table tbody tr td')`,
  );
}
async function select(label, value) {
  await ev(
    `(()=>{const s=document.querySelector('[aria-label=${JSON.stringify(label)}]');s.value=${JSON.stringify(value)};s.dispatchEvent(new Event('change',{bubbles:true}))})()`,
  );
}
async function input(selector, value) {
  await ev(
    `(()=>{const i=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,${JSON.stringify(value)});i.dispatchEvent(new Event('input',{bubbles:true}))})()`,
  );
}
async function codes() {
  return ev(
    `[...(document.querySelector('table tbody')?.rows ?? [])].filter(r=>r.cells.length===11).map(r=>r.cells[0].textContent)`,
  );
}
async function expectCodes(expected) {
  await wait(
    `document.querySelector('table tbody') && JSON.stringify([...(document.querySelector('table tbody')?.rows ?? [])].filter(r=>r.cells.length===11).map(r=>r.cells[0].textContent))===${JSON.stringify(JSON.stringify(expected))}`,
  );
  assert.deepEqual(await codes(), expected);
}
const row = (code) =>
  `[...(document.querySelector('table tbody')?.rows ?? [])].find(r=>r.cells[0].textContent===${JSON.stringify(code)})`;
async function hours(code, value) {
  await wait(
    `${row(code)}?.cells[5].textContent===${JSON.stringify(String(value))}`,
  );
}
async function history(code) {
  await ev(`${row(code)}.cells[1].querySelector('button').click()`);
  await wait(`document.querySelector('[role="dialog"] tbody tr')`);
}
async function closeHistory() {
  await clickText("Close", `document.querySelector('[role="dialog"]')`);
  await wait(`!document.querySelector('[role="dialog"]')`);
}
async function field(label, value) {
  await ev(
    `(()=>{const l=[...document.querySelector('form').querySelectorAll('label')].find(l=>l.textContent.trim().startsWith(${JSON.stringify(label)}));const i=l.querySelector('input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,${JSON.stringify(value)});i.dispatchEvent(new Event('input',{bubbles:true}))})()`,
  );
}
async function getJson(path) {
  return (await fetch(base + path)).json();
}
const reads = (path) =>
  requests.filter((r) => r.method === "GET" && r.path.startsWith(path)).length;
try {
  await cmd("Runtime.enable");
  await cmd("Page.enable");
  await cmd("Network.enable");
  await cmd("Fetch.enable", { patterns: [{ urlPattern: "*/api/*" }] });
  await cmd("Emulation.setDeviceMetricsOverride", {
    width: 1700,
    height: 1200,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await cmd("Page.navigate", { url: "http://127.0.0.1:24452/hrms/training" });
  await cmd("Page.bringToFront");
  await directory();
  await expectCodes(["QA-01", "QA-02", "QA-03", "QA-04"]);
  const originalNavigationCount = navigations;
  assert.deepEqual(
    await ev(
      `[...document.querySelector('table thead tr').cells].map(c=>c.textContent)`,
    ),
    [
      "Employee Code",
      "Employee Name",
      "Department",
      "Position",
      "Training Hours KPI (Required Hours)",
      "Training Hours Completed",
      "KPI Progress / Remaining",
      "Certificate Received",
      "Upload File",
      "Training Date (Latest)",
      "List of Training Attended",
    ],
  );
  await input('[aria-label="Search employee training"]', " qa-01 ");
  await expectCodes(["QA-01"]);
  await input('[aria-label="Search employee training"]', " ALICE   TAN ");
  await expectCodes(["QA-03"]);
  await clickText("Clear filters");
  await select("Department", "Synthetic QA");
  await select("Training Name", "Safety training");
  await select("KPI status", "Incomplete");
  await select("Certificate status", "Yes");
  await input('[aria-label="Search employee training"]', "qa-02");
  await expectCodes(["QA-02"]);
  await input('[aria-label="Search employee training"]', "not a person");
  await expectCodes([]);
  assert.ok(
    await ev(
      `document.querySelector('table tbody').textContent.includes('No employees match')`,
    ),
  );
  await clickText("Clear filters");
  await select("Department", "__unassigned_department__");
  await expectCodes(["QA-04"]);
  await clickText("Clear filters");
  await select("Training Name", "Technical");
  await expectCodes(["QA-03"]);
  await input("#training-reporting-year", "2025");
  await expectCodes([]);
  await select("Training Name", "");
  await select("Training Name", "Historical course");
  await expectCodes(["QA-03"]);
  await hours("QA-03", 3);
  assert.equal(await ev(`${row("QA-03")}.cells[4].textContent`), "12");
  await input("#training-reporting-year", "2026");
  await expectCodes([]);
  await clickText("Clear filters");
  await expectCodes(["QA-01", "QA-02", "QA-03", "QA-04"]);
  await hours("QA-03", 7);
  // Rapid year changes must settle on the requested year, never a previous response.
  await input("#training-reporting-year", "2025");
  await input("#training-reporting-year", "2026");
  await hours("QA-01", 13.5);
  const employeeReads = reads("/api/hrms/employees");
  await history("QA-01");
  await clickText("Add training record");
  await wait(`document.querySelector('form')`);
  await field("Training Name", "Browser QA");
  await field("Training Date", "2026-03-01");
  await field("Training Duration", "2");
  await ev(
    `[...document.querySelector('form').querySelectorAll('label')].find(l=>l.textContent.includes('Certificate required')).querySelector('input').click()`,
  );
  await clickText("Save training");
  await wait(`!document.querySelector('form')`);
  await hours("QA-01", 15.5);
  assert.equal(await ev(`${row("QA-01")}.cells[7].textContent`), "No");
  await ev(
    `[...document.querySelector('[role="dialog"] tbody').rows].find(r=>r.cells[0].textContent==='Browser QA').querySelector('button').click()`,
  );
  await wait(`document.querySelector('form')`);
  await field("Training Duration", "3");
  await ev(
    `(()=>{const s=[...document.querySelector('form').querySelectorAll('label')].find(l=>l.textContent.trim().startsWith('Certificate Received')).querySelector('select');s.value='yes';s.dispatchEvent(new Event('change',{bubbles:true}))})()`,
  );
  await clickText("Save training");
  await wait(`!document.querySelector('form')`);
  await hours("QA-01", 16.5);
  assert.equal(await ev(`${row("QA-01")}.cells[7].textContent`), "Yes");
  // A real upload through the existing file control refreshes the open history.
  const pdf = Buffer.from("%PDF-1.4\nSynthetic browser QA certificate\n");
  await fs.writeFile("/tmp/lenog-final-qa.pdf", pdf);
  await cmd("DOM.getDocument");
  const remote = await cmd("Runtime.evaluate", {
    expression: `[...document.querySelector('[role="dialog"] tbody').rows].find(r=>r.cells[0].textContent==='Browser QA').querySelector('input[type=file]')`,
  });
  const node = await cmd("DOM.requestNode", {
    objectId: remote.result.objectId,
  });
  await cmd("DOM.setFileInputFiles", {
    nodeId: node.nodeId,
    files: ["/tmp/lenog-final-qa.pdf"],
  });
  await wait(
    `document.querySelector('[role="dialog"]').textContent.includes('lenog-final-qa.pdf')`,
  );
  const state = await getJson("/hrms/training/directory?year=2026");
  const uploaded = state.employees[0].history.find(
    (r) => r.trainingName === "Browser QA",
  );
  assert.deepEqual(
    Buffer.from(
      await (
        await fetch(
          base + `/hrms/training/directory/records/${uploaded.id}/document`,
        )
      ).arrayBuffer(),
    ),
    pdf,
  );
  assert.ok(
    await ev(
      `[...document.querySelector('[role="dialog"] tbody').rows].find(r=>r.cells[0].textContent==='Browser QA').querySelectorAll('a').length===2`,
    ),
  );
  await closeHistory();
  await clickText("Manage KPI in Annual Targets");
  await wait(`document.querySelector('table tbody tr input')`);
  await ev(
    `(()=>{const i=[...(document.querySelector('table tbody')?.rows ?? [])].find(r=>r.cells[0].textContent==='Synthetic QA').querySelector('input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,'20');i.dispatchEvent(new Event('input',{bubbles:true}))})()`,
  );
  await ev(
    `[...(document.querySelector('table tbody')?.rows ?? [])].find(r=>r.cells[0].textContent==='Synthetic QA').querySelector('button').click()`,
  );
  await wait(`document.body.textContent.includes('Target saved')`);
  await directory();
  await hours("QA-01", 16.5);
  await wait(`${row("QA-01")}.cells[4].textContent==='20'`);
  assert.ok(await ev(`${row("QA-01")}.cells[6].textContent.includes('82.5%')`));
  // Multiple-session attendance refreshes directory, matrix, summary and expiry lists.
  const beforeAttendance = [
    "/api/hrms/training/matrix",
    "/api/hrms/training/summary",
    "/api/hrms/training/expiring",
  ].map(reads);
  await tab("Sessions");
  await wait(
    `[...(document.querySelector('table tbody')?.rows ?? [])].some(r=>r.textContent.includes('Browser fresh attendance'))`,
  );
  await ev(
    `[...(document.querySelector('table tbody')?.rows ?? [])].find(r=>r.textContent.includes('Browser fresh attendance')).querySelector('button').click()`,
  );
  await wait(`document.querySelector('[role="dialog"]')`);
  await clickText(
    "Isolated repeat attendanceSynthetic QA",
    `document.querySelector('[role="dialog"]')`,
  );
  await clickText(
    "Isolated separate employeeSynthetic QA",
    `document.querySelector('[role="dialog"]')`,
  );
  await clickText("Record", `document.querySelector('[role="dialog"]')`);
  await wait(`!document.querySelector('[role="dialog"]')`);
  await directory();
  await hours("QA-01", 17.75);
  await hours("QA-02", 10.25);
  assert.equal(await ev(`${row("QA-01")}.cells[7].textContent`), "No");
  for (const [i, path] of [
    "/api/hrms/training/matrix",
    "/api/hrms/training/summary",
    "/api/hrms/training/expiring",
  ].entries())
    assert.ok(reads(path) > beforeAttendance[i], path);
  // The same API writer used by record imports refreshes an already open directory.
  await ev(
    `(async()=>{const api=await import('/src/lib/hrms-api.ts');await api.createTrainingRecord({employeeId:2,courseId:1,status:'completed',completedDate:'2026-05-01',hours:'1.50'})})()`,
  );
  await hours("QA-02", 11.75);
  await ev(
    `(async()=>{const api=await import('/src/lib/hrms-api.ts');await api.updateSession(7,{sessionDate:'2025-04-01'})})()`,
  );
  await hours("QA-01", 16.5);
  await hours("QA-02", 10.5);
  assert.equal(
    reads("/api/hrms/employees"),
    employeeReads,
    "Training changes must not refetch employee master data",
  );
  assert.equal(
    navigations,
    originalNavigationCount,
    "Training changes must not reload the page",
  );
  // An external authorized save becomes visible when focus returns, without reload.
  const external = await fetch(base + "/hrms/training/records", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      employeeId: 2,
      courseId: 1,
      status: "completed",
      completedDate: "2026-06-01",
      hours: "0.50",
    }),
  });
  assert.equal(external.status, 201);
  await ev(`window.dispatchEvent(new Event('visibilitychange'))`);
  await hours("QA-02", 11);
  await fs.writeFile(
    "tmp/training-directory-final-developer.png",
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
  // Permissions remain enforced after all refresh paths.
  viewer = true;
  await reload();
  await directory();
  await history("QA-01");
  assert.equal(
    await ev(
      `[...document.querySelector('[role="dialog"]').querySelectorAll('button')].some(b=>b.textContent==='Add training record'||b.textContent==='Edit')`,
    ),
    false,
  );
  await closeHistory();
  const beforeDenied = reads("/api/hrms/training/directory");
  assert.equal(
    await ev(
      `(async()=>{try{const api=await import('/src/lib/hrms-api.ts');await api.recordAttendance(7,[3]);return 'unexpected'}catch(e){return e.status}})()`,
    ),
    403,
  );
  assert.equal(reads("/api/hrms/training/directory"), beforeDenied);
  // Accelerate only the configured directory polling interval for this final test.
  await cmd("Page.addScriptToEvaluateOnNewDocument", {
    source: `const originalSetInterval=window.setInterval;window.setInterval=function(fn,delay,...args){return originalSetInterval(fn,delay===60000?500:delay,...args)}`,
  });
  await reload();
  await directory();
  const pollingBaseline = reads("/api/hrms/training/directory");
  for (
    let i = 0;
    i < 30 && reads("/api/hrms/training/directory") === pollingBaseline;
    i++
  )
    await new Promise((r) => setTimeout(r, 100));
  assert.ok(
    reads("/api/hrms/training/directory") > pollingBaseline,
    "Directory should refresh periodically while active",
  );
  assert.deepEqual(errors, []);
  console.log(
    `PASS: final Developer View + isolated real API/PostgreSQL: all original 10 columns plus KPI column; combined filters/search/year switching; save/edit/certificate/upload/target/attendance/import-writer/session-change refresh; selective cache invalidation, focus refresh and foreground polling; preserved attachment bytes, permissions, and no page reload on saves. ${requests.length} intercepted API requests, no source database access or runtime errors.`,
  );
} finally {
  await cmd("Page.close");
  ws.close();
}
