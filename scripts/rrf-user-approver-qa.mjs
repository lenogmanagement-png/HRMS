/** User-master appointments are per RRF; synthetic disposable harness only. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
export async function rrfUserApproverQa({
  request,
  pool,
  roles,
  base,
  pdf,
  today,
}) {
  let checks = 0;
  const req = async (...args) => {
    checks++;
    return request(...args);
  };
  const payload = {
    rrfNo: "USER-MODULE-APPROVER",
    position: "Engineer",
    companyId: 1,
    departmentId: 1,
    workLocation: "QA HQ",
    employmentType: "Permanent",
    headcount: 1,
    requestedDate: today,
    approverId: roles.unassigned,
  };
  const config = await req("/rrf-workflow/config", undefined, "hod");
  assert.ok(config.users.some((u) => u.id === roles.unassigned));
  assert.ok(!config.users.some((u) => u.id === roles.viewer));
  checks += 2;
  for (const who of [roles.viewer, 999999])
    await req(
      "/rrf-workflow/requests",
      { ...payload, approverId: who },
      "hod",
      400,
    );
  await req(
    "/rrf-workflow/requests",
    { ...payload, approverId: roles.hod },
    "hod",
    400,
  );
  await pool.query("UPDATE users SET status='pending' WHERE id=$1", [
    roles.unassigned,
  ]);
  await req("/rrf-workflow/requests", payload, "hod", 400);
  await pool.query(
    "UPDATE users SET status='approved',module_access=ARRAY['hse'] WHERE id=$1",
    [roles.unassigned],
  );
  await req("/rrf-workflow/requests", payload, "hod", 400);
  await pool.query("UPDATE users SET module_access=ARRAY['hrms'] WHERE id=$1", [
    roles.unassigned,
  ]);
  const rid = (await req("/rrf-workflow/requests", payload, "hod", 201)).rrfId;
  const load = () => req(`/rrf-workflow/requests/${rid}`, undefined, "hr");
  const act = async (
    action,
    input = {},
    cid = null,
    who = "hr",
    expected = 200,
  ) =>
    req(
      `/rrf-workflow/requests/${rid}/actions/${action}`,
      {
        version: (await load()).flow.version,
        requestKey: randomUUID(),
        candidateId: cid,
        input,
      },
      who,
      expected,
    );
  const grants = (
    await pool.query(
      "SELECT count(*) FROM hrms_recruitment_role_assignments WHERE user_id=$1",
      [roles.unassigned],
    )
  ).rows[0].count;
  assert.equal(grants, "0");
  checks++;
  const list = await req("/requests", undefined, "unassigned");
  assert.deepEqual(
    list.map((r) => r.id),
    [rid],
  );
  checks++;
  const emptyCompleted = await req("/unlinked", undefined, "unassigned");
  assert.equal(emptyCompleted.completedWithoutEmployee.length, 0);
  checks++;
  const summary = await req("/summary", undefined, "unassigned");
  assert.equal(
    summary.byStatus.reduce((n, s) => n + s.count, 0),
    1,
  );
  checks++;
  const ownConfig = await req("/rrf-workflow/config", undefined, "unassigned");
  assert.deepEqual(
    ownConfig.companies.map((c) => c.id),
    [1],
  );
  assert.ok(ownConfig.users.some((u) => u.id === roles.unassigned));
  checks += 2;
  const other = (
    await pool.query(
      "SELECT rrf_id FROM hrms_rrf_flows WHERE rrf_id<>$1 LIMIT 1",
      [rid],
    )
  ).rows[0].rrf_id;
  await req(`/rrf-workflow/requests/${other}`, undefined, "unassigned", 403);
  await act("approve-request", {}, null, "hod", 403);
  await act("approve-request", {}, null, "unassigned");
  let profile = await load();
  assert.equal(
    profile.signatures.find((s) => s.slot === "rrf_approved").actorId,
    roles.unassigned,
  );
  checks++;
  await act("acknowledge");
  const cid = (
    await act("add-candidate", {
      fullName: "User-picked approver candidate",
      email: "user-approver@example.test",
      phone: "000",
      source: "QA",
    })
  ).candidateId;
  for (const kind of ["cv", "application_form", "medical"]) {
    const response = await fetch(
      `${base}/rrf-workflow/candidates/${cid}/documents?kind=${kind}`,
      {
        method: "POST",
        headers: {
          "x-qa-role": "hr",
          "Content-Type": "application/pdf",
          "X-File-Name": kind + ".pdf",
        },
        body: pdf,
      },
    );
    assert.equal(response.status, 201);
    checks++;
    const doc = await response.json();
    if (kind !== "medical")
      await act(
        "verify-document",
        { documentId: doc.id, remarks: "Verified synthetic file" },
        cid,
      );
    else {
      const forbidden = await fetch(
        `${base}/rrf-workflow/documents/${doc.id}/download`,
        { headers: { "x-qa-role": "unassigned" } },
      );
      assert.equal(forbidden.status, 403);
      checks++;
    }
  }
  await act("select-interview", {}, cid, "hod");
  await act(
    "schedule",
    {
      scheduledAt: new Date(Date.now() + 3600000).toISOString(),
      durationMinutes: 60,
      mode: "online",
      venue: "https://example.test/qa",
      timeZone: "Asia/Kuala_Lumpur",
    },
    cid,
  );
  await pool.query(
    "UPDATE hrms_recruitment_interviews SET scheduled_at=now()-interval '1 minute' WHERE application_id=(SELECT application_id FROM hrms_rrf_candidate_flows WHERE id=$1)",
    [cid],
  );
  await act("interviewed", { remarks: "Attended" }, cid);
  await act("select-offer", {}, cid, "hod");
  await act(
    "recommend",
    {
      result: "to_be_employed",
      outcome: "Suitable",
      recommendation: "Hire",
      designation: "Engineer",
      startingSalary: "4000",
      commencementDate: today,
      siteAllowance: "100",
      transportAllowance: "50",
      relocationAllowance: "0",
      otherTerms: "QA",
      reviewerId: roles.interviewer,
    },
    cid,
    "hod",
  );
  await act("sign-interviewed", { confirmed: true }, cid, "hod");
  await act("sign-reviewed", { confirmed: true }, cid, "interviewer");
  await act("sign-approved", { confirmed: true }, cid, "ceo", 403);
  await act("sign-approved", { confirmed: true }, cid, "unassigned");
  profile = await req(`/rrf-workflow/requests/${rid}`, undefined, "unassigned");
  assert.equal(profile.candidates[0].stage, 6);
  assert.equal(
    profile.signatures.find((s) => s.slot === "approved_by").actorId,
    roles.unassigned,
  );
  assert.ok(!profile.candidates[0].documents.some((d) => d.kind === "medical"));
  checks += 3;
  assert.equal(
    (
      await pool.query(
        "SELECT count(*) FROM hrms_recruitment_role_assignments WHERE user_id=$1",
        [roles.unassigned],
      )
    ).rows[0].count,
    "0",
  );
  checks++;
  console.log(
    `PASS: ${checks} User-module C-Level appointment checks: eligible selection without prior role, both approval stages, account/view-only validation, no self-elevation, RRF-only access, KPI filters, no global grants and medical restrictions.`,
  );
}
