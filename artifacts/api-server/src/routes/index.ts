import { Router, type IRouter } from "express";
import healthRouter from "./health";
import authRouter from "./auth";
import ssoAuthRouter from "./ssoAuth";
import adminUsersRouter from "./adminUsers";
import companiesRouter from "./companies";
import subDepartmentsRouter from "./subDepartments";
import employeesRouter from "./employees";
import hrmsTrainingRouter from "./hrmsTraining";
import hrmsRecruitmentRouter from "./hrmsRecruitment";
import hrmsSurveyRouter from "./hrmsSurvey";
import hrmsDashboardRouter from "./hrmsDashboard";
import { requireAuth, enforceViewOnly } from "../middlewares/auth";

const router: IRouter = Router();
// Public — no session required. Sign-in is only through Lenog (ssoAuth).
router.use(healthRouter);
router.use(authRouter);
router.use(ssoAuthRouter);
// Everything below requires an approved, authenticated user.
router.use(requireAuth);
router.use(enforceViewOnly);
router.use(adminUsersRouter);
router.use(companiesRouter);
router.use(subDepartmentsRouter);
router.use(employeesRouter);
router.use(hrmsTrainingRouter);
router.use(hrmsRecruitmentRouter);
router.use(hrmsSurveyRouter);
router.use(hrmsDashboardRouter);
export default router;
