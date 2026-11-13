import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdir, readFile, readdir, writeFile, rm } from "node:fs/promises";
export async function orgChartBrowser({
  host,
  dir,
  sessions,
  request,
  ids,
  initialOnly = false,
}) {
  const probe = createServer();
  await new Promise((r) => probe.listen(0, "127.0.0.1", r));
  const port = probe.address().port;
  await new Promise((r) => probe.close(r));
  const child = spawn(
    process.env.CHROMIUM_BIN || "chromium",
    [
      "--headless",
      "--no-sandbox",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${dir}/browser`,
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  const pause = () => new Promise((r) => setTimeout(r, 100));
  let ws;
  const exceptions = [];
  let checks = 0;
  try {
    let target;
    for (let i = 0; i < 100; i++) {
      try {
        target = await (
          await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, {
            method: "PUT",
          })
        ).json();
        break;
      } catch {
        await pause();
      }
    }
    assert.ok(target?.webSocketDebuggerUrl, "Chromium failed to start");
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r, j) => {
      ws.onopen = r;
      ws.onerror = j;
    });
    let seq = 0;
    const pending = new Map();
    ws.onmessage = (event) => {
      const v = JSON.parse(event.data);
      if (v.id) {
        const p = pending.get(v.id);
        pending.delete(v.id);
        v.error ? p?.reject(Error(v.error.message)) : p?.resolve(v.result);
      }
      if (v.method === "Runtime.exceptionThrown")
        exceptions.push(
          v.params.exceptionDetails.exception?.description ??
            v.params.exceptionDetails.text,
        );
    };
    const cdp = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = ++seq;
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params }));
      });
    async function evaluate(expression) {
      const r = await cdp("Runtime.evaluate", {
        expression,
        returnByValue: true,
        awaitPromise: true,
      });
      if (r.exceptionDetails)
        throw Error(
          r.exceptionDetails.exception?.description ?? r.exceptionDetails.text,
        );
      return r.result.value;
    }
    async function wait(expression, name) {
      for (let i = 0; i < 100; i++) {
        if (await evaluate(`!!(${expression})`)) {
          checks++;
          return;
        }
        await pause();
      }
      throw Error(
        "Browser timeout: " +
          name +
          "\n" +
          (await evaluate("document.body?.innerText")),
      );
    }
    async function click(text) {
      const found = await evaluate(
        `(() => {const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(text)});if(!b||b.disabled)return false;if(b.getAttribute("role")==="tab")b.dispatchEvent(new MouseEvent("mousedown",{bubbles:true,button:0}));b.click();return true})()`,
      );
      assert.ok(found, "Button not available: " + text);
      await pause();
    }
    async function input(id, value) {
      await evaluate(
        `(() => {const e=document.getElementById(${JSON.stringify(id)}); const setter=Object.getOwnPropertyDescriptor(e.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype,'value').set;setter.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event(e.tagName==='SELECT'?'change':'input',{bubbles:true}));})()`,
      );
      await pause();
    }
    async function assignmentScreenshot(name) {
      await mkdir(".local/org-chart-ux-final", { recursive: true });
      await cdp("Emulation.setDeviceMetricsOverride", {
        width: 1440,
        height: 1000,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await evaluate(
        "document.querySelector('[data-org-chart]').scrollIntoView({block:'start'})",
      );
      await pause();
      await writeFile(
        ".local/org-chart-ux-final/" + name + ".png",
        Buffer.from(
          (
            await cdp("Page.captureScreenshot", {
              format: "png",
              captureBeyondViewport: false,
            })
          ).data,
          "base64",
        ),
      );
      await cdp("Emulation.setDeviceMetricsOverride", {
        width: 1440,
        height: 1100,
        deviceScaleFactor: 1,
        mobile: false,
      });
    }
    async function signIn(role) {
      await cdp("Network.setCookie", {
        name: "session",
        value: sessions[role],
        url: host,
        path: "/",
        httpOnly: true,
        sameSite: "Lax",
      });
    }
    async function open(path, text, full = true) {
      await cdp("Page.navigate", { url: host + path });
      await wait(
        `document.body?.innerText.toLocaleLowerCase().includes(${JSON.stringify(text.toLocaleLowerCase())})`,
        path,
      );
      if (path === "/hrms/organisation-chart") {
        await wait(
          "document.querySelector('[data-org-overview]') || document.querySelector('[data-org-chart]')",
          "initial readable view",
        );
        if (
          full &&
          (await evaluate("!!document.querySelector('[data-org-overview]')"))
        )
          await click("View Full Organisation Chart");
      }
    }
    await cdp("Page.enable");
    await cdp("Runtime.enable");
    await cdp("Network.enable");
    await cdp("Network.setBlockedURLs", { urls: ["https://*"] });
    await cdp("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 1100,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await mkdir(dir + "/downloads", { recursive: true });
    await cdp("Browser.setDownloadBehavior", {
      behavior: "allow",
      downloadPath: dir + "/downloads",
      eventsEnabled: true,
    });
    await signIn(1);
    if (initialOnly) {
      const { orgChartInitialWorkflowBrowser } =
        await import("./org-chart-tabs.browser.mjs");
      await orgChartInitialWorkflowBrowser({
        evaluate,
        wait,
        click,
        input,
        cdp,
        request,
        signIn,
        open,
      });
      assert.deepEqual(
        exceptions,
        [],
        "No initial workflow runtime exceptions",
      );
      return;
    }
    await open("/hrms/organisation-chart", "Company Organisation Chart", false);
    await wait(
      "document.querySelector('[data-org-overview]')",
      "management overview is the default",
    );
    assert.ok(
      await evaluate(
        "document.querySelectorAll('[data-overview-position-id]').length > 0",
      ),
    );
    checks++;
    const { orgChartTaskTabsBrowser } =
      await import("./org-chart-tabs.browser.mjs");
    checks += await orgChartTaskTabsBrowser({
      evaluate,
      wait,
      click,
      input,
      cdp,
      request,
      signIn,
      open,
    });
    await click("View Full Organisation Chart");
    await wait(
      "document.querySelector('[data-org-chart] svg')",
      "chart renders",
    );
    assert.ok(
      await evaluate(
        "[...document.querySelectorAll('a')].some(a=>a.getAttribute('href')==='/hrms/organisation-chart')",
      ),
      "sidebar link",
    );
    checks++;
    const initialZoom = await evaluate(
      "document.querySelector('[data-org-zoom]').textContent",
    );
    await evaluate(
      "document.querySelector('button[aria-label=\"Zoom in\"]').click()",
    );
    assert.notEqual(
      await evaluate("document.querySelector('[data-org-zoom]').textContent"),
      initialZoom,
    );
    checks++;
    await evaluate(
      "document.querySelector('button[aria-label=\"Zoom out\"]').click()",
    );
    await click("Reset zoom");
    assert.ok(
      (await evaluate(
        "document.querySelector('[data-org-zoom]').textContent",
      )) === initialZoom,
    );
    checks++;
    await click("Fit to view");
    assert.equal(
      await evaluate(
        "document.querySelector('[data-org-chart]').dataset.chartDensity",
      ),
      "compact",
    );
    assert.deepEqual(
      await evaluate(
        `(()=>{const issues=[];for(const g of document.querySelectorAll('[data-position-id]')){const r=g.querySelector('rect').getBBox();for(const t of g.querySelectorAll('text')){const b=t.getBBox();if(b.x<r.x-1||b.x+b.width>r.x+r.width+1||b.y<r.y-1||b.y+b.height>r.y+r.height+1)issues.push(t.textContent);}}return issues})()`,
      ),
      [],
      "Compact card text including long names is never clipped",
    );
    checks++;
    const compactWidth = await evaluate(
      "document.querySelector('[data-org-transform] svg').width.baseVal.value",
    );
    await input("org-layout-mode", "detailed");
    await wait(
      "document.querySelector('[data-org-chart]').dataset.chartDensity==='detailed'",
      "Detailed layout",
    );
    assert.ok(
      (await evaluate(
        "document.querySelector('[data-org-transform] svg').width.baseVal.value",
      )) >= compactWidth,
    );
    await click("Reset zoom");
    await wait(
      "document.querySelector('[data-org-chart]').dataset.chartDensity==='detailed'",
      "Reset preserves the selected layout and hierarchy",
    );
    await input("org-layout-mode", "focus");
    await wait(
      "document.querySelector('[data-org-chart]').dataset.chartDensity==='detailed' && document.getElementById('org-layout-mode').value==='focus'",
      "Department Focus uses readable detailed cards",
    );
    await click("View Full Organisation Chart");
    await wait(
      "document.querySelector('[data-org-chart]').dataset.chartDensity==='detailed'",
      "Full chart preserves the selected density",
    );
    await input("org-layout-mode", "compact");
    await evaluate(
      "document.querySelector('[data-org-chart]').scrollIntoView({block:'start'})",
    );
    const wheelPoint = await evaluate(
      "(()=>{const r=document.querySelector('[aria-label=\"Organisation chart viewport\"]').getBoundingClientRect();return {x:r.left+100,y:r.top+100}})()",
    );
    const wheelZoom = await evaluate(
      "document.querySelector('[data-org-zoom]').textContent",
    );
    await cdp("Input.dispatchMouseEvent", {
      type: "mouseWheel",
      ...wheelPoint,
      deltaX: 0,
      deltaY: -100,
      modifiers: 2,
    });
    await wait(
      `document.querySelector('[data-org-zoom]').textContent!==${JSON.stringify(wheelZoom)}`,
      "Ctrl-wheel zoom changes chart scale",
    );
    await click("Reset zoom");
    for (let i = 0; i < 5; i++)
      await evaluate(
        "document.querySelector('button[aria-label=\"Zoom in\"]').click()",
      );
    checks += 2;
    const beforePan = await evaluate(
      "document.querySelector('[aria-label=\"Organisation chart viewport\"]').scrollTop",
    );
    const bounds = await evaluate(
      "(()=>{const r=document.querySelector('[aria-label=\"Organisation chart viewport\"]').getBoundingClientRect();return {x:r.left+120,y:r.top+120}})()",
    );
    await cdp("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x: bounds.x,
      y: bounds.y,
      button: "left",
      clickCount: 1,
    });
    await cdp("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: bounds.x - 90,
      y: bounds.y - 60,
      button: "left",
      buttons: 1,
    });
    await cdp("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: bounds.x - 90,
      y: bounds.y - 60,
      button: "left",
      clickCount: 1,
    });
    await wait(
      `document.querySelector('[aria-label=\"Organisation chart viewport\"]').scrollTop!==${JSON.stringify(beforePan)}`,
      "drag changes chart position",
    );
    const expanded = await evaluate(
      "document.querySelectorAll('[data-position-id]').length",
    );
    await click("Collapse to management");
    assert.ok(
      (await evaluate(
        "document.querySelectorAll('[data-position-id]').length",
      )) < expanded,
    );
    checks++;
    await click("Expand all");
    assert.equal(
      await evaluate("document.querySelectorAll('[data-position-id]').length"),
      expanded,
    );
    checks++;
    await input("org-search", "QA Chief");
    await wait(
      "document.querySelectorAll('[data-position-id]').length===1",
      "name search",
    );
    await evaluate(
      "document.querySelector('[data-employee-id=\"1\"]').dispatchEvent(new MouseEvent('click',{bubbles:true}))",
    );
    await wait(
      "document.querySelector('[role=dialog]')?.innerText.includes('Employee organisation profile')",
      "safe employee detail",
    );
    assert.ok(
      !/NRIC|PRIVATE|bank|payroll/i.test(
        await evaluate("document.querySelector('[role=dialog]').innerText"),
      ),
    );
    checks++;
    await cdp("Input.dispatchKeyEvent", {
      type: "keyDown",
      key: "Escape",
      code: "Escape",
      windowsVirtualKeyCode: 27,
    });
    await cdp("Input.dispatchKeyEvent", {
      type: "keyUp",
      key: "Escape",
      code: "Escape",
      windowsVirtualKeyCode: 27,
    });
    await pause();
    await input("org-search", "No such employee 999");
    await wait(
      "document.body.innerText.includes('No matching employees or positions.')",
      "empty search",
    );
    await input("org-search", "Finance");
    await wait(
      `document.querySelector('[data-position-id="${ids.finance}"]')`,
      "position search",
    );
    await input("org-search", "");
    await input("org-filter", "2");
    await wait(
      `document.querySelector('[data-position-id="${ids.finance}"]')&&!document.querySelector('[data-position-id="${ids.manager}"]')`,
      "department view with ancestors",
    );
    await input("org-search", "Finance");
    await wait(
      `document.querySelector('[data-search-result="${ids.finance}"]')`,
      "selectable search result",
    );
    await evaluate(
      `document.querySelector('[data-search-result="${ids.finance}"]').click()`,
    );
    await wait(
      `document.querySelector('[data-position-id="${ids.finance}"][data-highlighted="true"]')`,
      "search selection highlights real position",
    );
    assert.equal(
      await evaluate("document.getElementById('org-branch').value"),
      "",
    );
    checks++;
    await evaluate(
      `document.querySelector('[data-details="${ids.finance}"]').dispatchEvent(new MouseEvent('click',{bubbles:true}))`,
    );
    await wait(
      "document.querySelector('[role=dialog]')?.textContent.includes('Direct reporting positions')",
      "selected position details",
    );
    assert.ok(
      !/NRIC|PRIVATE|bank|payroll/i.test(
        await evaluate("document.querySelector('[role=dialog]').textContent"),
      ),
    );
    checks++;
    await cdp("Input.dispatchKeyEvent", {
      type: "keyDown",
      key: "Escape",
      code: "Escape",
      windowsVirtualKeyCode: 27,
    });
    await cdp("Input.dispatchKeyEvent", {
      type: "keyUp",
      key: "Escape",
      code: "Escape",
      windowsVirtualKeyCode: 27,
    });
    await input("org-filter", "");
    await click("View Full Organisation Chart");
    await click("Collapse to management");
    await click("Export PNG");
    await wait(
      "![...document.querySelectorAll('button')].find(b=>b.textContent.includes('Export PNG')).disabled",
      "PNG export completes",
    );
    await click("Export PDF");
    await wait(
      "![...document.querySelectorAll('button')].find(b=>b.textContent.includes('Export PDF')).disabled",
      "PDF export completes",
    );
    let downloads = [];
    for (let i = 0; i < 100; i++) {
      downloads = await readdir(dir + "/downloads");
      if (
        downloads.some((f) => f.endsWith(".png")) &&
        downloads.some((f) => f.endsWith(".pdf"))
      )
        break;
      await pause();
    }
    const png = await readFile(
        dir + "/downloads/" + downloads.find((f) => f.endsWith(".png")),
      ),
      pdf = await readFile(
        dir + "/downloads/" + downloads.find((f) => f.endsWith(".pdf")),
      );
    assert.equal(png.subarray(1, 4).toString(), "PNG");
    assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
    assert.ok(
      png.readUInt32BE(16) > 280,
      "PNG includes selected visible geometry",
    );
    assert.ok(pdf.length > 1000);
    checks += 4;
    await click("Expand all");
    await click("Manage Structure");
    await wait("document.querySelector('[data-org-admin]')", "admin interface");
    await input("org-title", "Browser reviewed position");
    await evaluate(
      "document.getElementById('org-title').closest('form').requestSubmit()",
    );
    await wait(
      "document.body.innerText.includes('Browser reviewed position · draft')",
      "draft created from UI",
    );
    await evaluate(
      "[...document.querySelectorAll('[data-org-change]')].find(d=>d.innerText.includes('Browser reviewed position')).open=true",
    );
    await evaluate(
      "[...document.querySelectorAll('[data-org-change]')].find(d=>d.innerText.includes('Browser reviewed position')).querySelector('input[type=checkbox]').click()",
    );
    await evaluate(
      "[...document.querySelectorAll('[data-org-change]')].find(d=>d.innerText.includes('Browser reviewed position')).querySelector('button').click()",
    );
    await wait(
      "![...document.querySelectorAll('[data-org-change]')].some(d=>d.innerText.includes('Browser reviewed position'))",
      "approved change leaves the actionable queue",
    );
    assert.ok(
      (await request()).positions.some(
        (p) => p.title === "Browser reviewed position",
      ),
    );
    checks++;
    await click("Explore Organisation");
    await cdp("Emulation.setDeviceMetricsOverride", {
      width: 390,
      height: 844,
      deviceScaleFactor: 1,
      mobile: true,
    });
    await open("/hrms/organisation-chart", "Company Organisation Chart");
    await wait("document.querySelector('[data-org-chart]')", "mobile chart");
    assert.ok(
      await evaluate(
        "document.documentElement.scrollWidth<=window.innerWidth+2",
      ),
      "No horizontal page overflow on mobile",
    );
    checks++;
    await cdp("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 1100,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await signIn(4);
    await open("/hrms/organisation-chart", "Company Organisation Chart");
    await wait("document.querySelector('[data-org-chart]')", "viewer chart");
    assert.ok(
      !(await evaluate(
        "[...document.querySelectorAll('[role=tab]')].some(b=>b.textContent==='Manage Structure'||b.textContent==='Review & Approve')",
      )),
      "viewer has no editing controls",
    );
    checks++;
    assert.equal(
      await evaluate(
        "!!document.querySelector('[data-org-assignment-manager]')",
      ),
      false,
      "viewer cannot see employee assignment queues or controls",
    );
    checks++;
    await signIn(1);
    await open("/hrms/organisation-chart", "Company Organisation Chart");
    await wait("document.querySelector('[data-org-chart]')", "admin returns");
    await input("org-search", "QA Chief");
    // Actual employee PATCH -> shared API wrapper -> chart invalidation, with no polling.
    await evaluate(
      `(async()=>{const response=await fetch('/api/hrms/employees/1',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({fullName:'QA Browser Updated Chief Alessandro Montgomery With A Very Long Complete Employee Name 李明文',position:'Executive Leadership and Strategic Organisational Development for International Operations'})});if(!response.ok)throw Error('Synthetic update failed');window.dispatchEvent(new Event('focus'));document.dispatchEvent(new Event('visibilitychange'));})()`,
    );
    await input("org-search", "");
    await click("Refresh");
    await wait(
      "document.querySelector('[data-org-chart]')?.textContent.includes('QA Browser Updated Chief')",
      "latest name after refresh",
    );
    // Verify shared wrapper invalidation directly through the bundled production UI's
    // Employee Directory, then reopen the chart; no synthetic employee overwrites outside this cluster.
    await open("/hrms/employees", "Employee Directory");
    const directoryBefore = await request(
      "/api/hrms/employees/4",
      undefined,
      1,
    );
    const reviewedPosition = (await request()).positions.find(
      (p) => p.title === "Browser reviewed position",
    );
    assert.ok(reviewedPosition, "reuse an existing approved vacant position");
    await wait(
      "[...document.querySelectorAll('tbody tr')].some(r=>r.textContent.includes('QA-4'))",
      "existing Directory employee row",
    );
    await evaluate(
      "[...document.querySelectorAll('tbody tr')].find(r=>[...r.querySelectorAll('td')].some(c=>c.textContent==='QA-4')).querySelector('button[title=Edit]').click()",
    );
    await wait(
      "document.querySelector('[role=dialog] [data-org-assignment-manager] select')",
      "Directory assignment section",
    );
    assert.equal(
      await evaluate(
        "document.getElementById('org-assignment-employee').value",
      ),
      "4",
    );
    checks++;
    await input("org-assignment-position", reviewedPosition.id);
    await evaluate(
      "(()=>{const e=document.querySelector('input[name=fullName]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'Unsaved name must never become chart data');e.dispatchEvent(new Event('input',{bubbles:true}))})()",
    );
    await wait(
      "[...document.querySelectorAll('button')].find(b=>b.textContent==='Save assignment draft')?.disabled && document.body.textContent.includes('Unsaved employee changes')",
      "unsaved Directory edits block independent placement",
    );
    await evaluate(
      `(()=>{const e=document.querySelector('input[name=fullName]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(directoryBefore.fullName)});e.dispatchEvent(new Event('input',{bubbles:true}))})()`,
    );
    await wait(
      "![...document.querySelectorAll('button')].find(b=>b.textContent==='Save assignment draft')?.disabled",
      "saved Directory data enables reviewed placement",
    );
    await click("Save assignment draft");
    await wait(
      "document.querySelector('[data-org-assignment-draft]')",
      "assignment draft persisted from Directory",
    );
    assert.ok(
      !(await request()).positions.some((p) =>
        p.occupants.some((e) => e.id === 4),
      ),
      "draft never becomes a live assignment before approval",
    );
    checks++;
    await evaluate(
      "document.querySelector('[data-org-assignment-draft] input[type=checkbox]').click()",
    );
    await click("Approve assignment");
    await wait(
      "document.body.textContent.includes('Assignment approved. The Organisation Chart now uses')",
      "Directory assignment approved",
    );
    const assigned = (await request()).positions.find(
      (p) => p.id === reviewedPosition.id,
    ).occupants[0];
    assert.equal(assigned.id, 4);
    assert.equal(assigned.empCode, directoryBefore.empCode);
    assert.equal(assigned.fullName, directoryBefore.fullName);
    checks += 3;
    assert.deepEqual(
      await request("/api/hrms/employees/4", undefined, 1),
      directoryBefore,
      "assignment never rewrites employee or employment fields",
    );
    checks++;
    await evaluate(
      "document.querySelector('[role=dialog] [data-org-assignment-manager] a').click()",
    );
    await wait(
      `location.pathname === '/hrms/organisation-chart' && document.querySelector('[data-position-id="${reviewedPosition.id}"][data-highlighted="true"]')`,
      "Directory link opens the assigned employee's visible chart card",
    );
    assert.ok(
      await evaluate(
        `document.querySelector('[data-position-id="${reviewedPosition.id}"]').textContent.includes('QA Finance')`,
      ),
    );
    checks++;
    // Update the same employee's approved position and named manager from the
    // Directory editor. All fixtures and writes belong to this disposable DB.
    const reportingRole = {
      id: crypto.randomUUID(),
      title: "Directory reporting role",
      parentId: ids.ceo,
      departmentId: directoryBefore.departmentId,
      subDepartmentId: null,
      displayOrder: 99,
      capacity: 1,
      status: "active",
    };
    const roleDraft = await request(
      "/admin/changes",
      {
        title: "Synthetic approved role for Directory manager update",
        baseVersion: (await request()).version,
        operations: [{ type: "position", position: reportingRole }],
      },
      1,
      201,
    );
    await request(`/admin/changes/${roleDraft.id}/approve`, {});
    await open("/hrms/employees", "Employee Directory");
    await wait(
      "[...document.querySelectorAll('tbody tr')].some(r=>r.textContent.includes('QA-4'))",
      "Directory employee available for reassignment",
    );
    await evaluate(
      "[...document.querySelectorAll('tbody tr')].find(r=>[...r.querySelectorAll('td')].some(c=>c.textContent==='QA-4')).querySelector('button[title=Edit]').click()",
    );
    await wait(
      `document.getElementById('org-assignment-position')?.value === '${reviewedPosition.id}'`,
      "existing assignment is prefilled in Directory editor",
    );
    await input("org-assignment-position", reportingRole.id);
    await input("org-assignment-manager", "1");
    await click("Save assignment draft");
    await wait(
      "document.querySelector('[data-org-assignment-draft]')",
      "updated position and manager draft saved from Directory",
    );
    assert.equal(
      (await request()).positions.find((p) => p.id === reviewedPosition.id)
        .occupants[0].id,
      4,
      "old approved assignment remains active until update approval",
    );
    checks++;
    await evaluate(
      "document.querySelector('[data-org-assignment-draft] input[type=checkbox]').click()",
    );
    await click("Approve assignment");
    await wait(
      "document.body.textContent.includes('Assignment approved. The Organisation Chart now uses')",
      "Directory position and manager update approved",
    );
    const updatedChart = await request();
    const updatedOccupant = updatedChart.positions.find(
      (p) => p.id === reportingRole.id,
    ).occupants[0];
    assert.equal(updatedOccupant.id, 4);
    assert.equal(updatedOccupant.managerEmployeeId, 1);
    assert.equal(
      updatedChart.positions.find((p) => p.id === reportingRole.id).parentId,
      ids.ceo,
    );
    assert.equal(
      updatedChart.positions.find((p) => p.id === reviewedPosition.id).vacant,
      true,
    );
    checks += 4;
    assert.deepEqual(
      await request("/api/hrms/employees/4", undefined, 1),
      directoryBefore,
      "changing organisation position/manager never rewrites the employee master",
    );
    checks++;
    assert.equal(
      (await request("/admin")).assignments.filter((a) => a.employeeId === 4)
        .length,
      1,
      "reassignment leaves exactly one current assignment for the employee",
    );
    checks++;
    await evaluate(
      "document.querySelector('[role=dialog] [data-org-assignment-manager] a').click()",
    );
    await wait(
      `document.querySelector('[data-position-id="${reportingRole.id}"][data-highlighted="true"]')`,
      "updated assignment opens immediately in the chart with reporting context",
    );
    await click("Manage Structure");
    await wait(
      "document.querySelector('[data-org-kpis]')",
      "single official management KPI dashboard",
    );
    const assignedEmployees = new Set(
      (await request()).positions.flatMap((p) => p.occupants.map((e) => e.id)),
    ).size;
    assert.equal(
      await evaluate(
        "Number([...document.querySelectorAll('[data-org-kpis] > div')].find(e=>e.textContent.includes('Assigned employees')).querySelector('p:last-child').textContent)",
      ),
      assignedEmployees,
    );
    checks++;
    await click("Employee Assignments");
    await input("org-assignment-search", "QA-4");
    assert.ok(
      (
        await evaluate(
          "document.getElementById('org-assignment-employee').textContent",
        )
      ).includes("QA-4"),
    );
    checks++;
    await open("/hrms/dashboard", "HRMS");
    await open("/hrms/recruitment/offers", "Offer Letter Management");
    await open("/hr-administration/external/manpower", "Manpower");
    await open("/hr-administration/independant-contractor-payroll", "Payroll");
    await open("/hrms/organisation-chart", "Company Organisation Chart");
    await wait(
      "document.querySelector('[data-org-chart]')",
      "chart after regression navigation",
    );
    await mkdir(".local/org-chart-qa", { recursive: true });
    await writeFile(
      ".local/org-chart-qa/chart.png",
      Buffer.from(
        (
          await cdp("Page.captureScreenshot", {
            format: "png",
            captureBeyondViewport: false,
          })
        ).data,
        "base64",
      ),
    );
    await writeFile(".local/org-chart-qa/export.png", png);
    await writeFile(".local/org-chart-qa/export.pdf", pdf);
    // Exercise the complete PDF reference in the actual chart/export UI using
    // synthetic positions only. Occupant hints are never assigned to employees.
    const ref = await request("/admin/reference"),
      official = await request();
    const referenceIds = Object.fromEntries(
      ref.nodes.map((n) => [n.key, crypto.randomUUID()]),
    );
    const proposal = await request(
      "/admin/changes",
      {
        title: "Disposable full reference geometry",
        baseVersion: official.version,
        operations: ref.nodes.map((n, displayOrder) => ({
          type: "position",
          position: {
            id: referenceIds[n.key],
            parentId: n.parentKey ? referenceIds[n.parentKey] : null,
            title: n.title,
            departmentId: n.department ? 1 : null,
            subDepartmentId: null,
            capacity: 1,
            displayOrder,
            status: "active",
          },
        })),
      },
      1,
      201,
    );
    await request(`/admin/changes/${proposal.id}/approve`, {});
    await click("Refresh");
    await wait(
      "document.querySelectorAll('[data-position-id]').length>=78",
      "complete reference renders",
    );
    const refreshedTotal = (await request()).positions.length;
    await wait(
      `document.querySelector('[data-org-status]')?.textContent.includes(${JSON.stringify(String(refreshedTotal) + " positions")})`,
      "Refresh updates the single official status summary after an external approved change",
    );
    for (const [key, title] of [
      ["cco", "Chief Commercial"],
      ["dcfo", "Deputy Chief"],
      ["coo", "Chief Operation"],
      ["cto", "Chief Technical"],
      ["cpo", "Chief Project"],
      ["people-manager", "People & Culture"],
    ]) {
      const rendered = await evaluate(
        `[...document.querySelectorAll('[data-position-id="${referenceIds[key]}"] tspan')].map(s=>s.textContent).join(' ')`,
      );
      assert.ok(rendered.includes(title), title + ": " + rendered);
      checks++;
    }
    const clipped = await evaluate(
      `(() => {const failures=[];for(const card of document.querySelectorAll('[data-position-id]')) {const r=card.querySelector('rect');const right=+r.getAttribute('x') + +r.getAttribute('width'); const bottom=+r.getAttribute('y') + +r.getAttribute('height');for(const span of card.querySelectorAll('tspan')) {const b=span.getBBox();if(b.x+b.width>right-4||b.y+b.height>bottom)failures.push(span.textContent);}}return failures;})()`,
    );
    assert.deepEqual(
      clipped,
      [],
      "Full reference text remains inside its card",
    );
    checks++;
    const { orgChartNavigationBrowser } =
      await import("./org-chart-navigation.browser.mjs");
    checks += await orgChartNavigationBrowser({
      evaluate,
      wait,
      click,
      input,
      cdp,
      request,
      referenceIds,
      host,
      downloadDir: dir + "/downloads",
    });
    await click("View Full Organisation Chart");
    await click("Expand all");
    // Headless Chromium may overwrite an earlier file of the same name.
    for (const file of await readdir(dir + "/downloads"))
      await rm(dir + "/downloads/" + file);
    const priorFiles = new Set();
    await click("Export PNG");
    await wait(
      "![...document.querySelectorAll('button')].find(b=>b.textContent.includes('Export PNG')).disabled",
      "large PNG completes",
    );
    await click("Export PDF");
    await wait(
      "![...document.querySelectorAll('button')].find(b=>b.textContent.includes('Export PDF')).disabled",
      "large PDF completes",
    );
    let largeFiles = [];
    for (let i = 0; i < 100; i++) {
      largeFiles = (await readdir(dir + "/downloads")).filter(
        (n) => !priorFiles.has(n),
      );
      if (
        largeFiles.some((n) => n.endsWith(".png")) &&
        largeFiles.some((n) => n.endsWith(".pdf"))
      )
        break;
      await pause();
    }
    const largePng = await readFile(
        dir + "/downloads/" + largeFiles.find((n) => n.endsWith(".png")),
      ),
      largePdf = await readFile(
        dir + "/downloads/" + largeFiles.find((n) => n.endsWith(".pdf")),
      );
    assert.equal(largePng.subarray(1, 4).toString(), "PNG");
    assert.ok(largePng.readUInt32BE(16) <= 16000);
    assert.ok(
      (largePdf.toString("latin1").match(/\/Type \/Page\b/g) ?? []).length > 1,
    );
    checks += 3;
    await writeFile(".local/org-chart-qa/reference-export.png", largePng);
    await writeFile(".local/org-chart-qa/reference-export.pdf", largePdf);
    await writeFile(
      ".local/org-chart-qa/reference-chart.png",
      Buffer.from(
        (
          await cdp("Page.captureScreenshot", {
            format: "png",
            captureBeyondViewport: false,
          })
        ).data,
        "base64",
      ),
    );
    // Complete selected matching approval through the real UI in this disposable cluster.
    const matchEmployees = [],
      matchPositions = [];
    for (const suffix of ["A", "B"]) {
      const employee = await request(
        "/api/hrms/employees",
        {
          empCode: "QA-SELECT-" + suffix,
          fullName: "QA Selected Match " + suffix,
          employmentType: "FTE",
          departmentId: 1,
          position: "Unique Review Role " + suffix,
          joinDate: "2026-11-01",
        },
        2,
        201,
      );
      matchEmployees.push(employee);
      matchPositions.push({
        id: randomUUID(),
        title: employee.position,
        parentId: ids.ceo,
        departmentId: 1,
        subDepartmentId: null,
        capacity: 1,
        displayOrder: 0,
        status: "active",
      });
    }
    const setup = await request(
      "/admin/changes",
      {
        title: "Synthetic selected-match roles",
        baseVersion: (await request()).version,
        operations: matchPositions.map((position) => ({
          type: "position",
          position,
        })),
      },
      1,
      201,
    );
    await request(`/admin/changes/${setup.id}/approve`, {});
    await open("/hrms/employees", "Employee Directory");
    await evaluate(
      `document.querySelector('a[href="/hrms/organisation-chart"]').click()`,
    );
    await wait(
      "!!document.getElementById('org-search')",
      "Directory chart shortcut",
    );
    await click("Review & Approve");
    await click("Directory Matches");
    await wait(
      "document.querySelector('[data-org-proposed-matches]')",
      "populated selected-match review table",
    );
    await evaluate(
      "document.querySelector('[data-org-proposed-matches]').scrollIntoView({block:'center'})",
    );
    await writeFile(
      ".local/org-chart-task-tabs/desktop-matches.png",
      Buffer.from(
        (
          await cdp("Page.captureScreenshot", {
            format: "png",
            captureBeyondViewport: false,
          })
        ).data,
        "base64",
      ),
    );
    for (const employee of matchEmployees) {
      assert.ok(
        await evaluate(
          `document.querySelector('[data-match-employee-id="${employee.id}"]')?.textContent.includes(${JSON.stringify(employee.fullName)})`,
        ),
      );
      checks++;
    }
    await evaluate(
      `([...document.querySelector('[data-match-employee-id="${matchEmployees[1].id}"]').querySelectorAll('button')].find(b=>b.textContent==='Reject proposal')).click()`,
    );
    await wait(
      `document.querySelector('[data-match-employee-id="${matchEmployees[1].id}"]')?.textContent.includes('Rejected · audited proposal')`,
      "incorrect match creates an audited rejection",
    );
    const rejectedMatch = (await request("/admin")).changes.find(
      (c) =>
        c.status === "rejected" &&
        c.operations.some(
          (op) =>
            op.type === "assign" &&
            op.assignment.employeeId === matchEmployees[1].id,
        ),
    );
    assert.ok(rejectedMatch);
    await click("Refresh");
    await wait(
      `document.querySelector('[data-match-employee-id="${matchEmployees[1].id}"] input')?.disabled`,
      "rejected proposal remains excluded after refresh",
    );
    checks++;
    await click("Preview matches on chart");
    await input("org-search", matchEmployees[0].fullName);
    await wait(
      "document.querySelector('[data-assignment-status=proposed]')",
      "proposed employee card has an explicit HR approval status",
    );
    assert.equal(
      await evaluate(
        `!!document.querySelector('[data-position-id="${matchPositions[0].id}"] [data-assignment-status=approved]')`,
      ),
      false,
    );
    checks++;
    await assignmentScreenshot("proposed-assignment");
    await click("Clear Search");
    await click("Review & Approve");
    await wait(
      `document.querySelector('[data-match-employee-id="${matchEmployees[1].id}"] input')?.disabled`,
      "audited rejection persists after leaving and returning to review",
    );
    await evaluate(
      `document.querySelector('[data-match-employee-id="${matchEmployees[0].id}"] input').click()`,
    );
    await evaluate(
      `[...document.querySelectorAll('[data-org-matching-review] input[type=checkbox]')].at(-1).click()`,
    );
    await click("Approve Selected Matches");
    await wait(
      "!document.querySelector('[data-org-matching-review]')",
      "selected approval returns to official chart immediately",
    );
    const approvedChart = await request();
    assert.equal(
      approvedChart.positions.find((p) => p.id === matchPositions[0].id)
        .occupants[0].id,
      matchEmployees[0].id,
    );
    assert.equal(
      approvedChart.positions.find((p) => p.id === matchPositions[1].id).vacant,
      true,
    );
    checks += 2;
    await input("org-search", matchEmployees[0].fullName);
    await wait(
      `document.querySelector('[data-org-chart]')?.textContent.includes(${JSON.stringify(matchEmployees[0].fullName)})`,
      "selected approved Directory name renders immediately",
    );
    assert.ok(
      await evaluate(
        `!!document.querySelector('[data-position-id="${matchPositions[0].id}"] [data-assignment-status=approved]')`,
      ),
      "approved Directory placement has an approved card status",
    );
    checks++;
    await assignmentScreenshot("approved-assignment");
    await request(
      `/api/hrms/employees/${matchEmployees[0].id}`,
      { fullName: "QA Selected Match Updated" },
      2,
      200,
      "PATCH",
    );
    await input("org-search", "Unique Review Role A");
    await click("Refresh");
    await wait(
      "document.querySelector('[data-org-chart]')?.textContent.includes('QA Selected Match Updated')",
      "approved selected match reads updated Directory name",
    );
    assert.equal(
      (await request("/api/hrms/employees/" + matchEmployees[1].id)).fullName,
      matchEmployees[1].fullName,
    );
    checks++;
    assert.deepEqual(exceptions, [], "No unhandled browser exceptions");
    console.log(
      `PASS: ${checks} Chromium assertions, real downloads, responsive chart and existing-module navigation`,
    );
  } finally {
    ws?.close();
    child.kill("SIGTERM");
    await new Promise((r) => child.once("exit", r));
  }
}
