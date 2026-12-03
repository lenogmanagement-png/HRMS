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
export async function testMasterImportInBrowser(api, session) {
  const { preview } = await import(require.resolve("vite"));
  const xlsx = require("xlsx");
  const dir = await mkdtemp(`${tmpdir()}/ecs-master-browser-`);
  let web, chrome, socket;
  try {
    web = await preview({
      configFile: "artifacts/data-app/vite.config.ts",
      preview: { host: "127.0.0.1", port: 0, proxy: { "/api": api } },
    });
    const origin = `http://127.0.0.1:${web.httpServer.address().port}`;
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
    socket.addEventListener("message", ({ data }) => {
      const { id, result, error } = JSON.parse(data);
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
    await hasText("Contract Number");
    assert.equal(
      await evaluate(
        `[...document.querySelectorAll("th")].some(th => th.textContent.includes("Project"))`,
      ),
      false,
    );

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
