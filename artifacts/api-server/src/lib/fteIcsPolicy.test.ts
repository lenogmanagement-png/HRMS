import { documentAllowed, type DocumentRequest } from "./fteIcsDocuments";
import test from "node:test";
import assert from "node:assert/strict";
import {
  permitted,
  decision,
  costingKey,
  type Action,
  type Batch,
  type Grant,
  type Summary,
} from "./fteIcsPolicy";

const general: Grant = {
  userId: 1,
  mode: "edit",
  initiator: false,
  hod: false,
  ceo: false,
  departmentIds: [],
  revision: 1,
};
const initiator = { ...general, initiator: true };
const hod = { ...general, userId: 2, hod: true, departmentIds: [9, 10] };
const ceo = { ...general, userId: 3, ceo: true };
const mark = (userId: number, version = 1) => ({
  userId,
  version,
  at: new Date(100),
});
const draft: Summary = {
  id: "a",
  month: "2026-12",
  version: 1,
  sourceFileId: "source-a",
  pdfId: "pdf-a",
  validated: true,
  prepared: mark(1),
  reviewed: null,
  departmentId: 10,
  initiatorId: 1,
  reviewerId: 2,
  status: "draft",
  signed: null,
};
const submitted: Summary = { ...draft, status: "submitted" };
const reviewed: Summary = { ...draft, status: "reviewed", reviewed: mark(2) };
const batch: Batch = {
  approverId: 3,
  id: "dec",
  month: draft.month,
  status: "pending",
  requiredDepartmentIds: [10, 11],
  summaries: [
    reviewed,
    {
      ...reviewed,
      id: "b",
      pdfId: "pdf-b",
      sourceFileId: "source-b",
      departmentId: 11,
      reviewerId: 4,
      reviewed: mark(4),
    },
  ],
};
const mutations: Action[] = [
  "create",
  "edit",
  "upload",
  "correct",
  "confirm",
  "restart",
  "submit",
  "resubmit",
  "return",
  "forward",
  "sign",
  "approve",
  "reject",
];

test("no implicit payroll authority, including view-only users with every role", () => {
  for (const g of [initiator, hod, ceo]) {
    for (const action of mutations) {
      for (const access of [
        general,
        { ...g, mode: "view" as const },
        { ...g, mode: "none" as const },
      ]) {
        for (const record of [undefined, draft, submitted, reviewed]) {
          assert.equal(
            permitted(access, action, record, undefined, "reason"),
            false,
          );
          assert.equal(
            permitted(access, action, record, batch, "reason"),
            false,
          );
        }
      }
    }
    assert.equal(permitted({ ...g, mode: "none" }, "view", submitted), false);
  }
  assert.equal(permitted(general, "view", draft), false);
  assert.equal(permitted({ ...initiator, userId: 0 }, "create"), false);
});
test("only own drafts and returned submissions can be prepared", () => {
  for (const action of ["edit", "upload", "submit", "confirm"] as const) {
    assert.ok(permitted(initiator, action, draft));
    assert.ok(!permitted(initiator, action, submitted));
    assert.ok(!permitted(initiator, action, { ...draft, initiatorId: 5 }));
  }
  assert.ok(permitted(initiator, "create"));
  assert.ok(
    !permitted(initiator, "resubmit", { ...draft, status: "returned" }),
  );
  assert.ok(!permitted(initiator, "resubmit", draft));
  assert.ok(!permitted(initiator, "submit", { ...draft, reviewerId: 1 }));
  assert.ok(!permitted(initiator, "edit", { ...draft, status: "approved" }));
});
test("HOD needs both the assignment and department, with comments on return", () => {
  for (const action of ["view", "preview", "forward"] as const) {
    assert.ok(permitted(hod, action, submitted));
    for (const record of [
      draft,
      { ...submitted, departmentId: 20 },
      { ...submitted, reviewerId: 7 },
      { ...submitted, initiatorId: 2 },
    ])
      assert.ok(!permitted(hod, action, record));
  }
  assert.ok(permitted({ ...hod, mode: "view" }, "view", submitted));
  assert.ok(!permitted(hod, "return", submitted, undefined, "  "));
  assert.ok(permitted(hod, "return", submitted, undefined, "Please correct"));
  assert.ok(!permitted(hod, "approve", undefined, batch));
});
test("CEO requires complete roster, individual signatures, and an independent decision", () => {
  assert.ok(permitted({ ...ceo, mode: "view" }, "view", undefined, batch));
  assert.ok(permitted(ceo, "sign", reviewed, batch));
  assert.ok(!permitted(ceo, "sign", { ...reviewed, departmentId: 42 }, batch));
  assert.ok(!permitted(ceo, "approve", undefined, batch));
  assert.ok(!permitted(ceo, "reject", undefined, batch, " "));
  assert.ok(permitted(ceo, "reject", undefined, batch, "Incorrect totals"));
  const signed = {
    ...batch,
    summaries: batch.summaries.map((s) => ({ ...s, signed: mark(3) })),
  };
  assert.ok(permitted(ceo, "approve", undefined, signed));
  assert.ok(!permitted({ ...ceo, mode: "view" }, "approve", undefined, signed));
  for (const bad of [
    { ...signed, approverId: 4 },
    { ...signed, requiredDepartmentIds: [10, 11, 12] },
    { ...signed, summaries: [signed.summaries[0], signed.summaries[0]] },
    {
      ...signed,
      summaries: signed.summaries.map((s) => ({ ...s, initiatorId: 3 })),
    },
    { ...signed, summaries: [submitted, signed.summaries[1]] },
  ]) {
    assert.ok(!permitted(ceo, "approve", undefined, bad));
    assert.ok(!permitted(ceo, "view", undefined, bad));
  }
});

