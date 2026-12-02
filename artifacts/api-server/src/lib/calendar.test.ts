import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addDays,
  malaysiaDate,
  malaysiaDayStart,
  malaysiaToday,
} from "@workspace/db/calendar";

test("before 8 AM in Malaysia it is already today, not yesterday's UTC date", () => {
  // 07:30 on 2 Dec in Kuala Lumpur is 23:30 on 1 Dec in UTC.
  const instant = new Date("2026-12-01T23:30:00Z");
  assert.equal(instant.toISOString().slice(0, 10), "2026-12-01");
  assert.equal(malaysiaToday(instant), "2026-12-02");
  assert.equal(malaysiaDate(instant), "2026-12-02");
});

test("a Malaysia day starts at 16:00 UTC the day before", () => {
  assert.equal(
    malaysiaDayStart("2026-12-02").toISOString(),
    "2026-12-01T16:00:00.000Z",
  );
});

test("addDays crosses month and year ends without time zone drift", () => {
  assert.equal(addDays("2026-03-01", -1), "2026-02-28");
  assert.equal(addDays("2028-03-01", -1), "2028-02-29");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
});
