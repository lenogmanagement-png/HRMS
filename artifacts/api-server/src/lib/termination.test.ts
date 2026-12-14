import { test } from "node:test";
import assert from "node:assert/strict";
import {
  contractEndedNoDecision,
  daysBetween,
  deleteManpowerInputSchema,
  documentSubmissionDataSchema,
  editTerminationInputSchema,
  isAttritionReason,
  lastWorkingDayProblem,
  manpowerStatus,
  rehireInputSchema,
  submissionApplicable,
  terminateInputSchema,
  todayMyt,
  undoTerminationInputSchema,
} from "@workspace/db/external-manpower";
import { toOdosRecord } from "./odosSync";

test("status comes from the last working day against today", () => {
  assert.equal(manpowerStatus({ lastWorkingDay: null }, "2026-12-14"), "Active");
  // The last day itself is still a working day: Leaving, not Terminated.
  assert.equal(manpowerStatus({ lastWorkingDay: "2026-12-14" }, "2026-12-14"), "Leaving");
  assert.equal(manpowerStatus({ lastWorkingDay: "2026-12-31" }, "2026-12-14"), "Leaving");
  assert.equal(manpowerStatus({ lastWorkingDay: "2026-12-13" }, "2026-12-14"), "Terminated");
});

test("today is Malaysian, not UTC", () => {
  // 17:00 UTC on 13 Dec is 01:00 on 14 Dec in Kuala Lumpur.
  assert.equal(todayMyt(new Date("2026-12-13T17:00:00Z")), "2026-12-14");
  assert.equal(daysBetween("2026-12-01", "2026-12-14"), 13);
  assert.equal(daysBetween("2026-12-14", "2026-12-01"), -13);
});

test("a passed contract end date is listed, never terminated by itself", () => {
  assert.equal(
    contractEndedNoDecision({ lastWorkingDay: null, contractEndDate: "2026-11-30" }, "2026-12-14"),
    true,
  );
  assert.equal(
    contractEndedNoDecision({ lastWorkingDay: null, contractEndDate: "2026-12-14" }, "2026-12-14"),
    false,
  );
  // Once a decision is recorded it is no longer waiting for one.
  assert.equal(
    contractEndedNoDecision({ lastWorkingDay: "2026-11-30", contractEndDate: "2026-11-30" }, "2026-12-14"),
    false,
  );
  assert.equal(contractEndedNoDecision({ lastWorkingDay: null, contractEndDate: null }, "2026-12-14"), false);
});

test("attrition follows the internal employee rule", () => {
  for (const r of ["resignation", "terminated_by_company", "absconded", "other"])
    assert.equal(isAttritionReason(r), true, r);
  for (const r of ["end_of_contract", "client_demobilisation", "death"])
    assert.equal(isAttritionReason(r), false, r);
});

test("the last working day cannot precede the engagement or run a year ahead", () => {
  const p = { name: "Ali", contractStartDate: "2026-03-01", rehiredOn: null };
  assert.equal(lastWorkingDayProblem(p, "2026-03-01", "2026-12-14"), null);
  assert.match(lastWorkingDayProblem(p, "2026-02-28", "2026-12-14")!, /contract start date/);
  // Backdated is allowed (late paperwork); the screen warns past 31 days.
  assert.equal(lastWorkingDayProblem(p, "2026-04-30", "2026-12-14"), null);
  assert.equal(lastWorkingDayProblem(p, "2027-12-14", "2026-12-14"), null);
  assert.match(lastWorkingDayProblem(p, "2027-12-16", "2026-12-14")!, /year ahead/);
  // After a rehire the new engagement is the floor.
  assert.match(
    lastWorkingDayProblem({ ...p, rehiredOn: "2026-10-01" }, "2026-09-30", "2026-12-14")!,
    /rehire date/,
  );
});

