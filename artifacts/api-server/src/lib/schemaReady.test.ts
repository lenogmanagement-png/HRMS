import { test } from "node:test";
import assert from "node:assert/strict";
import { cachedReady, resetSchemaReadyCache } from "./schemaReady";

test("a ready migration is checked once, then remembered", async () => {
  resetSchemaReadyCache();
  let calls = 0;
  const check = async () => (calls++, true);
  for (let i = 0; i < 5; i++) assert.equal(await cachedReady("t", check), true);
  assert.equal(calls, 1);
});

test("a missing migration is never remembered, so applying it takes effect at once", async () => {
  resetSchemaReadyCache();
  let applied = false;
  let calls = 0;
  const check = async () => (calls++, applied);
  assert.equal(await cachedReady("m", check), false);
  assert.equal(await cachedReady("m", check), false);
  applied = true;
  assert.equal(await cachedReady("m", check), true);
  assert.equal(await cachedReady("m", check), true);
  assert.equal(calls, 3);
});
