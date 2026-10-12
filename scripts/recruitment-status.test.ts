import assert from "node:assert/strict";
import test from "node:test";
import {
  RECRUITMENT_STATUSES,
  isRecruitmentDelayed,
  recruitmentDisplayStatus,
  recruitmentDaysOverdue,
} from "../lib/db/src/schema/hrmsRecruitment";

const today = "2026-10-12";

test("deadline timing never replaces a recruitment status", () => {
  for (const status of RECRUITMENT_STATUSES) {
    for (const deadline of [null, "2026-10-01", today, "2026-11-01"]) {
      assert.equal(recruitmentDisplayStatus(deadline, status, today), status);
      const overdue = status === "open" && deadline === "2026-10-01";
      assert.equal(isRecruitmentDelayed(deadline, status, today), overdue);
      assert.equal(recruitmentDaysOverdue(deadline, status, today), overdue ? 11 : null);
    }
  }
});

test("an entirely overdue active pipeline is still entirely Open", () => {
  const requests = ["2025-12-31", "2026-09-01", "2026-10-11"].map((deadline) => ({
    status: "open",
    deadline,
  }));
  const snapshot = JSON.stringify(requests);
  const statuses = requests.map((r) => recruitmentDisplayStatus(r.deadline, r.status, today));
  assert.equal(statuses.filter((s) => s === "open").length, 3);
  assert.equal(statuses.filter((s) => s === "delayed").length, 0);
  assert.equal(requests.filter((r) => isRecruitmentDelayed(r.deadline, r.status, today)).length, 3);
  assert.equal(JSON.stringify(requests), snapshot);
});

test("overdue days use calendar dates across DST, year and leap-day boundaries", () => {
  assert.equal(recruitmentDaysOverdue("2026-03-07", "open", "2026-03-09"), 2);
  assert.equal(recruitmentDaysOverdue("2025-12-31", "open", "2026-01-01"), 1);
  assert.equal(recruitmentDaysOverdue("2024-02-28", "open", "2024-03-01"), 2);
  assert.equal(recruitmentDaysOverdue("2026-10-11", "open", today), 1);
});
