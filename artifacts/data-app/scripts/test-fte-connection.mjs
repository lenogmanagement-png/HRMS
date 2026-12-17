import { chromium } from "playwright";
import assert from "node:assert/strict";

const base = process.env.FTE_TEST_URL || "http://127.0.0.1:24452";
const browser = await chromium.launch({
  executablePath: process.env.REPLIT_PLAYWRIGHT_CHROMIUM_EXECUTABLE,
});
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(18000);
  let count = 0;
  await page.route("**/fte-lab/healthz", (route) => {
    count++;
    return route.fulfill({
      status: 503,
      json: { status: "encryption_unavailable" },
    });
  });
  await page.goto(base + "/fte-ics/preview");
  const retry = page.getByRole("button", { name: "Retry Connection" });
  await retry.waitFor();
  assert.match(await page.getByRole("alert").innerText(), /encryption service/);
  assert.equal(await page.locator("iframe").count(), 0);
  assert.equal(
    await page
      .getByRole("button", { name: "Payroll Submissions" })
      .isDisabled(),
    true,
  );
  assert.equal(count, 1);
  await page.unroute("**/fte-lab/healthz");
  await retry.click();
  const frame = page.frameLocator("iframe");
  await frame.getByText("Create New Payroll").waitFor();
  assert.equal(await frame.locator(".totals button").count(), 5);
  console.log(
    "PASS failure reason, locked controls, retry through live service and five cards",
  );
  await page.route("**/fte-lab/healthz", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/html",
      body: "<p>Sign in</p>",
    }),
  );
  await page.reload();
  await retry.waitFor();
  assert.match(await page.getByRole("alert").innerText(), /Replit sign-in/);
  console.log("PASS unexpected login page rejected");
} finally {
  await browser.close();
}
