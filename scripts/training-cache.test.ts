import assert from "node:assert/strict";
import test from "node:test";
import {
  trainingInvalidations,
  isTrainingRead,
} from "../artifacts/data-app/src/lib/training-cache.ts";
const keys = (path: string, method = "POST", body?: string) =>
  trainingInvalidations(path, { method, body }).map((k) => k[0]);
const attendance = [
  "hrms-training-directory",
  "hrms-matrix",
  "hrms-sessions",
  "hrms-expiring",
  "hrms-training-summary",
  "hrms-dashboard",
  "hrms-training-analytics",
];
test("attendance, record create/edit/removal, and session edits refresh all training dependents", () => {
  for (const [path, method] of [
    ["sessions/2/attendance", "POST"],
    ["records", "POST"],
    ["records/1", "PATCH"],
    ["directory/records", "POST"],
    ["directory/records/1", "PATCH"],
    ["directory/records/1", "DELETE"],
    ["sessions/2", "PATCH"],
  ])
    assert.deepEqual(keys("/api/hrms/training/" + path, method), attendance);
});
test("attachments refresh only directory data even with upload query parameters", () => {
  assert.deepEqual(
    keys(
      "/api/hrms/training/directory/records/1/document?name=proof.pdf&type=application%2Fpdf",
      "PUT",
    ),
    ["hrms-training-directory"],
  );
});
test("target changes invalidate only the affected reporting year, target query and dashboard", () => {
  assert.deepEqual(
    trainingInvalidations("/api/hrms/dashboard/targets", {
      method: "PUT",
      body: JSON.stringify({ year: 2026, targetHours: 40 }),
    }),
    [
      ["hrms-targets", 2026],
      ["hrms-training-directory", 2026],
      ["hrms-dashboard"],
      ["hrms-training-analytics"],
    ],
  );
});
test("course changes refresh catalog and derived data; new sessions refresh their dependents", () => {
  assert.deepEqual(keys("/api/hrms/courses/1", "PATCH"), [
    ...attendance,
    "hrms-courses",
  ]);
  assert.deepEqual(keys("/api/hrms/training/sessions"), [
    "hrms-sessions",
    "hrms-training-summary",
    "hrms-dashboard",
    "hrms-training-analytics",
  ]);
});
test("GETs, unrelated HRMS mutations and non-training reads have no invalidation", () => {
  for (const path of [
    "/api/hrms/training/directory?year=2026",
    "/api/hrms/courses",
    "/api/hrms/dashboard/targets",
  ])
    assert.deepEqual(keys(path, "GET"), []);
  assert.deepEqual(keys("/api/hrms/surveys"), []);
  assert.equal(isTrainingRead("/api/hrms/employees"), false);
  assert.equal(isTrainingRead("/api/hrms/training/directory?year=2026"), true);
  assert.equal(isTrainingRead("/api/hrms/dashboard/targets?year=2026"), true);
});
test('annual budgets and cost splits refresh annual reports/trends without reloading unrelated modules',()=>{
 assert.deepEqual(keys('/api/hrms/dashboard/training/budgets','PUT'),['hrms-training-analytics']);
 assert.deepEqual(keys('/api/hrms/dashboard/training/sessions/3/allocations','PUT'),['hrms-training-analytics']);
});
test('annual training reads bypass HTTP caching without triggering mutation invalidations',()=>{
 assert.equal(isTrainingRead('/api/hrms/dashboard/training?year=2027'),true);
 assert.deepEqual(keys('/api/hrms/dashboard/training?year=2027','GET'),[]);
});
