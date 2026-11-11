/** Browser smoke helper, invoked only by the isolated synthetic integration harness. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdir, writeFile } from "node:fs/promises";
export async function recruitmentBrowserSmoke(base, qaDir, profileId, context) {
  const probe = createServer();
  await new Promise((r) => probe.listen(0, "127.0.0.1", r));
  const port = probe.address().port;
  await new Promise((r) => probe.close(r));
  const browser = spawn(
    process.env.CHROMIUM_BIN || "chromium",
    [
      "--headless",
      "--no-sandbox",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${qaDir}/browser`,
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  let ws;
  let count = 0;
  const failures = [];
  const pause = () => new Promise((r) => setTimeout(r, 100));
  try {
    let target;
    for (let n = 0; n < 100; n++) {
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
    assert.ok(target?.webSocketDebuggerUrl, "Chromium debugger unavailable");
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r, j) => {
      ws.onopen = r;
      ws.onerror = j;
    });
    let nextId = 1;
    const pending = new Map();
    ws.onmessage = (e) => {
      const v = JSON.parse(e.data);
      if (v.id) {
        const p = pending.get(v.id);
        pending.delete(v.id);
        v.error ? p?.reject(Error(v.error.message)) : p?.resolve(v.result);
      }
      if (v.method === "Page.javascriptDialogOpening")
        void cdp("Page.handleJavaScriptDialog", {
          accept: true,
          promptText: "Synthetic browser document verification",
        }).catch((e) => failures.push(e.message));
      if (v.method === "Runtime.exceptionThrown")
        failures.push(
          v.params.exceptionDetails.text +
            ": " +
            (v.params.exceptionDetails.exception?.description ?? ""),
        );
    };
    const cdp = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params }));
      });
    const evaluate = async (expression) => {
      const result = await cdp("Runtime.evaluate", {
        expression,
        returnByValue: true,
        awaitPromise: true,
      });
      if (result.exceptionDetails)
        throw Error(
          result.exceptionDetails.exception?.description ??
            result.exceptionDetails.text,
        );
      return result.result.value;
    };
    await cdp("Page.enable");
    await cdp("Runtime.enable");
    await cdp("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 1000,
      deviceScaleFactor: 1,
      mobile: false,
    });
    async function open(path, text) {
      await cdp("Page.navigate", { url: base + path });
      for (let n = 0; n < 100; n++) {
        const body = await evaluate("document.body?.innerText??''");
        if (
          body.toLowerCase().includes(text.toLowerCase()) &&
          !body.includes("Loading recruitment…") &&
          !body.includes("Loading candidate…")
        ) {
          assert.ok(!body.includes("Something went wrong"), body);
          count++;
          return body;
        }
        await pause();
      }
      throw Error(
        `Browser did not render ${path}: ` +
          (await evaluate("document.body?.innerText??''")),
      );
    }
    if(context&&process.env.RRF_ADMIN_BROWSER_ONLY==='1'){const {rrfAdminDelegationBrowser}=await import('./rrf-admin-delegation-browser.mjs');await rrfAdminDelegationBrowser({cdp,evaluate,open,context});assert.deepEqual(failures,[],"Unhandled browser exceptions");return;}
    await open("/hrms/recruitment", "Recruitment Requests");
    for (const [path, text] of [
      ["dashboard", "Total applications"],
      ["candidates", "APP-"],
      ["tasks", "My Pending Actions"],
      ["interviews", "Interview Management"],
      ["approvals", "CEO Approvals"],
      ["offers", "Offer Letter Management"],
      ["verification", "Pre-Employment Verification"],
      ["onboarding", "Onboarding Management"],
      ["reports", "Application funnel"],
      ["settings", "Grant responsibility"],
    ])
      await open("/hrms/recruitment/" + path, text);
    await open(
      "/hrms/recruitment/candidates/" + profileId,
      "CV submission & documents",
    );
    await evaluate(
      `document.querySelectorAll('select')[0].value='submit-application';document.querySelectorAll('select')[0].dispatchEvent(new Event('change',{bubbles:true}));`,
    );
    await pause();
    const form = await evaluate(
      'document.querySelector("form")?.innerText??""',
    );
    assert.ok(form.includes("Confirm and submit"), form);
    count++;
    await evaluate('document.querySelector("form").requestSubmit()');
    for (let n = 0; n < 50; n++) {
      if (
        (await evaluate("document.body?.innerText??''")).includes(
          "Latest CV and Employment Application Form must both be verified",
        )
      )
        break;
      await pause();
    }
    assert.ok(
      (await evaluate("document.body?.innerText??''")).includes(
        "Latest CV and Employment Application Form must both be verified",
      ),
    );
    count++;
    await cdp("Emulation.setDeviceMetricsOverride", {
      width: 390,
      height: 844,
      deviceScaleFactor: 1,
      mobile: true,
    });
    await open("/hrms/recruitment/candidates", "Candidate Database");
    await cdp("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 1000,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await open("/hrms/recruitment/dashboard", "Total applications");
    const screenshot = await cdp("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: false,
    });
    await mkdir(".local/recruitment-qa", { recursive: true });
    await writeFile(
      ".local/recruitment-qa/dashboard.png",
      Buffer.from(screenshot.data, "base64"),
    );
    if (context) {
      const { recruitmentBrowserE2e } =
        await import("./recruitment-browser-e2e.mjs");
      await recruitmentBrowserE2e({
        cdp,
        evaluate,
        open,
        base,
        qaDir,
        context,
      });
    }
    if(context&&process.env.RRF_SEVEN_STAGE === "1"){const {rrfSevenStageBrowser}=await import("./rrf-seven-stage-browser.mjs");await rrfSevenStageBrowser({cdp,evaluate,open,base,qaDir,context});const {rrfAdminDelegationBrowser}=await import("./rrf-admin-delegation-browser.mjs");await rrfAdminDelegationBrowser({cdp,evaluate,open,context});}
    assert.deepEqual(failures, [], "Unhandled browser exceptions");
    console.log(
      `PASS: ${count} Chromium route, responsive-layout and stage-gate smoke checks; no browser exceptions.`,
    );
  } finally {
    ws?.close();
    browser.kill("SIGTERM");
    await new Promise((r) => browser.once("exit", r));
  }
}
