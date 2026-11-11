/** Real top-bar and popup admin edit controls against synthetic fixtures only. */
import assert from "node:assert/strict";
export async function rrfAdminDelegationBrowser({
  cdp,
  evaluate,
  open,
  context,
}) {
  const { pool, roles } = context;
  await cdp("Network.enable");
  await cdp("Network.setCacheDisabled", { cacheDisabled: true });
  let checks = 0;
  const today = new Date().toISOString().slice(0, 10);
  const [record] = (
    await pool.query(
      "INSERT INTO hrms_recruitment_requests(rrf_no,position,company_id,department_id,headcount,status,work_location,employment_type,requested_date) VALUES('BROWSER-ADMIN-MODE','Engineer',1,1,1,'open','QA HQ','Permanent',$1) RETURNING id",
      [today],
    )
  ).rows;
  await pool.query(
    "INSERT INTO hrms_rrf_flows(rrf_id,requester_id,approver_id) VALUES($1,$2,$3)",
    [record.id, roles.hod, roles.ceo],
  );
  const pause = () => new Promise((r) => setTimeout(r, 70));
  const wait = async (fn, label) => {
    for (let i = 0; i < 150; i++) {
      if (await fn()) return;
      await pause();
    }
    throw Error(
      "Admin mode browser timeout: " +
        label +
        " " +
        (await evaluate(
          "JSON.stringify({url:location.href,header:document.querySelector('header')?.outerHTML,body:document.body.innerText.slice(-700)})",
        )),
    );
  };
  const click = async (label) => {
    await wait(
      () =>
        evaluate(
          `Array.from(document.querySelectorAll('button')).some(b=>b.innerText.trim()===${JSON.stringify(label)}&&!b.disabled)`,
        ),
      label,
    );
    await evaluate(
      `Array.from(document.querySelectorAll('button')).find(b=>b.innerText.trim()===${JSON.stringify(label)}&&!b.disabled).click()`,
    );
    checks++;
  };
  const set = async (selector, value) =>
    evaluate(
      `(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing '+${JSON.stringify(selector)});const p=e instanceof HTMLSelectElement?HTMLSelectElement.prototype:HTMLTextAreaElement.prototype;Object.getOwnPropertyDescriptor(p,'value').set.call(e,${JSON.stringify(String(value))});e.dispatchEvent(new Event(e instanceof HTMLSelectElement?'change':'input',{bubbles:true}));})()`,
    );
  const acting = async (target) => {
    await set("#recruitment-act-as", target);
    await set(
      "#recruitment-admin-reason",
      "Synthetic browser cover for absent approver",
    );
    await click("Enable admin edit mode");
    await wait(
      () => evaluate("!document.querySelector('#recruitment-act-as')"),
      "mode dialog closed",
    );
  };
  await cdp("Network.setExtraHTTPHeaders", { headers: { "x-qa-role": "hod" } });
  await open("/hrms/recruitment", "Recruitment Requests");
  assert.equal(
    await evaluate(
      "Array.from(document.querySelectorAll('header button')).some(b=>b.textContent.includes('Super Admin Edit Mode'))",
    ),
    false,
  );
  checks++;
  await cdp("Network.setExtraHTTPHeaders", {
    headers: { "x-qa-role": "hrAdmin" },
  });
  await open("/hrms/recruitment", "Recruitment Requests");
  await wait(
    () =>
      evaluate(
        "!!document.querySelector('header button[title=\"Enable recruitment admin edit mode\"]')",
      ),
    "header control",
  );
  assert.equal(
    await evaluate(
      "document.querySelector('header button[title=\"Refresh data on this page\"]').nextElementSibling.title",
    ),
    "Enable recruitment admin edit mode",
  );
  checks++;
  await click("Super Admin Edit Mode");
  await wait(
    () =>
      evaluate(
        "document.querySelector('#recruitment-act-as')?.options.length>1",
      ),
    "approved user directory",
  );
  assert.equal(
    await evaluate(
      "Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Enable admin edit mode').disabled",
    ),
    true,
  );
  checks++;
  await acting(roles.ceo);
  await click("BROWSER-ADMIN-MODE");
  await wait(
    () =>
      evaluate(
        "(document.body?.innerText??'').includes('Admin edit mode — acting for Synthetic ceo')",
      ),
    "visible banner",
  );
  await click("Approve request");
  await wait(
    async () =>
      (
        await pool.query("SELECT status FROM hrms_rrf_flows WHERE rrf_id=$1", [
          record.id,
        ])
      ).rows[0].status === "pending_hr_acknowledgement",
    "delegated approval",
  );
  const signature = (
    await pool.query(
      "SELECT actor_id,snapshot FROM hrms_rrf_signatures WHERE flow_id=(SELECT id FROM hrms_rrf_flows WHERE rrf_id=$1)",
      [record.id],
    )
  ).rows[0];
  assert.equal(signature.actor_id, roles.hrAdmin);
  assert.equal(signature.snapshot.onBehalfOf.id, roles.ceo);
  checks += 2;
  await wait(
    () =>
      evaluate(
        "(document.body?.innerText??'').includes('Approved by Synthetic hrAdmin on behalf of Synthetic ceo')",
      ),
    "truthful signature label",
  );
  // Nested control permits switching roles without closing the RRF popup.
  await evaluate(
    "document.querySelector('[role=dialog] button[title^=\"Admin edit mode:\"]').click()",
  );
  await wait(
    () => evaluate("!!document.querySelector('#recruitment-act-as')"),
    "nested switch",
  );
  await acting(roles.hr);
  await wait(
    () =>
      evaluate(
        "Array.from(document.querySelectorAll('button')).some(b=>b.textContent==='Acknowledge (HR)')",
      ),
    "HR action",
  );
  await click("Acknowledge (HR)");
  await wait(
    async () =>
      !!(
        await pool.query(
          "SELECT hr_acknowledged_by FROM hrms_rrf_flows WHERE rrf_id=$1",
          [record.id],
        )
      ).rows[0].hr_acknowledged_by,
    "HR acknowledgement",
  );
  assert.equal(
    (
      await pool.query(
        "SELECT hr_acknowledged_by FROM hrms_rrf_flows WHERE rrf_id=$1",
        [record.id],
      )
    ).rows[0].hr_acknowledged_by,
    roles.hrAdmin,
  );
  checks++;
  await evaluate(
    "document.querySelector('[role=dialog] button[title^=\"Admin edit mode:\"]').click()",
  );
  await click("Disable admin edit mode");
  await wait(
    () =>
      evaluate(
        "!(document.body?.innerText??'').includes('Admin edit mode — acting for')",
      ),
    "mode disabled",
  );
  assert.equal(
    await evaluate(
      "document.querySelector('header button[title=\"Enable recruitment admin edit mode\"]')?.textContent.includes('Super Admin Edit Mode')",
    ),
    true,
  );
  checks++;
  // Full-page reload and leaving recruitment must both remove delegation.
  await cdp("Page.navigate", {
    url: (await evaluate("location.origin")) + "/hrms/recruitment",
  });
  await wait(
    () => evaluate("(document.body?.innerText??'').includes('Recruitment Requests')"),
    "register reloaded",
  );
  await click("Super Admin Edit Mode");
  await wait(
    () =>
      evaluate(
        "document.querySelector('#recruitment-act-as')?.options.length>1",
      ),
    "directory",
  );
  await acting(roles.ceo);
  await evaluate(
    "document.querySelector('a[href=\"/hrms/employees\"]').click()",
  );
  await wait(
    () => evaluate("location.pathname==='/hrms/employees'"),
    "left recruitment",
  );
  await evaluate(
    "document.querySelector('a[href=\"/hrms/recruitment\"]').click()",
  );
  await wait(
    () => evaluate("location.pathname==='/hrms/recruitment'"),
    "returned recruitment",
  );
  await wait(
    () =>
      evaluate(
        "!!document.querySelector('header button[title=\"Enable recruitment admin edit mode\"]')",
      ),
    "mode auto-disabled",
  );
  checks++;
  await cdp("Network.setExtraHTTPHeaders", {
    headers: { "x-qa-role": "admin" },
  });
  await open("/hrms/recruitment", "Recruitment Requests");
  assert.ok(
    await evaluate(
      "!!document.querySelector('header button[title=\"Enable recruitment admin edit mode\"]')",
    ),
  );
  checks++;
  console.log(
    `PASS: ${checks} Chromium administrator-mode checks: top-bar placement, both admin roles, ordinary-user hiding, reason/target, nested role switch, delegated approval/acknowledgement, real-actor labels and automatic disable.`,
  );
}
