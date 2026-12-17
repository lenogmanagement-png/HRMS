import assert from "node:assert/strict";
import { chromium } from "playwright";
const origin = process.env.FTE_TEST_URL || "http://127.0.0.1:24452";
const month = process.env.FTE_TEST_MONTH;
assert(month, "Use the same FTE_TEST_MONTH as test-fte-workspace.mjs");
const browser = await chromium.launch({
  executablePath: process.env.REPLIT_PLAYWRIGHT_CHROMIUM_EXECUTABLE,
});
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(45000);
  await page.addInitScript(() => {
    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob) => {
      window.previewHeader = blob.slice(0, 4).text();
      return create(blob);
    };
  });
  await page.goto(origin + "/fte-ics/preview");
  const f = page.frameLocator("iframe");
  await f
    .locator("aside select")
    .selectOption(process.env.FTE_TEST_CEO || "10");
  await f.locator("nav h2").getByText("CEO Approval").waitFor();
  await f.locator("#month").fill(month);
  await f.locator("[data-open]").first().waitFor();
  await f.locator('[data-tab="archive"]').click();
  await f.locator("[data-open]").first().click();
  await f.locator('[data-action="preview"]').first().click();
  await f.locator("dialog iframe").waitFor();
  assert.equal(
    await f.locator("body").evaluate(() => window.previewHeader),
    "%PDF",
  );
  console.log("PASS archived synthetic PDF decrypted and opened after restart");
} finally {
  await browser.close();
}
