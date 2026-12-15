import { test } from "node:test";
import assert from "node:assert/strict";
import {
  icpEntryStage,
  icpMargin,
  icpMatchKey,
  odosSrfLabel,
  odosSrfReference,
} from "@workspace/db/icp-srf";
import { icpSrfRecords, type IcpEntryRow } from "./icpSrfSync";

const batch = (
  workflow: Record<string, unknown>,
  paymentStatus: "PENDING" | "DONE" = "PENDING",
) => ({ paymentStatus, paymentDate: null, workflow });

test("an entry counts as cost only once approved, and as paid once paid", () => {
  const entry = { workbookPaid: false };
  assert.equal(icpEntryStage(entry, null), "preparing");
  assert.equal(icpEntryStage(entry, batch({ prepared: {} })), "preparing");
  assert.equal(icpEntryStage(entry, batch({ approved: {} })), "approved");
  assert.equal(
    icpEntryStage(entry, batch({ approved: {}, rejected: {} })),
    "preparing",
  );
  assert.equal(
    icpEntryStage(entry, batch({ approved: {}, finalised: {} })),
    "approved",
  );
  assert.equal(
    icpEntryStage(
      entry,
      batch({ approved: {}, finalised: {}, paymentConfirmed: {} }, "DONE"),
    ),
    "paid",
  );
  // A closed batch has released its entries.
  assert.equal(
    icpEntryStage(entry, batch({ approved: {}, closure: {} })),
    "preparing",
  );
  // A workbook payment is paid whatever the batch says.
  assert.equal(icpEntryStage({ workbookPaid: true }, null), "paid");
});

test("margin puts Misc on top of the grand total and flags below 5%", () => {
  const ok = icpMargin({
    thisBatch: 6000,
    otherCounted: 2000,
    miscRate: 0.1,
    revenue: 10000,
  });
  assert.equal(ok.payrollCost, 8000);
  assert.equal(ok.totalCost, 8800);
  assert.equal(ok.profit, 1200);
  assert.equal(ok.margin, 0.12);
  assert.equal(ok.belowFloor, false);

  const thin = icpMargin({
    thisBatch: 8700,
    otherCounted: 0,
    miscRate: 0.1,
    revenue: 10000,
  });
  assert.equal(thin.totalCost, 9570);
  assert.equal(thin.belowFloor, true);

  // No claim yet: no margin, so the panel reads "Not yet prepared".
  const none = icpMargin({
    thisBatch: 100,
    otherCounted: 0,
    miscRate: null,
    revenue: 0,
  });
  assert.equal(none.miscRate, 0.1);
  assert.equal(none.revenue, null);
  assert.equal(none.margin, null);
  assert.equal(none.belowFloor, false);
});

test("SRF reference and match key", () => {
  assert.equal(odosSrfReference({ id: 7, srfReference: " SRF/24/001 " }), "SRF/24/001");
  assert.equal(odosSrfReference({ id: 7, srfReference: null }), "SRF #7");
  assert.equal(
    odosSrfLabel({ id: 7, srfReference: "SRF-1", runningNumber: "12" }),
    "SRF-1 (No. 12)",
  );
  assert.equal(icpMatchKey("SRF / 24-001"), icpMatchKey("srf24001"));
  assert.equal(icpMatchKey(null), "");
});

test("per SRF totals split by stage, count each worker once, and keep groups", () => {
  const row = (r: Partial<IcpEntryRow>): IcpEntryRow => ({
    entryId: 1,
    manpowerId: 1,
    grandTotal: "0",
    batchId: null,
    groupId: 1,
    reference: "SRF-1",
    year: 2026,
    month: 11,
    srfId: 10,
    additional: false,
    category: "Contract A",
    stage: "preparing",
    ...r,
  });
  const records = icpSrfRecords([
    row({ entryId: 1, manpowerId: 1, grandTotal: "100.10", stage: "approved" }),
    row({ entryId: 2, manpowerId: 2, grandTotal: "200.20", stage: "paid" }),
    row({
      entryId: 3,
      manpowerId: 1,
      grandTotal: "50.05",
      groupId: 2,
      month: 12,
      additional: true,
    }),
    row({ entryId: 4, manpowerId: 3, grandTotal: "10", srfId: 11 }),
  ]);
  const a = records.get(10)!;
  assert.equal(a.approved, "100.10");
  assert.equal(a.paid, "200.20");
  assert.equal(a.preparing, "50.05");
  assert.equal(a.workers, 2);
  assert.deepEqual(
    a.groups.map((g) => [g.groupId, g.workers, g.additional]),
    [
      [1, 2, false],
      [2, 1, true],
    ],
  );
  assert.equal(records.get(11)!.preparing, "10.00");
});
