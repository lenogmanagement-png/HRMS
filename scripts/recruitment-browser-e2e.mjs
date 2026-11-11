/** Complete synthetic eleven-stage journey through the shipped React forms. */
import assert from "node:assert/strict";
import { writeFile, readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
export async function recruitmentBrowserE2e({
  cdp,
  evaluate,
  open,
  base,
  qaDir,
  context,
}) {
  const {
    roles,
    rrfId,
    offerTemplateId,
    checklistTemplateId,
    onboardingTemplateId,
    mail,
    pool,
  } = context;
  const today = new Date().toISOString().slice(0, 10),
    file = qaDir + "/browser-fixture.pdf";
  await writeFile(file, "%PDF-1.4\nSynthetic browser fixture\n%%EOF");
  await cdp("Network.enable");
  await cdp("Emulation.setTimezoneOverride", {
    timezoneId: "Asia/Kuala_Lumpur",
  });
  let appId,
    steps = 0;
  const pause = () => new Promise((r) => setTimeout(r, 80));
  const wait = async (fn, description) => {
    for (let i = 0; i < 150; i++) {
      if (await fn()) return;
      await pause();
    }
    throw Error(
      "Browser timeout: " +
        description +
        "; " +
        (await evaluate("document.body.innerText.slice(-1200)")),
    );
  };
  const snapshot = () =>
    evaluate(
      `fetch('/api/hrms/recruitment/applications/${appId}').then(r=>r.json())`,
    );
  async function role(who, path) {
    await cdp("Network.setExtraHTTPHeaders", { headers: { "x-qa-role": who } });
    await open(
      path ?? `/hrms/recruitment/candidates/${appId}`,
      "CV submission & documents",
    );
  }
  async function fill(data) {
    await evaluate(`(async()=>{
   const norm=s=>s.replace(/[^a-z0-9]/gi,'').toLowerCase();
   const tick=()=>new Promise(r=>setTimeout(r,40));
   const fieldset=(root,key)=>Array.from(root.querySelectorAll('fieldset')).find(f=>norm(f.querySelector(':scope > legend')?.textContent??'')===norm(key));
   const set=(element,value)=>{if(!element)throw Error('Form control not found');if(element.type==='checkbox'){if(element.checked!==value)element.click();}else{const proto=element instanceof HTMLSelectElement?HTMLSelectElement.prototype:element instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(element,String(value));element.dispatchEvent(new Event(element instanceof HTMLSelectElement?'change':'input',{bubbles:true}));element.dispatchEvent(new Event('change',{bubbles:true}));}};
   const object=async(root,value)=>{for(const [key,v] of Object.entries(value)){
    if(Array.isArray(v)){let fs=fieldset(root,key);if(!fs)throw Error('Array field missing: '+key);for(let i=0;i<v.length;i++){const add=Array.from(fs.querySelectorAll(':scope > button')).find(b=>b.textContent.startsWith('Add '));add.click();await tick();fs=fieldset(root,key);const row=fs.querySelectorAll(':scope > div')[i];if(v[i]!==null&&typeof v[i]==='object')await object(row,v[i]);else{set(row.querySelector('select,input,textarea'),v[i]);await tick();}}}
    else if(v!==null&&typeof v==='object'){let fs=fieldset(root,key);if(!fs){const label=Array.from(root.querySelectorAll('label')).find(l=>norm(l.textContent)==='include'+norm(key));label?.querySelector('input')?.click();await tick();fs=fieldset(root,key);}if(!fs)throw Error('Object field missing: '+key);await object(fs,v);}
    else{const e=root.querySelector('[name="'+key+'"]');if(!e)throw Error('Field missing: '+key);set(e,v??'');await tick();}
   }};
   await object(document.querySelector('form'),${JSON.stringify(data)});
  })()`);
  }
  async function action(who, name, input, stage) {
    await role(who);
    const before = (await snapshot()).application.version;
    await evaluate(
      `(()=>{const s=document.querySelector('[aria-label="Workflow action"]');s.value=${JSON.stringify(name)};s.dispatchEvent(new Event('change',{bubbles:true}));})()`,
    );
    await wait(
      () => evaluate('!!document.querySelector("form")'),
      "action form " + name,
    );
    if (name === "confirm-invitation")
      assert.equal(
        await evaluate(
          'document.querySelector("form [name=manualEvidence]").required',
        ),
        false,
        "Optional SMTP-confirmation evidence must stay optional",
      );
    if (name === "submit-hod-review")
      assert.equal(
        await evaluate(
          'document.querySelector("form [name=reviewed]").checked',
        ),
        false,
        "Reviewed acknowledgement must require deliberate selection",
      );
    if (name === "convert-employee")
      assert.equal(
        await evaluate(
          'document.querySelector("form [name=confirmed]").checked',
        ),
        false,
        "Employee confirmation must require deliberate selection",
      );
    await fill(input);
    if (name === "submit-hod-review")
      assert.equal(
        await evaluate('document.querySelector("[name=scheduledAt]").value'),
        today + "T12:00",
        "Local interview time must not shift after React rerender",
      );
    assert.deepEqual(
      await evaluate(
        'Array.from(document.querySelectorAll("form :invalid")).map(e=>e.name)',
      ),
      [],
      "Browser required-field validation",
    );
    await evaluate('document.querySelector("form").requestSubmit()');
    await wait(async () => {
      const p = await snapshot();
      return p.application?.version > before;
    }, "submit " + name);
    const after = await snapshot();
    assert.equal(after.application.stage, stage, name);
    steps++;
    if (name === "submit-hod-review")
      assert.equal(
        after.interviews.at(-1).scheduledAt,
        today + "T04:00:00.000Z",
        "Malaysia 12:00 is 04:00 UTC",
      );
    if (name === "submit-hod-review")
      assert.equal(after.interviews.at(-1).data.timeZone, "Asia/Kuala_Lumpur");
    return after;
  }
  async function verify(doc) {
    await wait(
      () =>
        evaluate(
          `!!document.querySelector('a[href$="/documents/${doc.id}/download"]')?.parentElement.querySelector('button')`,
        ),
      "document verify button",
    );
    await evaluate(
      `document.querySelector('a[href$="/documents/${doc.id}/download"]').parentElement.querySelector('button').click()`,
    );
    await wait(
      async () =>
        !!(await snapshot()).documents.find((d) => d.id === doc.id)?.verifiedAt,
      "document verification",
    );
  }
  async function upload(kind, verified = true) {
    const before = (await snapshot()).documents.length;
    await evaluate(
      `(()=>{const s=document.querySelector('[aria-label="Document kind"]');s.value=${JSON.stringify(kind)};s.dispatchEvent(new Event('change',{bubbles:true}));})()`,
    );
    await pause();
    const { root } = await cdp("DOM.getDocument");
    const { nodeId } = await cdp("DOM.querySelector", {
      nodeId: root.nodeId,
      selector: 'input[aria-label="Upload document"]',
    });
    assert.ok(nodeId, "Supporting document upload input");
    await cdp("DOM.setFileInputFiles", { nodeId, files: [file] });
    await wait(
      async () => (await snapshot()).documents.length > before,
      "upload " + kind,
    );
    const doc = (await snapshot()).documents
      .filter((d) => d.kind === kind)
      .sort((a, b) => a.version - b.version)
      .at(-1);
    if (verified) await verify(doc);
    return doc;
  }
  try {
    await cdp("Network.setExtraHTTPHeaders", {
      headers: { "x-qa-role": "hr" },
    });
    await open("/hrms/recruitment/candidates", "Candidate Database");
    await evaluate(
      `Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Register application').click()`,
    );
    await wait(
      () => evaluate('!!document.querySelector("form")'),
      "application creation form",
    );
    await fill({
      candidate: {
        fullName: "Synthetic Browser Candidate",
        email: "browser-candidate@example.test",
        phone: "+6000000000",
      },
      rrfId,
      companyId: 1,
      departmentId: 1,
      position: "Engineer",
      source: "Browser E2E",
      assignedUserId: roles.hr,
    });
    assert.equal(
      await evaluate(
        'document.querySelector("form [name=candidateId]").required',
      ),
      false,
      "Existing-candidate ID is optional for a new candidate",
    );
    await evaluate('document.querySelector("form").requestSubmit()');
    await wait(
      () => evaluate("/\\/candidates\\/\\d+$/.test(location.pathname)"),
      "created candidate profile",
    );
    appId = await evaluate('Number(location.pathname.split("/").at(-1))');
    await role("hr");
    await upload("cv");
    await upload("application_form");
    await action("hr", "submit-application", {}, 2);
    await action(
      "hr",
      "complete-screening",
      {
        screeningDate: today,
        qualificationAssessment: "Suitable",
        experienceAssessment: "Suitable",
        comments: "Browser screening",
        decision: "shortlisted",
        hodId: roles.hod,
      },
      3,
    );
    await action(
      "hod",
      "submit-hod-review",
      {
        reviewed: true,
        decision: "proceed",
        remarks: "Reviewed both documents",
        scheduledAt: today + "T12:00",
        duration: 60,
        interviewerIds: [roles.interviewer],
        mode: "online",
        venue: "https://example.test/browser-meeting",
      },
      4,
    );
    await action(
      "hr",
      "acknowledge-interview",
      { venue: "https://example.test/browser-meeting" },
      4,
    );
    await action(
      "hr",
      "send-invitation",
      {
        subject: "Synthetic interview invitation",
        message:
          "Synthetic interview date " +
          today +
          " 12:00 Malaysia; https://example.test/browser-meeting",
      },
      4,
    );
    mail.configured = true;
    await role("hr");
    const invitation = (await snapshot()).communications.find(
      (c) => c.kind === "interview_invitation",
    );
    await evaluate(
      `Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Submit to SMTP').click()`,
    );
    await wait(
      async () =>
        (await snapshot()).communications.find((c) => c.id === invitation.id)
          .status === "submitted_to_smtp",
      "simulated SMTP invitation",
    );
    await action("hr", "confirm-invitation", {}, 5);
    mail.configured = false;
    await role("hr");
    await upload("paei");
    await upload("disc");
    await action(
      "hr",
      "record-assessments",
      { remarks: "Browser assessment completion" },
      6,
    );
    await action(
      "hr",
      "record-reminder",
      {
        manualEvidence:
          "Synthetic browser manual reminder record; no WhatsApp sent",
      },
      6,
    );
    await action(
      "interviewer",
      "submit-evaluation",
      {
        attendance: "attended",
        technicalAssessment: "Suitable",
        experienceAssessment: "Suitable",
        communicationAssessment: "Suitable",
        jobSuitability: "Suitable",
        comments: "Browser evaluation",
        recommendation: "hire",
      },
      6,
    );
    await action(
      "hod",
      "decide-interview",
      { decision: "hired", remarks: "Recommend for approval" },
      7,
    );
    const packageData = {
      position: "Engineer",
      basicSalary: 4375.25,
      allowances: [{ name: "Travel", amount: 125.5 }],
      employmentType: "Permanent",
      joiningDate: today,
      workLocation: "Synthetic office",
      plantRequired: false,
      plantRequirements: "Not required",
      ppeRequired: false,
      ppeRequirements: "Not required",
      additionalInformation: "Synthetic browser employment terms",
    };
    await action(
      "hod",
      "submit-recommendation",
      { package: packageData, ceoId: roles.ceo },
      7,
    );
    await action("hr", "check-recommendation", { remarks: "Complete" }, 7);
    await action(
      "ceo",
      "approve-recommendation",
      { decision: "approved", remarks: "Approved package" },
      8,
    );
    await role("hr");
    const before = (await snapshot()).documents.length;
    await evaluate(
      `Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Prepare offer PDF from approved package').click()`,
    );
    await wait(
      async () => (await snapshot()).documents.length > before,
      "generated offer PDF",
    );
    const offerDoc = (await snapshot()).documents
      .filter((d) => d.kind === "offer_pdf")
      .at(-1);
    await verify(offerDoc);
    const response = await fetch(
      `${base}/api/hrms/recruitment/documents/${offerDoc.id}/download`,
      { headers: { "x-qa-role": "hr" } },
    );
    assert.equal(response.status, 200);
    await writeFile(
      qaDir + "/generated-offer.pdf",
      Buffer.from(await response.arrayBuffer()),
    );
    const extracted = spawnSync(
      "pdftotext",
      [qaDir + "/generated-offer.pdf", "-"],
      { encoding: "utf8" },
    );
    assert.equal(extracted.status, 0);
    assert.match(extracted.stdout, /4375\.25/);
    assert.match(extracted.stdout, /125\.50/);
    assert.match(extracted.stdout, /Synthetic Company A/);
    assert.match(extracted.stdout, /Position:\s*Engineer/);
    assert.ok(extracted.stdout.includes(today));
    assert.match(extracted.stdout, /Employment type:\s*Permanent/);
    assert.match(extracted.stdout, /Work location:\s*Synthetic office/);
    await action(
      "hr",
      "prepare-offer",
      {
        templateId: offerTemplateId,
        documentId: offerDoc.id,
        signatoryId: roles.signatory,
      },
      8,
    );
    await action(
      "hr",
      "submit-offer",
      { remarks: "Review approved package and document" },
      8,
    );
    await action(
      "signatory",
      "approve-offer",
      { decision: "approved", remarks: "Approved letter" },
      8,
    );
    await action(
      "hr",
      "issue-offer",
      {
        method: "manual",
        subject: "Synthetic offer",
        message: "Synthetic manual offer",
        manualEvidence: "Synthetic documented handover",
      },
      9,
    );
    await role("hr");
    const signed = await upload("signed_offer");
    await action(
      "hr",
      "record-acceptance",
      {
        decision: "accepted",
        signedDocumentId: signed.id,
        remarks: "Accepted synthetic offer",
        checklistTemplateId,
      },
      9,
    );
    await role("hr");
    for (const q of (await snapshot()).requirements.filter((q) => q.required)) {
      const doc = await upload(q.kind, false);
      await action(
        "hr",
        "verify-requirement",
        {
          requirementId: q.id,
          status: "verified",
          documentId: doc.id,
          remarks: "Browser verified synthetic file",
        },
        9,
      );
    }
    const tasks = ["IT", "Administration", "HR"].map((category) => ({
      category,
      title: category + " preparation",
      departmentId: 2,
      assignedUserId: roles.department,
      dueDate: today,
      required: true,
      evidenceRequired: false,
    }));
    await action(
      "hr",
      "initiate-onboarding",
      { templateId: onboardingTemplateId, tasks },
      10,
    );
    const taskIds = (await snapshot()).tasks.map((t) => t.id);
    for (const taskId of taskIds)
      await action(
        "department",
        "update-task",
        {
          taskId,
          status: "completed",
          remarks: "Browser departmental completion",
        },
        10,
      );
    await action(
      "hr",
      "confirm-joining",
      { joinedOn: today, remarks: "Browser confirmed joining" },
      10,
    );
    await action(
      "hr",
      "complete-onboarding",
      { remarks: "All required tasks complete" },
      11,
    );
    const completed = await action(
      "hr",
      "convert-employee",
      {
        mode: "create",
        confirmed: true,
        empCode: "SYNTH-BROWSER-001",
        classification: "FTE",
        mappingReason: "Explicit HR confirmation of directory classification",
        nric: "BROWSERQA001",
      },
      11,
    );
    assert.equal(completed.application.outcome, "completed");
    assert.equal(completed.employee.empCode, "SYNTH-BROWSER-001");
    await role("hr");
    assert.ok(
      (await evaluate("document.body.innerText")).includes("SYNTH-BROWSER-001"),
    );
    assert.equal((await snapshot()).actions.length, 0);
    const {
      rows: [counts],
    } = await pool.query(
      "SELECT (SELECT count(*) FROM employees WHERE emp_code=$1)::int AS employees,(SELECT count(*) FROM employee_employment_history WHERE employee_id=$2)::int AS histories",
      ["SYNTH-BROWSER-001", completed.application.employeeId],
    );
    assert.deepEqual(counts, { employees: 1, histories: 1 });
    console.log(
      `PASS: Chromium full 11-stage end-to-end journey; ${steps} workflow form submissions, candidate registration, real file uploads/verification, PDF text checks and explicit HR/HOD/interviewer/CEO/signatory/department identities.`,
    );
    return { steps, stages: 11 };
  } finally {
    mail.configured = false;
    mail.deferred = false;
  }
}
