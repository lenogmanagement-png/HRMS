import assert from "node:assert/strict";
import test from "node:test";
import {
  summarizeTraining,
  type DirectoryRecord,
} from "../artifacts/api-server/src/lib/trainingDirectory.ts";
const row: DirectoryRecord = {
  id: 1,
  sessionId: null,
  status: "completed",
  completedDate: "2026-01-01",
  sessionStatus: null,
  sessionDate: null,
  hours: "0",
  certificateRequired: true,
  certificateReceived: true,
  trainingName: "Isolated KPI training",
};
const cases: [
  string,
  string[],
  number | null,
  number,
  number | null,
  number | null,
  string,
][] = [
  ["zero completed", [], 40, 0, 40, 0, "Incomplete"],
  ["partial", ["10.00"], 40, 10, 30, 25, "Incomplete"],
  ["decimal partial", ["13.50"], 40, 13.5, 26.5, 33.75, "Incomplete"],
  ["one hundredth short", ["39.99"], 40, 39.99, 0.01, 99.98, "Incomplete"],
  [
    "rounding would reach 100",
    ["9999.99"],
    10000,
    9999.99,
    0.01,
    99.99,
    "Incomplete",
  ],
  ["exact target", ["40.00"], 40, 40, 0, 100, "Complete"],
  ["over target", ["45.25"], 40, 45.25, 0, 100, "Complete"],
  [
    "decimal sum exactly achieves",
    ["0.10", "0.20"],
    0.3,
    0.3,
    0,
    100,
    "Complete",
  ],
  [
    "many decimal rows",
    Array(3999).fill("0.01"),
    40,
    39.99,
    0.01,
    99.98,
    "Incomplete",
  ],
  ["decimal target partial", ["1.00"], 1.25, 1, 0.25, 80, "Incomplete"],
  [
    "decimal target almost complete",
    ["1.24"],
    1.25,
    1.24,
    0.01,
    99.2,
    "Incomplete",
  ],
  ["missing target", ["39.99"], null, 39.99, null, null, "Not set"],
  ["missing target with no hours", [], null, 0, null, null, "Not set"],
  ["explicit zero target", [], 0, 0, 0, 100, "Complete"],
  ["zero target with hours", ["1.25"], 0, 1.25, 0, 100, "Complete"],
];
for (const [
  name,
  hours,
  target,
  completed,
  remaining,
  progress,
  status,
] of cases) {
  test(`KPI: ${name}`, () => {
    const history = hours.map((h, i) => ({ ...row, id: i + 1, hours: h }));
    const before = structuredClone(history);
    const result = summarizeTraining(history, 2026, target, "2026-10-19");
    assert.deepEqual(
      [
        result.completedHours,
        result.remainingHours,
        result.progress,
        result.kpiStatus,
      ],
      [completed, remaining, progress, status],
    );
    if (target !== null) {
      assert.equal(result.kpiStatus === "Complete", completed >= target);
      assert.equal(result.progress === 100, completed >= target);
      assert.equal(result.remainingHours === 0, completed >= target);
      assert.ok(result.progress! >= 0 && result.progress! <= 100);
      if (completed < target) assert.ok(result.progress! < 100);
    }
    assert.equal(
      result.certificateStatus,
      hours.length ? "Yes" : "Not Applicable",
    );
    assert.deepEqual(history, before);
  });
}
