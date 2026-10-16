import assert from "node:assert/strict";
import test from "node:test";
import {
  summarizeTraining,
  validateTrainingDocument,
  type DirectoryRecord,
} from "../artifacts/api-server/src/lib/trainingDirectory.ts";
const row: DirectoryRecord = {
  id: 1,
  sessionId: null,
  sessionStatus: null,
  status: "completed",
  completedDate: "2026-01-01",
  hours: "1.25",
  certificateRequired: false,
  certificateReceived: false,
  trainingName: "Course",
};
test("hours include only completed attendance in the reporting year; preserve decimals and deduplicate sessions", () => {
  const result = summarizeTraining(
    [
      row,
      { ...row, id: 2, sessionId: 4, sessionStatus: "completed", hours: "2.5" },
      { ...row, id: 3, sessionId: 4, sessionStatus: "completed", hours: "2.5" },
      { ...row, id: 4, completedDate: "2025-12-31", hours: "90" },
      { ...row, id: 5, status: "planned", hours: "90" },
      { ...row, id: 6, sessionId: 5, sessionStatus: "cancelled", hours: "90" },
      { ...row, id: 7, sessionId: 6, sessionStatus: "planned", hours: "90" },
      { ...row, id: 8, completedDate: "2026-12-31", hours: "90" },
      { ...row, id: 9, completedDate: null, hours: "90" },
    ],
    2026,
    5,
    "2026-10-16",
  );
  assert.equal(result.completedHours, 3.75);
  assert.equal(result.remainingHours, 1.25);
  assert.equal(result.progress, 75);
  assert.equal(result.kpiStatus, "Incomplete");
  assert.equal(result.latestTrainingDate, "2026-01-01");
  assert.deepEqual(result.trainingAttended, ["Course"]);
});
test("missing KPI remains unset and explicit zero is complete", () => {
  assert.equal(summarizeTraining([row], 2026, null).progress, null);
  assert.equal(summarizeTraining([row], 2026, null).remainingHours, null);
  assert.equal(summarizeTraining([row], 2026, null).kpiStatus, "Not set");
  assert.equal(summarizeTraining([], 2026, 0).kpiStatus, "Complete");
  assert.equal(summarizeTraining([row], 2026, 1).remainingHours, 0);
});
test("certificate summary requires every applicable certificate, ignoring non-required training", () => {
  assert.equal(
    summarizeTraining([row], 2026, null).certificateStatus,
    "Not Applicable",
  );
  const cert = { ...row, certificateRequired: true, certificateReceived: true };
  assert.equal(
    summarizeTraining([row, cert], 2026, null).certificateStatus,
    "Yes",
  );
  assert.equal(
    summarizeTraining(
      [cert, { ...cert, id: 2, certificateReceived: false }],
      2026,
      null,
    ).certificateStatus,
    "No",
  );
  assert.equal(
    summarizeTraining([{ ...cert, completedDate: "2025-01-01" }], 2026, null)
      .certificateStatus,
    "Not Applicable",
  );
});
test("documents validate size, filename, MIME type, extension and magic bytes", () => {
  assert.equal(
    validateTrainingDocument(
      Buffer.from("%PDF-1.7\n"),
      "certificate.pdf",
      "application/pdf",
    ).ok,
    true,
  );
  assert.equal(
    validateTrainingDocument(
      Buffer.from([255, 216, 255, 0]),
      "image.jpeg",
      "image/jpeg",
    ).ok,
    true,
  );
  assert.equal(
    validateTrainingDocument(
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      "image.png",
      "image/png",
    ).ok,
    true,
  );
  for (const [bytes, name, mime] of [
    [Buffer.alloc(0), "a.pdf", "application/pdf"],
    [Buffer.alloc(5242881), "a.pdf", "application/pdf"],
    [Buffer.from("<script>"), "a.pdf", "application/pdf"],
    [Buffer.from("%PDF-"), "../a.pdf", "application/pdf"],
    [Buffer.from("%PDF-"), "a.html", "application/pdf"],
    [Buffer.from("%PDF-"), "a.pdf", "image/png"],
    [Buffer.from("<svg>"), "a.svg", "image/svg+xml"],
  ])
    assert.equal(validateTrainingDocument(bytes, name, mime).ok, false);
});
