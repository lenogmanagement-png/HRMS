import assert from "node:assert/strict";
import { chromium } from "playwright";
const b = await chromium.launch({
  executablePath: process.env.REPLIT_PLAYWRIGHT_CHROMIUM_EXECUTABLE,
});
try {
  const p = await b.newPage();
  p.setDefaultTimeout(60000);
  p.on("pageerror", (e) => console.log(e.message));

  p.on("response", (r) => {
    if (!r.ok() && r.url().includes("fte-lab"))
      console.log(r.status(), r.url());
  });
  await p.goto(
    (process.env.FTE_TEST_URL || "http://127.0.0.1:24452") + "/fte-ics/preview?month=" + (process.env.FTE_TEST_MONTH || "2098-04"),
  );
  const f = p.frameLocator("iframe").first();
  await f.getByText("Create New Payroll").waitFor();
  const click = async (s) => f.locator(s).first().click();
  const act = async (a) => {
    await click('[data-action="' + a + '"]');
    if (
      ["confirm", "prepare", "submit", "forward", "sign", "approve"].includes(a)
    )
      await click(".verification button.primary");
  };
  const wait = async () => f.locator("#dashboard:not([inert])").waitFor();
  const pdf = async (a) => {
    await act(a);
    await f.locator("dialog iframe").waitFor();
    await click("#close");
    await wait();
  };
  const role = async (id, title) => {
    await f.locator("aside select").selectOption(id);
    await f.locator("nav h2").getByText(title).waitFor();
  };
  const mail = async (event) => {
    const message = f.locator("#test-mail div").filter({ hasText: event });
    for (let i = 0; i < 10; i++) {
      if (
        (await message.textContent({ timeout: 3000 })).includes(
          "Captured locally",
        )
      )
        break;
      await p.waitForTimeout(500);
      await act("refresh");
      await wait();
    }
    await click("#test-mail summary");
    const body = await message.innerText();
    assert.match(body, /Captured locally/);
    assert.match(body, /Sign in/);
    assert.doesNotMatch(body, /1,234|%PDF/);
    await click("#test-mail summary");
    console.log("PASS local email", event);
  };
  try {
    const month = process.env.FTE_TEST_MONTH || "2098-04";
    await f.locator("#month").fill(month);
    await wait();
    if (process.env.FTE_TEST_COMPANY) {
      await f
        .locator("#company")
        .selectOption({ label: process.env.FTE_TEST_COMPANY });
      await wait();
    }
    await click("details.create summary");
    await f.locator("#department").selectOption("1");
    await f.locator("#ceo").selectOption("10");
    await f.locator("#hod").selectOption("9");
    for (const id of ["2", "3", "4"])
      await f.locator('fieldset input[value="' + id + '"]').uncheck();
    await act("create");
    const download = p.waitForEvent("download");
    await act("sample");
    const path = await (await download).path();
    await f.locator("input[type=file]").setInputFiles(path);
    await f.locator(".extraction").waitFor();
    const values = await f.locator(".extraction").innerText();
    assert(
      values.includes(month) &&
        values.includes("Finance") &&
        values.includes("RM 1,234.56"),
    );
    assert.equal(await f.locator("#pax").inputValue(), "15");
    await act("fixture");
    await wait();
    assert.match(await f.locator("article h3").first().innerText(), /Version 2/);
    assert.equal(await f.locator('[data-action="source"]:visible').count(), 1);
    assert.equal(await f.locator('[data-action="submit"]').isDisabled(), true);
    await act("save");
    await wait();
    await act("refresh");
    await wait();
    assert.equal(await f.locator("#pax").inputValue(), "15");
    await pdf("source");
    await act("confirm");
    await wait();
    assert.equal(await f.locator('[data-action="submit"]').isEnabled(), true);
    await pdf("preview");
    await act("submit");
    await wait();
    console.log("submitted");
    await role("9", "HOD Review Inbox");
    await mail("Pending HOD review");
    await f
      .locator("tr")
      .filter({ hasText: month })
      .locator("[data-review]")
      .click();
    await f.locator("dialog iframe").waitFor();
    await click("#close");
    await act("forward");
    await wait();
    console.log("reviewed");
    await role("10", "CEO Approval");
    await mail("Pending CEO approval");
    assert.equal(
      await f.locator("#company").inputValue(),
      process.env.FTE_TEST_COMPANY || "Lenog Sdn Bhd",
    );
    await pdf("package");
    await click("[data-open]");
    await pdf("preview");
    await act("sign");
    await act("approve");
    await wait();
    await click('[data-tab="archive"]');
    await click("[data-open]");
    await pdf("preview");
    await act("audit");
    await f.locator("dialog[open]").waitFor();
    assert.match(await f.locator("#viewer").innerText(), /approve/);
    await click("#close");
    await click('[data-tab="tracker"]');
    assert.match(await f.locator("tbody").innerText(), /APPROVED/);
    await role("2", "Payroll Submissions");
    await mail("Batch approved");
    await role("9", "HOD Review Inbox");
    await mail("Batch approved");
    console.log(
      "PASS synthetic import, extraction, signatures, archive, audit and tracker",
    );
  } catch (e) {
    console.log((await f.locator("body").innerText()).slice(-1400));
    throw e;
  }
} finally {
  await b.close();
}
