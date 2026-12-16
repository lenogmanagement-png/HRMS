import type { RequestHandler } from "express";

// These routes sit behind requireAuth. Exclude the preview guest and requests
// from other origins even when the global CORS middleware allows credentials.
export const confidentialAccess: RequestHandler = (req, res, next) => {
  res.set("Cache-Control", "no-store");
  const origin = req.get("origin");
  if (
    !req.user ||
    req.user.id <= 0 ||
    req.get("sec-fetch-site") === "cross-site" ||
    (origin && origin !== `${req.protocol}://${req.get("host")}`)
  ) {
    res.status(403).json({ error: "Access denied" });
    return;
  }
  next();
};