test("return only the affected version and require a confirmed correction for the assigned HOD", () => {
  assert.deepEqual(
    decision(hod, "return", submitted, undefined, " Fix total "),
    {
      status: "returned",
      summaryId: "a",
      version: 1,
      to: 1,
      comment: "Fix total",
    },
  );
  const returned: Summary = { ...submitted, status: "returned" };
  assert.equal(decision(initiator, "correct", returned)?.version, 2);
  assert.equal(decision(hod, "correct", returned), null);
  const correction = {
    ...draft,
    version: 2,
    returnedFrom: { version: 1, reviewerId: 2 },
    prepared: mark(1, 2),
  };
  assert.ok(permitted(initiator, "resubmit", correction));
  assert.ok(!permitted(initiator, "submit", correction));
  for (const invalid of [
    { ...correction, reviewerId: 9 },
    { ...correction, prepared: mark(1) },
    { ...correction, validated: false },
    { ...correction, version: 1, prepared: mark(1) },
  ])
    assert.ok(!permitted(initiator, "resubmit", invalid));
  assert.ok(
    !permitted(initiator, "edit", { ...submitted, status: "returned" }),
  );
  assert.ok(!permitted(initiator, "submit", { ...draft, prepared: null }));
});

test("closed batches require a linked restart, only archived approved versions qualify for costing", () => {
  const rejected: Batch = {
    ...batch,
    status: "rejected",
    summaries: batch.summaries.map((s) => ({ ...s, status: "rejected" })),
  };
  assert.deepEqual(decision(ceo, "reject", undefined, batch, "Reason"), {
    status: "rejected",
    closed: true,
    batchId: "dec",
    reason: "Reason",
  });
  assert.equal(decision(ceo, "approve", undefined, rejected), null);
  assert.deepEqual(decision(initiator, "restart", undefined, rejected), {
    status: "draft",
    previousBatchId: "dec",
    month: "2026-12",
  });
  assert.equal(costingKey(rejected, rejected.summaries[0]), null);
  const approved: Batch = {
    ...batch,
    status: "approved",
    summaries: batch.summaries.map((s) => ({
      ...s,
      status: "approved",
      archivedAt: new Date(200),
      signed: mark(3),
    })),
  };
  assert.ok(costingKey(approved, approved.summaries[0]));
  assert.ok(permitted(hod, "download", approved.summaries[0], approved));
  assert.ok(!permitted(hod, "download", approved.summaries[1], approved));
  assert.ok(!permitted(ceo, "reject", undefined, approved, "reason"));
  for (const change of [
    { archivedAt: undefined },
    { month: "2026-11" },
    { signed: mark(3, 2) },
    { pdfId: "pdf-b" },
    { reviewed: null },
  ]) {
    const invalid = {
      ...approved,
      summaries: [
        { ...approved.summaries[0], ...change },
        approved.summaries[1],
      ],
    };
    assert.equal(costingKey(invalid, invalid.summaries[0]), null);
  }
});

test("document authority is independent, version-specific, and unavailable by default", async () => {
  const request: DocumentRequest = {
    actorId: 2,
    grantRevision: 1,
    summaryId: "a",
    version: 1,
    fileId: "pdf-a",
    kind: "summary",
    action: "preview",
  };
  const yes = async () => true;
  assert.equal(
    await documentAllowed(hod, submitted, undefined, request),
    false,
  );
  assert.equal(
    await documentAllowed(hod, submitted, undefined, request, async () => {
      throw Error();
    }),
    false,
  );
  assert.ok(await documentAllowed(hod, submitted, undefined, request, yes));
  assert.ok(
    !(await documentAllowed(
      { ...hod, mode: "none" },
      submitted,
      undefined,
      request,
      yes,
    )),
  );
  assert.ok(
    !(await documentAllowed(
      { ...hod, departmentIds: [11] },
      submitted,
      undefined,
      request,
      yes,
    )),
  );
  for (const change of [
    { actorId: 9 },
    { grantRevision: 0 },
    { fileId: "source-a" },
    { version: 2 },
    { action: "download" as const },
  ]) {
    assert.ok(
      !(await documentAllowed(
        hod,
        submitted,
        undefined,
        { ...request, ...change },
        yes,
      )),
    );
  }
  const ceoRequest = { ...request, actorId: 3, batchId: "dec" };
  assert.ok(await documentAllowed(ceo, reviewed, batch, ceoRequest, yes));
  assert.ok(
    !(await documentAllowed(
      ceo,
      reviewed,
      batch,
      { ...ceoRequest, kind: "source", fileId: "source-a" },
      yes,
    )),
  );
});