test("terminate takes one or many people, all with a valid reason", () => {
  const ok = {
    people: [
      { id: 1, version: 3 },
      { id: 2, version: 1 },
    ],
    lastWorkingDay: "2026-12-15",
    reason: "client_demobilisation",
    note: "",
  };
  assert.equal(terminateInputSchema.safeParse(ok).success, true);
  assert.equal(terminateInputSchema.safeParse({ ...ok, people: [] }).success, false);
  assert.equal(terminateInputSchema.safeParse({ ...ok, reason: "fired" }).success, false);
  assert.equal(terminateInputSchema.safeParse({ ...ok, lastWorkingDay: "2026-02-30" }).success, false);
  // "Other" needs a note.
  assert.equal(terminateInputSchema.safeParse({ ...ok, reason: "other" }).success, false);
  assert.equal(
    terminateInputSchema.safeParse({ ...ok, reason: "other", note: "Visa expired" }).success,
    true,
  );
  assert.equal(
    terminateInputSchema.safeParse({
      ...ok,
      people: Array.from({ length: 501 }, (_, i) => ({ id: i + 1, version: 1 })),
    }).success,
    false,
  );
  assert.equal(
    editTerminationInputSchema.safeParse({ version: 2, lastWorkingDay: "2026-12-31", reason: "resignation", note: "" })
      .success,
    true,
  );
});

test("undo and delete need a reason; rehire needs a sane period", () => {
  assert.equal(undoTerminationInputSchema.safeParse({ version: 1, reason: " " }).success, false);
  assert.equal(undoTerminationInputSchema.safeParse({ version: 1, reason: "Wrong person" }).success, true);
  assert.equal(deleteManpowerInputSchema.safeParse({ version: 1, reason: "" }).success, false);
  assert.equal(deleteManpowerInputSchema.safeParse({ version: 1, reason: "Duplicate" }).success, true);
  assert.equal(
    rehireInputSchema.safeParse({ version: 1, startDate: "2027-01-05", contractEndDate: "2027-01-04", note: "" })
      .success,
    false,
  );
  assert.equal(
    rehireInputSchema.safeParse({ version: 1, startDate: "2027-01-05", contractEndDate: null, note: "" }).success,
    true,
  );
});

test("document months stop after the month of the last working day", () => {
  const p = { contractStartDate: "2026-01-10", contractEndDate: "2026-12-31", lastWorkingDay: "2026-06-15" };
  assert.equal(submissionApplicable(p, "2026-05"), true);
  // The leaving month itself still owes documents.
  assert.equal(submissionApplicable(p, "2026-06"), true);
  assert.equal(submissionApplicable(p, "2026-07"), false);
  assert.equal(submissionApplicable({ ...p, lastWorkingDay: null }, "2026-07"), true);
  // An older server's tracker answer (no lastWorkingDay) still parses.
  const parsed = documentSubmissionDataSchema.safeParse({
    contracts: [],
    manpower: [{ id: 1, name: "A", contractIds: [], contractStartDate: null, contractEndDate: null }],
    submissions: [],
  });
  assert.equal(parsed.success, true);
});

test("ODOS receives the termination and the rehire date on every upsert", () => {
  const base = {
    id: 7,
    name: "Siti",
    projectLocationId: null,
    contractPic: "",
    contractTerm: "CTR" as const,
    icNumber: "900101-10-1234",
    age: null,
    phone: "",
    position: "Technician",
    level: "Non Executive" as const,
    basicSalary: "3000.00",
    basicEpf: "0.00",
    basicSocso: "0.00",
    basicEis: "0.00",
    otherAllowances: "0.00",
    contractStartDate: "2026-01-01",
    contractEndDate: null,
    remark: "",
    odosManpowerIds: [],
    version: 1,
    createdBy: null,
    updatedBy: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-12-14T00:00:00Z"),
    lastWorkingDay: null,
    terminationReason: null,
    terminationNote: "",
    terminatedBy: null,
    terminatedAt: null,
    rehiredOn: null,
  };
  const active = toOdosRecord(base, null);
  assert.equal(active.termination, null);
  assert.equal(active.rehiredOn, null);
  const terminated = toOdosRecord(
    { ...base, lastWorkingDay: "2026-12-15", terminationReason: "resignation" },
    null,
  );
  assert.deepEqual(terminated.termination, { lastWorkingDay: "2026-12-15", reason: "resignation" });
  // The note stays in HRMS: ODOS has no use for it.
  assert.equal(JSON.stringify(terminated).includes("terminationNote"), false);
  assert.equal(toOdosRecord({ ...base, rehiredOn: "2027-02-01" }, null).rehiredOn, "2027-02-01");
});
