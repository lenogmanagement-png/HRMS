import { test } from "node:test";
import assert from "node:assert/strict";
import { limitConcurrency } from "./concurrency";

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("never runs more than the limit at once, and runs every task", async () => {
  const run = limitConcurrency(4);
  let active = 0;
  let peak = 0;
  const results = await Promise.all(
    Array.from({ length: 33 }, (_, i) =>
      run(async () => {
        active++;
        peak = Math.max(peak, active);
        await tick(1 + (i % 3));
        active--;
        return i;
      }),
    ),
  );
  assert.equal(peak, 4);
  assert.deepEqual(
    results,
    Array.from({ length: 33 }, (_, i) => i),
  );
});

test("a failing task frees its slot and its error reaches the caller", async () => {
  const run = limitConcurrency(1);
  await assert.rejects(
    run(async () => {
      throw new Error("boom");
    }),
    /boom/,
  );
  assert.equal(await run(async () => "next"), "next");
});
