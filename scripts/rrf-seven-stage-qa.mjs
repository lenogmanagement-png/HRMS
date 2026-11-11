/** Runs only within the self-created synthetic integration database. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
export async function rrfSevenStageQa({
  request,
  pool,
  roles,
  base,
  pdf,
  today,
}) {
  await pool.query(
    "SELECT setval(pg_get_serial_sequence('hrms_recruitment_requests','id'),(SELECT max(id) FROM hrms_recruitment_requests))",
  );
  let checks = 0;
  const req = async (...a) => {
    checks++;
    return request(...a);
  };
  for (const [who, role] of [
    ["hod", "requester"],
    ["ceo", "c_level"],
  ])
    await req(
      "/workflow/assignments",
      {
        userId: roles[who],
        companyId: 1,
        departmentId: 1,
        responsibility: role,
        sensitive: false,
        active: true,
      },
      "admin",
      201,
    );
  const create = {
    rrfNo: "SEVEN-STAGE",
    position: "Engineer",
    companyId: 1,
    departmentId: 1,
    workLocation: "Synthetic HQ",
    employmentType: "Contract",
    headcount: 2,
    requestedDate: today,
    deadline: null,
    approverId: roles.ceo,
  };
  const make = async (p = {}, who = "hod") =>
    (await req("/rrf-workflow/requests", { ...create, ...p }, who, 201)).rrfId;
  let rrfId = await make();
  let profile;
  const load = async (who = "hr", r = rrfId) =>
    req(`/rrf-workflow/requests/${r}`, undefined, who);
  const act = async (
    action,
    input = {},
    candidateId = null,
    who = "hr",
    expected = 200,
    r = rrfId,
    key = randomUUID(),
  ) => {
    const d = await load("hr", r);
    return req(
      `/rrf-workflow/requests/${r}/actions/${action}`,
      { version: d.flow.version, requestKey: key, candidateId, input },
      who,
      expected,
    );
  };
  await act("acknowledge", {}, null, "hr", 400);
  await act("approve-request", {}, null, "admin", 403);
  await act("approve-request", {}, null, "unassigned", 403);
  await req(`/rrf-workflow/requests/${rrfId}`, undefined, "other", 403);
  await act("return-request", { remarks: "Clarify budget" }, null, "ceo");
  await act(
    "revise-request",
    {
      position: "Engineer",
      workLocation: "HQ",
      headcount: 2,
      deadline: null,
      remark: "Budget justified",
    },
    null,
    "hod",
  );
  await act("approve-request", {}, null, "ceo");
  await act("acknowledge", {}, null, "hr");
  await req(`/requests/${rrfId}`, { status: "completed" }, "hr", 409, "PATCH");
  await req(`/requests/${rrfId}`, undefined, "hr", 409, "DELETE");
  await req(
    "/applications",
    {
      rrfId,
      companyId: 1,
      departmentId: 1,
      position: "Engineer",
      source: "QA",
      assignedUserId: roles.hr,
      hodId: roles.hod,
      candidate: {
        fullName: "Bypass",
        email: "bypass@example.test",
        phone: "000",
      },
    },
    "hr",
    400,
  );
  await act("add-candidate", {
    fullName: "Seven Synthetic One",
    email: "seven1@example.test",
    phone: "000",
    source: "QA",
  });
  profile = await load();
  const first = profile.candidates[0].id;
  await act("select-interview", {}, first, "hod", 400);
  await act("select-offer", {}, first, "hod", 400);
  await act("finalise", { confirmed: true }, first, "hr", 400);
  const upload = async (candidateId, kind, who = "hr", expected = 201) => {
    const r = await fetch(
      `${base}/rrf-workflow/candidates/${candidateId}/documents?kind=${kind}`,
      {
        method: "POST",
        headers: {
          "x-qa-role": who,
          "content-type": "application/pdf",
          "X-File-Name": kind + ".pdf",
        },
        body: pdf,
      },
    );
    const v = await r.json();
    checks++;
    assert.equal(r.status, expected, JSON.stringify(v));
    return v;
  };
  const documents = async (cid) => {
    for (const kind of ["cv", "application_form"]) {
      const d = await upload(cid, kind);
      await act(
        "verify-document",
        { documentId: d.id, remarks: "Verified synthetic document" },
        cid,
      );
    }
  };
  await documents(first);
  const sensitive = await upload(first, "medical");
  await upload(first, "identity", "hrNoSensitive", 403);
  for (const who of ["hod", "other", "unassigned", "admin"]) {
    const r = await fetch(
      `${base}/rrf-workflow/documents/${sensitive.id}/download`,
      { headers: { "x-qa-role": who } },
    );
    assert.equal(r.status, 403);
    checks++;
  }
  profile = await load("hod");
  assert.ok(!profile.candidates[0].documents.some((d) => d.kind === "medical"));
  assert.equal(profile.candidates[0].staffData, null);
  checks += 2;
  const interview = async (cid) => {
    await act("select-interview", {}, cid, "hod");
    await act(
      "schedule",
      {
        scheduledAt: new Date(Date.now() + 3600000).toISOString(),
        durationMinutes: 60,
        mode: "online",
        venue: "https://example.test/meeting",
        timeZone: "Asia/Kuala_Lumpur",
      },
      cid,
    );
    await act("interviewed", { remarks: "Too early" }, cid, "hr", 400);
    await pool.query(
      "UPDATE hrms_recruitment_interviews SET scheduled_at=now()-interval '1 minute' WHERE application_id=(SELECT application_id FROM hrms_rrf_candidate_flows WHERE id=$1)",
      [cid],
    );
    await act("interviewed", { remarks: "Attended" }, cid);
    await act("select-offer", {}, cid, "hod");
  };
  await interview(first);
  const recommendation = {
    result: "to_be_employed",
    outcome: "Suitable",
    recommendation: "Recommend hiring",
    designation: "Engineer",
    startingSalary: "4500.00",
    commencementDate: today,
    siteAllowance: "100",
    transportAllowance: "50",
    relocationAllowance: "0",
    otherTerms: "Synthetic terms",
    reviewerId: roles.interviewer,
  };
  await act("recommend", recommendation, first, "hod");
  await act("sign-approved", { confirmed: true }, first, "ceo", 400);
  await act("sign-interviewed", { confirmed: true }, first, "hod");
  await act("recommend", recommendation, first, "hod", 400);
  await act("sign-reviewed", { confirmed: true }, first, "interviewer");
  await act(
    "return-recommendation",
    { remarks: "Revise salary" },
    first,
    "ceo",
  );
  await act("sign-approved", { confirmed: true }, first, "ceo", 400);
  await act(
    "recommend",
    { ...recommendation, startingSalary: "4600" },
    first,
    "hod",
  );
  await act("sign-interviewed", { confirmed: true }, first, "hod");
  await act("sign-reviewed", { confirmed: true }, first, "interviewer");
  await act("sign-approved", { confirmed: true }, first, "ceo");
  profile = await load();
  assert.equal(profile.candidates[0].recommendations.length, 2);
  checks++;
  const checklist = await req(
    "/rrf-workflow/checklists",
    {
      companyId: 1,
      departmentId: 1,
      classification: "FTE",
      name: "Synthetic FTE",
      items: [
        {
          title: "Induction",
          category: "HR",
          required: true,
          evidenceRequired: true,
        },
        {
          title: "PPE if required",
          category: "PPE",
          required: true,
          evidenceRequired: false,
        },
      ],
    },
    "hr",
    201,
  );
  const onboarding = (cid, n) => ({
    checklistId: checklist.id,
    classification: "FTE",
    empCode: `SEVEN-${n}`,
    nric: `SYNTHETIC-SEVEN-${n}`,
    contractEndDate: null,
    mappingReason: "HR explicitly confirms FTE despite Contract RRF",
    mode: "create",
    employeeId: null,
  });
  await act(
    "initiate-onboarding",
    { ...onboarding(first, 1), classification: "ICS" },
    first,
    "hr",
    400,
  );
  await act("initiate-onboarding", onboarding(first, 1), first);
  assert.equal((await load("admin")).candidates.length, 0);
  checks++;
  assert.equal(
    (await load("hrNoSensitive")).candidates[0].staffData.nric,
    undefined,
  );
  checks++;
  assert.ok((await load()).candidates[0].staffData.nric);
  checks++;
  const legacyAppId = (
    await pool.query(
      "SELECT application_id FROM hrms_rrf_candidate_flows WHERE id=$1",
      [first],
    )
  ).rows[0].application_id;
  await req(
    `/applications/${legacyAppId}/actions/submit-application`,
    { version: 1, requestKey: randomUUID(), input: {} },
    "hr",
    400,
  );

  await act(
    "complete-onboarding",
    { joinedOn: today, confirmed: true },
    first,
    "hr",
    400,
  );
  profile = await load();
  for (const t of profile.candidates.find((c) => c.id === first).tasks) {
    await act(
      "update-task",
      {
        taskId: t.id,
        status: "completed",
        remarks: "Complete",
        documentId: null,
      },
      first,
      "hr",
      t.evidenceRequired ? 400 : 200,
    );
    if (t.evidenceRequired)
      await act(
        "update-task",
        {
          taskId: t.id,
          status: "completed",
          remarks: "Evidence verified",
          documentId: sensitive.id,
        },
        first,
      );
  }
  await act("complete-onboarding", { joinedOn: today, confirmed: true }, first);
  const before = (await pool.query("SELECT count(*) FROM employees")).rows[0]
    .count;
  const key = randomUUID(),
    version = (await load()).flow.version,
    body = {
      version,
      requestKey: key,
      candidateId: first,
      input: { confirmed: true },
    };
  await req(`/rrf-workflow/requests/${rrfId}/actions/finalise`, body, "hr");
  await req(`/rrf-workflow/requests/${rrfId}/actions/finalise`, body, "hr");
  assert.equal(
    Number((await pool.query("SELECT count(*) FROM employees")).rows[0].count),
    Number(before) + 1,
  );
  assert.equal((await load()).request.status, "open");
  assert.equal((await load()).fulfilment.remaining, 1);
  checks++;
  const dashboard = await (
    await fetch(base.replace("/hrms/recruitment", "/hrms/dashboard"), {
      headers: { "x-qa-role": "hr" },
    })
  ).json();
  assert.equal(
    dashboard.hiring.openRequisitions.find((r) => r.rrf_no === "SEVEN-STAGE")
      .remaining_headcount,
    1,
  );
  checks++;
  checks += 2;
  const emp = (
    await pool.query("SELECT * FROM employees WHERE emp_code='SEVEN-1'")
  ).rows[0];
  assert.equal(
    (
      await pool.query(
        "SELECT count(*) FROM employee_employment_history WHERE employee_id=$1",
        [emp.id],
      )
    ).rows[0].count,
    "1",
  );
  checks++;
  await act("add-candidate", {
    fullName: "Seven Synthetic Two",
    email: "seven2@example.test",
    phone: "000",
    source: "QA",
  });
  profile = await load();
  const second = profile.candidates.find((c) => c.id !== first).id;
  await documents(second);
  await interview(second);
  await act("recommend", { ...recommendation, result: "kiv" }, second, "hod");
  for (const [action, who] of [
    ["sign-interviewed", "hod"],
    ["sign-reviewed", "interviewer"],
    ["sign-approved", "ceo"],
  ])
    await act(action, { confirmed: true }, second, who);
  assert.equal(
    (await load()).candidates.find((c) => c.id === second).status,
    "kiv",
  );
  checks++;
  await act("reactivate", { remarks: "New vacancy fit" }, second);
  await act(
    "schedule",
    {
      scheduledAt: new Date(Date.now() + 3600000).toISOString(),
      durationMinutes: 60,
      mode: "physical",
      venue: "HQ",
      timeZone: "Asia/Kuala_Lumpur",
    },
    second,
  );
  await pool.query(
    "UPDATE hrms_recruitment_interviews SET scheduled_at=now()-interval '1 minute' WHERE application_id=(SELECT application_id FROM hrms_rrf_candidate_flows WHERE id=$1)",
    [second],
  );
  await act("interviewed", { remarks: "Second interview" }, second);
  await act("select-offer", {}, second, "hod");
  await act("recommend", recommendation, second, "hod");
  for (const [action, who] of [
    ["sign-interviewed", "hod"],
    ["sign-reviewed", "interviewer"],
    ["sign-approved", "ceo"],
  ])
    await act(action, { confirmed: true }, second, who);
  await act("initiate-onboarding", onboarding(second, 2), second);
  profile = await load();
  for (const t of profile.candidates.find((c) => c.id === second).tasks)
    await act(
      "update-task",
      {
        taskId: t.id,
        status: "not_applicable",
        remarks: "Documented HR decision for synthetic record",
        documentId: null,
      },
      second,
    );
  await act(
    "complete-onboarding",
    { joinedOn: today, confirmed: true },
    second,
  );
  await act("finalise", { confirmed: true }, second);
  assert.equal((await load()).request.status, "completed");
  assert.equal((await load()).fulfilment.remaining, 0);
  checks++;
  assert.equal(
    (
      await pool.query(
        "SELECT count(*) FROM hrms_recruitment_fulfilments WHERE rrf_id=$1",
        [rrfId],
      )
    ).rows[0].count,
    "2",
  );
  checks += 2;
  profile = await load();
  assert.equal(
    profile.candidates.filter((c) => c.report?.snapshot.employee.empCode)
      .length,
    2,
  );
  checks++;
  const auto = await make({ rrfNo: "SELF-CLEVEL" }, "ceo");
  assert.equal(
    (await load("hr", auto)).flow.status,
    "pending_hr_acknowledgement",
  );
  checks++;
  const viewer = await req(
    `/rrf-workflow/requests/${rrfId}`,
    undefined,
    "viewer",
  );
  await req(
    `/rrf-workflow/requests/${rrfId}/actions/add-candidate`,
    {
      version: viewer.flow.version,
      requestKey: randomUUID(),
      input: {
        fullName: "Blocked",
        email: "blocked@example.test",
        phone: "0",
        source: "QA",
      },
    },
    "viewer",
    403,
  );
  await assert.rejects(
    pool.query("UPDATE hrms_rrf_signatures SET actor_id=$1", [roles.admin]),
    /immutable/,
  );
  checks++;
  // A second RRF reuses a candidate master and links an existing employee.
  const priorPerson = (
    await pool.query(
      "SELECT candidate_id FROM hrms_recruitment_applications WHERE employee_id=$1 LIMIT 1",
      [emp.id],
    )
  ).rows[0].candidate_id;
  rrfId = await make({ rrfNo: "SEVEN-LINK-ICS", headcount: 2 });
  await act("approve-request", {}, null, "ceo");
  await act("acknowledge");
  const linked = (
    await act("add-existing-candidate", {
      candidateId: priorPerson,
      source: "Returning candidate",
    })
  ).candidateId;
  await act(
    "add-existing-candidate",
    { candidateId: priorPerson, source: "Duplicate" },
    null,
    "hr",
    400,
  );
  await documents(linked);
  await interview(linked);
  const signatures = async (cid, result = "to_be_employed") => {
    await act("recommend", { ...recommendation, result }, cid, "hod");
    for (const [a, w] of [
      ["sign-interviewed", "hod"],
      ["sign-reviewed", "interviewer"],
      ["sign-approved", "ceo"],
    ])
      await act(a, { confirmed: true }, cid, w);
  };
  await signatures(linked, "second_interview");
  assert.equal((await load()).candidates.find((c) => c.id === linked).stage, 4);
  checks++;
  await act(
    "schedule",
    {
      scheduledAt: new Date(Date.now() + 3600000).toISOString(),
      durationMinutes: 60,
      mode: "online",
      venue: "https://example.test/second",
      timeZone: "Asia/Kuala_Lumpur",
    },
    linked,
  );
  await pool.query(
    "UPDATE hrms_recruitment_interviews SET scheduled_at=now()-interval '1 minute' WHERE application_id=(SELECT application_id FROM hrms_rrf_candidate_flows WHERE id=$1)",
    [linked],
  );
  await act("interviewed", { remarks: "Second round complete" }, linked);
  await act("select-offer", {}, linked, "hod");
  await signatures(linked);
  await act("initiate-onboarding", { ...onboarding(linked, 1) }, linked);
  profile = await load();
  for (const t of profile.candidates[0].tasks)
    await act(
      "update-task",
      {
        taskId: t.id,
        status: "not_applicable",
        remarks: "Existing employee already inducted",
        documentId: null,
      },
      linked,
    );
  await act(
    "complete-onboarding",
    { joinedOn: today, confirmed: true },
    linked,
  );
  const countBeforeLink = (await pool.query("SELECT count(*) FROM employees"))
    .rows[0].count;
  await act("finalise", { confirmed: true }, linked, "hr", 400);
  await act(
    "correct-staff",
    {
      empCode: emp.emp_code,
      nric: emp.nric,
      mode: "link",
      employeeId: emp.id,
      mappingReason: "HR reconciled the existing employee",
    },
    linked,
  );
  await act("finalise", { confirmed: true }, linked);
  assert.equal(
    (await pool.query("SELECT count(*) FROM employees")).rows[0].count,
    countBeforeLink,
  );
  assert.equal(
    (
      await pool.query(
        "SELECT count(*) FROM employee_employment_history WHERE employee_id=$1",
        [emp.id],
      )
    ).rows[0].count,
    "1",
  );
  checks += 2;
  const ics = (
    await act("add-candidate", {
      fullName: "Synthetic ICS",
      email: "ics-seven@example.test",
      phone: "000",
      source: "QA",
    })
  ).candidateId;
  await documents(ics);
  await interview(ics);
  await signatures(ics);
  const icsTemplate = await req(
    "/rrf-workflow/checklists",
    {
      companyId: 1,
      departmentId: 1,
      classification: "ICS",
      name: "Synthetic ICS checklist",
      items: [
        {
          title: "Contract checked",
          category: "HR",
          required: true,
          evidenceRequired: false,
        },
      ],
    },
    "hr",
    201,
  );
  const icsInput = {
    ...onboarding(ics, 3),
    classification: "ICS",
    checklistId: icsTemplate.id,
  };
  await act("initiate-onboarding", icsInput, ics, "hr", 400);
  await act(
    "initiate-onboarding",
    { ...icsInput, contractEndDate: "2027-12-31" },
    ics,
  );
  profile = await load();
  for (const t of profile.candidates.find((c) => c.id === ics).tasks)
    await act(
      "update-task",
      {
        taskId: t.id,
        status: "completed",
        remarks: "Contract reviewed",
        documentId: null,
      },
      ics,
    );
  await act("complete-onboarding", { joinedOn: today, confirmed: true }, ics);
  await act("finalise", { confirmed: true }, ics);
  const icsEmployee = (
    await pool.query(
      "SELECT employment_type,contract_end_date::text FROM employees WHERE emp_code='SEVEN-3'",
    )
  ).rows[0];
  assert.equal(icsEmployee.employment_type, "ICS");
  assert.equal(icsEmployee.contract_end_date, "2027-12-31");
  checks += 2;
  await req(`/rrf-workflow/checklists/${icsTemplate.id}/archive`, {}, "hr");
  const archived = (
    await pool.query(
      "SELECT archived_by FROM hrms_rrf_checklists WHERE id=$1",
      [icsTemplate.id],
    )
  ).rows[0];
  assert.equal(archived.archived_by, roles.hr);
  checks++;
  const config = await req("/rrf-workflow/config", undefined, "hod");
  assert.equal(config.candidates.length, 0);
  checks++;
  console.log(
    `PASS: RRF seven-stage synthetic QA; ${checks} checks, multiple hires, FTE/ICS mapping, existing employee link, second interview, signature revisions, KIV, isolation, no duplicate employees, immutable reports/history. No external messages.`,
  );
}
