// Called only by workflow-test.py against temporary certificates and sample data.
import { chromium } from "../../data-app/node_modules/playwright/index.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const origin = "https://127.0.0.1:29444";
const browser = await chromium.launch({
  executablePath:
    process.env.REPLIT_PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
});
try {
  const page = await browser.newPage({
    ignoreHTTPSErrors: true,
    clientCertificates: [{ origin, certPath: "3.pem", keyPath: "3.key" }],
  });
  page.setDefaultTimeout(8000);
  page.on("pageerror", console.error);
  // Inspect the Blob actually passed to the viewer. Chromium can discard
  // binary no-store response bodies before DevTools requests them.
  await page.addInitScript(() => {
    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob) => {
      window.viewerHeader = blob.slice(0, 4).text();
      return create(blob);
    };
  });
  await page.goto(origin + "/workspace#" + readFileSync(0, "utf8"));
  for (const name of ["Sales", "Engineering", "Finance"]) {
    const row = page
      .locator("tr")
      .filter({ hasText: name })
      .filter({ has: page.locator("[data-review]") });
    await row.waitFor();
    assert.match(await row.innerText(), /Test Signer 2/);
    const response = page.waitForResponse(origin + "/workspace/file");
    await row.getByText("Open PDF").click();
    assert.equal((await response).status(), 200);
    await page.locator("dialog iframe").waitFor();
    assert.equal(await page.evaluate(() => window.viewerHeader), "%PDF");
    await page.locator("#close").click();
    await page.getByText("Reviewed & Forward").waitFor();
    await page.getByText("Reject & Return").waitFor();
  }
  await page.reload();
  await page.locator("[data-review]").nth(2).waitFor();
  console.log(
    "PASS browser inbox, three PDF previews, review controls and reload",
  );
} finally {
  await browser.close();
}
