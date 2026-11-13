import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
export async function orgChartUxBrowser({
  evaluate,
  wait,
  click,
  input,
  cdp,
  source,
  referenceIds,
}) {
  const output = ".local/org-chart-ux-final";
  await mkdir(output, { recursive: true });
  let checks = 0;
  const results = [];
  async function capture(name) {
    await evaluate(
      "document.querySelector('[data-org-chart]').scrollIntoView({block:'start'})",
    );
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
  const state = () =>
    evaluate(
      `(()=>{const c=document.querySelector('[data-org-chart]'),v=c.querySelector('[aria-label="Organisation chart viewport"]');return {ids:[...c.querySelectorAll('[data-position-id]')].map(n=>n.dataset.positionId).sort(),depth:c.dataset.hierarchyDepth,zoom:c.querySelector('[data-org-zoom]').textContent,density:c.dataset.chartDensity,left:v.scrollLeft,top:v.scrollTop,department:document.getElementById('org-filter').value,branch:document.getElementById('org-branch').value}})()`,
    );
  const selectLevel = async (value) => {
    await evaluate(
      `(()=>{const e=document.querySelector('select[aria-label="Expand by level"]');e.value='${value}';e.dispatchEvent(new Event('change',{bubbles:true}))})()`,
    );
  };
  await cdp("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 1000,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await click("Company Overview");
  await selectLevel("3");
  const hierarchyBeforeDensity = await state();
  for (const mode of ["detailed", "compact"]) {
    await input("org-layout-mode", mode);
    const changed = await state();
    assert.deepEqual(
      changed.ids,
      hierarchyBeforeDensity.ids,
      "changing density retains the expanded hierarchy",
    );
    assert.equal(changed.depth, hierarchyBeforeDensity.depth);
    assert.equal(changed.department, hierarchyBeforeDensity.department);
    assert.equal(changed.density, mode);
    checks += 4;
  }

  await evaluate(
    "document.querySelector('button[aria-label=\"Zoom in\"]').click()",
  );
  await evaluate(
    "(()=>{const v=document.querySelector('[aria-label=\"Organisation chart viewport\"]');v.scrollLeft=120;v.scrollTop=30})()",
  );
  const before = await state();
  await input("org-search", "People & Culture");
  await wait(
    "document.querySelector('[data-highlighted=\"true\"]')",
    "first search match highlights automatically",
  );
  const target = source.find((n) => n.title.includes("People & Culture"));
  assert(target);
  assert(
    await evaluate(
      `!!document.querySelector('[data-position-id="${target.id}"][data-highlighted="true"]')`,
    ),
  );
  checks++;
  const ancestorIds = [];
  let n = target;
  while (n) {
    ancestorIds.push(n.id);
    n = source.find((p) => p.id === n.parentId);
  }
  assert(ancestorIds.every((id) => source.some((n) => n.id === id)));
  assert.deepEqual((await state()).ids, ancestorIds.sort());
  checks++;
  assert(
    await evaluate(
      `(()=>{const c=document.querySelector('[data-position-id="${target.id}"] > rect').getBoundingClientRect(),v=document.querySelector('[aria-label="Organisation chart viewport"]').getBoundingClientRect();return c.left>=v.left-1&&c.right<=v.right+1&&c.top>=v.top-1&&c.bottom<=v.bottom+1})()`,
    ),
    "search target is centred and completely visible",
  );
  checks++;
  await capture("desktop-search");
  await input("org-search", "No matching position 999999");
  await wait(
    "document.body.innerText.includes('No matching employees or positions.')",
    "empty search is explicit",
  );
  await click("Clear Search");
  await wait(
    `document.querySelector('[data-org-chart]')?.dataset.hierarchyDepth===${JSON.stringify(before.depth)}`,
    "clear search restores hierarchy depth",
  );
  const after = await state();
  assert.deepEqual(
    after,
    before,
    "clear search restores exact positions, zoom, pan, density and scope after no-results query",
  );
  checks++;
  await input("org-search", "Manager");
  await wait(
    "document.querySelectorAll('[data-search-result]').length>1",
    "multiple selectable search results",
  );
  const resultId = await evaluate(
    "document.querySelectorAll('[data-search-result]')[1].dataset.searchResult",
  );
  await evaluate(
    "document.querySelectorAll('[data-search-result]')[1].click()",
  );
  await wait(
    `document.querySelector('[data-position-id="${resultId}"][data-highlighted="true"]')`,
    "selected search result highlights without changing filters",
  );
  assert.equal(
    await evaluate("document.getElementById('org-search').value"),
    "Manager",
  );
  assert.equal((await state()).department, before.department);
  checks += 2;
  await click("Clear Search");
  assert.deepEqual(await state(), before);
  checks++;
  results.push({
    name: "Search auto-focus, ancestor context, selected highlight, no-results and exact Clear Search restoration",
    status: "PASS",
  });
  for (const [name, width, height, mobile] of [
    ["desktop", 1440, 1000, false],
    ["narrow-preview", 900, 900, false],
    ["tablet", 1024, 768, false],
    ["mobile", 390, 844, true],
  ]) {
    await cdp("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile,
    });
    await click("Company Overview");
    await click("Fit to view");
    await wait(
      "document.querySelectorAll('[data-position-id]').length===6",
      name + " management overview",
    );
    const geometry = await evaluate(
      `(()=>{const c=document.querySelector('[data-org-chart]'),v=c.querySelector('[aria-label="Organisation chart viewport"]'),svg=c.querySelector('[data-org-transform] svg'),cards=[...c.querySelectorAll('[data-position-id]')],r=cards.find(g=>!document.querySelector('[data-child-id="'+g.dataset.positionId+'"]')).querySelector('rect').getBoundingClientRect(),vr=v.getBoundingClientRect(),issues=[];for(const g of cards){const b=g.querySelector('rect').getBBox();for(const t of g.querySelectorAll('text')){const a=t.getBBox();if(a.x<b.x-1||a.x+a.width>b.x+b.width+1||a.y<b.y-1||a.y+a.height>b.y+b.height+1)issues.push('clipped text');}if(b.x<0||b.y<0||b.x+b.width>svg.width.baseVal.value||b.y+b.height>svg.height.baseVal.value)issues.push('clipped card');}const controls=[...c.querySelectorAll('button,select')].map(e=>e.getBoundingClientRect());for(let i=0;i<controls.length;i++)for(let j=i+1;j<controls.length;j++){const a=controls[i],b=controls[j];if(a.width&&b.width&&a.left<b.right-1&&b.left<a.right-1&&a.top<b.bottom-1&&b.top<a.bottom-1)issues.push('overlapping controls');}return {issues,pageOverflow:document.documentElement.scrollWidth>innerWidth+2,topGap:r.top-vr.top,scrollTop:v.scrollTop,rootVisible:r.left>=vr.left-1&&r.right<=vr.right+1,height:v.clientHeight,scale:parseFloat(c.querySelector('[data-org-transform]').style.transform.slice(6)),label:c.querySelector('[data-org-zoom]').textContent,edges:c.querySelectorAll('[data-parent-id]').length}})()`,
    );
    assert.deepEqual(
      geometry.issues,
      [],
      name + " no clipped cards/text or overlapping controls",
    );
    assert(!geometry.pageOverflow, name + " no page overflow");
    assert(
      geometry.topGap >= 0 && geometry.topGap < 85,
      name + " hierarchy starts near the top",
    );
    assert.equal(geometry.scrollTop, 0);
    assert(geometry.rootVisible);
    assert.equal(geometry.edges, 5);
    assert(geometry.scale >= 12 / 14 - 0.01);
    checks += 7;
    await capture(name + "-overview");
    await input("org-branch", referenceIds.cto);
    await click("Fit to view");
    const focus = await state();
    assert(
      focus.ids.includes(referenceIds.ceo) &&
        focus.ids.includes(referenceIds.cto),
    );
    assert(
      await evaluate(
        `(()=>{const c=document.querySelector('[data-position-id="${referenceIds.cto}"] > rect').getBoundingClientRect(),v=document.querySelector('[aria-label="Organisation chart viewport"]').getBoundingClientRect();return c.left>=v.left-1&&c.right<=v.right+1&&c.top>=v.top-1&&c.bottom<=v.bottom+1})()`,
      ),
      name + " focused executive is fully visible",
    );
    checks += 2;
    await capture(name + "-focus");
    await input("org-filter", "1");
    await click("Fit to view");
    assert((await state()).ids.includes(referenceIds.ceo));
    assert(
      await evaluate(
        "document.getElementById('org-filter').selectedOptions[0].textContent.length>0",
      ),
    );
    checks += 2;
    await click("Company Overview");
    assert.equal((await state()).ids.length, 6);
    checks++;
    results.push({
      name:
        name +
        " positioning, readable scale, controls, focus, department ancestors and return to overview",
      status: "PASS",
      viewport: { width, height },
    });
  }
  await cdp("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 1100,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await writeFile(
    output + "/results.json",
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        checks,
        results,
        scope:
          "isolated exact 78-position reference fixture; no real employee changes",
      },
      null,
      2,
    ),
  );
  console.log(
    "PASS:",
    checks,
    "consolidated search/positioning/responsive browser assertions",
  );
  return checks;
}
