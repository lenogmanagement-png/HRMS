import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { setTimeout as pause } from "node:timers/promises";

const require = createRequire(
  new URL("../artifacts/data-app/package.json", import.meta.url),
);
const ecsPath = "/hr-administration/external/payroll-process-tracking";

async function waitFor(check, description) {
  for (let attempt = 0; attempt < 160; attempt++) {
    const result = await check();
    if (result) return result;
    await pause(100);
  }
  throw new Error(`Timed out waiting for ${description}`);
}

/** Runs the built UI in Chromium against the integration test's disposable API. */
export async function testEcsPayrollInBrowser(
  api,
  session,
  { manualOnly = false, payslipCycleId, largeRosterCycleId } = {},
) {
  const { preview } = await import(require.resolve("vite"));
  const dir = await mkdtemp(`${tmpdir()}/ecs-master-browser-`);
  let web, chrome, socket;
  try {
    web = await preview({
      configFile: "artifacts/data-app/vite.config.ts",
      preview: { host: "127.0.0.1", port: 0, proxy: { "/api": api } },
    });
    const origin = `http://127.0.0.1:${web.httpServer.address().port}`;
    chrome = spawn(
      process.env.CHROMIUM_BIN || "chromium",
      [
        "--headless",
        "--no-sandbox",
        "--disable-dev-shm-usage",
        "--remote-debugging-port=0",
        `--user-data-dir=${dir}/profile`,
        "about:blank",
      ],
      { stdio: "ignore" },
    );
    const debugPort = await waitFor(async () => {
      try {
        const data = await readFile(
          `${dir}/profile/DevToolsActivePort`,
          "utf8",
        );
        return Number(data.split("\n")[0]);
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
    }, "Chromium");
    const targets = await (
      await fetch(`http://127.0.0.1:${debugPort}/json/list`)
    ).json();
    socket = new WebSocket(
      targets.find(({ type }) => type === "page").webSocketDebuggerUrl,
    );
    await once(socket, "open");
    let sequence = 0;
    const pending = new Map();
    const cycleRequests = new Map();
    const browserErrors = [];
    socket.addEventListener("message", ({ data }) => {
      const { id, result, error, method, params } = JSON.parse(data);
      if (
        method === "Network.requestWillBeSent" &&
        params.request.method === "POST" &&
        new URL(params.request.url).pathname === `/api${ecsPath}/cycles`
      ) {
        cycleRequests.set(params.requestId, {
          body: JSON.parse(params.request.postData),
        });
      }
      if (method === "Network.responseReceived") {
        const request = cycleRequests.get(params.requestId);
        if (request) request.status = params.response.status;
      }
      if (method === "Runtime.exceptionThrown")
        browserErrors.push(params.exceptionDetails.text);
      const request = pending.get(id);
      if (!request) return;
      pending.delete(id);
      if (error) request.reject(new Error(error.message));
      else request.resolve(result);
    });
    function command(method, params = {}) {
      return new Promise((resolve, reject) => {
        const id = ++sequence;
        pending.set(id, { resolve, reject });
        socket.send(JSON.stringify({ id, method, params }));
      });
    }
    async function evaluate(expression) {
      const result = await command("Runtime.evaluate", {
        expression,
        returnByValue: true,
      });
      assert.ok(
        !result.exceptionDetails,
        JSON.stringify(result.exceptionDetails),
      );
      return result.result.value;
    }
    const hasText = (value) =>
      waitFor(
        () =>
          evaluate(
            `document.body?.innerText.includes(${JSON.stringify(value)})`,
          ),
        value,
      );
    const click = (label, selector = "button") =>
      waitFor(
        () =>
          evaluate(`(() => {
        const element = [...document.querySelectorAll(${JSON.stringify(selector)})]
          .find(node => node.textContent.trim() === ${JSON.stringify(label)} && !node.disabled);
        if (!element) return false;
        element.click();
        return true;
      })()`),
        label,
      );
    async function setField(selector, value, scope = '[role="dialog"]') {
      assert.ok(
        await evaluate(`(() => {
        const field = document.querySelector(${JSON.stringify(`${scope} ${selector}`)});
        if (!field) return false;
        const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value").set;
        setter.call(field, ${JSON.stringify(value)});
        field.dispatchEvent(new Event(field.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
        return field.value === ${JSON.stringify(value)};
      })()`),
        selector,
      );
    }

    assert.ok(
      (
        await command("Network.setCookie", {
          name: "session",
          value: session.slice("session=".length),
          url: origin,
        })
      ).success,
    );
    await command("Page.navigate", { url: `${origin}${ecsPath}/manpower` });
    if (manualOnly) {
      await hasText("The Master List is empty.");
      await click("Add manpower");
      await hasText("Add ECS manpower");
      await setField('input[name="staffId"]', "ZZ-ABSENT");
      await setField('input[name="fullName"]', "Absent from workbook");
      await setField('input[name="contractNumber"]', "ZZ-MANUAL");
      await setField('input[name="effectiveFrom"]', "2025-01-01");
      await click("Save manpower");
      await hasText("ZZ-ABSENT was added to the Master List.");
      await waitFor(
        () =>
          evaluate(
            `[...document.querySelectorAll("tbody tr")].some(row => row.textContent.includes("ZZ-ABSENT"))`,
          ),
        "the newly added staff row",
      );
      console.log(
        "PASS: Chromium adds the first manpower record directly from an empty Master List.",
      );
      return;
    }
    await hasText("Contract Number");
    assert.equal(
      await evaluate(
        `[...document.querySelectorAll("th")].some(th => th.textContent.includes("Project"))`,
      ),
      false,
    );

    const xlsx = require("xlsx");
    const file = `${dir}/master.xlsx`;
    const book = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(
      book,
      xlsx.utils.aoa_to_sheet([
        ["Staff ID", "Full Name", "Contract Number", "Project Code"],
        ["0001", "Browser Updated", "CTR-3", "Ignored"],
        ["BROWSER-NEW", "Browser Starter", "CTR-3", "Ignored"],
        ["BROWSER-DUP", "Duplicate A", "CTR-3", "Ignored"],
        [" browser-dup ", "Duplicate B", "CTR-2", "Ignored"],
        ["BROWSER-INVALID", "Invalid Row", "", "Ignored"],
        ["", "", "", "Ignored project-only row"],
      ]),
      "Manpower",
    );
    xlsx.writeFile(book, file);
    async function previewWorkbook() {
      await click("Import master list");
      const { root } = await command("DOM.getDocument");
      const { nodeId } = await command("DOM.querySelector", {
        nodeId: root.nodeId,
        selector: 'input[type="file"]',
      });
      assert.ok(nodeId);
      await command("DOM.setFileInputFiles", { nodeId, files: [file] });
      await hasText("Contract Number *");
      assert.equal(
        await evaluate(
          `document.querySelector('[role="dialog"]').textContent.includes("Project Code")`,
        ),
        false,
      );
      await click("Preview import");
    }

    await previewWorkbook();
    for (const label of [
      "New 1",
      "Updated 1",
      "Unchanged 0",
      "Potential duplicate 2",
      "Missing or invalid 1",
    ])
      await hasText(label);
    assert.equal(
      await evaluate(
        `document.querySelector('[role="dialog"] table').textContent.includes("Project")`,
      ),
      false,
    );
    await click("Confirm import");
    await hasText("Import saved.");
    await click("Close");
    await hasText("Browser Starter");
    await previewWorkbook();
    for (const label of ["New 0", "Updated 0", "Unchanged 2"])
      await hasText(label);
    await click("Confirm import");
    await hasText("Import saved.");
    await click("Close");
    assert.equal(
      await evaluate(
        `[...document.querySelectorAll("tbody tr")].filter(row => row.textContent.includes("BROWSER-NEW")).length`,
      ),
      1,
    );
    await click("Audit history", "a");
    await hasText("Operator ECS");
    await click("confirm manpower import", "summary span:first-child");
    await hasText('"unchanged": 2');
    console.log(
      "PASS: Chromium Excel mapping, preview, confirmation, repeat import and audit history",
    );

    await command("Network.enable");
    await command("Runtime.enable");
    await click("ECS Manpower Master List", 'nav[aria-label="ECS payroll"] a');
    const dateButton = (id) =>
      `button[aria-label^="Change effective date for ${id},"]`;
    await waitFor(
      () =>
        evaluate(`(() => {
      const button = document.querySelector(${JSON.stringify(dateButton("BROWSER-NEW"))});
      if (!button) return false;
      button.click();
      return true;
    })()`),
      "row effective date",
    );
    await setField('input[name="effectiveFrom"]', "2025-08-17");
    await click("Save effective date");
    await hasText("Effective date updated for 1 staff member.");
    await click("2025-08-17", dateButton("BROWSER-NEW"));
    await click("Close", '[role="dialog"] button');
    for (const id of ["BROWSER-NEW", "NEW-STAFF"]) {
      assert.ok(
        await evaluate(`(() => {
        const checkbox = document.querySelector(${JSON.stringify(`input[aria-label="Select ${id}"]`)});
        if (!checkbox) return false;
        checkbox.click();
        return checkbox.checked;
      })()`),
      );
    }
    await click("Change effective date (2)");
    await setField('input[name="effectiveFrom"]', "2025-10-20");
    await click("Save effective date");
    await hasText("Effective date updated for 2 staff members.");
    await waitFor(
      () =>
        evaluate(`[${JSON.stringify(dateButton("BROWSER-NEW"))}, ${JSON.stringify(dateButton("NEW-STAFF"))}]
        .every(selector => document.querySelector(selector)?.textContent.trim() === "2025-10-20")`),
      "both updated dates",
    );
    console.log(
      "PASS: Chromium changes an effective date directly and applies a shared date to selected staff.",
    );

    const deleteButton = 'button[aria-label="Delete BROWSER-NEW"]';
    await click("Delete", deleteButton);
    await hasText("Delete manpower record");
    await click("Cancel", '[role="dialog"] button');
    await click("Delete", deleteButton);
    await click("Delete manpower", '[role="dialog"] button');
    await hasText("BROWSER-NEW was removed from the Master List.");
    await waitFor(
      () =>
        evaluate(`!document.querySelector(${JSON.stringify(deleteButton)})`),
      "deleted staff row to disappear",
    );
    await click("Audit history", "a");
    await click("remove manpower from master list", "summary span:first-child");
    await hasText('"removedOn":');
    console.log(
      "PASS: Chromium cancels and confirms manpower deletion and shows its audit entry.",
    );

    await click("ECS Manpower Master List", 'nav[aria-label="ECS payroll"] a');
    await click("Add manpower");
    await hasText("Add ECS manpower");
    await setField('input[name="staffId"]', "BROWSER-NEW");
    await setField('input[name="fullName"]', "Browser Starter");
    await setField('input[name="contractNumber"]', "CTR-3");
    await click("Save manpower");
    await hasText("BROWSER-NEW was added to the Master List.");
    await waitFor(
      () =>
        evaluate(`!!document.querySelector(${JSON.stringify(deleteButton)})`),
      "restored staff row",
    );
    await click("Audit history", "a");
    await click("restore manpower", "summary span:first-child");
    await hasText('"removedOn":');
    console.log(
      "PASS: Chromium re-adds a removed Staff ID using Add manpower.",
    );

    await click("ECS Manpower Master List", 'nav[aria-label="ECS payroll"] a');
    const restoredRow = 'tr:has(button[aria-label="Delete BROWSER-NEW"])';
    await click("Edit", `${restoredRow} button`);
    await click("Change effective date", '[role="dialog"] button');
    await setField('input[name="effectiveFrom"]', "2099-02-22");
    await click("Save effective date");
    await hasText("Effective date updated for 1 staff member.");
    await waitFor(
      () =>
        evaluate(
          `document.querySelector(${JSON.stringify(dateButton("BROWSER-NEW"))})?.textContent.trim() === "2099-02-22"`,
        ),
      "the future effective date in the Master List",
    );
    console.log(
      "PASS: Chromium schedules a future effective date from the Edit dialog.",
    );

    await click("Dashboard", 'nav[aria-label="ECS payroll"] a');
    await click("Manage contracts");
    const contractDeleteButton = 'button[aria-label="Delete contract ZZ-DELETE"]';
    const contractDialogButton = '[role="dialog"] button';
    await click("Delete", contractDeleteButton);
    await click("Cancel", contractDialogButton);
    await click("Delete", 'button[aria-label="Delete contract CTR-1"]');
    await hasText("This contract has payroll cycles and cannot be deleted.");
    await click("Close", contractDialogButton);
    await click("Delete", 'button[aria-label="Delete contract ZZ-KEEP-HISTORY"]');
    await hasText("Set it to inactive before deleting it.");
    await click("Close", contractDialogButton);
    await click("Delete", contractDeleteButton);
    await click("Delete contract", contractDialogButton);
    await waitFor(
      () => evaluate(`!document.querySelector(${JSON.stringify(contractDeleteButton)})`),
      "the deleted contract to disappear from the register",
    );
    const inactiveDeleteButton = 'button[aria-label="Delete contract ZZ-DELETE-HISTORY"]';
    await click("Delete", inactiveDeleteButton);
    await hasText("permanently deletes any manpower assignments for this contract");
    await click("Delete contract", contractDialogButton);
    await waitFor(
      () => evaluate(`!document.querySelector(${JSON.stringify(inactiveDeleteButton)})`),
      "the inactive contract with assignment history to disappear",
    );
    console.log(
      "PASS: Chromium protects contracts with cycles or active assignment history and confirms inactive contract deletion.",
    );
    await click("Create payroll cycle");
    await hasText("Cut-off start");
    await setField("select[required]", "ZZ-MANUAL");
    await setField('input[type="month"]', "2025-12");
    await setField('input[name="cutoffStart"]', "2025-12-03");
    await setField('input[name="cutoffEnd"]', "2025-12-29");
    await setField('input[name="deadline"]', "2099-01-02");
    await setField('input[name="date-Basic Salary"]', "2026-01-05");
    await setField('input[name="date-Overtime (OT)"]', "2026-01-08");
    await setField('select[name="reviewerId"]', "2");
    await setField('select[name="approverId"]', "3");
    await click(
      "Create payroll cycle",
      '[role="dialog"] button[type="submit"]',
    );
    const request = await waitFor(
      () => [...cycleRequests.values()].find(({ status }) => status),
      "the cycle creation response",
    );
    assert.deepEqual(request.body, {
      contractNumber: "ZZ-MANUAL",
      period: "2025-12",
      config: {
        cutoffStart: "2025-12-03",
        cutoffEnd: "2025-12-29",
        deadline: "2099-01-02",
        runTypes: ["Basic Salary", "Overtime (OT)"],
        schedule: {
          "Basic Salary": "2026-01-05",
          "Overtime (OT)": "2026-01-08",
        },
        requiredDocs: [],
        reviewerId: 2,
        approverId: 3,
      },
    });
    assert.equal(request.status, 201);
    await waitFor(
      () =>
        evaluate(
          `location.pathname.startsWith(${JSON.stringify(`${ecsPath}/cycle/`)})`,
        ),
      "navigation to the new cycle",
    );
    await hasText("Absent from workbook");
    assert.deepEqual(browserErrors, []);
    console.log(
      "PASS: Chromium submits all cycle fields, receives HTTP 201, and opens the new roster.",
    );

    const updateTimesheet = () => click(
      "Update",
      'button[aria-label="Update timesheet for Absent from workbook"]',
    );
    const remarks = "Awaiting supervisor verification.";
    await hasText("Awaiting submission");
    await updateTimesheet();
    await setField('select[name="submissionStatus"]', "Pending");
    await setField('textarea[name="remarks"]', remarks);
    await click("Save", '[role="dialog"] button[type="submit"]');
    const pendingRow = () => evaluate(`[...document.querySelectorAll("#pre tbody tr")].some(
      row => row.textContent.includes(${JSON.stringify(remarks)}) &&
        row.querySelector(".bg-amber-100")?.textContent === "Pending" &&
        !row.querySelector('input[type="checkbox"]').checked
    )`);
    await waitFor(pendingRow, "the amber Pending badge and saved roster remarks");
    await hasText("1 · 100%");
    const statusFilter = 'select[aria-label="Status Filter"]';
    const rowCount = (scope) =>
      evaluate(`document.querySelectorAll(${JSON.stringify(`${scope} tbody tr`)}).length`);
    const selectedStatus = (scope) =>
      evaluate(`document.querySelector(${JSON.stringify(`${scope} ${statusFilter}`)}).value`);
    const preSummary = () =>
      evaluate('document.querySelector("#pre .tabular-nums").parentElement.parentElement.textContent');
    const summary = await preSummary();
    await setField(statusFilter, "Pending", "#pre");
    await setField('input[type="search"]', "absent from workbook", "#pre");
    assert.equal(await rowCount("#pre"), 1);
    await setField('input[type="search"]', "absent from workbook", "#processing");
    await setField(statusFilter, "Received", "#processing");
    assert.equal(await rowCount("#processing"), 0);
    assert.equal(await rowCount("#pre"), 1);
    assert.equal(await selectedStatus("#pre"), "Pending");
    await setField(statusFilter, "Overdue", "#pre");
    assert.equal(await rowCount("#pre"), 0);
    assert.equal(await preSummary(), summary);
    await click("Reset Filters", "#pre button");
    assert.equal(await rowCount("#pre"), 1);
    assert.equal(await selectedStatus("#pre"), "");
    assert.equal(await selectedStatus("#processing"), "Received");
    console.log("PASS: Chromium combines search and status, keeps stage filters independent, and preserves full-roster summary figures.");
    const timeOrigin = await evaluate("performance.timeOrigin");
    await command("Page.reload");
    await waitFor(async () =>
      (await evaluate("performance.timeOrigin")) !== timeOrigin &&
      await pendingRow(), "Pending and its remark after reloading the page");
    await updateTimesheet();
    await setField('select[name="submissionStatus"]', "Received");
    await setField('input[name="receivedDate"]', "2025-12-30");
    await click("Save", '[role="dialog"] button[type="submit"]');
    await waitFor(
      () => evaluate(`document.querySelector("#pre tbody .bg-emerald-100")?.textContent === "Received"`),
      "the green Received badge",
    );
    console.log(
      "PASS: Chromium updates Pending with remarks, reloads the saved row, and records receipt.",
    );

    if (payslipCycleId) {
      const checklist = 'section[aria-label="Payslip issuance"]';
      await command("Page.navigate", {
        url: `${origin}${ecsPath}/cycle/${payslipCycleId}`,
      });
      await hasText("0 of 3 generated");
      assert.equal(
        await evaluate(
          `!!document.querySelector(${JSON.stringify(`${checklist} input[type="file"]`)})`,
        ),
        false,
      );
      async function savePayslips() {
        await click("Save payslip checklist", `${checklist} button`);
        await waitFor(
          () =>
            evaluate(`[...document.querySelectorAll(${JSON.stringify(`${checklist} button`)})]
          .some(button => button.textContent.trim() === "Save payslip checklist" && button.disabled)`),
          "payslip checklist saved",
        );
      }
      await click(
        "",
        `${checklist} [aria-label="Payslip generated for Payslip Staff 1 (PAY-A)"]`,
      );
      await hasText("1 of 3 generated");
      await savePayslips();
      await setField(statusFilter, "Generated", checklist);
      await setField('input[type="search"]', "roster coordinator", checklist);
      assert.equal(await rowCount(checklist), 1);
      await setField('input[type="search"]', "PAY-B", checklist);
      assert.equal(await rowCount(checklist), 0);
      await hasText("1 of 3 generated");
      await click("Reset Filters", `${checklist} button`);
      assert.equal(await rowCount(checklist), 3);
      const selectAll = `${checklist} [aria-label="Toggle all generated payslips for contract PAYSLIP-CHECK"]`;
      assert.equal(
        await evaluate(
          `document.querySelector(${JSON.stringify(selectAll)}).getAttribute("aria-checked")`,
        ),
        "mixed",
      );
      await click("", selectAll);
      await hasText("3 of 3 generated");
      await savePayslips();
      await command("Page.reload");
      await hasText("3 of 3 generated");
      assert.deepEqual(browserErrors, []);
      console.log(
        "PASS: Chromium confirms an individual payslip, ticks the full contract roster, and reloads the saved checklist.",
      );
    }
    if (largeRosterCycleId) {
      await command("Page.navigate", {
        url: `${origin}${ecsPath}/cycle/${largeRosterCycleId}`,
      });
      await hasText("Large roster staff 1");
      assert.equal(await rowCount("#pre"), 50);
      await click("Next page", "#pre button");
      assert.equal(
        await evaluate('document.querySelector("#pre tbody tr td").textContent'),
        "LARGE-0051",
      );
      await setField('input[type="search"]', "LARGE-1000", "#pre");
      assert.equal(await rowCount("#pre"), 1);
      assert.equal(await rowCount("#processing"), 50);
      assert.equal(await rowCount("#post"), 50);
      await click("Reset Filters", "#pre button");
      assert.equal(
        await evaluate('document.querySelector("#pre tbody tr td").textContent'),
        "LARGE-0001",
      );
      for (const width of [1280, 390]) {
        await command("Emulation.setDeviceMetricsOverride", {
          width,
          height: 900,
          deviceScaleFactor: 1,
          mobile: false,
        });
        for (const scope of ["#pre", "#processing", "#post"]) {
          await waitFor(
            () => evaluate(`(() => {
              const root = document.querySelector(${JSON.stringify(scope)});
              const search = root.querySelector('input[type="search"]').getBoundingClientRect();
              const status = root.querySelector(${JSON.stringify(statusFilter)}).getBoundingClientRect();
              return innerWidth === ${width} && (${width} === 390
                ? status.top >= search.bottom && Math.abs(status.left - search.left) < 1
                : status.left >= search.right && Math.abs(status.top - search.top) < 1);
            })()`),
            `${scope} filter layout at ${width}px`,
          );
        }
      }
      assert.deepEqual(browserErrors, []);
      console.log("PASS: Chromium paginates a 1,000-person roster, searches across pages, and verifies desktop and mobile controls in all three stages.");
    }
  } finally {
    socket?.close();
    if (chrome && chrome.exitCode === null && chrome.pid) {
      const exited = once(chrome, "exit");
      chrome.kill();
      await exited;
    }
    await web?.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}
