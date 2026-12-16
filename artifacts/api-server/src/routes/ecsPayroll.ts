import { Router } from "express";
import { ecsPath } from "@workspace/db/ecs-payroll";
import { requireModule } from "../middlewares/auth";
import { tablesReady } from "../lib/schemaReady";
import {
  isPayrollOperator,
  payrollErrors,
  PayrollError,
} from "../lib/ecsPayrollStore";
import activity from "./ecsPayrollActivity";
import work from "./ecsPayrollWork";
import cycles from "./ecsPayrollCycles";
import master from "./ecsPayrollMaster";
import sop from "./ecsSop";

const router = Router();
const payroll = Router();
router.use(ecsPath, requireModule("hr-administration"), payroll);
payroll.use(async (req, res, next) => {
  res.setHeader("Cache-Control", "private, no-store");
  if (!req.user!.id)
    throw new PayrollError(
      403,
      "Sign in with an approved account to open ECS payroll.",
    );
  if (
    !(await tablesReady(
      "ecs_payroll_contracts",
      "ecs_payroll_manpower",
      "ecs_payroll_assignments",
      "ecs_payroll_cycles",
      "ecs_payroll_documents",
      "ecs_payroll_audit",
      "ecs_payroll_notifications",
      "ecs_payroll_import_previews",
    ))
  ) {
    throw new PayrollError(
      503,
      "ECS payroll storage is unavailable. Apply the ECS payroll migration.",
    );
  }
  next();
});
payroll.get("/access", (req, res) =>
  res.json({ operator: isPayrollOperator(req.user!) }),
);
payroll.use(sop);
payroll.use(master);
payroll.use(cycles);
payroll.use(work);
payroll.use(activity);
payroll.use((_req, _res) => {
  throw new PayrollError(404, "ECS payroll endpoint not found.");
});
payroll.use(payrollErrors);
export default router;
