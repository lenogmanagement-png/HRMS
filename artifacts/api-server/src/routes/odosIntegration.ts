import { Router, type IRouter } from "express";
import { requireAuth, requireSuperAdmin } from "../middlewares/auth";
import {
  isOdosBearer,
  odosSnapshot,
  pingOdos,
  resendAllToOdos,
  kickOdosSync,
} from "../lib/odosSync";
import { logger } from "../lib/logger";
import { icpSrfSnapshot } from "../lib/icpSrfSync";
import { workerMonthSnapshot } from "../lib/ecsSop";
import { tablesReady } from "../lib/schemaReady";
import { importOdosManpower, OdosImportError } from "../lib/odosImport";
import { odosImportSchema } from "@workspace/db/external-manpower";
import { z } from "zod/v4";

/* HRMS → ODOS external manpower sync — see lib/odosSync.ts.

     GET  /integrations/odos/v1/icp-srf-costs — ODOS only, same bearer:
                                       ICP payroll cost per SRF.
     GET  /integrations/odos/v1/ecs-payroll-months — ODOS only, same
                                       bearer: ECS payroll per worker month.
     GET  /integrations/odos/v1/external-manpower — ODOS only, with
                                       Authorization: Bearer ODOS_SYNC_SECRET.
                                       The whole table, for ODOS's first load
                                       and for repairs.
     POST /admin/odos-sync/test      — super admin: send ODOS a signed ping.
     POST /admin/odos-sync/resend    — super admin: queue every record again.
     POST /admin/odos-sync/import    — super admin: the one-time copy of
                                       ODOS's existing manpower, from the file
                                       ODOS exports. */

const router: IRouter = Router();

router.get(
  "/integrations/odos/v1/external-manpower",
  async (req, res): Promise<void> => {
    res.set("Cache-Control", "no-store");
    if (!isOdosBearer(req.get("authorization"))) {
      logger.warn("ODOS snapshot request refused");
      res.status(401).json({ error: "invalid_token" });
      return;
    }
    res.json(await odosSnapshot());
    // ODOS calling is as good a moment as any to send what is waiting.
    kickOdosSync();
  },
);

/**
 * ICP payroll cost per ODOS SRF (lib/icpSrfSync.ts), for ODOS's pull. Same
 * bearer as the manpower snapshot; ODOS derives this URL from that one.
 */
router.get(
  "/integrations/odos/v1/icp-srf-costs",
  async (req, res): Promise<void> => {
    res.set("Cache-Control", "no-store");
    if (!isOdosBearer(req.get("authorization"))) {
      logger.warn("ODOS ICP snapshot request refused");
      res.status(401).json({ error: "invalid_token" });
      return;
    }
    res.json(await icpSrfSnapshot());
    kickOdosSync();
  },
);

/**
 * ECS payroll per worker month (lib/ecsSop.ts), for ODOS's pull. Same bearer;
 * ODOS derives this URL from the manpower one.
 */
router.get(
  "/integrations/odos/v1/ecs-payroll-months",
  async (req, res): Promise<void> => {
    res.set("Cache-Control", "no-store");
    if (!isOdosBearer(req.get("authorization"))) {
      logger.warn("ODOS ECS payroll snapshot request refused");
      res.status(401).json({ error: "invalid_token" });
      return;
    }
    if (!(await tablesReady("ecs_sop_worker_months", "ecs_sop_submissions"))) {
      res.json({ seq: 0, records: [] });
      return;
    }
    res.json(await workerMonthSnapshot());
    kickOdosSync();
  },
);

router.post(
  "/admin/odos-sync/test",
  requireAuth,
  requireSuperAdmin,
  async (_req, res): Promise<void> => {
    res.set("Cache-Control", "no-store");
    res.json(await pingOdos());
  },
);

router.post(
  "/admin/odos-sync/resend",
  requireAuth,
  requireSuperAdmin,
  async (_req, res): Promise<void> => {
    res.json({ queued: await resendAllToOdos() });
  },
);

router.post(
  "/admin/odos-sync/import",
  requireAuth,
  requireSuperAdmin,
  async (req, res): Promise<void> => {
    const parsed = odosImportSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: z.prettifyError(parsed.error) });
      return;
    }
    try {
      const result = await importOdosManpower(
        parsed.data.records,
        parsed.data.defaults,
        req.user!.id,
      );
      res.json(result);
      kickOdosSync(true);
    } catch (err) {
      if (err instanceof OdosImportError) {
        res.status(400).json({
          error: "Nothing was imported. Fix these records in the file and upload it again.",
          problems: err.problems,
        });
        return;
      }
      throw err;
    }
  },
);

export default router;
