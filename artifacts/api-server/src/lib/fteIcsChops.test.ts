import { test } from "node:test";
import assert from "node:assert/strict";
import { fteCompanyChop } from "./fteIcsChops";

test("each company gets its own chop, and an unknown company none", () => {
  const lsb = fteCompanyChop("LSB");
  const lps = fteCompanyChop("LPS");
  assert.ok(lsb?.startsWith("data:image/png;base64,"));
  assert.ok(lps?.startsWith("data:image/png;base64,"));
  assert.notEqual(lsb, lps);
  assert.equal(fteCompanyChop("XYZ"), null);
});
