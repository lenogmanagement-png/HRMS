import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
const api = process.env.PAYROLL_QA_API,
  batchId = Number(process.env.PAYROLL_QA_BATCH),
  rowId = Number(process.env.PAYROLL_QA_ROW),
  rejectedId = Number(process.env.PAYROLL_QA_REJECT_BATCH),
  deletionBatchId = Number(process.env.PAYROLL_QA_DELETE_BATCH),
  deletionRowId = Number(process.env.PAYROLL_QA_DELETE_ROW);
assert.ok(api?.startsWith("http://127.0.0.1:"));
let actor = "preparer";
let interruptPayroll = true;
const sessions = [],
  errors = [];
const actors = {
  admin: { id: 1, lastName: "Admin", role: "super_admin" },
  preparer: { id: 2, lastName: "Preparer" },
  reviewer: { id: 3, lastName: "Reviewer" },
  manager: { id: 4, lastName: "Manager", isManagement: true },
  hr: { id: 5, lastName: "Hr", isPayrollHr: true },
};
async function connect(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r, { once: true }));
  let seq = 0;
  const pending = new Map();
  const cmd = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  ws.addEventListener("message", async (e) => {
    const m = JSON.parse(e.data);
    if (m.id) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      if (p) m.error ? p.reject(m.error) : p.resolve(m.result);
    }
    if (m.method === "Runtime.exceptionThrown")
      errors.push(
        m.params.exceptionDetails.exception?.description ||
          m.params.exceptionDetails.text,
      );
    if (m.method === "Fetch.requestPaused") {
      const p = m.params,
        url = new URL(p.request.url);
      if (
        interruptPayroll &&
        url.pathname === "/api/hr-administration/payroll"
      ) {
        await cmd("Fetch.failRequest", {
          requestId: p.requestId,
          errorReason: "ConnectionReset",
        });
        return;
      }
      let status = 200,
        body;
      try {
        if (url.pathname === "/api/auth/me")
          body = {
            user: {
              id: actors[actor].id,
              firstName: "QA",
              lastName: actors[actor].lastName,
              role: actors[actor].role || "user",
              status: "approved",
              email: actor + "@example.test",
              companyType: "lenog",
              moduleAccess: ["hr-administration"],
              moduleViewOnly: [],
              isManagement: actors[actor].isManagement || false,
              isPayrollHr: actors[actor].isPayrollHr || false,
            },
          };
        else if (url.pathname === "/api/auth/sso/config")
          body = { enabled: false, portalUrl: null };
        else {
          const r = await fetch(
            api + url.pathname.replace(/^\/api/, "") + url.search,
            {
              method: p.request.method,
              headers: {
                "content-type": "application/json",
                "x-qa-role": actor,
              },
              ...(p.request.postData ? { body: p.request.postData } : {}),
            },
          );
          status = r.status;
          body = status === 204 ? null : await r.json();
        }
        await cmd("Fetch.fulfillRequest", {
          requestId: p.requestId,
          responseCode: status,
          responseHeaders: [
            { name: "Content-Type", value: "application/json" },
          ],
          body: Buffer.from(body === null ? "" : JSON.stringify(body)).toString(
            "base64",
          ),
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
  const evaluate = async (expression) => {
    const r = await cmd("Runtime.evaluate", {
      expression,
      returnByValue: true,
      userGesture: true,
      awaitPromise: true,
    });
    if (r.exceptionDetails) throw Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };
  const wait = async (expression) => {
    for (let i = 0; i < 300; i++) {
      if (await evaluate(expression)) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw Error("Timed out: " + expression);
  };
  const click = async (text) => {
    await wait(
      `[...document.querySelectorAll('button')].some(b=>b.textContent.trim()===${JSON.stringify(text)}&&!b.disabled)`,
    );
    await evaluate(
      `(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(text)}&&!b.disabled);b.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}));b.click()})()`,
    );
  };
  const fill = async (selector, value) =>
    evaluate(
      `(()=>{const e=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e),'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));})()`,
    );
  await cmd("Page.enable");
  await cmd("Runtime.enable");
  await cmd("Fetch.enable", { patterns: [{ urlPattern: "*/api/*" }] });
  const s = { ws, cmd, evaluate, wait, click, fill, target };
  sessions.push(s);
  return s;
}
const mainTarget = await (
  await fetch("http://127.0.0.1:9222/json/new?about:blank", { method: "PUT" })
).json();
let main, popup;
const number = "IC-" + String(batchId).padStart(6, "0"),
  url = `http://127.0.0.1:24452/hr-administration/payroll-batches/${batchId}/report`;
async function reloadAs(role) {
  actor = role;
  await main.cmd("Page.navigate", {
    url: "http://127.0.0.1:24452/hr-administration/independant-contractor-payroll",
  });
  await main.wait(
    `document.body?.innerText.includes('Monthly payroll summary')`,
  );
  await main.click("Payroll Batch Reports");
  await main.wait(
    `document.querySelector('[aria-label="Show report ${number}"]') !== null`,
  );
  await main.evaluate(
    `document.querySelector('[aria-label="Show report ${number}"]').click()`,
  );
  await main.wait(
    `document.querySelector('[role="dialog"] [aria-label="Report flows"]') !== null`,
  );
  popup = main;
}

try {
  main = await connect(mainTarget);
  await main.cmd("Page.navigate", {
    url: "http://127.0.0.1:24452/hr-administration/independant-contractor-payroll",
  });
  await main.wait(
    `[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Retry' && !b.disabled)`,
  );
  interruptPayroll = false;
  await main.click("Retry");
  await main.wait(
    `document.body?.innerText.includes('Monthly payroll summary')`,
  );
  console.log(
    "PASS: Retry loads payroll after a temporary connection failure.",
  );
  await main.click("Payroll Batch Reports");
  await main.wait(
    `document.querySelector('[aria-label="Show report ${number}"]') !== null`,
  );
  await main.evaluate(
    `document.querySelector('[aria-label="Show report ${number}"]').click()`,
  );
  popup = main;
  await popup.wait(
    `document.querySelector('[role="dialog"] [aria-label="Report flows"]') !== null`,
  );
  assert.ok(
    await popup.evaluate(
      `window.location.pathname.endsWith('/independant-contractor-payroll') && !!document.querySelector('[role="dialog"]')`,
    ),
    "Report must open inside the existing payroll page",
  );
  const pageTargets = (await main.cmd("Target.getTargets")).targetInfos.filter(
    (target) => target.type === "page",
  );
  assert.ok(
    !pageTargets.some((target) =>
      target.url.includes(`/payroll-batches/${batchId}/report`),
    ),
    "Show report must not open another browser window",
  );
  await popup.click("Sign as Prepared by");
  await popup.wait(
    `document.querySelector('[role="dialog"]')?.innerText.includes('Flow 2: Reviewed by')`,
  );
  assert.equal(
    await popup.evaluate(
      `document.querySelectorAll('[role="dialog"] img[alt^="Company chop"]').length`,
    ),
    1,
  );
  assert.ok(
    await popup.evaluate(
      `document.querySelector('img[alt="Prepared by: QA Preparer"]')!==null`,
    ),
  );
  await reloadAs("reviewer");
  await popup.click("Sign as Reviewed by");
  await popup.wait(
    `document.querySelector('[role="dialog"]')?.innerText.includes('Flow 3: Approved by')`,
  );
  assert.equal(
    await popup.evaluate(
      `document.querySelectorAll('[role="dialog"] img[alt^="Company chop"]').length`,
    ),
    2,
  );
  assert.ok(
    await popup.evaluate(
      `document.querySelectorAll('[aria-label="Report flows"] button').length===4`,
    ),
  );
  await popup.wait(
    `[...document.querySelectorAll('[role="dialog"] button')].find(b=>b.textContent.trim()==='Sign as Approved by')?.disabled`,
  );
  assert.ok(
    await popup.evaluate(`document.body?.innerText.includes('Signed')`),
  );
  await reloadAs("manager");
  await popup.click("Sign as Approved by");
  await popup.wait(
    `document.querySelector('[role="dialog"]')?.innerText.includes('Flow 4: Finalisation')`,
  );
  assert.equal(
    await popup.evaluate(
      `document.querySelectorAll('[role="dialog"] img[alt^="Company chop"]').length`,
    ),
    3,
  );
  await popup.wait(
    `[...document.querySelectorAll('button')].some(b=>b.textContent==='Send for Payment' && b.disabled)`,
  );
  await reloadAs("hr");
  await popup.fill('[aria-label="Expected payment date"]', "2026-11-10");
  await popup.click("Send for Payment");
  await popup.wait(
    `document.body?.innerText.includes('Sent for payment · Pending')`,
  );
  await popup.fill('[aria-label="Completed payment date"]', "2020-11-10");
  await popup.click("Confirm Payment");
  await popup.wait(`document.body?.innerText.includes('Finalised · Done')`);
  await popup.wait(
    `document.body?.innerText.includes('Payment completed on 2020-11-10')`,
  );
  const dir = process.cwd() + "/tmp/payroll-workflow-downloads";
  await fs.rm(dir, { recursive: true, force: true });
  await fs.mkdir(dir, { recursive: true });
  await popup.cmd("Browser.setDownloadBehavior", {
    behavior: "allow",
    downloadPath: dir,
  });
  await popup.click("Download PDF");
  let file;
  for (let i = 0; i < 200; i++) {
    file = (await fs.readdir(dir)).find((f) => f.endsWith(".pdf"));
    if (file) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.ok(file, "Signed PDF should download");
  const text = execFileSync("pdftotext", [dir + "/" + file, "-"], {
    encoding: "utf8",
  }).replace(/\s+/g, " ");
  for (const value of [
    "QA Preparer",
    "QA Reviewer",
    "QA Manager",
    "Payroll Executive",
    "HR Reviewer",
    "Managing Director",
    "Signed",
    "Reviewed by",
    "2026-11-10",
    "Payment status: Done",
    "Sent for Payment",
  ])
    assert.ok(text.includes(value), "PDF missing " + value);
  assert.ok(
    (await fs.readFile(dir + "/" + file)).includes(
      Buffer.from("/Subtype /Image"),
    ),
    "PDF must embed the prepared signature image",
  );
  const images = execFileSync("pdfimages", ["-list", dir + "/" + file], {
    encoding: "utf8",
  })
    .split("\n")
    .filter((line) => line.trim().split(/\s+/)[2] === "image");
  assert.equal(
    images.length,
    4,
    "PDF should contain the personal signature and a company chop for each of the three signed blocks",
  );
  await popup.evaluate(`window.print=()=>{}`);
  await popup.click("Print");
  const printed = await popup.cmd("Page.printToPDF", {
    printBackground: true,
    preferCSSPageSize: true,
  });
  await fs.writeFile(
    dir + "/workflow-print.pdf",
    Buffer.from(printed.data, "base64"),
  );
  const printText = execFileSync(
    "pdftotext",
    [dir + "/workflow-print.pdf", "-"],
    { encoding: "utf8" },
  ).replace(/\s+/g, " ");
  for (const name of [
    "QA Preparer",
    "QA Reviewer",
    "QA Manager",
    "Reviewed by",
    "2026-11-10",
  ])
    assert.ok(printText.includes(name), "Printed report missing " + name);
  await popup.evaluate(`window.dispatchEvent(new Event('afterprint'))`);
  // Closing the modal returns to the existing page with refreshed register status.
  await popup.click("Close report");
  await main.wait(`!document.querySelector('[role="dialog"]')`);
  await main.click("Payroll Register");
  await main.wait(
    `document.querySelector('[aria-label="Payroll status ${rowId}"]')?.dataset.status==='DONE'`,
  );
  if (rejectedId) {
    const rejectedNumber = "IC-" + String(rejectedId).padStart(6, "0");
    const openRejected = async (role) => {
      await reloadAs(role);
      await main.click("Close report");
      await main.wait(`!document.querySelector('[role="dialog"]')`);
      const filter = `[...document.querySelectorAll('[aria-label="Batch report status"] button')].find(b=>b.textContent.trim().startsWith('Rejected batches ('))`;
      await main.wait(`Boolean(${filter})`);
      await main.evaluate(`(${filter}).click()`);
      await main.wait(
        `(${filter}).getAttribute('aria-pressed') === 'true' && !document.querySelector('[aria-label="Show report ${number}"]')`,
      );
      await main.evaluate(
        `document.querySelector('[aria-label="View rejected batch ${rejectedNumber}"]').click()`,
      );
    };
    await openRejected("reviewer");
    await main.wait(
      `document.body.innerText.includes('Resubmission requires the HR payroll finalisation role')`,
    );
    assert.equal(
      await main.evaluate(
        `[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Select manpower for resubmission')`,
      ),
      false,
    );
    await openRejected("hr");
    await main.wait(
      `document.body.innerText.includes('Correct the selected timesheets.')`,
    );
    await main.click("Select manpower for resubmission");
    const checkboxes = `document.querySelectorAll('table input[type="checkbox"]')`;
    await main.wait(`${checkboxes}.length === 3`);
    await main.click("Select all");
    assert.equal(
      await main.evaluate(
        `[...${checkboxes}].filter(box => box.checked).length`,
      ),
      3,
    );
    await main.click("Deselect all");
    assert.equal(
      await main.evaluate(
        `[...${checkboxes}].filter(box => box.checked).length`,
      ),
      0,
    );
    await main.evaluate(`${checkboxes}[0].click(); ${checkboxes}[1].click()`);
    await main.click("Create new batch (2)");
    for (const [label, name] of [
      ["Approver", "QA Reviewer"],
      ["Reviewer", "QA Preparer"],
    ]) {
      const trigger = `document.querySelector('button[aria-label="${label}"]')`;
      await main.wait(`${trigger} && !${trigger}.disabled`);
      await main.evaluate(
        `${trigger}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))`,
      );
      const option = `[...document.querySelectorAll('[role="menuitem"]')].find(item => item.innerText.includes('${name}'))`;
      await main.wait(`Boolean(${option})`);
      await main.evaluate(`${option}.click()`);
      await main.wait(`${trigger}.textContent.includes('${name}')`);
    }
    await main.click("Create and submit for review");
    await main.wait(
      "document.body.innerText.includes('Potential duplicate payroll detected')",
    );
    await main.fill(
      '[role="dialog"] textarea',
      "Intentional replacement for the rejected entries",
    );
    await main.click("Proceed Anyway");
    await main.wait(
      `document.body.innerText.includes('Original batch ${rejectedNumber}')`,
    );
    await main.wait(`document.body.innerText.includes('Flow 2: Reviewed by')`);
    await main.evaluate(
      `[...document.querySelectorAll('[role="dialog"] a')].find(link => link.textContent === '${rejectedNumber}').click()`,
    );
    await main.wait(`document.body.innerText.includes('Replacement batches')`);
    await main.click("Select manpower for resubmission");
    assert.equal(
      await main.evaluate(
        `[...${checkboxes}].filter(box => !box.disabled).length`,
      ),
      1,
    );
    await main.click("Close report");
    await main.wait(`!document.querySelector('[role="dialog"]')`);
    await main.click("Payroll Register");
    console.log(
      "PASS: rejected report filter, rejection details, select/deselect all, selective submission, reassignment and bidirectional audit links in Chromium.",
    );
  }
  const registerUrl = api + "/hr-administration/payroll";
  const payrollResponse = await fetch(registerUrl, {
    headers: { "x-qa-role": "hr" },
  });
  assert.equal(payrollResponse.status, 200);
  const register = await payrollResponse.json();
  const fixture = register.records.find(({ id }) => id === rowId);
  const contract = register.categories.find(
    ({ id }) => id === fixture.details.categoryId,
  );
  for (const [label, value] of [
    ["Payroll year filter", String(fixture.details.year)],
    ["Payroll month filter", String(fixture.details.month)],
    ["Contract filter", String(contract.id)],
    ["Payroll status filter", "PENDING"],
  ]) {
    await main.evaluate(`(() => {
      const filter = document.querySelector('[aria-label="' + ${JSON.stringify(label)} + '"]');
      filter.value = ${JSON.stringify(value)};
      filter.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
  }
  await main.fill('[aria-label="Search payroll"]', "QA-PDF-FRESH");
  await main.wait(`document.body.innerText.includes('0 entries ·')`);
  const fresh = await fetch(registerUrl + "/records", {
    method: "POST",
    headers: { "content-type": "application/json", "x-qa-role": "hr" },
    body: JSON.stringify({
      ...fixture.details,
      reference: "QA-PDF-FRESH",
      scheduledPaymentDate: "2026-11-05",
    }),
  });
  assert.equal(fresh.status, 201);
  const downloadDir = await fs.mkdtemp(
    path.join(tmpdir(), "lenog-payroll-register-"),
  );
  try {
    await main.cmd("Browser.setDownloadBehavior", {
      behavior: "allow",
      downloadPath: downloadDir,
    });
    await main.click("Generate PDF Report");
    await main.wait(
      `document.querySelector('[role="dialog"] iframe[title="Independent Contractor Payroll PDF preview"]')?.src.startsWith('blob:')`,
    );
    await main.evaluate(
      `[...document.querySelectorAll('[role="dialog"] a[download]')].find(a => a.textContent.trim() === 'Download PDF').click()`,
    );
    const fileName = `Lenog Independent Contractor Payroll - ${fixture.details.year}-${String(fixture.details.month).padStart(2, "0")}.pdf`;
    const filePath = path.join(downloadDir, fileName);
    for (let i = 0; i < 100; i++) {
      if (
        await fs.access(filePath).then(
          () => true,
          () => false,
        )
      )
        break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const report = execFileSync("pdftotext", ["-layout", filePath, "-"], {
      encoding: "utf8",
    });
    assert.match(report, /QA-PDF-FRESH/);
    assert.match(report, /Pending entries\s+1/);
    assert.match(report, /Generated by\s+QA Hr/);
    assert.doesNotMatch(report, /QA-POPUP|0000-DEMO-01/);
    await main.click("Close");
    await main.wait(`!document.querySelector('[role="dialog"]')`);
    await main.wait(`document.body.innerText.includes('1 entries')`);
    await main.click("Generate Batch Report");
    await main.fill('[aria-label="Batch report payment date"]', "2026-11-05");
    await main.click("Preview records");
    await main.wait(
      `document.querySelector('[role="dialog"]')?.innerText.includes('QA-PDF-FRESH')`,
    );
    await main.wait(
      `document.querySelector('[role="dialog"] [role="status"]')?.innerText.includes('Unmapped / Unassigned')`,
    );
    assert.match(
      await main.evaluate(
        `document.querySelector('[role="dialog"] [role="status"]').innerText`,
      ),
      /QA-UNMAPPED-CATEGORY/,
    );
    await main.click("Download PDF");
    const batchPath = path.join(
      downloadDir,
      "Lenog Payroll Batch - Operation - 2026-11-05.pdf",
    );
    for (let i = 0; i < 100; i++) {
      if ((await fs.readdir(downloadDir)).includes(path.basename(batchPath)))
        break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const batchPdf = execFileSync("pdftotext", ["-layout", batchPath, "-"], {
      encoding: "utf8",
    });
    assert.match(batchPdf, /QA-PDF-FRESH/);
    assert.match(batchPdf, /Reviewed by: Operation PIC/);
    assert.match(batchPdf, /Total contractors: 1/);
    assert.match(batchPdf, /RM 255\.00/);
    assert.match(batchPdf, /Payment date: 2026-11-05/);
    assert.doesNotMatch(
      batchPdf,
      /QA-POPUP|QA-UNMAPPED-CATEGORY|QA-EXCLUDED-NA|QA-PROJECT-/,
    );
    await main.click("Close");
    await main.wait(`!document.querySelector('[role="dialog"]')`);
  } finally {
    await fs.rm(downloadDir, { recursive: true, force: true });
  }
  console.log(
    "PASS: payroll register toolbar, fresh database fetch, live filters, consolidated batch preview and both PDF downloads.",
  );
  // Inspect the actual super-admin depository controls.
  actor = "admin";
  await main.cmd("Page.navigate", {
    url: "http://127.0.0.1:24452/admin/users",
  });
  await main.wait(`document.body?.innerText.includes('Users')`);
  await main.click("Approved");
  await main.wait(`document.body?.innerText.includes('QA Preparer')`);
  await main.evaluate(
    `(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.includes('QA Preparer'));if(!b)throw Error('No user directory button');b.click()})()`,
  );
  await main.wait(`document.body?.innerText.includes('Signature depository')`);
  assert.ok(
    await main.evaluate(
      `!!document.querySelector('[aria-label="Management approval role"]')&&!!document.querySelector('[aria-label="HR payroll finalisation role"]')&&!!document.querySelector('input[type="file"]')`,
    ),
  );
  actor = "hr";
  await main.cmd("Page.navigate", {
    url: "http://127.0.0.1:24452/hr-administration/independant-contractor-payroll",
  });
  await main.wait(
    `!!document.querySelector('[aria-label="Import payroll workbook"]')`,
  );
  const { root } = await main.cmd("DOM.getDocument");
  const { nodeId } = await main.cmd("DOM.querySelector", {
    nodeId: root.nodeId,
    selector: '[aria-label="Import payroll workbook"]',
  });
  await main.cmd("DOM.setFileInputFiles", {
    nodeId,
    files: [path.resolve("tmp/Overall Freelance Payroll Summary 2026.xlsx")],
  });
  await main.wait(
    `!!document.querySelector('[aria-label="Workbook payment status summary"]')`,
  );
  const workbookSummary = (
    await main.evaluate(
      `document.querySelector('[aria-label="Workbook payment status summary"]').innerText`,
    )
  ).replace(/\s+/g, " ");
  assert.match(workbookSummary, /Done rows 1567 · RM 2,253,945\.87/);
  assert.match(workbookSummary, /Pending rows 29 · RM 90,352\.62/);
  assert.match(workbookSummary, /Missing or unrecognised status 0/);
  await main.click("Cancel");
  console.log(
    "PASS: actual workbook status and amount breakdown is visible before import confirmation.",
  );
  const filter = `document.querySelector('[aria-label="Project Code filter"]')`;
  const contractFilter = `document.querySelector('[aria-label="Contract filter"]')`;
  const selectProject = () =>
    main.evaluate(
      `(() => { const el = ${contractFilter}; el.value = [...el.options].find(option => option.text === 'Project').value; el.dispatchEvent(new Event('change', { bubbles: true })); })()`,
    );
  await selectProject();
  assert.equal(await main.evaluate(`${filter}.disabled`), false);
  assert.ok(
    await main.evaluate(
      `[...${filter}.options].some(option => option.text.startsWith('No Project Codes'))`,
    ),
  );
  await main.click("Reference Lists");
  const editCategory = async (name) =>
    main.evaluate(`
    [...document.querySelectorAll('tr')].find(row => row.cells[0]?.textContent.trim() === ${JSON.stringify(name)}).querySelector('button').click()
  `);
  for (const name of ["Miscellaneous", "C24-006 PCFSSB Service Rotating"]) {
    await editCategory(name);
    await main.wait(`!!document.querySelector('[role="dialog"]')`);
    assert.equal(
      await main.evaluate(
        `!!document.querySelector('[aria-label="Add Project Codes"]')`,
      ),
      false,
    );
    await main.click("Cancel");
  }
  await editCategory("Project");
  await main.wait(
    `!!document.querySelector('[aria-label="Add Project Codes"]')`,
  );
  const entry = '[aria-label="Add Project Codes"]';
  await main.fill(entry, "QA MANUAL A, QA-MANUAL-B\nqa-manual-b\nQA-REMOVE");
  await main.click("Add codes");
  assert.equal(
    await main.evaluate(
      `document.querySelectorAll('[aria-label="Assigned Project Codes"] li').length`,
    ),
    3,
  );
  await main.evaluate(
    `document.querySelector('[aria-label="Remove QA-REMOVE"]')?.click()`,
  );
  await main.evaluate(
    `document.querySelector('[aria-label="Choose detected Project Codes"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`,
  );
  for (const code of ["P24-081", "P24-082"]) {
    await main.wait(
      `[...document.querySelectorAll('[role="menuitemcheckbox"]')].some(item => item.textContent.trim() === '${code}')`,
    );
    await main.evaluate(
      `[...document.querySelectorAll('[role="menuitemcheckbox"]')].find(item => item.textContent.trim() === '${code}').click()`,
    );
  }
  await main.evaluate(
    `document.querySelector('[role="menu"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`,
  );
  await main.fill(entry, "QA-MANUAL-C");
  await main.click("Save category");
  await main.wait(
    `!document.querySelector('[role="dialog"]') && document.body.innerText.includes('P24-081, P24-082')`,
  );
  await main.click("Overview");
  await selectProject();
  assert.deepEqual(
    await main.evaluate(`[...${filter}.options].map(option => option.text)`),
    [
      "All Project Codes",
      "P24-081",
      "P24-082",
      "QA MANUAL A",
      "QA-MANUAL-B",
      "QA-MANUAL-C",
    ],
  );
  await main.evaluate(
    `(() => {const el = ${filter}; el.value = 'p24-081'; el.dispatchEvent(new Event('change', { bubbles: true })); })()`,
  );
  await main.wait(
    `document.querySelector('[aria-label="Monthly payroll summary table"]').innerText.replace(/\\s+/g, ' ').includes('Grand total 2 RM 40.00 RM 60.00 RM 100.00')`,
  );
  for (const [label, value] of [
    ["Total payroll", "RM 100.00"],
    ["Done payroll", "RM 40.00"],
    ["Pending payroll", "RM 60.00"],
    ["Manpower", "1"],
  ]) {
    assert.equal(
      await main.evaluate(`(() => {
      const label = [...document.querySelectorAll('span')].find(span => span.textContent === '${label}');
      return label.parentElement.nextElementSibling.textContent.replace(/\\s+/g, ' ');
    })()`),
      value,
    );
  }
  console.log(
    "PASS: Project-only bulk entry, case-insensitive deduplication, removal, detected code selection, saved codes in Overview, and filtered payroll totals.",
  );
  actor = "hr";
  const payrollPage =
    "http://127.0.0.1:24452/hr-administration/independant-contractor-payroll";
  const deletionNumber = "IC-" + String(deletionBatchId).padStart(6, "0");
  const deletionCheckbox = `document.querySelector('input[aria-label="Select payroll ${deletionRowId}"]')`;
  const allocationDot = `${deletionCheckbox}?.closest('td').querySelector('button[aria-label="View payroll batch ${deletionNumber}"]')`;
  await main.cmd("Page.navigate", { url: payrollPage });
  await main.click("Payroll Register");
  await main.wait(`${deletionCheckbox}?.disabled && !!${allocationDot}`);
  await main.click("Payroll Batch Reports");
  const deleteButton = `document.querySelector('button[aria-label="Delete ${deletionNumber}"]')`;
  await main.wait(deleteButton + " !== null");
  await main.evaluate(deleteButton + ".click()");
  await main.wait(
    `document.querySelector('[role="dialog"]')?.innerText.includes('QA Browser Delete Batch')`,
  );
  const confirmationText = await main.evaluate(
    "document.querySelector('[role=dialog]').innerText",
  );
  assert.match(confirmationText, /Batch number/);
  assert.match(confirmationText, /Number of manpower/);
  assert.match(confirmationText, /Total amount/);
  await main.click("Cancel");
  await main.wait("!document.querySelector('[role=dialog]')");
  await main.wait(deleteButton + " !== null");
  await main.evaluate(deleteButton + ".click()");
  await main.fill(
    '[role="dialog"] textarea',
    "Wrong manpower selected in Preview QA",
  );
  const confirmDelete = `document.querySelector('[role="dialog"] button[type="submit"]')`;
  await main.wait(`${confirmDelete} && !${confirmDelete}.disabled`);
  await main.evaluate(confirmDelete + ".click()");
  await main.wait(deleteButton + " === null");
  await main.click("Batch history");
  await main.wait(
    `document.body.innerText.includes('Wrong manpower selected in Preview QA')`,
  );
  await main.evaluate(
    `document.querySelector('[aria-label="Show historical report ${deletionNumber}"]').click()`,
  );
  await main.wait(
    `document.querySelector('[role="dialog"]')?.innerText.includes('Deleted by QA Hr')`,
  );
  assert.equal(
    await main.evaluate(
      `!!document.querySelector('[role="dialog"] [aria-label="Report flows"]')`,
    ),
    false,
  );
  await main.click("Close report");
  await main.click("Payroll Register");
  await main.wait(
    `${deletionCheckbox} && !${deletionCheckbox}.disabled && !${allocationDot}`,
  );
  await main.cmd("Page.reload");
  await main.wait(
    "document.body?.innerText.includes('Monthly payroll summary')",
  );
  await main.click("Payroll Register");
  await main.wait(
    `${deletionCheckbox} && !${deletionCheckbox}.disabled && !${allocationDot}`,
  );
  await main.evaluate(deletionCheckbox + ".click()");
  await main.click("Create batch report (1)");
  const approverButton = `document.querySelector('button[aria-label="Approver"]')`;
  await main.wait(`${approverButton} && !${approverButton}.disabled`);
  await main.evaluate(
    `${approverButton}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))`,
  );
  const managerOption = `[...document.querySelectorAll('[role="menuitem"]')].find(item => item.innerText.includes('QA Manager'))`;
  await main.wait(`Boolean(${managerOption})`);
  await main.evaluate(managerOption + ".click()");
  await main.wait(`${approverButton}.textContent.includes('QA Manager')`);
  await main.click("Save batch report");
  await main.wait(
    `document.querySelector('[role="dialog"]')?.innerText.includes('${deletionNumber} · Deleted')`,
  );
  await main.click("Cancel");
  await main.wait(
    `document.querySelector('[role="dialog"]')?.innerText.includes('Create payroll batch report')`,
  );
  await main.click("Save batch report");
  await main.wait(
    "document.body.innerText.includes('Potential duplicate payroll detected')",
  );
  await main.fill(
    '[role="dialog"] textarea',
    "Resubmitting the released original entry",
  );
  await main.click("Proceed Anyway");
  await main.wait("!document.querySelector('[role=dialog]')");
  const saved = await (
    await fetch(api + "/hr-administration/payroll", {
      headers: { "x-qa-role": "hr" },
    })
  ).json();
  const replacementBatch = saved.batches.find((batch) =>
    batch.records.some((row) => row.id === deletionRowId),
  );
  assert.equal(
    replacementBatch.workflow.duplicateOverride.reason,
    "Resubmitting the released original entry",
  );
  console.log(
    "PASS: Preview deletion confirmation, cancellation, audit history, green allocation dot removal, selectable entries after refresh, and reviewed resubmission.",
  );
  assert.deepEqual(errors, []);
  console.log(
    "PASS: in-page Show report modal without another window, four pages, prepared signature image, Signed fallback, Management approval restriction, HR-only finalisation, separate payment confirmation, expected date, signed PDF with embedded image, register status refresh and admin signature/role controls.",
  );
} catch (error) {
  if (popup) console.error(await popup.evaluate("document.body?.innerText"));
  if (main) console.error(await main.evaluate("document.body?.innerText"));
  throw error;
} finally {
  for (const s of sessions) {
    s.ws.close();
    await fetch("http://127.0.0.1:9222/json/close/" + s.target.id);
  }
}
