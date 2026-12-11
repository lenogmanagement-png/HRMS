import type { Request, Response, NextFunction } from "express";

/**
 * Server-side backstop for the HRMS tutorial.
 *
 * While a lesson runs, the browser answers every API call itself from dummy
 * data (`data-app/src/tutorial/sandbox.ts`) and sets this cookie. Cookies ride
 * on every request a browser makes, however a screen makes it, so if any
 * request ever slipped past the browser-side sandbox, this refuses it before
 * a route can save anything.
 *
 * Only writes are refused. Reads stay open because they cannot change a
 * record, and they are still limited by the person's real permissions. The
 * exceptions are the learner's own tutorial progress (the one thing the
 * tutorial is meant to save) and signing out.
 *
 * The cookie is shared by every tab, so a second tab used for real work
 * during a lesson is refused too, with a message saying why.
 */
export const TUTORIAL_COOKIE = "hrms_tutorial";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const ALLOWED_WRITES = [/^\/api\/tutorial\//, /^\/api\/auth\/logout$/];

export function tutorialWriteGuard(req: Request, res: Response, next: NextFunction): void {
  if (req.cookies?.[TUTORIAL_COOKIE] !== "1") return next();
  if (SAFE_METHODS.has(req.method)) return next();
  const path = req.originalUrl.split("?")[0];
  if (!path.startsWith("/api/")) return next();
  if (ALLOWED_WRITES.some((p) => p.test(path))) return next();
  res.status(403).json({
    error:
      "The HRMS tutorial is running in this browser, so nothing can be saved. Exit the tutorial (or close its tab) and try again.",
  });
}
