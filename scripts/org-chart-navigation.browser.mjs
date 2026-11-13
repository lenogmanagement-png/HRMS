import assert from "node:assert/strict";
import { mkdir, writeFile, readdir, readFile, rm } from "node:fs/promises";
export async function orgChartNavigationBrowser({
  evaluate,
  wait,
  click,
  input,
  cdp,
  request,
  referenceIds,
  host,
  downloadDir,
}) {
  const output = ".local/org-chart-navigation";
  await mkdir(output, { recursive: true });
  const before = await request(),
    source = before.positions,
    byId = new Map(source.map((n) => [n.id, n]));
  const referenceSet = new Set(Object.values(referenceIds));
  assert.equal(source.filter((n) => referenceSet.has(n.id)).length, 78);
  assert.equal(
    source.filter((n) => referenceSet.has(n.id) && referenceSet.has(n.parentId))
      .length,
    77,
  );
  let checks = 2;
  const results = [];
  const ids = () =>
    evaluate(
      "[...document.querySelectorAll('[data-position-id]')].map(n=>n.dataset.positionId).sort()",
    );
  function ancestors(positions, targets) {
    const map = new Map(positions.map((n) => [n.id, n])),
      keep = new Set();
    for (const id of targets) {
      let n = map.get(id);
      while (n && !keep.has(n.id)) {
        keep.add(n.id);
        n = map.get(n.parentId);
      }
    }
    return keep;
  }
  function depthIds(
    positions,
    depth,
    anchors = positions.filter((n) => !byId.has(n.parentId)).map((n) => n.id),
  ) {
    const keep = ancestors(positions, anchors);
    let row = anchors;
    for (let i = 1; i < depth; i++) {
      row = positions.filter((n) => row.includes(n.parentId)).map((n) => n.id);
      for (const id of row) keep.add(id);
    }
    return [...keep].sort();
  }
  async function verify(expected, name) {
    await wait(
      `document.querySelectorAll('[data-position-id]').length===${expected.length}`,
      name,
    );
    assert.deepEqual(await ids(), expected.sort(), name);
    const edges = await evaluate(
      "[...document.querySelectorAll('[data-parent-id]')].map(n=>[n.dataset.parentId,n.dataset.childId].join(':')).sort()",
    );
    assert.deepEqual(
      edges,
      source
        .filter((n) => expected.includes(n.id) && expected.includes(n.parentId))
        .map((n) => [n.parentId, n.id].join(":"))
        .sort(),
      name + " exact reporting edges",
    );
    const bad = await evaluate(
      `(()=>{const cards=[...document.querySelectorAll('[data-position-id]')].map(g=>({id:g.dataset.positionId,b:g.querySelector('rect').getBBox()})),issues=[];for(const a of cards)for(const b of cards)if(a.id!==b.id&&a.b.x<b.b.x+b.b.width&&b.b.x<a.b.x+a.b.width&&a.b.y<b.b.y+b.b.height&&b.b.y<a.b.y+a.b.height)issues.push(a.id);for(const g of document.querySelectorAll('[data-position-id]')){const hasChildren=g.querySelector('[data-collapse]');if(hasChildren&&hasChildren.getAttribute('aria-expanded')===null)issues.push('missing expansion state');}return issues})()`,
    );
    assert.deepEqual(bad, [], name + " nonoverlap and accessible controls");
    checks += 3;
    results.push({
      name,
      status: "PASS",
      positions: expected.length,
      edges: edges.length,
    });
  }
  async function screenshot(name) {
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
  await click("Collapse to management");
  await verify(depthIds(source, 2), "Collapse to management");
  await screenshot("desktop-management");
  for (const depth of [1, 2, 3, 4]) {
    await evaluate(
      `(()=>{const e=document.querySelector('select[aria-label="Expand by level"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,'${depth}');e.dispatchEvent(new Event('change',{bubbles:true}))})()`,
    );
    await verify(depthIds(source, depth), "Level " + depth);
    if (depth === 3) await screenshot("desktop-level-3");
  }
  await evaluate(
    `(()=>{const e=document.querySelector('select[aria-label="Expand by level"]');e.value='all';e.dispatchEvent(new Event('change',{bubbles:true}))})()`,
  );
  await verify(
    source.map((n) => n.id),
    "All Levels",
  );
  await click("Collapse to management");
  const branch = referenceIds.cto,
    children = source.filter((n) => n.parentId === branch).map((n) => n.id);
  await evaluate(
    `document.querySelector('[data-collapse="${branch}"]').dispatchEvent(new MouseEvent('click',{bubbles:true}))`,
  );
  const management = depthIds(source, 2);
  await verify(
    [...new Set([...management, ...children])],
    "Individual plus reveals direct reports",
  );
  await evaluate(
    `document.querySelector('[data-collapse="${branch}"]').dispatchEvent(new MouseEvent('click',{bubbles:true}))`,
  );
  await verify(management, "Individual minus folds executive descendants");
  await evaluate(
    `(()=>{const e=document.querySelector('select[aria-label="Branch to expand"]');e.value='${branch}';e.dispatchEvent(new Event('change',{bubbles:true}))})()`,
  );
  await click("Expand selected branch");
  let subtree = new Set([branch]);
  for (let size = 0; size !== subtree.size;) {
    size = subtree.size;
    for (const n of source) if (subtree.has(n.parentId)) subtree.add(n.id);
  }
  const expanded = [...new Set([...management, ...subtree])];
  await verify(
    expanded,
    "Expand selected executive branch without expanding siblings",
  );
  await screenshot("desktop-selected-branch");
  // The explored card should retain its screen position whenever scroll bounds permit.
  await evaluate(
    `(()=>{const el=document.querySelector('[aria-label="Organisation chart viewport"]'),g=document.querySelector('[data-position-id="${branch}"]');g.scrollIntoView({block:'center',inline:'center'});})()`,
  );
  const rect = () =>
    evaluate(
      `(()=>{const r=document.querySelector('[data-position-id="${branch}"] > rect').getBoundingClientRect(),v=document.querySelector('[aria-label="Organisation chart viewport"]').getBoundingClientRect();return {x:r.x+r.width/2-v.x,y:r.y+r.height/2-v.y}})()`,
    );
  const old = await rect();
  await evaluate(
    `document.querySelector('[data-collapse="${branch}"]').dispatchEvent(new MouseEvent('click',{bubbles:true}))`,
  );
  await verify(management, "Collapse selected branch retains management");
  const anchorCheck = await evaluate(
    `(()=>{const el=document.querySelector('[aria-label="Organisation chart viewport"]'),t=document.querySelector('[data-org-transform]'),r=document.querySelector('[data-position-id="${branch}"] > rect').getBBox(),scale=t.getBoundingClientRect().width/t.offsetWidth;const cx=parseFloat(t.style.left)+(r.x+r.width/2)*scale,cy=parseFloat(t.style.top)+(r.y+r.height/2)*scale;return {x:cx-Math.max(0,Math.min(el.scrollWidth-el.clientWidth,cx-${old.x})),y:cy-Math.max(0,Math.min(el.scrollHeight-el.clientHeight,cy-${old.y}))}})()`,
  );
  const current = await rect();
  assert(
    Math.abs(current.x - anchorCheck.x) < 2 &&
      Math.abs(current.y - anchorCheck.y) < 2,
    "explored executive retains its viewport anchor, clamped only at chart bounds",
  );
  checks++;
  const zoomBefore = await ids(),
    viewBefore = await evaluate(
      "document.getElementById('org-filter').value+':'+document.getElementById('org-branch').value",
    );
  await click("Reset zoom");
  assert.deepEqual(await ids(), zoomBefore);
  assert.equal(
    await evaluate(
      "document.getElementById('org-filter').value+':'+document.getElementById('org-branch').value",
    ),
    viewBefore,
  );
  checks += 2;
  await input("org-search", "QAQC");
  await wait(
    "document.querySelector('[data-search-result]')",
    "Search after collapse",
  );
  assert((await ids()).some((id) => byId.get(id)?.title.includes("QAQC")));
  checks++;
  await input("org-search", "");
  await click("View Full Organisation Chart");
  await click("Collapse to management");
  const exportIds = await ids();
  const dimensions = await evaluate(
    "(()=>{const s=document.querySelector('[data-org-transform] svg');return {width:s.width.baseVal.value,height:s.height.baseVal.value}})()",
  );
  for (const file of await readdir(downloadDir))
    await rm(downloadDir + "/" + file);
  await click("Export PNG");
  await wait(
    "![...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Export PNG').disabled",
    "partial PNG exported",
  );
  await click("Export PDF");
  await wait(
    "![...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Export PDF').disabled",
    "partial PDF exported",
  );
  let files = [];
  for (let i = 0; i < 100; i++) {
    files = await readdir(downloadDir);
    if (
      files.some((f) => f.endsWith(".png")) &&
      files.some((f) => f.endsWith(".pdf"))
    )
      break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert(
    files.some((f) => f.endsWith(".png")) &&
      files.some((f) => f.endsWith(".pdf")),
    "completed partial exports exist",
  );
  const png = await readFile(
      downloadDir + "/" + files.find((f) => f.endsWith(".png")),
    ),
    pdf = await readFile(
      downloadDir + "/" + files.find((f) => f.endsWith(".pdf")),
    );
  assert.equal(png.readUInt32BE(16), Math.ceil(dimensions.width * 2));
  assert.equal(png.readUInt32BE(20), Math.ceil(dimensions.height * 2));
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
  assert.deepEqual(await ids(), exportIds);
  checks += 4;
  await writeFile(output + "/partial-export.png", png);
  await writeFile(output + "/partial-export.pdf", pdf);
  // A focused executive keeps ancestors and uses levels relative to that executive.
  await input("org-branch", branch);
  const branchSource = source.filter(
    (n) => subtree.has(n.id) || ancestors(source, [branch]).has(n.id),
  );
  await verify(
    depthIds(branchSource, 2, [branch]),
    "Executive focus relative depth",
  );
  await click("Collapse to management");
  assert.equal(
    await evaluate("document.getElementById('org-branch').value"),
    branch,
  );
  checks++;
  await screenshot("desktop-executive-focus");
  await input("org-filter", "1");
  const departmentSource = source.filter((n) =>
    ancestors(
      source,
      source.filter((p) => p.departmentId === 1).map((p) => p.id),
    ).has(n.id),
  );
  const anchors = departmentSource
    .filter(
      (n) => n.departmentId === 1 && byId.get(n.parentId)?.departmentId !== 1,
    )
    .map((n) => n.id);
  await verify(
    depthIds(departmentSource, 2, anchors),
    "Department Focus retains reporting ancestors and direct reports",
  );
  await click("Collapse to management");
  assert.equal(
    await evaluate("document.getElementById('org-filter').value"),
    "1",
  );
  checks++;
  await screenshot("desktop-department-focus");
  // Use the reference executive branch for readable mobile geometry and real pointer/keyboard controls.
  await input("org-branch", branch);
  await cdp("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  });
  await click("Fit to view");
  await screenshot("mobile-executive-focus");
  assert(
    await evaluate("document.documentElement.scrollWidth<=window.innerWidth+2"),
    "mobile toolbar has no page overflow",
  );
  checks++;
  const toggle = children.find((id) => source.some((n) => n.parentId === id));
  assert(toggle);
  await evaluate(
    `(()=>{const b=document.querySelector('[data-collapse="${toggle}"]');b.focus();b.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))})()`,
  );
  await wait(
    `document.querySelector('[data-collapse="${toggle}"]')?.getAttribute('aria-expanded')==='true'`,
    "mobile keyboard expand direct level",
  );
  await screenshot("mobile-expanded");
  await cdp("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 1100,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await click("Company Overview");
  await verify(
    depthIds(source, 2),
    "Company Overview opens management hierarchy",
  );
  await screenshot("desktop-overview");
  // Screenshot fixture: show only the 78 exact reference positions already read
  // from this disposable database, excluding unrelated earlier regression fixtures.
  // This browser-only read filter never changes a record, title or reporting link.
  await evaluate(
    `(()=>{const originalFetch=window.fetch.bind(window),ids=new Set(${JSON.stringify([...referenceSet])});window.fetch=async(...args)=>{const response=await originalFetch(...args),url=new URL(typeof args[0]==='string'?args[0]:args[0].url,location.href);if(url.pathname==='/api/hrms/organisation-chart'&&response.ok){const body=await response.json();return new Response(JSON.stringify({...body,positions:body.positions.filter(n=>ids.has(n.id))}),{status:response.status,headers:response.headers})}return response};})()`,
  );
  await click("Refresh");
  await wait(
    "document.querySelector('[data-org-zoom]')?.textContent.includes('/78 visible')",
    "reference-only screenshot fixture",
  );
  await click("Company Overview");
  const referenceSource = source.filter((n) => referenceSet.has(n.id));
  for (const depth of [1, 2, 3, 4, 100]) {
    const value = depth === 100 ? "all" : String(depth);
    await evaluate(
      `(()=>{const e=document.querySelector('select[aria-label="Expand by level"]');e.value='${value}';e.dispatchEvent(new Event('change',{bubbles:true}))})()`,
    );
    await verify(
      depthIds(referenceSource, depth),
      "78-position reference Level " + value,
    );
    if (depth === 2 || depth === 3) {
      await click("Fit to view");
      await screenshot(
        depth === 2
          ? "reference-desktop-management"
          : "reference-desktop-level-3",
      );
    }
  }
  const { orgChartUxBrowser } = await import("./org-chart-ux.browser.mjs");
  checks += await orgChartUxBrowser({
    evaluate,
    wait,
    click,
    input,
    cdp,
    source: referenceSource,
    referenceIds,
  });
  await input("org-branch", branch);
  await click("Fit to view");
  await screenshot("reference-desktop-executive-focus");
  await cdp("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  });
  await click("Fit to view");
  await screenshot("reference-mobile-executive-focus");
  await cdp("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 1100,
    deviceScaleFactor: 1,
    mobile: false,
  });
  // Navigation resets the browser-only fixture before the existing regression journey continues.
  await cdp("Page.navigate", { url: host + "/hrms/organisation-chart" });
  await wait(
    `document.querySelector('[data-org-zoom]')?.textContent.includes('/${source.length} visible')`,
    "restore ordinary test API reads",
  );
  assert.deepEqual(
    (await request()).positions,
    before.positions,
    "all source positions and reporting relationships unchanged by navigation",
  );
  checks++;
  results.push(
    {
      name: "Underlying 78 reference positions and 77 relationships unchanged",
      status: "PASS",
    },
    { name: "Partially expanded PNG/PDF use visible geometry", status: "PASS" },
    { name: "Desktop/mobile controls and screenshots", status: "PASS" },
  );
  await writeFile(
    output + "/results.json",
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        checks,
        results,
        screenshots:
          "synthetic owned database fixtures, including all 78 reference positions",
      },
      null,
      2,
    ),
  );
  console.log(
    "PASS:",
    checks,
    "hierarchy navigation browser assertions; screenshots in",
    output,
  );
  return checks;
}
