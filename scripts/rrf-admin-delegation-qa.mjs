import { syntheticUserSignature } from "./synthetic-user-signatures.mjs";
/** Explicit administrator delegation, only against the harness's disposable synthetic database. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
export async function rrfAdminDelegationQa({
  request,
  pool,
  roles,
  base,
  pdf,
  today,
}) {
  let count = 0;
  const reason = "Covering the assigned approver during synthetic QA";
  const as = async (
    path,
    {
      who = "admin",
      target = roles.ceo,
      why = reason,
      body,
      expected = 200,
      extra = {},
    } = {},
  ) => {
    const response = await fetch(base + "/rrf-workflow" + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        "x-qa-role": who,
        "X-Recruitment-Act-As": String(target),
        "X-Recruitment-Reason": encodeURIComponent(why),
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...extra,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const value = await response.json();
    assert.equal(response.status, expected, JSON.stringify(value));
    count++;
    return value;
  };
  const newRrf = await request(
    "/rrf-workflow/requests",
    {
      rrfNo: "ADMIN-DELEGATION-QA",
      position: "Synthetic engineer",
      companyId: 1,
      departmentId: 1,
      workLocation: "QA HQ",
      employmentType: "Permanent",
      headcount: 1,
      requestedDate: today,
      approverId: roles.ceo,
    },
    "hod",
    201,
  );
  const rid = newRrf.rrfId,
    path = `/requests/${rid}`;
  const load = () => request("/rrf-workflow" + path, undefined, "hr");
  const action = async (action, input = {}, cid = null, options = {}) =>
    as(`${path}/actions/${action}`, {
      ...options,
      body: {
        version: (await load()).flow.version,
        requestKey: randomUUID(),
        candidateId: cid,
        input,
      },
      expected: options.expected ?? 200,
    });
  for (const who of ["hod", "hr", "viewer", "other", "unassigned"])
    await as(path, { who, expected: 403 });
  await as(path, { why: "short", expected: 400 });
  await as(path, { target: 0, expected: 400 });
  await as(path, { target: 999999, expected: 400 });
  await as(path, { target: roles.viewer, expected: 400 });
  await as(path, { target: roles.other, expected: 403 });
  const noReason = await fetch(base + "/rrf-workflow" + path, {
    headers: {
      "x-qa-role": "admin",
      "X-Recruitment-Act-As": String(roles.ceo),
    },
  });
  assert.equal(noReason.status, 400);
  count++;
  const config = await request("/rrf-workflow/config", undefined, "hrAdmin");
  assert.ok(config.users.some((u) => u.id === roles.ceo));
  count++;
  const noMode = await request("/rrf-workflow" + path, undefined, "hrAdmin");
  assert.equal(noMode.permissions.cLevel, false);
  count++;
  await request(
    "/rrf-workflow" + path + "/actions/approve-request",
    {
      version: (await load()).flow.version,
      requestKey: randomUUID(),
      input: {},
    },
    "hrAdmin",
    403,
  );
  await action("acknowledge", {}, null, { target: roles.hr, expected: 400 }); // No stage skipping, even in mode.
  await action("approve-request", {}, null, { who: "hrAdmin" });
  let d = await load(),
    signature = d.signatures.find((s) => s.slot === "rrf_approved");
  assert.equal(signature.actorId, roles.hrAdmin);
  assert.equal(signature.snapshot.onBehalfOf.id, roles.ceo);
  assert.match(signature.snapshot.name, /hrAdmin/);
  assert.equal(signature.snapshot.adminReason, reason);
  count += 4;
  await action("acknowledge", {}, null, { target: roles.hr });
  d = await load();
  assert.equal(d.flow.hrAcknowledgedBy, roles.admin);
  count++;
  const candidate = (
    await action(
      "add-candidate",
      {
        fullName: "Delegated candidate",
        email: "delegate@example.test",
        phone: "000",
        source: "QA",
      },
      null,
      { target: roles.hr },
    )
  ).candidateId;
  for (const kind of ["cv", "application_form"]) {
    const upload = await fetch(
      `${base}/rrf-workflow/candidates/${candidate}/documents?kind=${kind}`,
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
    assert.equal(upload.status, 201);
    const doc = await upload.json();
    await action(
      "verify-document",
      { documentId: doc.id, remarks: "QA verification" },
      candidate,
      { target: roles.hr },
    );
  }
  await action("select-interview", {}, candidate, { target: roles.hod });
  await action(
    "schedule",
    {
      scheduledAt: new Date(Date.now() + 3600000).toISOString(),
      durationMinutes: 60,
      mode: "online",
      venue: "https://example.test/qa",
      timeZone: "Asia/Kuala_Lumpur",
    },
    candidate,
    { target: roles.hr },
  );
  await action("interviewed", { remarks: "Early" }, candidate, {
    target: roles.hr,
    expected: 400,
  });
  await pool.query(
    "UPDATE hrms_recruitment_interviews SET scheduled_at=now()-interval '1 minute' WHERE application_id=(SELECT application_id FROM hrms_rrf_candidate_flows WHERE id=$1)",
    [candidate],
  );
  await action("interviewed", { remarks: "Attended" }, candidate, {
    target: roles.hr,
  });
  await action("select-offer", {}, candidate, { target: roles.hod });
  const rec = {
    result: "to_be_employed",
    outcome: "Suitable",
    recommendation: "Recommend hire",
    designation: "Engineer",
    startingSalary: "4000",
    commencementDate: today,
    siteAllowance: "100",
    transportAllowance: "50",
    relocationAllowance: "0",
    otherTerms: "QA terms",
    reviewerId: roles.interviewer,
  };
  await action("recommend", rec, candidate, { target: roles.hod });
  await action("sign-approved", { confirmed: true }, candidate, {
    expected: 400,
  });
  await action("sign-interviewed", { confirmed: true }, candidate, {
    target: roles.interviewer,
    expected: 403,
  });
  const adminImage = syntheticUserSignature(roles.admin);
  await action("sign-interviewed", { confirmed: true }, candidate, {
    target: roles.hod,
  });
  const version = (await load()).flow.version,
    key = randomUUID(),
    body = {
      version,
      requestKey: key,
      candidateId: candidate,
      input: { confirmed: true },
    };
  await as(path + "/actions/sign-reviewed", {
    who: "hrAdmin",
    target: roles.interviewer,
    body,
  });
  await as(path + "/actions/sign-reviewed", {
    who: "hrAdmin",
    target: roles.interviewer,
    body,
  });
  await as(path + "/actions/sign-reviewed", {
    who: "admin",
    target: roles.interviewer,
    body,
    expected: 409,
  });
  await as(path + "/actions/sign-reviewed", {
    who: "hrAdmin",
    target: roles.interviewer,
    why: "Changed delegation reason for replay",
    body,
    expected: 409,
  });
  await action(
    "return-recommendation",
    { remarks: "Revise salary" },
    candidate,
  );
  await action("recommend", { ...rec, startingSalary: "4100" }, candidate, {
    target: roles.hod,
  });
  await action("sign-interviewed", { confirmed: true }, candidate, {
    target: roles.hod,
  });
  await action("sign-reviewed", { confirmed: true }, candidate, {
    who: "hrAdmin",
    target: roles.interviewer,
  });
  await action("sign-approved", { confirmed: true }, candidate);
  d = await load();
  const latest = d.candidates[0].recommendations[0],
    signatures = d.signatures.filter((s) => s.recommendationId === latest.id);
  assert.equal(signatures.length, 3);
  assert.ok(
    signatures.every(
      (s) => s.snapshot.onBehalfOf && s.snapshot.adminReason === reason,
    ),
  );
  assert.equal(
    signatures.find((s) => s.slot === "interviewed_by").snapshot.image,
    adminImage,
  );
  assert.equal(
    signatures.find((s) => s.slot === "reviewed_by").actorId,
    roles.hrAdmin,
  );
  assert.equal(d.candidates[0].stage, 6);
  count += 5;
  const events = d.events.filter((e) => e.data.adminEdit);
  assert.ok(events.length > 10);
  assert.ok(
    events.every(
      (e) =>
        e.actorId === e.data.adminEdit.administratorId &&
        e.data.adminEdit.reason === reason,
    ),
  );
  count += 2;
  const reset = await request("/rrf-workflow" + path, undefined, "admin");
  assert.equal(reset.candidates.length, 0);
  assert.equal(reset.permissions.adminEdit, null);
  count += 2;
  await pool.query("UPDATE users SET status='rejected' WHERE id=$1", [
    roles.ceo,
  ]);
  await as(path, { expected: 400 });
  await pool.query("UPDATE users SET status='approved' WHERE id=$1", [
    roles.ceo,
  ]);
  await as("/requests", { target: roles.hod, body: {}, expected: 400 });
  console.log(
    `PASS: ${count} recruitment admin edit checks: both admin roles, ordinary-user denial, reason/target validation, scope/stage gates, real-actor signatures, no principal signature copying, revision, replay and mode-off isolation.`,
  );
}
