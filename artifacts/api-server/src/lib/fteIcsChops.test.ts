import { test } from "node:test";
import assert from "node:assert/strict";
import { PAYROLL_COMPANY_CHOP } from "@workspace/db/freelance-payroll";
import { fteCompanyChop } from "./fteIcsChops";

test("LSB reports carry the Lenog Sdn Bhd chop; LPS never borrows it", () => {
  assert.equal(fteCompanyChop("LSB"), PAYROLL_COMPANY_CHOP);
  assert.equal(fteCompanyChop("LPS"), null);
  assert.equal(fteCompanyChop("XYZ"), null);
});
