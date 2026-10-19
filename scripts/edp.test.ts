import assert from "node:assert/strict";
import test from "node:test";
import { edpDetails, edpCalendarDate, isCalendarDate, probationDeadline, type EdpEmployee } from "../lib/db/src/edp.ts";

const employee: EdpEmployee = {
  employmentType: "FTE", probationMonths: 3, joinDate: "2026-01-31",
  edpDueDate: null, edpCompletedDate: null, exitDate: null,
};

test("EDP adds exactly 90 calendar days across month ends, leap years, DST and year boundaries", () => {
  for (const [join, expected] of [
    ["2026-01-31", "2026-05-01"], ["2023-11-30", "2024-02-28"],
    ["2024-11-30", "2025-02-28"], ["2024-02-29", "2024-05-29"],
    ["2026-08-31", "2026-11-29"], ["2026-12-31", "2027-03-31"],
    ["2026-07-16", "2026-10-14"],
  ]) assert.equal(probationDeadline(join), expected);
  assert.equal(probationDeadline(null), null);
  assert.equal(probationDeadline("2026-02-30"), null);
  assert.equal(isCalendarDate("2026-02-29"), false);
  assert.equal(isCalendarDate("2024-02-29"), true);
});

test("reminders begin on join + 60, include due day, and stop after due day", () => {
  const pending = edpDetails(employee, "2026-03-31");
  assert.equal(pending.edpReminderStartDate, "2026-04-01");
  assert.equal(pending.edpDaysRemaining, 31);
  assert.equal(pending.edpStatus, "Pending");
  assert.equal(pending.edpReminder, false);
  assert.equal(pending.probationStatus, "On Probation");
  for (const [today, remaining, status] of [
    ["2026-04-01", 30, "Due Soon"], ["2026-04-30", 1, "Due Soon"],
    ["2026-05-01", 0, "Due Soon"], ["2026-05-02", -1, "Overdue"],
    ["2027-05-01", -365, "Overdue"],
  ] as const) {
    const detail = edpDetails(employee, today);
    assert.equal(detail.edpDaysRemaining, remaining);
    assert.equal(detail.edpStatus, status);
    assert.equal(detail.edpReminder, remaining >= 0);
  }
});

test("historical recorded deadlines cannot override the required calculation or invent a missing join date", () => {
  const row = { ...employee, edpDueDate: "2026-06-01" };
  assert.equal(edpDetails(row, "2026-05-02").edpDeadline, "2026-05-01");
  assert.equal(row.edpDueDate, "2026-06-01", "stored field is not mutated");
  for (const joinDate of [null, "2026-02-30"]) {
    const detail = edpDetails({ ...row, joinDate }, "2026-12-01");
    assert.equal(detail.edpDeadline, null);
    assert.equal(detail.edpReminderStartDate, null);
    assert.equal(detail.edpReminder, false);
  }
});

test("only explicitly On Probation employees remind; resolution, non-probation, unknown, interns and exits do not", () => {
  for (const probationMonths of [null, 0]) {
    const result = edpDetails({ ...employee, probationMonths }, "2026-12-01");
    assert.equal(result.edpApplicable, false);
    assert.equal(result.edpStatus, null);
    assert.equal(result.edpDeadline, "2026-05-01");
    assert.equal(result.edpReminder, false);
    assert.equal(result.probationStatus, probationMonths === 0 ? "Not Applicable" : "Not classified");
  }
  for (const probationMonths of [1, 3, 6, 12]) {
    assert.equal(edpDetails({ ...employee, probationMonths }, "2026-04-15").edpReminder, true);
  }
  const resolved = edpDetails({ ...employee, edpCompletedDate: "2026-04-30" }, "2026-12-01");
  assert.equal(resolved.probationStatus, "Confirmed");
  assert.equal(resolved.edpStatus, "Completed");
  assert.equal(resolved.edpReminder, false);
  assert.equal(edpDetails({ ...employee, employmentType: "Intern" }, "2026-12-01").edpReminder, false);
  assert.equal(edpDetails({ ...employee, employmentType: "ICS" }, "2026-12-01").edpReminder, false);
  assert.equal(edpDetails({ ...employee, exitDate: "2026-02-01" }, "2026-12-01").edpReminder, false);
  assert.equal(edpDetails(employee, "invalid").edpReminder, false);
});


test("ICS and interns are always Not Applicable, even with historical probation or completion fields", () => {
  for (const employmentType of ["ICS", "Intern", "Other"]) for (const edpCompletedDate of [null, "2026-04-30"]) {
    const result = edpDetails({ ...employee, employmentType, edpCompletedDate }, "2026-12-01");
    assert.equal(result.probationStatus, "Not Applicable");
    assert.equal(result.edpApplicable, false);
    assert.equal(result.edpDeadline, "2026-05-01");
    assert.equal(result.edpReminderStartDate, "2026-04-01");
    assert.equal(result.edpStatus, null);
    assert.equal(result.edpReminder, false);
  }
});

test("there is no join-date cutoff; historical dates remain visible without reminding or inferring completion", () => {
  for (const joinDate of ["2000-01-01", "2026-10-18", "2026-10-19", "2026-10-20"]) {
    const result = edpDetails({ ...employee, joinDate }, "2027-12-01");
    assert.equal(result.edpStatus, "Overdue");
    assert.equal(result.edpReminder, false);
    const unknown = edpDetails({ ...employee, joinDate, probationMonths: null }, "2027-12-01");
    assert.equal(unknown.probationStatus, "Not classified");
    assert.equal(unknown.edpReminder, false);
    const confirmed = edpDetails({ ...employee, joinDate, probationMonths: null, edpCompletedDate: "2027-01-01" }, "2027-12-01");
    assert.equal(confirmed.probationStatus, "Confirmed");
    assert.equal(confirmed.edpReminder, false);
  }
});


test("Malaysia midnight controls the inclusive reminder boundaries, independently of UTC", () => {
  assert.equal(edpCalendarDate(new Date("2026-03-31T15:59:59Z")), "2026-03-31");
  assert.equal(edpCalendarDate(new Date("2026-03-31T16:00:00Z")), "2026-04-01");
  assert.equal(edpDetails(employee, edpCalendarDate(new Date("2026-03-31T15:59:59Z"))).edpReminder, false);
  assert.equal(edpDetails(employee, edpCalendarDate(new Date("2026-03-31T16:00:00Z"))).edpReminder, true);
  assert.equal(edpDetails(employee, edpCalendarDate(new Date("2026-05-01T15:59:59Z"))).edpReminder, true);
  assert.equal(edpDetails(employee, edpCalendarDate(new Date("2026-05-01T16:00:00Z"))).edpReminder, false);
});

test("audit dates do not mutate or infer assessment classification for any employee type", () => {
  for (const employmentType of ["FTE", "ICS", "Intern"]) for (const probationMonths of [null, 0, 3]) {
    const row = { ...employee, employmentType, probationMonths };
    const before = { ...row };
    const detail = edpDetails(row, "2026-04-01");
    assert.equal(detail.edpDeadline, "2026-05-01");
    assert.equal(detail.edpReminderStartDate, "2026-04-01");
    assert.equal(detail.edpReminder, employmentType === "FTE" && probationMonths === 3);
    assert.equal(detail.probationStatus, employmentType !== "FTE" || probationMonths === 0 ? "Not Applicable" : probationMonths === null ? "Not classified" : "On Probation");
    assert.deepEqual(row, before);
  }
});
