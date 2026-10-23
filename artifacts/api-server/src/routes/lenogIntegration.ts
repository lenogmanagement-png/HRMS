import { Router, type IRouter } from "express";
import { requireAuth, requireSuperAdmin } from "../middlewares/auth";
import {
  inboundVerifier,
  lenogClient,
  readIntegrationSettings,
} from "../lib/lenogIntegration";
import { logger } from "../lib/logger";

/* Lenog ⇄ HRMS data connection — see lib/lenogIntegration.ts.

     GET  /lenog-integration/v1/status   — public to sessions; Lenog's own
                                           Bearer JWT is the only credential.
                                           Returns no data: it only proves
                                           the connection works.
     POST /admin/lenog-integration/test  — super admin: run the HRMS → Lenog
                                           check and report how it went. */

const router: IRouter = Router();

router.get("/lenog-integration/v1/status", async (req, res): Promise<void> => {
  res.set("Cache-Control", "no-store");
  const settings = readIntegrationSettings();
  if (!settings) {
    res.status(503).json({ error: "not_configured" });
    return;
  }
  try {
    await inboundVerifier(settings)(req.get("authorization"));
  } catch (err) {
    // The reason only — never the token itself.
    logger.warn(
      { reason: (err as { code?: string }).code ?? (err as Error).message },
      "Lenog integration call refused",
    );
    res.status(401).json({ error: "invalid_token" });
    return;
  }
  res.json({ ok: true, system: "HRMS" });
});

router.post(
  "/admin/lenog-integration/test",
  requireAuth,
  requireSuperAdmin,
  async (_req, res): Promise<void> => {
    res.set("Cache-Control", "no-store");
    const settings = readIntegrationSettings();
    if (!settings) {
      res.json({
        ok: false,
        stage: "config",
        error: "not_configured",
        message: "SSO_ISSUER, SSO_CLIENT_ID and SSO_CLIENT_SECRET must all be set.",
      });
      return;
    }
    const result = await lenogClient(settings).checkStatus();
    if (!result.ok) logger.warn({ result }, "HRMS → Lenog check failed");
    res.json(result);
  },
);

export default router;
