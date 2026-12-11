import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
const web = process.env.PAYROLL_QA_WEB_URL || "http://127.0.0.1:24452";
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
          if (r.headers.get("content-type") === "application/pdf") {
            await cmd("Fetch.fulfillRequest", {
              requestId: p.requestId,
              responseCode: status,
              responseHeaders: [...r.headers]
                .filter(([name]) =>
                  ["content-type", "content-disposition"].includes(name),
                )
                .map(([name, value]) => ({ name, value })),
              body: Buffer.from(await r.arrayBuffer()).toString("base64"),
            });
            return;
          }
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
  url = `${web}/hr-administration/payroll-batches/${batchId}/report`;
async function reloadAs(role) {
  actor = role;
  await main.cmd("Page.navigate", {
    url: `${web}/hr-administration/independant-contractor-payroll`,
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
    url: `${web}/hr-administration/independant-contractor-payroll`,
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
  const batchResponse = await fetch(
    `${api}/hr-administration/payroll/batches/${batchId}`,
    { headers: { "x-qa-role": "hr" } },
  );
  assert.equal(batchResponse.status, 200);
  const finalisedBatch = await batchResponse.json();
  for (const value of [
    `Payroll reference: ${number}`,
    `GRAND TOTAL: RM ${finalisedBatch.total}`,
    "Contract subtotal (RM)",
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
    5,
    "PDF should contain the logo, personal signature and three company chops",
  );
  assert.match(
    images[0],
    /\bimage\s+1600\s+1600\b/,
    "PDF must embed the LENOG logo",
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
  const doneRow = `document.querySelector('[aria-label="Payroll status ${rowId}"]').closest('tr')`;
  await main.wait(`${doneRow}.innerText.includes('25/09/2026 – 24/10/2026')`);
  const payslipDir = await fs.mkdtemp(
    path.join(tmpdir(), "lenog-payslip-browser-"),
  );
  try {
    await main.cmd("Browser.setDownloadBehavior", {
      behavior: "allow",
      downloadPath: payslipDir,
    });
    await main.evaluate(
      `[...${doneRow}.querySelectorAll("button")].find(button => button.textContent.trim() === "Generate Payslip").click()`,
    );
    const icon = `document.querySelector('[aria-label="Download payslip for entry ${rowId}"]')`;
    await main.wait(`Boolean(${icon} && !${icon}.disabled)`);
    const fileName = `Payslip-${rowId}-v1.pdf`;
    const readPayslip = async () => {
      for (let i = 0; i < 30; i++) {
        const bytes = await fs
          .readFile(path.join(payslipDir, fileName))
          .catch(() => null);
        if (bytes) return bytes;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error("The payslip did not download");
    };
    const generated = await readPayslip();
    assert.match(generated.subarray(0, 8).toString(), /^%PDF-/);
    await fs.unlink(path.join(payslipDir, fileName));
    await main.evaluate(`${icon}.click()`);
    assert.deepEqual(await readPayslip(), generated);
    console.log(
      "PASS: paid register row shows the working period, generates the PDF and downloads the saved bytes in Chromium.",
    );
  } finally {
    await main.cmd("Browser.setDownloadBehavior", { behavior: "default" });
    await fs.rm(payslipDir, { recursive: true, force: true });
  }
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
    const previewPdf = await main.evaluate(`(async () => {
      const dialog = document.querySelector('[role="dialog"]');
      const url = dialog.querySelector('iframe').src;
      if (dialog.querySelector('a[download]').href !== url) {
        throw new Error('Preview and download must use the same PDF blob');
      }
      const bytes = await (await fetch(url)).arrayBuffer();
      return new Uint8Array(bytes).toBase64();
    })()`);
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
    assert.deepEqual(
      await fs.readFile(filePath),
      Buffer.from(previewPdf, "base64"),
    );
    assert.match(report, /QA-PDF-FRESH/);
    assert.match(report, /Payment Date\s+Rate \(RM\)/);
    assert.match(report, /05\/11\/2026/);
    assert.match(report, /Pending entries\s+1/);
    assert.match(report, /Generated by\s+QA Hr/);
    assert.doesNotMatch(report, /QA-POPUP/);
    assert.match(report, /0000-DEMO-01/);
    await main.click("Close");
    await main.wait(`!document.querySelector('[role="dialog"]')`);
    await main.wait(`document.body.innerText.includes('1 entries')`);
    assert.equal(
      await main.evaluate(
        `[...document.querySelectorAll('button')].some(button => button.textContent.trim() === 'Generate Batch Report')`,
      ),
      false,
    );
  } finally {
    await fs.rm(downloadDir, { recursive: true, force: true });
  }
  console.log(
    "PASS: payroll register toolbar, fresh database fetch, live filters and PDF download.",
  );
  // Inspect the actual super-admin depository controls.
  actor = "admin";
  await main.cmd("Page.navigate", {
    url: `${web}/admin/users`,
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
    url: `${web}/hr-administration/independant-contractor-payroll`,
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
  const payrollPage = `${web}/hr-administration/independant-contractor-payroll`;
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
  // Exercise the real group editor and the register against the isolated API.
  const groupDialog = "document.querySelector('[role=dialog]')";
  const editorField = (label, element = "input") =>
    `[...${groupDialog}.querySelectorAll('label')].find(label => label.firstElementChild?.textContent === ${JSON.stringify(label)}).querySelector(${JSON.stringify(element)})`;
  const editField = (label, value, element = "input") =>
    main.evaluate(
      `(() => {
      const field = ${editorField(label, element)};
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, ${JSON.stringify(value)});
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.dispatchEvent(new Event('change', { bubbles: true }));
    })()`,
    );
  const groupRef = "QA-BROWSER-GROUP";
  async function openGroupForNewPayroll() {
    await main.click("New payroll");
    await main.click("Multiple manpower");
    await editField(
      "Contract / Project *",
      process.env.PAYROLL_QA_GROUP_CATEGORY,
      "select",
    );
    await editField("SRF / Project Code / Ref No. *", groupRef);
    await editField("Payroll month *", "5", "select");
  }
  async function fillGroupPerson(index) {
    const button = `${groupDialog}.querySelector('button[aria-label="Manpower"]')`;
    await main.wait(`Boolean(${button})`);
    await main.evaluate(
      `${button}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))`,
    );
    const name = "QA Group Contractor " + index;
    const menuItem = `[...document.querySelectorAll('[role=menuitem]')].find(item => item.firstElementChild?.nextElementSibling?.firstElementChild?.textContent === ${JSON.stringify(name)})`;
    await main.wait(`Boolean(${menuItem})`);
    await main.evaluate(`${menuItem}.click()`);
    await main.wait(
      `${editorField("Bank Account No. *")}.value === '0000000000${index}'`,
    );
    await editField("PIC *", "QA Browser PIC");
    await editField("Pay Period Start Date", "2026-04-25");
    await editField("Pay Period End Date", "2026-05-04");
    if (index === 1) {
      const month = editorField("Payroll month *", "select");
      assert.equal(await main.evaluate(`${month}.value`), "5");
      await editField("Payroll month *", "6", "select");
      assert.equal(await main.evaluate(`${month}.value`), "6");
      assert.equal(
        await main.evaluate(`${editorField("Pay Period Start Date")}.value`),
        "2026-04-25",
      );
      assert.equal(
        await main.evaluate(`${editorField("Pay Period End Date")}.value`),
        "2026-05-04",
      );
      await editField("Payroll month *", "5", "select");
    }
    if (index === 6) await editField("Scheduled payment date", "2026-05-05");
    if (index < 3) {
      await editField("Pay basis", "lump_sum", "select");
      await editField("Lump sum (RM)", index === 1 ? "2000" : "1500");
    } else {
      await editField("Hourly rate (RM)", String(20 + index));
      await editField("1.0× hours", String(10 + index));
      await editField("1.5× hours", "2.5");
      await editField("2.0× hours", "1");
    }
    if (index !== 2) {
      await editField("Adjustment 1 (RM)", "5");
      await editField("Adjustment 2 (RM)", "-1");
      await editField(
        "Remark",
        `Browser group payment remark ${index}`,
        "textarea",
      );
    }
  }
  await openGroupForNewPayroll();
  for (let i = 1; i <= 5; i++) {
    if (i > 1) await main.click("Add manpower");
    await fillGroupPerson(i);
  }
  await main.click("Save payroll");
  await main.wait(`!${groupDialog}`);
  await main.fill('[aria-label="Search payroll"]', groupRef);
  const browserGroupRows = `[...document.querySelectorAll('tbody tr')].filter(row => row.cells.length > 2 && row.textContent.includes('${groupRef}'))`;
  await main.wait(`${browserGroupRows}.length === 5`);
  const registerTable = `document.querySelector('[aria-label="Payroll register table"] table')`;
  assert.deepEqual(
    await main.evaluate(
      `[...${registerTable}.tHead.rows[0].cells].map(cell => cell.textContent)`,
    ),
    [
      "Select",
      "Manpower",
      "Contract / Reference",
      "Rate per Hour / Lump Sum (RM)",
      "Total 1.0x Hours",
      "Total 1.5x Hours",
      "Total 2.0x Hours",
      "Subtotal (RM)",
      "Adjustment 1 (RM)",
      "Adjustment 2 (RM)",
      "Grand Total (RM)",
      "Remark",
      "Payroll Month",
      "Pay Period",
      "Payroll Status",
      "Actions",
    ],
  );
  const groupedColumns = await main.evaluate(
    `${browserGroupRows}.map(row => [...row.cells].map(cell => cell.innerText))`,
  );
  for (const [i, rawCells] of [...groupedColumns].reverse().entries()) {
    const cells = rawCells.map((text) => text.replace(/\s+/g, " ").trim());
    const index = i + 1;
    assert.match(
      cells[1],
      new RegExp(`Synthetic Bank ${index}.*0000000000${index}`),
    );
    assert.equal(
      cells[3],
      [
        "RM 2,000.00",
        "RM 1,500.00",
        "RM 23.00/hour",
        "RM 24.00/hour",
        "RM 25.00/hour",
      ][i],
    );
    assert.deepEqual(
      cells.slice(4, 7),
      index < 3 ? ["-", "-", "-"] : [String(10 + index), "2.5", "1"],
    );
    assert.equal(
      cells[7],
      ["RM 2,000.00", "RM 1,500.00", "RM 431.25", "RM 474.00", "RM 518.75"][i],
    );
    assert.deepEqual(
      cells.slice(8, 10),
      index === 2 ? ["RM 0.00", "RM 0.00"] : ["RM 5.00", "-RM 1.00"],
    );
    assert.equal(
      cells[10],
      ["RM 2,004.00", "RM 1,500.00", "RM 435.25", "RM 478.00", "RM 522.75"][i],
    );
    assert.equal(
      cells[11],
      index === 2 ? "-" : `Browser group payment remark ${index}`,
    );
    assert.deepEqual(cells.slice(12, 15), [
      "May 2026",
      "25/04/2026 – 04/05/2026",
      "Pending",
    ]);
  }
  await openGroupForNewPayroll();
  await main.click("Open existing group");
  await main.click("Add manpower");
  await fillGroupPerson(6);
  await main.click("Save payroll");
  await main.wait(`!${groupDialog} && ${browserGroupRows}.length === 6`);
  const editGroupButton = `${browserGroupRows}[0].querySelector('button[aria-label^="Edit payroll group"]')`;
  await main.evaluate(`${editGroupButton}.click()`);
  await main.click("QA Group Contractor 5");
  await editField("1.5× hours", "5");
  await editField("Bank Account No. *", "00099999");
  await editField(
    "Remark",
    "Revised payment note\nTimesheet checked.",
    "textarea",
  );
  await main.evaluate(
    `${groupDialog}.querySelector('button[aria-label="Remove QA Group Contractor 2"]').click()`,
  );
  await main.click("Save payroll");
  await main.wait(`!${groupDialog} && ${browserGroupRows}.length === 5`);
  const changedCells = await main.evaluate(
    `[...${browserGroupRows}.find(row => row.textContent.includes('QA Group Contractor 5')).cells].map(cell => cell.innerText)`,
  );
  assert.equal(changedCells[5], "5");
  assert.match(changedCells[1], /00099999/);
  assert.match(changedCells[7], /612\.50/);
  assert.match(changedCells[10], /616\.50/);
  assert.equal(changedCells[11], "Revised payment note\nTimesheet checked.");
  assert.ok(
    await main.evaluate(
      `${browserGroupRows}.every(row => !row.textContent.includes('QA Group Contractor 2'))`,
    ),
  );
  await main.evaluate(`${editGroupButton}.click()`);
  await main.click("Add manpower");
  await fillGroupPerson(6);
  await main.click("Save payroll");
  const warningDialog = `[...document.querySelectorAll('[role=dialog]')].find(el => el.querySelector('h2')?.textContent === 'Potential duplicate payroll entry detected')`;
  const warningButton = (label) =>
    `[...${warningDialog}.querySelectorAll('button')].find(button => button.textContent === ${JSON.stringify(label)})`;
  await main.wait(
    `${warningDialog}?.innerText.includes('25/04/2026 – 04/05/2026')`,
  );
  assert.match(
    await main.evaluate(`${warningDialog}.innerText`),
    /QA Group Contractor 6.*QA-BROWSER-GROUP/s,
  );
  await main.evaluate(`${warningButton("Cancel")}.click()`);
  await main.wait(
    `!${warningDialog} && ${groupDialog}.innerText.includes('Edit payroll group') && ${browserGroupRows}.length === 5`,
  );
  await main.click("Save payroll");
  await main.wait(`Boolean(${warningDialog})`);
  await main.evaluate(`${warningButton("Continue Anyway")}.click()`);
  await main.wait(`!${groupDialog} && ${browserGroupRows}.length === 6`);
  const groupHeader = `[...${registerTable}.tBodies[0].rows].find(row => row.cells.length === 2 && row.textContent.includes('${groupRef}'))`;
  const bulkCheckbox = `${groupHeader}.querySelector('input[type=checkbox]')`;
  const groupToggle = `${groupHeader}.querySelector('button[aria-expanded]')`;
  const memberCheckboxes = `${browserGroupRows}.map(row => row.querySelector('input[type=checkbox]'))`;
  await main.evaluate(`${groupToggle}.click()`);
  await main.wait(
    `${browserGroupRows}.length === 0 && ${groupToggle}.ariaExpanded === 'false'`,
  );
  await main.evaluate(`${bulkCheckbox}.click()`);
  await main.wait(
    `document.body.innerText.includes('Create batch report (6)')`,
  );
  await main.evaluate(`${groupToggle}.click()`);
  await main.wait(
    `${memberCheckboxes}.length === 6 && ${memberCheckboxes}.every(input => input.checked)`,
  );
  await main.evaluate(`${bulkCheckbox}.click()`);
  await main.wait(
    `${memberCheckboxes}.every(input => !input.checked) && !${bulkCheckbox}.indeterminate`,
  );
  const groupCheckbox = `${browserGroupRows}[0].querySelector('input[type=checkbox]')`;
  const otherPaymentCheckbox = `${browserGroupRows}[1].querySelector('input[type=checkbox]')`;
  await main.evaluate(`${groupCheckbox}.click()`);
  await main.wait(
    `${groupCheckbox}.checked && !${otherPaymentCheckbox}.checked && ${bulkCheckbox}.indeterminate`,
  );
  await main.evaluate(`${otherPaymentCheckbox}.click()`);
  await main.wait(
    `${otherPaymentCheckbox}.checked && ${groupCheckbox}.checked`,
  );
  await main.evaluate(`${otherPaymentCheckbox}.click()`);
  const editedCheckbox = `${browserGroupRows}.find(row => row.textContent.includes('QA Group Contractor 5')).querySelector('input[type=checkbox]')`;
  await main.evaluate(`${bulkCheckbox}.click()`);
  await main.evaluate(
    `${memberCheckboxes}.filter(input => input !== ${groupCheckbox}).forEach(input => input.click())`,
  );
  await main.evaluate(`${editedCheckbox}.click()`);
  await main.wait(
    `document.body.innerText.replace(/\\s+/g, ' ').includes('2 selected · 2 manpower · RM 1,186.00')`,
  );
  await main.click("Create batch report (2)");
  await main.wait(`${approverButton} && !${approverButton}.disabled`);
  await main.evaluate(
    `${approverButton}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))`,
  );
  await main.wait(`Boolean(${managerOption})`);
  await main.evaluate(managerOption + ".click()");
  await main.click("Save batch report");
  await main.wait(`!${groupDialog}`);
  await main.click("Payroll Register");
  await main.wait(
    `${groupCheckbox}.disabled && Boolean(${browserGroupRows}[0].querySelector('button[aria-label^="View payroll batch"]'))`,
  );
  await main.wait(
    `${bulkCheckbox}.indeterminate && ${groupHeader}.innerText.includes('0 selected · 4 of 6 eligible')`,
  );
  await main.evaluate(`${bulkCheckbox}.click()`);
  await main.wait(`
    ${bulkCheckbox}.indeterminate && ${bulkCheckbox}.checked &&
    ${memberCheckboxes}.every(input => input.checked === !input.disabled) &&
    document.body.innerText.includes('Create batch report (4)')
  `);
  await main.evaluate(`${bulkCheckbox}.click()`);
  await main.wait(`${memberCheckboxes}.every(input => !input.checked)`);
  await main.evaluate(`${editGroupButton}.click()`);
  await main.wait(
    `${groupDialog}.innerText.includes('Locked by a payment batch or recorded payment.')`,
  );
  assert.equal(
    await main.evaluate(
      `[...${groupDialog}.querySelectorAll('button[aria-label="Remove QA Group Contractor 6"]')].length`,
    ),
    1,
  );
  await main.click("Cancel");
  await main.evaluate(
    `${browserGroupRows}[0].querySelector('button[aria-label^="View payroll batch"]').click()`,
  );
  await main.evaluate(`window.print=()=>{}`);
  await main.click("Print");
  const groupedPrint = await main.cmd("Page.printToPDF", {
    printBackground: true,
    preferCSSPageSize: true,
  });
  const groupPdf = Buffer.from(groupedPrint.data, "base64");
  const groupPrintText = execFileSync("pdftotext", ["-layout", "-", "-"], {
    input: groupPdf,
    encoding: "utf8",
  });
  assert.match(
    groupPrintText,
    /LENOG SDN BHD\s+INDEPENDENT CONTRACTOR PAYROLL REPORT/,
  );
  assert.match(groupPrintText, /Contract \/ Reference:/);
  assert.match(
    groupPrintText,
    /Manpower entries: 2\s+Contract subtotal \(RM\)/,
  );
  assert.match(
    groupPrintText,
    /QA Group Contractor 5.*25\.00\s+15\s+5\s+1\s+612\.50\s+5\.00\s+-1\.00\s+616\.50/,
  );
  assert.match(groupPrintText, /00099999/);
  assert.match(groupPrintText, /QA Group Contractor 6/);
  assert.doesNotMatch(groupPrintText, /QA Group Contractor [1-4]/);
  assert.match(
    execFileSync("pdfinfo", ["-"], { input: groupPdf, encoding: "utf8" }),
    /Page size:\s+119\d\.\d+ x 84\d\.\d+ pts \(A3\)/,
  );
  await main.evaluate(`window.dispatchEvent(new Event('afterprint'))`);
  await main.click("Close report");
  console.log(
    "PASS: browser edits grouped payroll, selects collapsed groups and individual members, updates selected totals, skips batched members, shows the payment-batch lock and green dot, and prints the selected values on A3.",
  );

  const {
    manpowerId: _manpowerId,
    categoryId: _categoryId,
    ...pagingDetails
  } = fixture.details;
  const pagingRef = "QA-REGISTER-PAGE";
  const pagingImport = await fetch(registerUrl + "/import", {
    method: "POST",
    headers: { "content-type": "application/json", "x-qa-role": "hr" },
    body: JSON.stringify({
      manpower: [],
      categories: [],
      records: Array.from({ length: 51 }, (_, index) => ({
        categoryName: contract.name,
        sourceKey: `${pagingRef}-${index}`,
        details: { ...pagingDetails, reference: `${pagingRef}-${index}` },
      })),
    }),
  });
  assert.equal(pagingImport.status, 200);
  assert.equal((await pagingImport.json()).added, 51);
  const reloadTimeout = AbortSignal.timeout(10_000);
  const reloaded = new Promise((resolve, reject) => {
    function onMessage(event) {
      if (JSON.parse(event.data).method !== "Page.loadEventFired") return;
      main.ws.removeEventListener("message", onMessage);
      resolve();
    }
    main.ws.addEventListener("message", onMessage, { signal: reloadTimeout });
    reloadTimeout.addEventListener(
      "abort",
      () => reject(reloadTimeout.reason),
      {
        once: true,
      },
    );
  });
  await main.cmd("Page.reload");
  await reloaded;
  await main.click("Payroll Register");
  await main.fill(
    '[aria-label="Payroll year filter"]',
    String(pagingDetails.year),
  );
  await main.fill('[aria-label="Search payroll"]', pagingRef);
  const registerRows = `${registerTable}?.tBodies[0].rows`;
  await main.wait(
    `${registerRows}?.length === 50 && document.body.innerText.includes('Page 1 of 2')`,
  );
  assert.ok(
    await main.evaluate(`(() => {
    const table = ${registerTable};
    const region = table.parentElement;
    region.scrollLeft = region.scrollWidth;
    region.scrollTop = 140;
    return region.scrollLeft > 0 && region.scrollTop > 0 &&
      [3, 11].every(index => {
        const header = table.tHead.rows[0].cells[index];
        const cell = table.tBodies[0].rows[0].cells[index];
        return Math.abs(header.getBoundingClientRect().top - region.getBoundingClientRect().top) < 2 &&
          Math.abs(header.getBoundingClientRect().right - cell.getBoundingClientRect().right) < 2 &&
          [header, cell].every(element => getComputedStyle(element).textAlign === (index === 3 ? 'right' : 'left'));
      });
  })()`),
    "Numeric and remark headers should stay aligned when scrolling the register",
  );
  const firstPageSelection = `${registerRows}[0].querySelector('input[type=checkbox]')`;
  const firstPageId = await main.evaluate(
    `${firstPageSelection}.id || ${firstPageSelection}.ariaLabel`,
  );
  await main.evaluate(`${firstPageSelection}.click()`);
  await main.click("Next");
  await main.wait(
    `${registerRows}?.length === 1 && document.body.innerText.includes('Page 2 of 2')`,
  );
  assert.notEqual(
    await main.evaluate(`${firstPageSelection}.ariaLabel`),
    firstPageId,
  );
  await main.click("Select this page");
  await main.wait(
    `document.body.innerText.includes('Create batch report (2)')`,
  );
  await main.click("Previous");
  await main.wait(
    `${registerRows}?.length === 50 && ${firstPageSelection}.checked`,
  );
  console.log(
    "PASS: register values and column order, sticky headers and numeric alignment while scrolling, search, pagination, and selection across pages.",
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
