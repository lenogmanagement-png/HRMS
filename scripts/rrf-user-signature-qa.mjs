/** Saved User-module signatures, only in the disposable synthetic QA harness. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { syntheticUserSignature } from "./synthetic-user-signatures.mjs";
export async function rrfUserSignatureQa({
  request,
  pool,
  roles,
  base,
  today,
}) {
  let checks = 0;
  const save = async (userId, image, who = "admin", expected = 200) => {
    const response = await fetch(
      base.replace("/hrms/recruitment", `/admin/users/${userId}/signature`),
      {
        method: "PATCH",
        headers: { "x-qa-role": who, "Content-Type": "application/json" },
        body: JSON.stringify({ image }),
      },
    );
    assert.equal(response.status, expected);
    checks++;
  };
  const original = syntheticUserSignature(roles.unassigned),
    replacement = syntheticUserSignature(200);
  const create = async (approverId = roles.unassigned, who = "hod") =>
    (
      await request(
        "/rrf-workflow/requests",
        {
          rrfNo: "USER-SIGNATURE-QA",
          position: "Engineer",
          workLocation: "QA HQ",
          companyId: 1,
          departmentId: 1,
          employmentType: "Permanent",
          headcount: 1,
          requestedDate: today,
          approverId,
        },
        who,
        201,
      )
    ).rrfId;
  const rid = await create(),
    path = `/rrf-workflow/requests/${rid}`;
  const load = () => request(path, undefined, "unassigned");
  const act = async (expected = 200, key = randomUUID()) => {
    const d = await load();
    return request(
      path + "/actions/approve-request",
      { version: d.flow.version, requestKey: key, input: {} },
      "unassigned",
      expected,
    );
  };
  await save(roles.unassigned, original, "hod", 403);
  await save(
    roles.unassigned,
    "data:image/svg+xml;base64,PHN2Zz4=",
    "admin",
    400,
  );
  await save(roles.unassigned, null);
  let d = await load(),
    version = d.flow.version;
  assert.equal(d.permissions.hasSigningSignature, false);
  checks++;
  const failed = await act(400);
  assert.match(failed.error, /saved signature.*User Management/i);
  d = await load();
  assert.equal(d.flow.version, version);
  assert.equal(d.signatures.length, 0);
  checks += 3;
  await save(roles.unassigned, original);
  assert.equal((await load()).permissions.hasSigningSignature, true);
  checks++;
  await act();
  d = await load();
  const snapshot = d.signatures[0];
  assert.equal(snapshot.snapshot.image, original);
  assert.equal(snapshot.snapshot.signatureUserId, roles.unassigned);
  assert.ok(snapshot.snapshot.signatureUpdatedAt);
  assert.equal(snapshot.actorId, roles.unassigned);
  checks += 4;
  await save(roles.unassigned, replacement);
  assert.equal((await load()).signatures[0].snapshot.image, original);
  checks++;
  await save(roles.unassigned, null);
  assert.equal((await load()).signatures[0].snapshot.image, original);
  checks++;
  // Another person's stored signature must not satisfy an administrator's signing requirement.
  const proxyRrf = await create(),
    proxyPath = `/rrf-workflow/requests/${proxyRrf}`;
  await save(roles.unassigned, original);
  await save(roles.admin, null);
  const proxyProfile = await request(proxyPath, undefined, "hr");
  const proxy = await fetch(base + proxyPath + "/actions/approve-request", {
    method: "POST",
    headers: {
      "x-qa-role": "admin",
      "X-Recruitment-Act-As": String(roles.unassigned),
      "X-Recruitment-Reason": encodeURIComponent(
        "Synthetic administrator cover",
      ),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      version: proxyProfile.flow.version,
      requestKey: randomUUID(),
      input: {},
    }),
  });
  assert.equal(proxy.status, 400);
  checks++;
  await save(roles.admin, syntheticUserSignature(roles.admin));
  // A configured C-Level requester still receives automatic approval without inventing an image.
  await save(roles.ceo, null);
  const autoId = await create(roles.ceo, "ceo");
  const auto = await request(
    `/rrf-workflow/requests/${autoId}`,
    undefined,
    "hr",
  );
  assert.equal(auto.flow.status, "pending_hr_acknowledgement");
  assert.equal(auto.signatures[0].snapshot.automatic, true);
  assert.equal(auto.signatures[0].snapshot.image, null);
  checks += 3;
  await save(roles.ceo, syntheticUserSignature(roles.ceo));
  // Restore the synthetic user for subsequent UI journeys; real records are never touched.
  await save(roles.unassigned, original);
  console.log(
    `PASS: ${checks} User-module signature checks: mandatory image, authorised upload, validated format, exact owner/source snapshot, no state advance on failure, immutable history after replacement/removal, administrator's own image and truthful automatic approval.`,
  );
}
