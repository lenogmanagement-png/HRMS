import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyFteFigures } from "@workspace/db/fte-ics";
import { isOpexBearer, opexSecretProblem, toOpexTotal } from "./opexPayroll";

const secret = "a".repeat(20) + "B".repeat(20);

test("the OPEX bearer key must match exactly and be long and random looking", () => {
  assert.equal(isOpexBearer(`Bearer ${secret}`, secret), true);
  assert.equal(isOpexBearer(`Bearer ${secret}x`, secret), false);
  assert.equal(isOpexBearer(secret, secret), false);
  assert.equal(isOpexBearer(undefined, secret), false);
  assert.equal(isOpexBearer(`Bearer ${secret}`, undefined), false);
  assert.equal(isOpexBearer("Bearer short", "short"), false);
  assert.ok(opexSecretProblem("https://admin-system.replit.app/abcdefghijklmnop"));
  assert.equal(opexSecretProblem(secret), null);
});

test("the OPEX amount is Total Cost + HRDF of the approved company report", () => {
  const figures = { ...emptyFteFigures(), totSal: 860000, additions: 48000, emplyrEpf: 118040, emplyrSocso: 15890, emplyrEis: 1816, totalCost: 1043746, hrdf: 9080 };
  const t = toOpexTotal(
    { reference: "FTE-LSB-2026-12", company: "LSB", period: "2026-12" },
    { round: 2, totals: { pax: 3, figures, costWithHrdf: 1052826 }, decidedAt: new Date("2026-12-24T03:00:00Z") },
    "CEO Name",
  );
  assert.equal(t.amountSen, 1052826);
  assert.equal(t.parts.totalCostSen + t.parts.hrdfSen, t.amountSen);
  assert.equal(t.month, "2026-12");
  assert.equal(t.round, 2);
  assert.equal(t.employees, 3);
  assert.equal(t.approvedAt, "2026-12-24T03:00:00.000Z");
  assert.equal(t.parts.additionsSen, 48000);
});
