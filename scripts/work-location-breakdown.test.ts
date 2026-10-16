import assert from "node:assert/strict";
import test from "node:test";
import { standardizeWorkLocation, workLocationBreakdown } from "../artifacts/data-app/src/lib/work-location-breakdown.ts";

test("equivalent location labels share a group without guessing from State", () => {
  for (const value of ["Labuan", "W.P. Labuan", "wp labuan", " W. P. LABUAN ", "Wilayah Persekutuan Labuan"]) {
    assert.equal(standardizeWorkLocation(value), "Labuan");
  }
  assert.equal(standardizeWorkLocation("W.P. Kuala Lumpur"), "Kuala Lumpur");
  assert.equal(standardizeWorkLocation("Bintulu"), "Bintulu");
  assert.equal(standardizeWorkLocation("constructor"), "constructor");
  assert.equal(standardizeWorkLocation("__proto__"), "__proto__");
  assert.equal(standardizeWorkLocation(null), "Not Specified");
  assert.equal(standardizeWorkLocation("  "), "Not Specified");
});

test("stack uses Open heads, includes vacancy-only locations, and preserves sources", () => {
  const employees = [{ name: "W.P. Labuan", value: 3 }, { name: " labuan ", value: 2 }, { name: "Not Specified", value: 10 }];
  const requests = [
    { work_location: "Labuan", status: "open", headcount: 5 },
    { work_location: "LABUAN", status: "open", headcount: 2 },
    { work_location: " Bintulu ", status: "open", headcount: 4 },
    { work_location: null, status: "open", headcount: 3 },
    ...["on_hold", "completed", "cancelled", "not_completed"].map((status) => ({ work_location: "Labuan", status, headcount: 99 })),
  ];
  const snapshot = JSON.stringify({ employees, requests });
  assert.deepEqual(workLocationBreakdown(employees, requests), [
    { name: "Bintulu", currentEmployees: 0, openPositions: 4 },
    { name: "Labuan", currentEmployees: 5, openPositions: 7 },
    { name: "Not Specified", currentEmployees: 10, openPositions: 3 },
  ]);
  assert.equal(JSON.stringify({ employees, requests }), snapshot);
  assert.deepEqual(workLocationBreakdown([], requests).map((r) => r.name), ["Bintulu", "Labuan", "Not Specified"]);
  assert.deepEqual(workLocationBreakdown([], []), []);
});

test("location, status and requested-head changes recalculate each stack", () => {
  const employees = [{ name: "Not Specified", value: 4 }];
  const requests = [{ work_location: "Johor", status: "open", headcount: 6 }];
  assert.equal(workLocationBreakdown(employees, requests)[0].openPositions, 6);
  requests[0].headcount = 8;
  assert.equal(workLocationBreakdown(employees, requests)[0].openPositions, 8);
  requests[0].status = "on_hold";
  assert.deepEqual(workLocationBreakdown(employees, requests), [{ name: "Not Specified", currentEmployees: 4, openPositions: 0 }]);
  employees[0].name = "Johor";
  requests[0].status = "open";
  assert.deepEqual(workLocationBreakdown(employees, requests), [{ name: "Johor", currentEmployees: 4, openPositions: 8 }]);
});
