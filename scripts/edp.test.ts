import assert from "node:assert/strict";
import test from "node:test";
import { edpDetails, isCalendarDate, probationDeadline, type EdpEmployee } from "../lib/db/src/edp.ts";

const employee: EdpEmployee = {
  employmentType: "FTE", probationMonths: 3, joinDate: "2026-01-31",
  edpDueDate: null, edpCompletedDate: null, exitDate: null,
};

test("probation adds three calendar months with month-end and leap-year clamping", () => {
  for (const [join, expected] of [
    ["2026-01-31", "2026-04-30"], ["2023-11-30", "2024-02-29"],
    ["2024-11-30", "2025-02-28"], ["2024-02-29", "2024-05-29"],
    ["2026-08-31", "2026-11-30"], ["2026-12-31", "2027-03-31"],
    ["2026-07-16", "2026-10-16"],
  ]) assert.equal(probationDeadline(join), expected);
  assert.equal(probationDeadline(null), null);
  assert.equal(probationDeadline("2026-02-30"), null);
  assert.equal(isCalendarDate("2026-02-29"), false);
  assert.equal(isCalendarDate("2024-02-29"), true);
});

test("EDP uses a recorded deadline and transitions on the current calendar date", () => {
  const row = { ...employee, edpDueDate: "2026-06-01" };
  assert.equal(edpDetails(row, "2026-05-01").edpStatus, "Pending");
  assert.equal(edpDetails(row, "2026-05-01").edpReminder, false);
  assert.equal(edpDetails(row, "2026-05-02").edpStatus, "Due Soon");
  assert.equal(edpDetails(row, "2026-05-02").edpDaysRemaining, 30);
  assert.equal(edpDetails(row, "2026-06-01").edpStatus, "Due Soon");
  assert.equal(edpDetails(row, "2026-06-02").edpStatus, "Overdue");
  assert.equal(edpDetails(row, "2026-06-02").edpReminder, true);
  assert.equal(edpDetails(row, "2026-06-02").edpDeadline, "2026-06-01");
  assert.equal(edpDetails({ ...row, edpCompletedDate: "2026-05-31" }, "2026-06-02").edpStatus, "Completed");
  assert.equal(edpDetails({ ...row, edpCompletedDate: "2026-05-31" }, "2026-06-02").edpReminder, false);
});

test("only explicitly classified non-interns are applicable; exits do not remind", () => {
  for (const probationMonths of [null, 0, 1, 6, 12]) {
    const result = edpDetails({ ...employee, probationMonths }, "2026-12-01");
    assert.equal(result.edpApplicable, false);
    assert.equal(result.edpStatus, null);
    assert.equal(result.edpDeadline, null);
    assert.equal(result.edpReminder, false);
  }
  assert.equal(edpDetails({ ...employee, employmentType: "Intern" }, "2026-12-01").edpReminder, false);
  assert.equal(edpDetails({ ...employee, employmentType: "ICS" }, "2026-12-01").edpReminder, true);
  assert.equal(edpDetails({ ...employee, exitDate: "2026-02-01" }, "2026-12-01").edpReminder, false);
  const missingJoin = edpDetails({ ...employee, joinDate: null }, "2026-12-01");
  assert.equal(missingJoin.edpStatus, "Pending");
  assert.equal(missingJoin.edpReminder, false);
  assert.equal(edpDetails({ ...employee, joinDate: null, edpDueDate: "2026-11-30" }, "2026-12-01").edpReminder, true);
});
