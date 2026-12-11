import { test } from "node:test";
import assert from "node:assert/strict";
import type { NextFunction, Request, Response } from "express";
import { tutorialWriteGuard, TUTORIAL_COOKIE } from "./tutorial";

/** Runs the guard on a fake request; returns the refusal status, or "next" when it let the request through. */
function run(method: string, url: string, cookie: string | undefined): number | "next" {
  let result: number | "next" = "next";
  const req = { method, originalUrl: url, cookies: cookie === undefined ? {} : { [TUTORIAL_COOKIE]: cookie } } as unknown as Request;
  const res = {
    status(code: number) {
      result = code;
      return this;
    },
    json() {
      return this;
    },
  } as unknown as Response;
  const next: NextFunction = () => {
    result = "next";
  };
  tutorialWriteGuard(req, res, next);
  return result;
}

test("a write during a lesson is refused", () => {
  for (const method of ["POST", "PUT", "PATCH", "DELETE"])
    assert.equal(run(method, "/api/hrms/employees/1", "1"), 403, method);
  assert.equal(run("POST", "/api/hr-administration/payroll/batches?x=1", "1"), 403);
});

test("reads, tutorial progress and sign out still work during a lesson", () => {
  assert.equal(run("GET", "/api/hrms/employees", "1"), "next");
  assert.equal(run("POST", "/api/tutorial/progress", "1"), "next");
  assert.equal(run("POST", "/api/auth/logout", "1"), "next");
});

test("without the tutorial cookie nothing is refused", () => {
  assert.equal(run("POST", "/api/hrms/employees", undefined), "next");
  assert.equal(run("POST", "/api/hrms/employees", "0"), "next");
});
