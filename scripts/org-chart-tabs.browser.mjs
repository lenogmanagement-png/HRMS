import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
const output = ".local/org-chart-task-tabs";
async function capture(cdp, name) {
  await mkdir(output, { recursive: true });
  await writeFile(
    output + "/" + name + ".png",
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
}
export async function orgChartTaskTabsBrowser({
  evaluate,
  wait,
  click,
  input,
  cdp,
  request,
  signIn,
  open,
}) {
  let checks = 0;
  const before = (await request()).positions;
  assert.equal(
    await evaluate(
      "document.querySelector('[role=tab][data-state=active]').textContent",
    ),
    "Explore Organisation",
  );
  assert.equal(
    await evaluate(
      "!!document.querySelector('[data-org-admin], [data-org-matching-review], [data-org-assignment-manager], [data-org-kpis]')",
    ),
    false,
  );
  checks += 2;
  assert.equal(
    await evaluate("document.querySelectorAll('[data-org-status]').length"),
    1,
  );
  checks++;
  await capture(cdp, "desktop-explore");
  await click("Manage Structure");
  for (const label of [
    "Departments",
    "Organisational Positions",
    "Reporting Relationships",
    "Employee Assignments",
  ]) {
    await click(label);
    assert(await evaluate("!!document.querySelector('[data-org-admin]')"));
    assert.equal(
      await evaluate(
        "!![...document.querySelectorAll('button')].find(b=>b.textContent==='Approve reviewed change'||b.textContent==='Approve assignment')",
      ),
      false,
    );
    checks += 2;
  }
  await click("Organisational Positions");
  await input("org-title", "Task tabs rejected draft");
  await capture(cdp, "desktop-manage");
  await evaluate(
    "document.getElementById('org-title').closest('form').requestSubmit()",
  );
  await wait(
    "document.querySelector('[role=tab][data-state=active]')?.textContent==='Review & Approve'",
    "management hands draft to review",
  );
  await wait(
    "[...document.querySelectorAll('[data-org-change]')].some(d=>d.textContent.includes('Task tabs rejected draft'))",
    "actionable draft queue",
  );
  await evaluate(
    "[...document.querySelectorAll('[data-org-change]')].find(d=>d.textContent.includes('Task tabs rejected draft')).open=true",
  );
  assert(
    await evaluate(
      "[...document.querySelectorAll('[data-org-change]')].find(d=>d.textContent.includes('Task tabs rejected draft')).querySelector('button').disabled",
    ),
  );
  checks++;
  await capture(cdp, "desktop-review");
  await evaluate(
    "[...document.querySelectorAll('[data-org-change]')].find(d=>d.textContent.includes('Task tabs rejected draft')).querySelectorAll('button')[1].click()",
  );
  await wait(
    "![...document.querySelectorAll('[data-org-change]')].some(d=>d.textContent.includes('Task tabs rejected draft'))",
    "rejected draft removed from pending queue",
  );
  assert(
    (await request("/admin")).changes.some(
      (c) =>
        c.title.includes("Task tabs rejected draft") && c.status === "rejected",
    ),
  );
  assert.deepEqual((await request()).positions, before);
  checks += 2;
  for (const label of ["Assignment Issues", "Audit Trail", "Pending Changes"])
    await click(label);
  for (const role of [2, 4]) {
    await signIn(role);
    await open("/hrms/organisation-chart", "Company Organisation Chart", false);
    const labels = await evaluate(
      "[...document.querySelectorAll('[role=tab]')].map(n=>n.textContent)",
    );
    assert.deepEqual(
      labels,
      role === 4
        ? ["Explore Organisation"]
        : ["Explore Organisation", "Manage Structure", "Review & Approve"],
    );
    checks++;
  }
  await signIn(1);
  await open("/hrms/organisation-chart", "Company Organisation Chart", false);
  for (const [name, width, height, mobile] of [
    ["tablet", 1024, 768, false],
    ["mobile", 390, 844, true],
  ]) {
    await cdp("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile,
    });
    for (const [tab, suffix] of [
      ["Explore Organisation", "explore"],
      ["Manage Structure", "manage"],
      ["Review & Approve", "review"],
    ]) {
      await click(tab);
      await evaluate("window.scrollTo(0,0)");
      assert(
        await evaluate("document.documentElement.scrollWidth<=innerWidth+2"),
      );
      checks++;
      if (mobile && suffix === "explore") {
        await wait(
          "[...document.querySelectorAll('[data-org-controls]')].every(d=>!d.open)",
          "compact mobile controls default closed",
        );
        assert(
          await evaluate(
            "document.querySelector('[aria-label=\"Organisation chart viewport\"]').getBoundingClientRect().top<700",
          ),
          "mobile chart remains near the top",
        );
        await evaluate(
          "document.querySelector('[data-org-controls=\"Search, filters and export\"] > summary').click();document.querySelector('[data-org-controls=\"Zoom and hierarchy controls\"] > summary').click()",
        );
        await wait(
          "[...document.querySelectorAll('[data-org-controls]')].every(d=>d.open)",
          "mobile controls expand for search, filters, exports and zoom",
        );
        assert(
          await evaluate(
            "document.getElementById('org-search').getBoundingClientRect().width>0",
          ),
        );
        assert(
          await evaluate(
            "document.querySelector('button[aria-label=\"Zoom in\"]').getBoundingClientRect().width>0",
          ),
        );
        await evaluate(
          "document.querySelectorAll('[data-org-controls] > summary').forEach(s=>s.click())",
        );
        await wait(
          "(()=>{const root=[...document.querySelectorAll('[data-position-id]')].find(g=>!document.querySelector('[data-child-id=\"'+g.dataset.positionId+'\"]')),r=root.querySelector('rect').getBoundingClientRect(),v=document.querySelector('[aria-label=\"Organisation chart viewport\"]').getBoundingClientRect();return r.left>=v.left-1&&r.right<=v.right+1})()",
          "returning to Explore on mobile centres leadership despite a cached tablet pan",
        );
        checks += 4;
      }
      await capture(cdp, name + "-" + suffix);
    }
  }
  await cdp("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 1100,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await click("Explore Organisation");
  await writeFile(
    output + "/tasks-results.json",
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        checks,
        status: "PASS",
        scope: "owned synthetic database; source positions unchanged",
      },
      null,
      2,
    ),
  );
  return checks;
}
export async function orgChartInitialWorkflowBrowser({
  evaluate,
  wait,
  click,
  input,
  cdp,
  request,
  signIn,
  open,
}) {
  let checks = 0;
  assert.equal((await request()).positions.length, 0);
  await open("/hrms/organisation-chart", "Company Organisation Chart", false);
  await wait(
    "document.querySelector('[data-org-status]')?.textContent.includes('0 approved positions')",
    "empty official structure is clearly reference-only",
  );
  assert.equal(
    await evaluate(
      "document.querySelectorAll('[data-org-proposed-matches]').length",
    ),
    0,
  );
  assert.equal((await request("/admin")).changes.length, 0);
  checks += 2;
  const ref = await request("/admin/reference");
  assert.equal(
    await evaluate("document.querySelectorAll('[data-position-id]').length"),
    6,
  );
  checks++;
  await click("Review 2026 Reference Structure");
  const prepare = async () => {
    await wait(
      "document.querySelector('[data-org-reference-wizard]')",
      "guided reference review",
    );
    for (const name of ref.departments) await input("map-" + name, "1");
    await click("Continue");
    await wait(
      "document.body.textContent.includes('78 positions will remain vacant')",
      "vacancies and ambiguous hints require review",
    );
    await capture(cdp, "reference-review");
    await click("Continue");
    await wait(
      "document.querySelectorAll('[data-position-id]').length===78",
      "full reference preview before draft",
    );
    await capture(cdp, "reference-preview");
    const edges = await evaluate(
      "[...document.querySelectorAll('[data-parent-id]')].map(n=>[n.dataset.parentId,n.dataset.childId].join(':')).sort()",
    );
    assert.deepEqual(
      edges,
      ref.nodes
        .filter((n) => n.parentKey)
        .map((n) =>
          ["reference:" + n.parentKey, "reference:" + n.key].join(":"),
        )
        .sort(),
    );
    checks++;
    assert.equal((await request()).positions.length, 0);
    checks++;
    await click("Continue");
    assert(
      await evaluate(
        "[...document.querySelectorAll('button')].find(b=>b.textContent==='Prepare reference structure draft').disabled",
      ),
    );
    checks++;
    await evaluate(
      "document.querySelector('[data-org-reference-wizard] input[type=checkbox]').click()",
    );
    await click("Prepare reference structure draft");
    await wait(
      "document.querySelector('[data-org-change]')",
      "structure-only draft awaiting separate approval",
    );
    assert.equal((await request()).positions.length, 0);
    checks++;
    const pending = (await request("/admin")).changes.find(
      (c) => c.status === "draft",
    );
    assert(pending);
    assert(pending.operations.every((op) => op.type === "position"));
    checks += 2;
    await evaluate(
      `document.querySelector('[data-org-change="${pending.id}"]').open=true`,
    );
    assert(
      await evaluate(
        `document.querySelector('[data-org-change="${pending.id}"]').querySelector('button').disabled`,
      ),
    );
    checks++;
    return pending;
  };
  const rejected = await prepare();
  await evaluate(
    `document.querySelector('[data-org-change="${rejected.id}"]').querySelectorAll('button')[1].click()`,
  );
  await wait(
    `!document.querySelector('[data-org-change="${rejected.id}"]')`,
    "reject initial structure without activation",
  );
  assert.equal((await request()).positions.length, 0);
  checks++;
  await click("Reference Structure");
  const pending = await prepare();
  await signIn(2);
  await open("/hrms/organisation-chart", "Company Organisation Chart", false);
  await click("Review & Approve");
  await wait(
    `document.querySelector('[data-org-change="${pending.id}"]')`,
    "existing HR super admin is an authorized approver",
  );
  await evaluate(
    `(()=>{const d=document.querySelector('[data-org-change="${pending.id}"]');d.open=true;d.querySelector('input[type=checkbox]').click()})()`,
  );
  await evaluate(
    `document.querySelector('[data-org-change="${pending.id}"]').querySelector('button').click()`,
  );
  await wait(
    "document.querySelector('[data-org-kpis] > div:first-child p:last-child')?.textContent==='78'",
    "explicit approval activates 78 official positions",
  );
  assert(
    (await request("/admin/audit")).some(
      (a) =>
        a.action === "apply" && a.changeSetId === pending.id && a.actorId === 2,
    ),
  );
  checks++;
  await click("Explore Organisation");
  await wait(
    "document.querySelector('[data-org-status]')?.textContent.includes('Approved organisation structure')",
    "approved structure status",
  );
  assert.equal(
    await evaluate("document.querySelectorAll('[data-position-id]').length"),
    6,
  );
  checks++;
  await capture(cdp, "initial-structure-approved");
  await click("Expand all");
  assert.equal(
    await evaluate("document.querySelectorAll('[data-parent-id]').length"),
    77,
  );
  checks++;
  const positions = (await request()).positions;
  assert.equal(positions.length, 78);
  assert(positions.every((p) => p.occupants.length === 0));
  checks += 2;
  await writeFile(
    output + "/initial-results.json",
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        checks,
        status: "PASS",
        positions: 78,
        edges: 77,
        assignments: 0,
        scope:
          "explicit browser draft, rejection and HR approval in disposable cluster",
      },
      null,
      2,
    ),
  );
  console.log(
    "PASS:",
    checks,
    "initial structure wizard checks; no employee changes",
  );
}
