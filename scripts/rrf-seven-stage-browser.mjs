/** Seven-stage journey through actual RRF popup forms in disposable synthetic QA. */
import assert from "node:assert/strict";
import { writeFile, readdir, readFile, mkdir } from "node:fs/promises";
export async function rrfSevenStageBrowser({
  cdp,
  evaluate,
  open,
  base,
  qaDir,
  context,
}) {
  const { roles, pool } = context,
    today = new Date().toISOString().slice(0, 10);
  let rrfId,
    steps = 0;
  const pause = () => new Promise((r) => setTimeout(r, 70));
  const wait = async (fn, label) => {
    for (let n = 0; n < 150; n++) {
      if (await fn()) return;
      await pause();
    }
    throw Error(
      "RRF browser timeout: " +
        label +
        " " +
        (await evaluate("document.body.innerText.slice(-1800)")),
    );
  };
  const click = async (label) => {
    await wait(
      () =>
        evaluate(
          `Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()===${JSON.stringify(label)}&&!b.disabled)`,
        ),
      "button " + label,
    );
    await evaluate(
      `Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===${JSON.stringify(label)}&&!b.disabled).click()`,
    );
  };
  const fill = async (data, submit) => {
    await evaluate(
      `(async()=>{const button=Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===${JSON.stringify(submit)}),form=button?.closest('form');if(!form)throw Error('Missing form '+${JSON.stringify(submit)});for(const [key,value] of Object.entries(${JSON.stringify(data)})){const el=form.querySelector('[name="'+key+'"]');if(!el)throw Error('Missing control '+key);if(el.type==='radio'){form.querySelector('[name=\"'+key+'\"][value=\"'+value+'\"]').click();continue;}const proto=el instanceof HTMLSelectElement?HTMLSelectElement.prototype:el instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(el,String(value));el.dispatchEvent(new Event(el instanceof HTMLSelectElement?'change':'input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));await new Promise(r=>setTimeout(r,30));}const invalid=Array.from(form.querySelectorAll(':invalid')).map(x=>x.name);if(invalid.length)throw Error('Invalid fields '+invalid);form.requestSubmit();})()`,
    );
    steps++;
  };
  const snapshot = () =>
    evaluate(
      `fetch('/api/hrms/recruitment/rrf-workflow/requests/${rrfId}').then(r=>r.json())`,
    );
  const role = async (who) => {
    await cdp("Network.setExtraHTTPHeaders", { headers: { "x-qa-role": who } });
    await open("/hrms/recruitment", "Recruitment Requests");
    if (rrfId) {
      await wait(
        () =>
          evaluate(
            "Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='BROWSER-SEVEN')",
          ),
        "RRF row",
      );
      await evaluate(
        "Array.from(document.querySelectorAll('tr')).find(r=>r.innerText.includes('BROWSER-SEVEN')).querySelector('button[title=\"Process recruitment request\"]').click()",
      );
      await wait(async () => !!(await snapshot()).flow, "workflow data");
      await wait(
        () =>
          evaluate(
            "!!document.querySelector('[aria-label=\"Recruitment stages\"]')",
          ),
        "stage nav",
      );
    }
  };
  const stage = async (n) => {
    await evaluate(
      `document.querySelector('[aria-label="Recruitment stages"]').querySelectorAll('button')[${n - 1}].click()`,
    );
    await pause();
  };
  let lockChecks = 0;
  const assertLocks = async (unlocked) => {
    const expected = Array.from({ length: 7 }, (_, i) => i + 1 > unlocked);
    await wait(
      () =>
        evaluate(
          `JSON.stringify(Array.from(document.querySelectorAll('[aria-label="Recruitment stages"] button')).map(b=>b.disabled))===${JSON.stringify(JSON.stringify(expected))}`,
        ),
      `only stages 1-${unlocked} unlocked`,
    );
    assert.deepEqual(
      await evaluate(
        "Array.from(document.querySelectorAll('[aria-label=\"Recruitment stages\"] button')).map(b=>b.getAttribute('aria-disabled'))",
      ),
      expected.map((v) => String(v)),
    );
    const before = await evaluate(
      "document.querySelector('[aria-current=step]')?.innerText",
    );
    await evaluate(
      "document.querySelectorAll('[aria-label=\"Recruitment stages\"] button:disabled').forEach(b=>b.click())",
    );
    assert.equal(
      await evaluate(
        "document.querySelector('[aria-current=step]')?.innerText",
      ),
      before,
      "Clicking locked stage boxes must not change the displayed stage",
    );
    lockChecks++;
  };
  const mutate = async (fn) => {
    const version = (await snapshot()).flow.version;
    await fn();
    await wait(
      async () => ((await snapshot()).flow?.version ?? 0) > version,
      "workflow update",
    );
  };
  await cdp("Network.enable");
  await cdp("Emulation.setTimezoneOverride", {
    timezoneId: "Asia/Kuala_Lumpur",
  });
  // A browser-generated JPEG tests the same User-module save path as a real upload.
  await cdp("Network.setExtraHTTPHeaders", {
    headers: { "x-qa-role": "admin" },
  });
  const jpegSaved = await evaluate(
    `(async()=>{const canvas=document.createElement('canvas');canvas.width=180;canvas.height=50;const ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,180,50);ctx.strokeStyle='black';ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(10,30);ctx.lineTo(30,10);ctx.lineTo(45,35);ctx.lineTo(70,15);ctx.lineTo(150,25);ctx.stroke();const image=canvas.toDataURL('image/jpeg');const response=await fetch('/api/admin/users/${roles.unassigned}/signature',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({image})});return response.status;})()`,
  );
  assert.equal(
    jpegSaved,
    200,
    "User module stores the synthetic JPEG signature",
  );
  await role("hr");
  await open("/hrms/recruitment/checklists", "Onboarding Checklists");
  await wait(
    () =>
      evaluate("!!document.querySelector('[aria-label=\"Checklist item 1\"]')"),
    "checklist form",
  );
  await evaluate(
    `(()=>{const el=document.querySelector('[aria-label="Checklist item 1"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'Orientation completed');el.dispatchEvent(new Event('input',{bubbles:true}));})()`,
  );
  await fill(
    { name: "Browser FTE checklist", companyId: 1, departmentId: 1 },
    "Save new checklist",
  );
  await wait(
    () =>
      evaluate("document.body.innerText.includes('Browser FTE checklist ·')"),
    "checklist created",
  );
  await role("hod");
  await click("New RRF");
  await wait(
    () =>
      evaluate("!!document.querySelector('[aria-label=\"Hiring company\"]')"),
    "new RRF popup",
  );
  await assertLocks(1);
  await wait(
    () =>
      evaluate(
        `Array.from(document.querySelector('[name="approverId"]').options).some(o=>o.value==='${roles.unassigned}')`,
      ),
    "approver from User module without prior recruitment role",
  );
  for (const [label, value] of [
    ["Hiring company", "1"],
    ["Department", "1"],
  ]) {
    await evaluate(
      `(()=>{const el=document.querySelector('[aria-label="${label}"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(el,'${value}');el.dispatchEvent(new Event('change',{bubbles:true}));})()`,
    );
    await pause();
  }
  await fill(
    {
      rrfNo: "BROWSER-SEVEN",
      position: "Browser Engineer",
      workLocation: "Synthetic HQ",
      employmentType: "Permanent",
      headcount: "1",
      requestedDate: today,
      approverId: roles.unassigned,
      remark: "Browser synthetic request",
    },
    "Create RRF",
  );
  await wait(async () => {
    const row = (
      await pool.query(
        "SELECT id FROM hrms_recruitment_requests WHERE rrf_no='BROWSER-SEVEN'",
      )
    ).rows[0];
    rrfId = row?.id;
    return !!rrfId;
  }, "create request");
  await role("unassigned");
  await assertLocks(2);
  const process = await evaluate(
    "Array.from(document.querySelectorAll('tr')).find(r=>r.innerText.includes('BROWSER-SEVEN'))?.querySelector('button[title=\"Process recruitment request\"]')?.textContent.trim()",
  );
  assert.equal(process, "Process", "RRF action is a labelled Process button");
  await stage(2);
  await mutate(() => click("Approve request"));
  await wait(
    () =>
      evaluate(
        "Array.from(document.querySelectorAll('[data-recruitment-signature=rrf_approved] img')).some(img=>img.complete&&img.naturalWidth>0&&img.src.startsWith('data:image/jpeg;'))",
      ),
    "saved User-module JPEG signature visible",
  );
  await assertLocks(2);
  await role("hr");
  await stage(2);
  await mutate(() => click("Acknowledge (HR)"));
  await assertLocks(3);
  await stage(3);
  await mutate(() =>
    fill(
      {
        fullName: "Browser Seven Candidate",
        email: "browser-seven@example.test",
        phone: "000",
        source: "Browser QA",
      },
      "Add candidate",
    ),
  );
  const candidateId = (await snapshot()).candidates[0].id;
  const file = qaDir + "/seven-document.pdf";
  await writeFile(file, "%PDF-1.4\nSynthetic browser file\n%%EOF");
  for (const kind of ["cv", "application_form"]) {
    await wait(
      () =>
        evaluate(`!!document.querySelector('[aria-label="Upload ${kind}"]')`),
      "file control",
    );
    const { root } = await cdp("DOM.getDocument");
    const { nodeId } = await cdp("DOM.querySelector", {
      nodeId: root.nodeId,
      selector: `[aria-label="Upload ${kind}"]`,
    });
    await mutate(() => cdp("DOM.setFileInputFiles", { nodeId, files: [file] }));
    await mutate(() => click("Verify " + kind));
  }
  await role("hod");
  await stage(3);
  await mutate(() => click("Proceed selected candidate to interview"));
  await assertLocks(4);
  await role("hr");
  await stage(4);
  const future = new Date(Date.now() + 3600000),
    kl = new Date(future.getTime() + 8 * 3600000).toISOString().slice(0, 16);
  await mutate(() =>
    fill(
      {
        scheduledAt: kl,
        durationMinutes: "60",
        mode: "online",
        venue: "https://example.test/browser",
      },
      "Confirm interview & notify requester / C-Level",
    ),
  );
  const interview = (await snapshot()).candidates[0].interviews[0];
  assert.equal(
    new Date(interview.scheduledAt).toISOString().slice(0, 16),
    future.toISOString().slice(0, 16),
    "Malaysia time conversion",
  );
  assert.equal(
    await evaluate(
      "Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Mark Interviewed')?.disabled",
    ),
    true,
    "Interview cannot complete before its time",
  );
  await pool.query(
    "UPDATE hrms_recruitment_interviews SET scheduled_at=now()-interval '1 minute' WHERE application_id=(SELECT application_id FROM hrms_rrf_candidate_flows WHERE id=$1)",
    [candidateId],
  );
  await role("hr");
  await stage(4);
  await mutate(() =>
    fill({ remarks: "Attended interview" }, "Mark Interviewed"),
  );
  await role("hod");
  await stage(4);
  await mutate(() => click("Select candidate for offer recommendation"));
  await assertLocks(5);
  await stage(5);
  // Unsaved recommendation fields must never carry over to another candidate.
  await role("hr");
  await stage(3);
  await mutate(() =>
    fill(
      {
        fullName: "Browser Alternate Candidate",
        email: "browser-alternate@example.test",
        phone: "000",
        source: "Browser QA",
      },
      "Add candidate",
    ),
  );
  await role("hod");
  await stage(5);
  const alternate = (await snapshot()).candidates.find(
    (c) => c.id !== candidateId,
  ).id;
  await evaluate(
    `(()=>{const el=document.querySelector('[name=designation]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'UNSAVED OTHER CANDIDATE');el.dispatchEvent(new Event('input',{bubbles:true}));})()`,
  );
  for (const value of [alternate, candidateId]) {
    await evaluate(
      `(()=>{const el=document.querySelector('[aria-label="Candidate"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(el,'${value}');el.dispatchEvent(new Event('change',{bubbles:true}));})()`,
    );
    await pause();
    await assertLocks(value === alternate ? 3 : 5);
  }
  assert.equal(
    await evaluate("document.querySelector('[name=designation]').value"),
    "",
    "Candidate switches reset unsaved fields",
  );
  assert.equal(
    await evaluate(
      "Array.from(document.querySelectorAll('label')).filter(l=>l.textContent==='Site allowance (RM)').length",
    ),
    1,
    "Exactly one Site Allowance field",
  );
  await mutate(() =>
    fill(
      {
        result: "to_be_employed",
        designation: "Browser Engineer",
        outcome: "Suitable",
        recommendation: "Recommend appointment",
        startingSalary: "5000.00",
        commencementDate: today,
        siteAllowance: "100",
        transportAllowance: "50",
        relocationAllowance: "0",
        otherTerms: "Synthetic QA terms",
        reviewerId: roles.interviewer,
      },
      "Save recommendation version",
    ),
  );
  await mutate(() => click("Sign — Interviewed By"));
  await role("interviewer");
  await stage(5);
  await mutate(() => click("Sign — Reviewed By"));
  await role("unassigned");
  await stage(5);
  await mutate(() => click("Sign — Approved By (C-Level)"));
  await assertLocks(6);
  await wait(
    () =>
      evaluate(
        "Array.from(document.querySelectorAll('[data-recruitment-signature] img')).filter(img=>img.complete&&img.naturalWidth>0).length>=3",
      ),
    "all three saved signature images visible",
  );
  await role("hr");
  await stage(6);
  const template = (
    await pool.query(
      "SELECT id FROM hrms_rrf_checklists WHERE name='Browser FTE checklist'",
    )
  ).rows[0].id;
  await mutate(() =>
    fill(
      {
        classification: "FTE",
        checklistId: template,
        empCode: "BROWSER-SEVEN-1",
        nric: "BROWSER-SEVEN-NRIC",
        mode: "create",
        mappingReason: "HR confirmed FTE classification",
      },
      "Start onboarding checklist",
    ),
  );
  await mutate(() =>
    fill(
      { status: "completed", remarks: "Induction attended" },
      "Update checklist item",
    ),
  );
  await mutate(() =>
    fill({ joinedOn: today }, "Confirm joining & complete onboarding"),
  );
  await assertLocks(7);
  await stage(7);
  await mutate(() => click("Finalise Recruitment & Onboarding"));
  const result = await snapshot();
  assert.equal(result.candidates[0].status, "completed");
  assert.equal(result.request.status, "completed");
  assert.ok(result.candidates[0].employeeId);
  assert.equal(
    (
      await pool.query(
        "SELECT count(*) FROM employee_employment_history WHERE employee_id=$1",
        [result.candidates[0].employeeId],
      )
    ).rows[0].count,
    "1",
  );
  await mkdir(qaDir + "/downloads", { recursive: true });
  await cdp("Browser.setDownloadBehavior", {
    behavior: "allow",
    downloadPath: qaDir + "/downloads",
  });
  await click("Download completion report (PDF)");
  await wait(
    async () =>
      (await readdir(qaDir + "/downloads")).some((f) => f.endsWith(".pdf")),
    "report PDF",
  );
  const filename = (await readdir(qaDir + "/downloads")).find((f) =>
    f.endsWith(".pdf"),
  );
  assert.equal(
    (await readFile(qaDir + "/downloads/" + filename))
      .subarray(0, 5)
      .toString(),
    "%PDF-",
  );
  const reportBytes = (
    await readFile(qaDir + "/downloads/" + filename)
  ).toString("latin1");
  assert.ok(
    reportBytes.includes("/DCTDecode"),
    "Completion PDF embeds the saved JPEG signature",
  );
  assert.ok(
    (reportBytes.match(/\/Subtype \/Image/g) ?? []).length >= 3,
    "Completion PDF embeds signature images rather than only names",
  );
  await cdp("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  });
  await role("hr");
  assert.equal(
    await evaluate(
      "document.querySelector('[aria-label=\"Recruitment stages\"]').querySelectorAll('button').length",
    ),
    7,
  );
  await cdp("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 1000,
    deviceScaleFactor: 1,
    mobile: false,
  });
  console.log(
    `PASS: Chromium seven-stage RRF journey; ${steps} real form submissions, uploads, three signatures, Malaysia scheduling, User-module approver/signature images (PNG/JPEG), exactly one Site Allowance, FTE checklist, employee/history creation, PDF download, mobile popup and ${lockChecks} sequential/candidate-specific lock checks.`,
  );
}
