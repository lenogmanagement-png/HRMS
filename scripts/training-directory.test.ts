import assert from "node:assert/strict";
import test from "node:test";
import {
  summarizeTraining,
  validateTrainingDocument,
  trainingDateReview,
  type DirectoryRecord,
} from "../artifacts/api-server/src/lib/trainingDirectory.ts";
const row: DirectoryRecord = {
  id: 1,
  sessionId: null,
  sessionStatus: null,
  sessionDate: "2026-01-01",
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
test("certificate status uses the same valid session row as hours, preserving history and documents", () => {
  // Match the directory query's completedDate DESC, id DESC order.
  const current = {
    ...row,
    id: 3,
    sessionId: 4,
    sessionStatus: "completed",
    certificateRequired: true,
    certificateReceived: true,
    fileName: "current.pdf",
  };
  const history = [
    current,
    {
      ...current,
      id: 2,
      certificateReceived: false,
      hours: "99",
      fileName: "historical.pdf",
    },
  ];
  const before = structuredClone(history);
  const result = summarizeTraining(history, 2026, 5, "2026-10-16");
  assert.equal(result.certificateStatus, "Yes");
  assert.equal(result.completedHours, 1.25);
  assert.deepEqual(history, before);
  // Old received flags must not hide a genuinely missing current certificate.
  assert.equal(
    summarizeTraining(
      [
        { ...current, certificateReceived: false },
        { ...current, id: 2, certificateReceived: true },
      ],
      2026,
      5,
      "2026-10-16",
    ).certificateStatus,
    "No",
  );
});
test("missing certificates on another session or an individual record still display No", () => {
  const cert = {
    ...row,
    sessionId: 4,
    sessionStatus: "completed",
    certificateRequired: true,
    certificateReceived: true,
  };
  for (const sessionId of [5, null]) {
    const result = summarizeTraining(
      [
        { ...cert, id: 3 },
        { ...cert, id: 2, certificateReceived: false },
        { ...cert, id: 1, sessionId, certificateReceived: false },
      ],
      2026,
      null,
      "2026-10-16",
    );
    assert.equal(result.certificateStatus, "No");
    assert.equal(result.completedHours, 2.5);
  }
});
test("certificates follow attendance completion, session completion, dates and reporting year", () => {
  const cert = {
    ...row,
    certificateRequired: true,
    certificateReceived: false,
  };
  for (const excluded of [
    { ...cert, status: "planned" },
    { ...cert, status: "in_progress" },
    { ...cert, completedDate: null },
    { ...cert, completedDate: "2025-12-31" },
    { ...cert, completedDate: "2026-12-31" },
    { ...cert, sessionId: 4, sessionStatus: "planned" },
    { ...cert, sessionId: 4, sessionStatus: "cancelled" },
    { ...cert, sessionId: 4, sessionStatus: null },
  ]) {
    assert.equal(
      summarizeTraining([excluded], 2026, null, "2026-10-16").certificateStatus,
      "Not Applicable",
    );
    assert.equal(
      summarizeTraining(
        [{ ...cert, id: 2, certificateReceived: true }, excluded],
        2026,
        null,
        "2026-10-16",
      ).certificateStatus,
      "Yes",
    );
  }
  const completed = { ...cert, sessionId: 4, sessionStatus: "completed" };
  assert.equal(
    summarizeTraining([completed], 2026, null, "2026-10-16").certificateStatus,
    "No",
  );
  assert.equal(
    summarizeTraining(
      [{ ...completed, certificateReceived: true }],
      2026,
      null,
      "2026-10-16",
    ).certificateStatus,
    "Yes",
  );
});
test("certificate applicability follows the selected session row; unlinked records remain independent", () => {
  const current = { ...row, id: 2, sessionId: 4, sessionStatus: "completed" };
  assert.equal(
    summarizeTraining(
      [current, { ...current, id: 1, certificateRequired: true }],
      2026,
      null,
    ).certificateStatus,
    "Not Applicable",
  );
  assert.equal(
    summarizeTraining(
      [
        { ...row, id: 2, certificateRequired: true, certificateReceived: true },
        { ...row, id: 1, certificateRequired: true },
      ],
      2026,
      null,
    ).certificateStatus,
    "No",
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

test("official session date assigns cross-year duplicates to exactly one year for hours and certificates", () => {
  const current = {
    ...row,
    id: 3,
    sessionId: 10,
    sessionStatus: "completed",
    sessionDate: "2025-12-31",
    completedDate: "2026-01-02",
    hours: "2.50",
    certificateRequired: true,
    certificateReceived: true,
    fileName: "received.pdf",
  };
  const history = [
    current,
    {
      ...current,
      id: 2,
      completedDate: "2025-12-31",
      certificateReceived: false,
      fileName: "historical.pdf",
    },
  ];
  const before = structuredClone(history);
  const previous = summarizeTraining(history, 2025, 10, "2026-10-19");
  const next = summarizeTraining(history, 2026, 40, "2026-10-19");
  assert.deepEqual(
    [
      previous.completedHours,
      previous.remainingHours,
      previous.progress,
      previous.certificateStatus,
      previous.latestTrainingDate,
    ],
    [2.5, 7.5, 25, "Yes", "2025-12-31"],
  );
  assert.deepEqual(
    [
      next.completedHours,
      next.remainingHours,
      next.progress,
      next.certificateStatus,
    ],
    [0, 40, 0, "Not Applicable"],
  );
  assert.equal(previous.dateReviewCount, 1);
  assert.match(trainingDateReview(current)!, /differs/);
  assert.deepEqual(history, before);
});

test("missing and invalid official dates are flagged and never replaced with attendance dates", () => {
  for (const sessionDate of [
    null,
    "",
    "2026-02-30",
    "2025-02-29",
    "2026-13-01",
    "2026-1-1",
    "junk",
  ]) {
    const attendance = {
      ...row,
      sessionId: 1,
      sessionStatus: "completed",
      sessionDate,
      certificateRequired: true,
      certificateReceived: true,
    };
    for (const year of [2025, 2026]) {
      const result = summarizeTraining(
        [attendance, { ...attendance, id: 2 }],
        year,
        10,
        "2026-10-19",
      );
      assert.equal(result.completedHours, 0);
      assert.equal(result.remainingHours, 10);
      assert.equal(result.progress, 0);
      assert.equal(result.certificateStatus, "Not Applicable");
      assert.equal(result.dateReviewCount, 2);
      assert.match(trainingDateReview(attendance)!, /Excluded/);
    }
  }
});

test("distinct repeat sessions of the same course remain separate, including sessions in different years", () => {
  const attendance = {
    ...row,
    sessionId: 1,
    sessionStatus: "completed",
    hours: "2.50",
  };
  const history = [
    attendance,
    { ...attendance, id: 2 },
    { ...attendance, id: 3, sessionId: 2 },
    {
      ...attendance,
      id: 4,
      sessionId: 3,
      sessionDate: "2025-12-31",
      completedDate: "2026-01-01",
    },
  ];
  assert.equal(
    summarizeTraining(history, 2026, 10, "2026-10-19").completedHours,
    5,
  );
  assert.equal(
    summarizeTraining(history, 2025, 10, "2026-10-19").completedHours,
    2.5,
  );
});

test("session date controls future eligibility and supports leap days, independent of conflicting attendance dates", () => {
  const attendance = { ...row, sessionId: 1, sessionStatus: "completed" };
  assert.equal(
    summarizeTraining(
      [
        {
          ...attendance,
          completedDate: "2025-01-01",
          sessionDate: "2026-12-31",
        },
      ],
      2026,
      10,
      "2026-10-19",
    ).completedHours,
    0,
  );
  for (const completedDate of [null, "2027-01-01", "2025-01-01"]) {
    assert.equal(
      summarizeTraining(
        [{ ...attendance, completedDate }],
        2026,
        10,
        "2026-10-19",
      ).completedHours,
      1.25,
    );
  }
  assert.equal(
    summarizeTraining(
      [{ ...attendance, sessionDate: "2024-02-29" }],
      2024,
      10,
      "2026-10-19",
    ).completedHours,
    1.25,
  );
});

test("date review includes excluded years; external training retains its recorded completion date", () => {
  const external = { ...row, sessionDate: null, completedDate: "2025-12-31" };
  assert.equal(trainingDateReview(external), null);
  assert.equal(
    summarizeTraining([external], 2025, 10, "2026-10-19").completedHours,
    1.25,
  );
  assert.equal(
    summarizeTraining([external], 2026, 10, "2026-10-19").completedHours,
    0,
  );
  const missing = {
    ...row,
    sessionId: 1,
    sessionStatus: "completed",
    sessionDate: null,
  };
  assert.equal(
    summarizeTraining([missing], 2025, 10, "2026-10-19").dateReviewCount,
    1,
  );
});

test("a planned attendance without a completion date is not a conflicting date", () => {
  const planned = {
    ...row,
    sessionId: 1,
    sessionStatus: "planned",
    status: "planned",
    completedDate: null,
  };
  assert.equal(trainingDateReview(planned), null);
  assert.match(
    trainingDateReview({ ...planned, status: "completed" })!,
    /differs/,
  );
  assert.match(
    trainingDateReview({ ...planned, completedDate: "2025-12-31" })!,
    /differs/,
  );
});
