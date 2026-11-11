/** Adversarial checks against real routers in the self-created synthetic database. */
import assert from "node:assert/strict";
export async function recruitmentIndependentQa(c) {
  const {
    pool,
    base,
    roles,
    request,
    act,
    profile,
    upload,
    create,
    stage3,
    stage6,
    stage8,
    stage9,
    stage11,
    offerTemplate,
    checks,
    onboarding,
    privateApp,
    conversion,
    pdf,
    today,
    mail,
  } = c;
  const findings = [];
  let passed = 0;
  async function check(name, fn) {
    try {
      await fn();
      passed++;
      console.log(`INDEPENDENT PASS: ${name}`);
    } catch (e) {
      findings.push({ name, error: e.message });
      console.error(`INDEPENDENT FAIL: ${name}: ${e.message}`);
    }
  }
  await pool.query(
    "SELECT setval('hrms_recruitment_requests_id_seq',(SELECT max(id) FROM hrms_recruitment_requests))",
  );
  const rrf = await request(
    "/requests",
    {
      rrfNo: "INDEPENDENT-QA",
      position: "Engineer",
      companyId: 1,
      departmentId: 1,
      employmentType: "Permanent",
      headcount: 99,
      status: "open",
    },
    "hr",
    201,
  );
  const candidate = () => create(rrf.id);
  await check(
    "General dashboard respects recruitment company isolation",
    async () => {
      const r = await fetch(new URL("/api/hrms/dashboard", base), {
        headers: { "x-qa-role": "other" },
      });
      assert.equal(r.status, 200);
      const d = await r.json();
      assert.ok(
        d.hiring.openRequisitions.every(
          (r) => r.company === "Synthetic Company B",
        ),
        "other company RRF details leaked through HRMS Dashboard",
      );
    },
  );
  await check(
    "Department-only candidate email cannot be inferred by search",
    async () => {
      const p = await profile(privateApp);
      const result = await request(
        "/applications?q=" + encodeURIComponent(p.candidate.email),
        undefined,
        "department",
      );
      assert.ok(
        !result.some((a) => a.id === privateApp.id),
        "redacted contact detail used as a searchable oracle",
      );
    },
  );
  await check(
    "Sensitive CEO grant cannot enlarge a non-sensitive HR responsibility",
    async () => {
      const a = await candidate();
      await stage9(a);
      const doc = await upload(a, "identity", false);
      const g = await request(
        "/workflow/assignments",
        {
          userId: roles.hrNoSensitive,
          companyId: 1,
          departmentId: null,
          responsibility: "ceo",
          sensitive: true,
          active: true,
        },
        "admin",
        201,
      );
      try {
        await request(
          `/documents/${doc.id}/download`,
          undefined,
          "hrNoSensitive",
          404,
        );
      } finally {
        await request(`/workflow/assignments/${g.id}/revoke`, {}, "admin");
      }
    },
  );
  await check(
    "Minimal department access cannot copy a candidate into another company",
    async () => {
      const grant = await request(
        "/workflow/assignments",
        {
          userId: roles.other,
          companyId: 1,
          departmentId: 2,
          responsibility: "onboarding",
          sensitive: false,
          active: true,
        },
        "admin",
        201,
      );
      const {
        rows: [task],
      } = await pool.query(
        "SELECT * FROM hrms_recruitment_onboarding_tasks WHERE application_id=$1 LIMIT 1",
        [privateApp.id],
      );
      await pool.query(
        "UPDATE hrms_recruitment_onboarding_tasks SET assigned_user_id=$1 WHERE id=$2",
        [roles.other, task.id],
      );
      try {
        const p = await profile(privateApp);
        await request(
          "/applications",
          {
            candidateId: p.application.candidateId,
            rrfId: 3,
            companyId: 2,
            departmentId: 1,
            position: "Engineer",
            source: "QA cross-company copy attempt",
            assignedUserId: roles.other,
          },
          "other",
          400,
        );
      } finally {
        await pool.query(
          "UPDATE hrms_recruitment_onboarding_tasks SET assigned_user_id=$1 WHERE id=$2",
          [task.assigned_user_id, task.id],
        );
        await request(`/workflow/assignments/${grant.id}/revoke`, {}, "admin");
      }
    },
  );
  await check(
    "Acceptance requires a newly signed current offer version",
    async () => {
      const a = await candidate();
      await stage8(a);
      async function issue() {
        const doc = await upload(a, "offer_pdf");
        await act(a, "prepare-offer", {
          templateId: offerTemplate.id,
          documentId: doc.id,
          signatoryId: roles.signatory,
        });
        await act(a, "submit-offer", { remarks: "QA" });
        await act(
          a,
          "approve-offer",
          { decision: "approved", remarks: "QA" },
          "signatory",
        );
        await act(a, "issue-offer", {
          method: "manual",
          subject: "QA",
          message: "QA",
          manualEvidence: "Synthetic handover",
        });
      }
      await issue();
      const signed = await upload(a, "signed_offer");
      await act(a, "revise-offer", {
        remarks:
          "Changed legal terms; prior signed letter cannot approve this version",
      });
      await issue();
      await act(
        a,
        "record-acceptance",
        {
          decision: "accepted",
          signedDocumentId: signed.id,
          checklistTemplateId: checks.id,
          remarks: "Attempt to reuse previous signed version",
        },
        "hr",
        400,
      );
    },
  );
  await check(
    "Conversion rejects an identity empty after normalisation",
    async () => {
      const a = await candidate();
      await stage11(a);
      await act(
        a,
        "convert-employee",
        { ...conversion, empCode: "QA-EMPTY-ID", nric: "---" },
        "hr",
        400,
      );
    },
  );
  async function approvedOffer(a, expiresOn) {
    const doc = await upload(a, "offer_pdf");
    await act(a, "prepare-offer", {
      templateId: offerTemplate.id,
      documentId: doc.id,
      signatoryId: roles.signatory,
      ...(expiresOn ? { expiresOn } : {}),
    });
    await act(a, "submit-offer", { remarks: "QA" });
    await act(
      a,
      "approve-offer",
      { decision: "approved", remarks: "QA" },
      "signatory",
    );
    return (await profile(a)).offers.at(-1);
  }
  const smtpInput = {
    method: "smtp",
    subject: "Synthetic QA offer",
    message: "Synthetic package; never sent externally",
  };
  const resetMail = () => {
    for (const resolve of mail.pending.splice(0))
      resolve("QA cancelled deferred submission");
    mail.configured = false;
    mail.error = null;
    mail.deferred = false;
  };
  const waitForSend = async () => {
    for (let i = 0; i < 100 && !mail.pending.length; i++)
      await new Promise((r) => setTimeout(r, 10));
    assert.ok(mail.pending.length, "Mock SMTP was not invoked");
  };
  await check(
    "SMTP unavailable, simulated failure/retry, attachment and duplicate offer jobs",
    async () => {
      const a = await candidate();
      await stage8(a);
      const offer = await approvedOffer(a);
      await act(a, "issue-offer", smtpInput);
      await act(a, "issue-offer", smtpInput, "hr", 400);
      const comm = (await profile(a)).communications.find(
        (c) => c.kind === "offer_issuance",
      );
      const unavailable = await request(`/communications/${comm.id}/send`, {});
      assert.equal(unavailable.status, "pending");
      let p = await profile(a);
      assert.equal(p.application.stage, 8);
      assert.equal(p.offers.at(-1).issuedAt, null);
      assert.equal(
        p.communications.find((c) => c.id === comm.id).status,
        "pending",
      );
      try {
        mail.configured = true;
        mail.error = "Synthetic SMTP rejection";
        const failed = await request(`/communications/${comm.id}/send`, {});
        assert.equal(failed.status, "failed");
        p = await profile(a);
        assert.equal(p.application.stage, 8);
        assert.equal(p.offers.at(-1).status, "approved");
        mail.error = null;
        const sent = await request(`/communications/${comm.id}/send`, {});
        assert.equal(sent.status, "submitted_to_smtp");
        p = await profile(a);
        assert.equal(p.application.stage, 9);
        assert.ok(!JSON.stringify(sent).includes("delivered"));
        assert.ok(mail.sends.at(-1).attachments[0].content.equals(pdf));
        assert.equal(p.offers.at(-1).id, offer.id);
      } finally {
        resetMail();
      }
    },
  );
  await check(
    "Late SMTP result cannot overwrite a manually reconciled closed application",
    async () => {
      const a = await candidate();
      await stage8(a);
      await approvedOffer(a);
      await act(a, "issue-offer", smtpInput);
      const comm = (await profile(a)).communications.find(
        (c) => c.kind === "offer_issuance",
      );
      let sending;
      try {
        mail.configured = true;
        mail.deferred = true;
        sending = request(`/communications/${comm.id}/send`, {});
        await waitForSend();
        await request(`/communications/${comm.id}/reconcile`, {
          status: "manually_confirmed",
          evidence: "QA uncertain transport reconciled as manual handover",
        });
        await act(a, "record-acceptance", {
          decision: "declined",
          remarks: "QA candidate declined",
        });
        const before = (await profile(a)).application;
        mail.pending.shift()(null);
        const response = await sending;
        assert.equal(response.status, "manually_confirmed");
        const after = (await profile(a)).application;
        assert.deepEqual(
          [after.stage, after.status, after.outcome, after.version],
          [before.stage, "closed", "declined", before.version],
        );
        assert.ok(
          (await profile(a)).history.some(
            (e) => e.action === "record-late-smtp-result",
          ),
        );
      } finally {
        resetMail();
        await sending?.catch(() => {});
      }
    },
  );
  await check(
    "Expired queued offers cannot be sent or manually marked issued",
    async () => {
      const a = await candidate();
      await stage8(a);
      const yesterday = new Date(Date.now() - 86400000)
        .toISOString()
        .slice(0, 10);
      const offer = await approvedOffer(a, yesterday);
      await act(a, "issue-offer", smtpInput, "hr", 400);
      const {
        rows: [comm],
      } = await pool.query(
        "INSERT INTO hrms_recruitment_communications(application_id,actor_id,kind,status,data) VALUES($1,$2,'offer_issuance','pending',$3) RETURNING id",
        [
          a.id,
          roles.hr,
          JSON.stringify({
            ...smtpInput,
            to: "synthetic@example.test",
            offerId: offer.id,
          }),
        ],
      );
      try {
        mail.configured = true;
        const before = mail.sends.length;
        await request(`/communications/${comm.id}/send`, {}, "hr", 400);
        await request(
          `/communications/${comm.id}/reconcile`,
          {
            status: "manually_confirmed",
            evidence: "Must reject expired offer",
          },
          "hr",
          400,
        );
        assert.equal(mail.sends.length, before);
        assert.equal((await profile(a)).application.stage, 8);
      } finally {
        resetMail();
      }
    },
  );
  await check("Same-application SMTP submissions are serialised", async () => {
    const a = await candidate();
    await stage3(a);
    await act(
      a,
      "submit-hod-review",
      {
        reviewed: true,
        decision: "proceed",
        remarks: "QA",
        scheduledAt: today + "T12:00:00.000Z",
        interviewerIds: [roles.interviewer],
        mode: "online",
      },
      "hod",
    );
    await act(a, "acknowledge-interview", { venue: "Synthetic venue" });
    await act(a, "send-invitation", {
      subject: "QA 1",
      message: "Synthetic invitation",
    });
    await act(a, "send-invitation", {
      subject: "QA 2",
      message: "Synthetic invitation",
    });
    const cs = (await profile(a)).communications.filter(
      (c) => c.kind === "interview_invitation",
    );
    let sending;
    try {
      mail.configured = true;
      mail.deferred = true;
      sending = request(`/communications/${cs[0].id}/send`, {});
      await waitForSend();
      await request(`/communications/${cs[1].id}/send`, {}, "hr", 400);
      mail.pending.shift()(null);
      assert.equal((await sending).status, "submitted_to_smtp");
      await act(a, "confirm-invitation", {});
      assert.equal((await profile(a)).application.stage, 5);
    } finally {
      resetMail();
      await sending?.catch(() => {});
    }
  });
  await check(
    "Task assignee cannot use another department evidence ID to gain download access",
    async () => {
      const grant = await request(
        "/workflow/assignments",
        {
          userId: roles.other,
          companyId: 1,
          departmentId: 2,
          responsibility: "onboarding",
          sensitive: false,
          active: true,
        },
        "admin",
        201,
      );
      const a = await candidate();
      await stage9(a);
      let p = await profile(a);
      for (const q of p.requirements.filter((q) => q.required)) {
        const d = await upload(a, q.kind, false);
        await act(a, "verify-requirement", {
          requirementId: q.id,
          documentId: d.id,
          status: "verified",
          remarks: "QA",
        });
      }
      const tasks = ["IT", "Administration", "HR"].map((category, i) => ({
        category,
        title: category + " preparation",
        departmentId: 2,
        assignedUserId: i === 1 ? roles.other : roles.department,
        dueDate: today,
        required: true,
        evidenceRequired: false,
      }));
      await act(a, "initiate-onboarding", { templateId: onboarding.id, tasks });
      p = await profile(a);
      const otherTask = p.tasks.find((t) => t.assignedUserId === roles.other),
        ownTask = p.tasks.find((t) => t.assignedUserId === roles.department);
      try {
        const r = await fetch(
          `${base}/applications/${a.id}/documents?kind=evidence&taskId=${otherTask.id}`,
          {
            method: "POST",
            headers: {
              "x-qa-role": "other",
              "content-type": "application/pdf",
              "x-file-name": "restricted-evidence.pdf",
            },
            body: pdf,
          },
        );
        assert.equal(r.status, 201);
        const doc = await r.json();
        await request(
          `/documents/${doc.id}/download`,
          undefined,
          "department",
          403,
        );
        await act(
          a,
          "update-task",
          {
            taskId: ownTask.id,
            status: "completed",
            documentId: doc.id,
            remarks: "Attempt evidence reference laundering",
          },
          "department",
          403,
        );
        await request(
          `/documents/${doc.id}/download`,
          undefined,
          "department",
          403,
        );
      } finally {
        await request(`/workflow/assignments/${grant.id}/revoke`, {}, "admin");
      }
    },
  );
  await check(
    "Legacy fixed-term employee without mandatory contract data cannot be linked",
    async () => {
      const a = await candidate();
      await stage11(a);
      const {
        rows: [e],
      } = await pool.query(
        "INSERT INTO employees(emp_code,full_name,nric,employment_type,department_id,join_date) VALUES('QA-LEGACY-ICS','Synthetic legacy ICS','QALEGACYICS','ICS',1,$1) RETURNING id",
        [today],
      );
      await pool.query(
        "INSERT INTO employee_employment_history(employee_id,employment_type,emp_code,department_id,start_date) VALUES($1,'ICS','QA-LEGACY-ICS',1,$2)",
        [e.id, today],
      );
      await act(
        a,
        "convert-employee",
        {
          ...conversion,
          mode: "link",
          employeeId: e.id,
          empCode: "QA-LEGACY-ICS",
          classification: "ICS",
          nric: "QALEGACYICS",
        },
        "hr",
        400,
      );
      await pool.query(
        "UPDATE employees SET contract_end_date='2027-12-31' WHERE id=$1",
        [e.id],
      );
      await pool.query(
        "UPDATE employee_employment_history SET department_id=2 WHERE employee_id=$1",
        [e.id],
      );
      const linkInput = {
        ...conversion,
        mode: "link",
        employeeId: e.id,
        empCode: "QA-LEGACY-ICS",
        classification: "ICS",
        nric: "QALEGACYICS",
        mappingReason: "Explicit reviewed ICS link",
      };
      await act(a, "convert-employee", linkInput, "hr", 400);
      await pool.query(
        "UPDATE employee_employment_history SET department_id=1 WHERE employee_id=$1",
        [e.id],
      );
      const otherApp = await request(
        "/applications",
        {
          candidate: {
            fullName: "Synthetic association fixture",
            email: "association@example.test",
            phone: "000",
          },
          rrfId: 3,
          companyId: 2,
          departmentId: 1,
          position: "Engineer",
          source: "Synthetic existing entity association",
          assignedUserId: roles.other,
        },
        "other",
        201,
      );
      await pool.query(
        "INSERT INTO hrms_recruitment_employee_companies(employee_id,company_id,application_id) VALUES($1,2,$2)",
        [e.id, otherApp.id],
      );
      await act(a, "convert-employee", linkInput, "hr", 400);
      const companyGrant = await request(
        "/workflow/assignments",
        {
          userId: roles.hr,
          companyId: 2,
          departmentId: null,
          responsibility: "hr",
          sensitive: false,
          active: true,
        },
        "admin",
        201,
      );
      const linked = await act(a, "convert-employee", {
        ...conversion,
        mode: "link",
        employeeId: e.id,
        empCode: "QA-LEGACY-ICS",
        classification: "ICS",
        nric: "QALEGACYICS",
        mappingReason:
          "HR explicitly confirms ICS against the corrected fixed-term engagement",
      });
      assert.equal(linked.employeeId, e.id);
      const {
        rows: [historyCount],
      } = await pool.query(
        "SELECT count(*)::integer AS count FROM employee_employment_history WHERE employee_id=$1",
        [e.id],
      );
      assert.equal(historyCount.count, 1);
      await request(
        `/workflow/assignments/${companyGrant.id}/revoke`,
        {},
        "admin",
      );
    },
  );
  await check(
    "Direct API calls cannot skip stage gates or spoof approval metadata",
    async () => {
      const a = await candidate();
      const attempts = [
        ["acknowledge-interview", { venue: "QA" }],
        ["record-assessments", { remarks: "QA" }],
        ["check-recommendation", { remarks: "QA" }],
        [
          "prepare-offer",
          {
            templateId: offerTemplate.id,
            documentId: 1,
            signatoryId: roles.signatory,
          },
        ],
        ["issue-offer", smtpInput],
        ["record-acceptance", { decision: "declined", remarks: "QA" }],
        ["complete-onboarding", { remarks: "QA" }],
        ["convert-employee", conversion],
      ];
      for (const [action, input] of attempts) {
        const result = await act(a, action, input, "hr", 400);
        assert.match(result.error, /current stage/);
        assert.equal((await profile(a)).application.stage, 1);
      }
      await act(
        a,
        "approve-recommendation",
        {
          decision: "approved",
          remarks: "spoof",
          approverId: roles.ceo,
          approvedAt: today,
        },
        "hr",
        400,
      );
      const { rows } = await pool.query(
        "SELECT * FROM hrms_recruitment_approvals",
      );
      assert.ok(
        rows
          .filter((a) => a.recommendation_id)
          .every((a) => a.actor_id === roles.ceo),
      );
      assert.ok(
        rows
          .filter((a) => a.offer_id)
          .every((a) => a.actor_id === roles.signatory),
      );
      const cv = await upload(a, "cv");
      await request(
        `/documents/${cv.id}/download`,
        undefined,
        "anonymous",
        401,
      );
      const downloaded = await fetch(`${base}/documents/${cv.id}/download`, {
        headers: { "x-qa-role": "hr" },
      });
      assert.equal(downloaded.status, 200);
      assert.ok(Buffer.from(await downloaded.arrayBuffer()).equals(pdf));
      assert.match(downloaded.headers.get("content-disposition"), /attachment/);
      assert.equal(
        downloaded.headers.get("cache-control"),
        "private, no-store",
      );
      const malformed = await fetch(
        `${base}/applications/${a.id}/documents?kind=cv`,
        {
          method: "POST",
          headers: {
            "x-qa-role": "hr",
            "content-type": "application/pdf",
            "x-file-name": "bad%XX.pdf",
          },
          body: pdf,
        },
      );
      assert.equal(malformed.status, 400);
    },
  );
  await check(
    "RRF CRUD, legacy records and recruitment KPI formulas remain correct",
    async () => {
      await pool.query(
        "INSERT INTO companies(id,name) VALUES(3,'Synthetic KPI Company')",
      );
      roles.kpi = 12;
      await pool.query(
        "INSERT INTO users(id,first_name,last_name,company_type,email,phone,password_hash,role,status,module_access) VALUES(12,'Synthetic','KPI','lenog','kpi@example.test','000','disabled','user','approved',ARRAY['hrms'])",
      );
      await request(
        "/workflow/assignments",
        {
          userId: 12,
          companyId: 3,
          departmentId: 1,
          responsibility: "hr",
          sensitive: false,
          active: true,
        },
        "admin",
        201,
      );
      await pool.query(
        "INSERT INTO hrms_recruitment_requests(rrf_no,position,company_id,department_id,status) VALUES('KPI-OTHER-DEPARTMENT','Restricted department',3,2,'open')",
      );
      const body = {
        rrfNo: "KPI-REPEATED",
        position: "Engineer",
        companyId: 3,
        departmentId: 1,
        employmentType: "Permanent",
        headcount: 2,
        status: "open",
        requestedDate: "2026-01-01",
        deadline: "2026-01-02",
        workLocation: "QA Site",
      };
      await request(
        "/requests",
        { ...body, employmentType: "FTE" },
        "kpi",
        400,
      );
      const a = await request("/requests", body, "kpi", 201),
        duplicate = await request(
          "/requests",
          { ...body, deadline: "2099-01-01" },
          "kpi",
          201,
        );
      await request(
        "/requests",
        { ...body, rrfNo: "KPI-HOLD", status: "on_hold" },
        "kpi",
        201,
      );
      await request(
        "/requests",
        {
          ...body,
          rrfNo: "KPI-COMPLETE",
          status: "completed",
          headcount: 3,
          closedDate: "2026-01-11",
          level: "Executive",
        },
        "kpi",
        201,
      );
      await request(
        "/requests",
        { ...body, rrfNo: "KPI-NOT-COMPLETE", status: "not_completed" },
        "kpi",
        201,
      );
      await request(
        "/requests",
        { ...body, rrfNo: "KPI-CANCELLED", status: "cancelled" },
        "kpi",
        201,
      );
      await request(
        "/requests",
        {
          ...body,
          rrfNo: "KPI-UNDATED",
          status: "completed",
          requestedDate: null,
          closedDate: null,
          deadline: null,
        },
        "kpi",
        201,
      );
      const summary = await request("/summary", undefined, "kpi");
      assert.deepEqual(
        Object.fromEntries(summary.byStatus.map((r) => [r.status, r.count])),
        { open: 2, on_hold: 1, completed: 2, not_completed: 1, cancelled: 1 },
      );
      assert.equal(summary.avgDaysToFill, 10);
      assert.equal(summary.delayed, 1);
      assert.equal(summary.byLevel.find((r) => r.level === null).count, 6);
      assert.equal(
        summary.byLevel.find((r) => r.level === "Executive").count,
        1,
      );
      assert.deepEqual(summary.byDepartment, [
        { department: "Synthetic Hiring", count: 7 },
      ]);
      assert.equal(
        (await request("/requests?overdue=true", undefined, "kpi")).length,
        1,
      );
      const dash = await (
        await fetch(new URL("/api/hrms/dashboard", base), {
          headers: { "x-qa-role": "kpi" },
        })
      ).json();
      assert.deepEqual(dash.hiring.completedByYear, [
        { year: 2026, hires: 3, requests: 1 },
      ]);
      assert.equal(dash.hiring.openRequisitions.length, 5);
      assert.equal(dash.hiring.completedUndated, 1);
      await request(`/requests/${a.id}`, { headcount: 4 }, "kpi", 200, "PATCH");
      await request(`/requests/${duplicate.id}`, {}, "kpi", 200, "DELETE");
      await request(`/requests/${duplicate.id}`, undefined, "kpi", 404);
      await request(`/requests/${a.id}`, { companyId: 2 }, "kpi", 403, "PATCH");
      const {
        rows: [legacy],
      } = await pool.query(
        "INSERT INTO hrms_recruitment_requests(rrf_no,position,status) VALUES('QA-LEGACY-UNATTRIBUTED','Legacy role','completed') RETURNING id",
      );
      await request(`/requests/${legacy.id}`, undefined, "admin");
      await request(`/requests/${legacy.id}`, undefined, "hr", 404);
    },
  );
  await check(
    "Latest document gates, rescheduling and every assigned interviewer are enforced",
    async () => {
      const a = await candidate();
      await upload(a, "cv");
      await upload(a, "application_form");
      const changed = await upload(a, "cv", false);
      await act(a, "submit-application", {}, "hr", 400);
      await request(`/applications/${a.id}/documents/${changed.id}/verify`, {
        remarks: "Review replacement CV",
      });
      await act(a, "submit-application");
      await act(a, "complete-screening", {
        screeningDate: today,
        qualificationAssessment: "QA",
        experienceAssessment: "QA",
        comments: "QA",
        decision: "shortlisted",
        hodId: roles.hod,
      });
      const g = await request(
        "/workflow/assignments",
        {
          userId: roles.hod,
          companyId: 1,
          departmentId: 1,
          responsibility: "interviewer",
          sensitive: false,
          active: true,
        },
        "admin",
        201,
      );
      const proposal = {
        reviewed: true,
        decision: "proceed",
        remarks: "QA",
        scheduledAt: today + "T12:00:00.000Z",
        interviewerIds: [roles.hod, roles.interviewer],
        mode: "online",
      };
      try {
        await act(a, "submit-hod-review", proposal, "hod");
        await act(
          a,
          "confirm-invitation",
          { manualEvidence: "No HR acknowledgement yet" },
          "hr",
          400,
        );
        await act(a, "request-reschedule", {
          remarks: "New schedule requested",
        });
        await act(
          a,
          "submit-hod-review",
          { ...proposal, scheduledAt: today + "T13:00:00.000Z" },
          "hod",
        );
        let p = await profile(a);
        assert.equal(p.interviews.length, 2);
        assert.equal(p.interviews.at(-1).duration, 60);
        assert.equal(p.interviews[0].status, "reschedule_requested");
        await act(a, "acknowledge-interview", { venue: "QA location" });
        await act(a, "confirm-invitation", {
          manualEvidence: "Synthetic manual confirmation",
        });
        await act(
          a,
          "record-assessments",
          { remarks: "Missing assessment files" },
          "hr",
          400,
        );
        await upload(a, "paei");
        await act(
          a,
          "record-assessments",
          { remarks: "DISC still missing" },
          "hr",
          400,
        );
        await upload(a, "disc");
        await act(a, "record-assessments", { remarks: "Complete" });
        const evaluation = {
          attendance: "attended",
          technicalAssessment: "QA",
          experienceAssessment: "QA",
          communicationAssessment: "QA",
          jobSuitability: "QA",
          comments: "QA",
          recommendation: "hire",
        };
        await act(a, "submit-evaluation", evaluation, "interviewer");
        await act(
          a,
          "decide-interview",
          { decision: "hired", remarks: "One evaluation still missing" },
          "hod",
          400,
        );
        await act(a, "submit-evaluation", evaluation, "hod");
        await act(
          a,
          "decide-interview",
          { decision: "hired", remarks: "All evaluations complete" },
          "hod",
        );
        const packageData = {
          position: "Engineer",
          basicSalary: 5000,
          allowances: [],
          employmentType: "Permanent",
          joiningDate: today,
          workLocation: "QA office",
          plantRequired: true,
          plantRequirements: "Site induction",
          ppeRequired: true,
          ppeRequirements: "Safety equipment",
          additionalInformation: "QA conditional requirements",
        };
        await act(
          a,
          "submit-recommendation",
          { package: packageData, ceoId: roles.ceo },
          "hod",
        );
        await act(
          a,
          "approve-recommendation",
          { decision: "approved", remarks: "HR has not checked yet" },
          "ceo",
          400,
        );
        await act(
          a,
          "prepare-offer",
          {
            templateId: offerTemplate.id,
            documentId: 1,
            signatoryId: roles.signatory,
          },
          "hr",
          400,
        );
        await act(a, "check-recommendation", { remarks: "Complete" });
        await act(
          a,
          "approve-recommendation",
          { decision: "approved", remarks: "Approved" },
          "ceo",
        );
        const offer = await approvedOffer(a);
        assert.deepEqual(
          Object.fromEntries(
            Object.keys(packageData).map((k) => [k, offer.data[k]]),
          ),
          packageData,
        );
        const sg = await request(
          "/workflow/assignments",
          {
            userId: roles.ceo,
            companyId: 1,
            departmentId: 1,
            responsibility: "signatory",
            sensitive: false,
            active: true,
          },
          "admin",
          201,
        );
        await act(a, "revise-offer", {
          remarks: "QA new signatory checkpoint",
        });
        const pdfDoc = await upload(a, "offer_pdf");
        await act(a, "prepare-offer", {
          templateId: offerTemplate.id,
          documentId: pdfDoc.id,
          signatoryId: roles.signatory,
        });
        await act(a, "submit-offer", { remarks: "Fresh approval" });
        await act(
          a,
          "approve-offer",
          { decision: "approved", remarks: "CEO is not the named signatory" },
          "ceo",
          403,
        );
        await act(
          a,
          "approve-offer",
          { decision: "approved", remarks: "Named signatory approval" },
          "signatory",
        );
        await request(`/workflow/assignments/${sg.id}/revoke`, {}, "admin");
        await act(a, "issue-offer", {
          method: "manual",
          subject: "QA",
          message: "QA",
          manualEvidence: "Synthetic handover",
        });
        const signed = await upload(a, "signed_offer");
        await assert.rejects(
          pool.query(
            "UPDATE hrms_recruitment_documents SET offer_id=NULL WHERE id=$1",
            [signed.id],
          ),
          /immutable/,
        );
        await act(a, "record-acceptance", {
          decision: "accepted",
          signedDocumentId: signed.id,
          checklistTemplateId: checks.id,
          remarks: "QA",
        });
        for (const q of (await profile(a)).requirements.filter(
          (q) => q.required,
        )) {
          const doc = await upload(a, q.kind, false);
          await act(a, "verify-requirement", {
            requirementId: q.id,
            status: "verified",
            documentId: doc.id,
            remarks: "QA",
          });
        }
        const initialTasks = ["IT", "Administration", "HR"].map((category) => ({
          category,
          title: category + " preparation",
          departmentId: 2,
          assignedUserId: roles.department,
          dueDate: today,
          required: true,
          evidenceRequired: false,
        }));
        await act(
          a,
          "initiate-onboarding",
          { templateId: onboarding.id, tasks: initialTasks },
          "hr",
          400,
        );
        const categories = ["IT", "Administration", "HR", "PPE", "Plant/Site"];
        const allTasks = categories.map((category) => ({
          category,
          title: category + " preparation",
          departmentId: 2,
          assignedUserId: roles.department,
          dueDate: today,
          required: true,
          evidenceRequired: false,
        }));
        const template = await request(
          "/workflow/templates",
          {
            companyId: 1,
            kind: "onboarding",
            employmentType: "Permanent",
            name: "Conditional QA tasks",
            data: {
              categories,
              tasks: allTasks.map(({ assignedUserId, dueDate, ...t }) => t),
            },
          },
          "admin",
          201,
        );
        const q = (await profile(a)).requirements.find(
          (q) => q.kind === "identity",
        );
        const replacement = await upload(a, "identity", false);
        await act(
          a,
          "initiate-onboarding",
          { templateId: template.id, tasks: allTasks },
          "hr",
          400,
        );
        await act(a, "verify-requirement", {
          requirementId: q.id,
          status: "verified",
          documentId: replacement.id,
          remarks: "Latest identity verified",
        });
        await act(a, "initiate-onboarding", {
          templateId: template.id,
          tasks: allTasks,
        });
        p = await profile(a);
        const ppe = p.tasks.find((t) => t.category === "PPE");
        await act(
          a,
          "update-task",
          {
            taskId: ppe.id,
            status: "not_applicable",
            remarks: "Department cannot waive mandatory PPE",
          },
          "department",
          403,
        );
        await act(a, "update-task", {
          taskId: ppe.id,
          status: "not_applicable",
          remarks: "HR documents authorised exemption",
        });
        await act(
          a,
          "confirm-joining",
          { joinedOn: "2099-01-01", remarks: "Cannot confirm future joining" },
          "hr",
          400,
        );
        await act(
          a,
          "complete-onboarding",
          { remarks: "Other tasks incomplete" },
          "hr",
          400,
        );
        for (const t of p.tasks.filter((t) => t.id !== ppe.id))
          await act(
            a,
            "update-task",
            { taskId: t.id, status: "completed", remarks: "QA completed" },
            "department",
          );
        await act(
          a,
          "complete-onboarding",
          { remarks: "Joining still unconfirmed" },
          "hr",
          400,
        );
        await act(a, "confirm-joining", {
          joinedOn: today,
          remarks: "Actual joining",
        });
        await act(a, "complete-onboarding", { remarks: "Complete" });
        await act(a, "convert-employee", {
          ...conversion,
          classification: "Intern",
          empCode: "QA-EXPLICIT-INTERN",
          nric: "QAINTERN001",
          contractEndDate: "2027-12-31",
          mappingReason:
            "Explicit HR mapping to Intern, with reviewed fixed-term dates",
        });
        const converted = (await profile(a)).application;
        const {
          rows: [e],
        } = await pool.query("SELECT * FROM employees WHERE id=$1", [
          converted.employeeId,
        ]);
        const {
          rows: [h],
        } = await pool.query(
          "SELECT * FROM employee_employment_history WHERE employee_id=$1",
          [e.id],
        );
        assert.equal(e.employment_type, "Intern");
        assert.equal(
          e.contract_end_date.toISOString?.().slice(0, 10) ??
            e.contract_end_date,
          "2027-12-31",
        );
        assert.equal(h.employment_type, "Intern");
      } finally {
        await request(`/workflow/assignments/${g.id}/revoke`, {}, "admin");
      }
    },
  );
  await check(
    "One candidate cannot consume two accepted heads in the same RRF",
    async () => {
      const first = await candidate();
      await stage9(first);
      const source = (await profile(first)).application;
      const second = await request(
        "/applications",
        {
          candidateId: source.candidateId,
          rrfId: rrf.id,
          companyId: 1,
          departmentId: 1,
          position: "Engineer",
          source: "Repeat application",
          assignedUserId: roles.hr,
        },
        "hr",
        201,
      );
      await stage8(second);
      await approvedOffer(second);
      await act(second, "issue-offer", {
        method: "manual",
        subject: "QA",
        message: "QA",
        manualEvidence: "Synthetic handover",
      });
      const signed = await upload(second, "signed_offer");
      await act(
        second,
        "record-acceptance",
        {
          decision: "accepted",
          signedDocumentId: signed.id,
          checklistTemplateId: checks.id,
          remarks: "Duplicate candidate headcount attempt",
        },
        "hr",
        400,
      );
    },
  );
  await check(
    "Normalised identity uniqueness protects non-recruitment writers too",
    async () => {
      await assert.rejects(
        pool.query(
          "INSERT INTO employees(emp_code,full_name,nric,employment_type) VALUES('QA-DUPLICATE-ID','Synthetic duplicate identity','synthetic - 001','FTE')",
        ),
        (e) => e.code === "23505",
      );
      const {
        rows: [count],
      } = await pool.query(
        "SELECT count(*)::integer AS count FROM employees WHERE upper(regexp_replace(nric,'[[:space:]-]','','g'))='SYNTHETIC001'",
      );
      assert.equal(count.count, 1);
    },
  );
  await check(
    "Hardening migration refuses legacy identity conflicts without rewriting records",
    async () => {
      const client = await pool.connect(),
        schema = `identity_conflict_qa_${Date.now()}`;
      const {
        rows: [current],
      } = await client.query("SELECT current_schema() AS name");
      try {
        await client.query(`CREATE SCHEMA ${schema}`);
        await client.query(`SET search_path TO ${schema}`);
        await client.query("CREATE TABLE employees (nric text)");
        await client.query(
          "INSERT INTO employees(nric) VALUES('QA-001'),('qa 001')",
        );
        const { readFile } = await import("node:fs/promises");
        const sql = await readFile(
          "lib/db/migrations/20261104_recruitment_qa_hardening.sql",
          "utf8",
        );
        await assert.rejects(client.query(sql), (e) => e.code === "23505");
        await client.query("ROLLBACK");
        const {
          rows: [counts],
        } = await client.query(
          "SELECT count(*)::integer AS count FROM employees",
        );
        assert.equal(counts.count, 2);
      } finally {
        await client.query(`SET search_path TO ${current.name}`);
        await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
        client.release();
      }
    },
  );
  await check(
    "Idempotency, stale versions and view-only direct actions are enforced",
    async () => {
      const a = await candidate(),
        key = "11111111-1111-4111-8111-111111111111";
      const first = await act(
          a,
          "comment",
          { comment: "Synthetic idempotent note" },
          "hr",
          200,
          key,
        ),
        again = await act(
          a,
          "comment",
          { comment: "Synthetic idempotent note" },
          "hr",
          200,
          key,
        );
      assert.equal(again.version, first.version);
      await act(
        a,
        "comment",
        { comment: "Different data with reused key" },
        "hr",
        400,
        key,
      );
      const {
        rows: [events],
      } = await pool.query(
        "SELECT count(*)::integer AS count FROM hrms_recruitment_audit_events WHERE application_id=$1 AND request_key=$2",
        [a.id, key],
      );
      assert.equal(events.count, 1);
      await request(
        `/applications/${a.id}/actions/comment`,
        {
          version: 1,
          requestKey: "22222222-2222-4222-8222-222222222222",
          input: { comment: "Stale version" },
        },
        "hr",
        400,
      );
      await act(
        a,
        "comment",
        { comment: "View-only attempted write" },
        "viewer",
        403,
      );
      const response = await fetch(
        `${base}/applications/${a.id}/documents?kind=cv`,
        {
          method: "POST",
          headers: {
            "x-qa-role": "viewer",
            "content-type": "application/pdf",
            "x-file-name": "cv.pdf",
          },
          body: pdf,
        },
      );
      assert.equal(response.status, 403);
      const duplicate = await fetch(new URL("/api/hrms/employees", base), {
        method: "POST",
        headers: { "x-qa-role": "hr", "content-type": "application/json" },
        body: JSON.stringify({
          empCode: "QA-API-DUPLICATE",
          fullName: "Synthetic duplicate identity",
          nric: "synthetic - 001",
          employmentType: "FTE",
          departmentId: 1,
          joinDate: today,
        }),
      });
      assert.equal(duplicate.status, 409, await duplicate.text());
    },
  );
  await check(
    "Awaiting, declined and withdrawn offers preserve RRF headcount",
    async () => {
      for (const decision of ["declined", "withdrawn"]) {
        const a = await candidate();
        await stage8(a);
        await approvedOffer(a);
        await act(a, "issue-offer", {
          method: "manual",
          subject: "QA",
          message: "QA",
          manualEvidence: "Synthetic handover",
        });
        await act(a, "record-acceptance", {
          decision: "awaiting_acceptance",
          remarks: "Awaiting response",
        });
        const before = (await request("/workflow/overview")).headcount.find(
          (r) => r.rrfId === rrf.id,
        ).accepted;
        await act(a, "record-acceptance", {
          decision,
          remarks: "Synthetic candidate decision",
        });
        const p = await profile(a);
        assert.equal(p.application.outcome, decision);
        assert.equal(p.application.status, "closed");
        assert.equal(
          (await request("/workflow/overview")).headcount.find(
            (r) => r.rrfId === rrf.id,
          ).accepted,
          before,
        );
      }
    },
  );
  await check(
    "Medical verification and downloads require the designated sensitive responsibilities",
    async () => {
      const a = await candidate();
      await stage9(a);
      const medical = await upload(a, "medical", false);
      const p = await profile(a),
        requirement = p.requirements.find((q) => q.kind === "medical");
      await act(a, "verify-requirement", {
        requirementId: requirement.id,
        documentId: medical.id,
        status: "verified",
        remarks: "Synthetic medical verification",
      });
      const verified = (await profile(a)).requirements.find(
        (q) => q.id === requirement.id,
      );
      assert.equal(verified.verifiedBy, roles.hr);
      assert.ok(verified.verifiedAt);
      for (const who of ["hr", "ceo"]) {
        const r = await fetch(`${base}/documents/${medical.id}/download`, {
          headers: { "x-qa-role": who },
        });
        assert.equal(r.status, 200);
        assert.ok(Buffer.from(await r.arrayBuffer()).equals(pdf));
      }
      for (const who of ["interviewer", "other", "hrNoSensitive"])
        await request(`/documents/${medical.id}/download`, undefined, who, 404);
      assert.equal(
        (await profile(a, "hrNoSensitive")).documents.some(
          (d) => d.id === medical.id,
        ),
        false,
      );
    },
  );
  if (findings.length)
    throw Error(
      `${findings.length} independent QA failures: ${findings.map((f) => f.name).join("; ")}`,
    );
  console.log(`PASS: ${passed} independent adversarial QA scenarios.`);
  return { passed };
}
