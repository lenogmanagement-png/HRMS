import { Router, type IRouter } from "express";
import { isOpexBearer, opexPayrollSnapshot } from "../lib/opexPayroll";
import { tablesReady } from "../lib/schemaReady";
import { logger } from "../lib/logger";

/* FTE & ICS payroll totals for the Admin System's OPEX module (lib/opexPayroll.ts).

     GET /integrations/opex/v1/fte-ics-payroll — Admin System only, with
         Authorization: Bearer OPEX_PAYROLL_SECRET. The totals of every
         CEO-approved company report. Read only. */

const router: IRouter = Router();

router.get("/integrations/opex/v1/fte-ics-payroll", async (req, res): Promise<void> => {
  res.set("Cache-Control", "no-store");
  if (!isOpexBearer(req.get("authorization"))) {
    logger.warn("OPEX payroll request refused");
    res.status(401).json({ error: "invalid_token" });
    return;
  }
  if (!(await tablesReady("fte_ics_cycles", "fte_ics_ceo_rounds"))) {
    res.json({ version: 1, generatedAt: new Date().toISOString(), payrolls: [] });
    return;
  }
  res.json(await opexPayrollSnapshot());
});

export default router;
