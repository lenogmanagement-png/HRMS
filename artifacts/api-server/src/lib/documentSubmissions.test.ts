import { test } from "node:test";
import assert from "node:assert/strict";
import {
  SUBMISSION_STATUSES,
  submissionContractKeys,
  documentSubmissionDataSchema,
  odosContractExportSchema,
  submissionComplete,
  submissionStatusSchema,
  defaultSubmissionMonths,
  submissionMonths,
  submissionApplicable,
  submissionMonthSchema,
} from "@workspace/db/external-manpower";

test("default months cross the year boundary and handle month-end dates", () => {
  assert.deepEqual(defaultSubmissionMonths(new Date(2026, 0, 31)), {
    from: "2025-12",
    to: "2026-01",
  });
  assert.deepEqual(defaultSubmissionMonths(new Date(2026, 2, 31)), {
    from: "2026-02",
    to: "2026-03",
  });
});
test("ranges are inclusive, ordered and bounded", () => {
  assert.deepEqual(submissionMonths("2025-12", "2026-02"), [
    "2025-12",
    "2026-01",
    "2026-02",
  ]);
  assert.deepEqual(submissionMonths("2026-02", "2026-02"), ["2026-02"]);
  for (const [from, to] of [
    ["2026-03", "2026-01"],
    ["2026-00", "2026-01"],
    ["2026-01", "2026-13"],
    ["", "2026-01"],
    ["2026-01", "2031-01"],
  ])
    assert.deepEqual(submissionMonths(from, to), []);
  assert.equal(submissionMonths("2026-01", "2030-12").length, 60);
  assert.equal(submissionMonthSchema.safeParse("0000-01").success, false);
});
test("documentation is due only for months overlapping contract dates", () => {
  const p = { contractStartDate: "2026-02-28", contractEndDate: "2026-04-01" };
  assert.equal(submissionApplicable(p, "2026-01"), false);
  for (const m of ["2026-02", "2026-03", "2026-04"])
    assert.equal(submissionApplicable(p, m), true);
  assert.equal(submissionApplicable(p, "2026-05"), false);
  assert.equal(
    submissionApplicable(
      { contractStartDate: null, contractEndDate: null },
      "2025-01",
    ),
    true,
  );
  assert.equal(
    submissionApplicable(
      { contractStartDate: null, contractEndDate: "2026-01-01" },
      "2026-02",
    ),
    false,
  );
});

test("only Approved completes a submission; all other statuses stay outstanding", () => {
  assert.equal(submissionComplete(), false);
  for (const status of SUBMISSION_STATUSES) {
    assert.equal(submissionStatusSchema.safeParse(status).success, true);
    assert.equal(submissionComplete({ status }), status === "Approved");
  }
  for (const invalid of ["", "Complete", "approved", true, null])
    assert.equal(submissionStatusSchema.safeParse(invalid).success, false);
});

test("contract grouping supports multiple contracts and never uses location", () => {
  assert.deepEqual(
    submissionContractKeys({ contractIds: [6704, 12215, 6704] }),
    ["6704", "12215"],
  );
  assert.deepEqual(submissionContractKeys({ contractIds: [] }), ["unassigned"]);
});
test("ODOS contract CSV rows preserve names, empty contracts and exact placement IDs", () => {
  const rows = [
    {
      "Contract ID": "6704",
      "Contract Name": " [HOS] Operation Support ",
      "Assigned Manpower IDs": "[239,240,239]",
    },
    {
      "Contract ID": "12215",
      "Contract Name": "Maintenance",
      "Assigned Manpower IDs": "[]",
    },
  ];
  const result = odosContractExportSchema.parse(rows);
  assert.deepEqual(result, [
    { id: 6704, name: "[HOS] Operation Support", odosManpowerIds: [239, 240] },
    { id: 12215, name: "Maintenance", odosManpowerIds: [] },
  ]);
  for (const bad of ["not json", "[0]", "[1.5]", '["239"]', "{}"])
    assert.equal(
      odosContractExportSchema.safeParse([
        { ...rows[0], "Assigned Manpower IDs": bad },
      ]).success,
      false,
    );
  assert.equal(
    odosContractExportSchema.safeParse([rows[0], rows[0]]).success,
    false,
  );
  assert.equal(
    odosContractExportSchema.safeParse([{ ...rows[0], "Contract Name": " " }])
      .success,
    false,
  );
  assert.equal(
    odosContractExportSchema.safeParse([
      { ...rows[0], "Contract ID": "invalid" },
    ]).success,
    false,
  );
});

test("older location responses are rejected rather than cached as contract data", () => {
  const person = {
    id: 1,
    name: "Test Manpower",
    contractStartDate: null,
    contractEndDate: null,
  };
  const legacy = {
    manpower: [{ ...person, projectLocationId: 8 }],
    locations: [{ id: 8, name: "Test location" }],
    submissions: [],
  };
  assert.equal(documentSubmissionDataSchema.safeParse(legacy).success, false);
  assert.equal(
    documentSubmissionDataSchema.safeParse({ ...legacy, contracts: [] })
      .success,
    false,
  );
  assert.equal(
    documentSubmissionDataSchema.safeParse({
      contracts: [{ id: 6704, name: "ODOS Contract" }],
      manpower: [{ ...person, contractIds: [6704] }],
      submissions: [],
    }).success,
    true,
  );
  assert.deepEqual(submissionContractKeys({}), ["unassigned"]);
  assert.deepEqual(submissionContractKeys({ contractIds: null }), [
    "unassigned",
  ]);
});
