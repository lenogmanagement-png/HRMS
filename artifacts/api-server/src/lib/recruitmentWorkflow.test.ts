import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ACTION_SCHEMAS,
  validateTransition,
  validateRecruitmentDocument,
  date,
  interviewDay,
} from "./recruitmentWorkflow";
test("stage actions reject bypassed approvals and closed applications", () => {
  assert.throws(
    () => validateTransition(7, "pending_ceo_approval", null, "issue-offer"),
    /current stage/,
  );
  assert.throws(
    () => validateTransition(6, "closed", "unsuccessful", "reactivate"),
    /closed/,
  );
  assert.doesNotThrow(() => validateTransition(6, "kiv", "kiv", "reactivate"));
  assert.throws(
    () => validateTransition(6, "kiv", "kiv", "decide-interview"),
    /closed/,
  );
  assert.equal(
    ACTION_SCHEMAS["approve-recommendation"].safeParse({
      decision: "approved",
      remarks: "Reviewed",
      approverId: 99,
      approvedAt: "2026-01-01",
    }).success,
    false,
  );
  assert.equal(
    ACTION_SCHEMAS["convert-employee"].safeParse({
      mode: "create",
      confirmed: false,
      empCode: "QA-1",
      classification: "FTE",
      nric: "SYNTHETIC",
      mappingReason: "Explicit mapping",
    }).success,
    false,
  );
});
test("document content and names are validated, and offers require PDF", () => {
  const pdf = Buffer.from("%PDF-1.4\nSynthetic\n%%EOF");
  assert.doesNotThrow(() =>
    validateRecruitmentDocument(pdf, "cv.pdf", "application/pdf", "cv"),
  );
  for (const [bytes, name, mime, kind] of [
    [
      Buffer.from("<script>alert(1)</script>"),
      "cv.pdf",
      "application/pdf",
      "cv",
    ],
    [pdf, "../cv.pdf", "application/pdf", "cv"],
    [
      pdf,
      "cv.docx",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "cv",
    ],
    [Buffer.alloc(5 * 1024 * 1024 + 1), "cv.pdf", "application/pdf", "cv"],
    [Buffer.from("%PDF-1.4"), "offer.pdf", "application/pdf", "offer_pdf"],
  ] as const)
    assert.throws(() => validateRecruitmentDocument(bytes, name, mime, kind));
});
test("workflow dates reject impossible calendar dates", () => {
  assert.equal(date.safeParse("2026-02-30").success, false);
  assert.equal(date.safeParse("2024-02-29").success, true);
});

test("interview-day reminders use the interview timezone across UTC midnight", () => {
  const scheduled = new Date("2026-11-03T17:00:00Z"),
    today = new Date("2026-11-04T02:00:00Z");
  assert.equal(interviewDay(scheduled, "Asia/Kuala_Lumpur"), "2026-11-04");
  assert.equal(
    interviewDay(scheduled, "Asia/Kuala_Lumpur"),
    interviewDay(today, "Asia/Kuala_Lumpur"),
  );
  assert.notEqual(interviewDay(scheduled, "UTC"), interviewDay(today, "UTC"));
  assert.equal(interviewDay(scheduled, "+08:00"), "2026-11-04");
});
