import { Router, type IRouter } from "express";
import freelancePayrollRouter from "./freelancePayroll";
import ecsPayrollRouter from "./ecsPayroll";
import externalManpowerRouter from "./externalManpower";
import healthRouter from "./health";
import authRouter from "./auth";
import ssoAuthRouter from "./ssoAuth";
import devAuthRouter from "./devAuth";
import lenogIntegrationRouter from "./lenogIntegration";
import odosIntegrationRouter from "./odosIntegration";
import opexIntegrationRouter from "./opexIntegration";
import adminUsersRouter from "./adminUsers";
import companiesRouter from "./companies";
import subDepartmentsRouter from "./subDepartments";
import employeesRouter from "./employees";
import hrmsTrainingDirectoryRouter from "./hrmsTrainingDirectory";
import hrmsTrainingRouter from "./hrmsTraining";
import rrfWorkflowRouter from "./rrfWorkflow";
import recruitmentWorkflowRouter from "./recruitmentWorkflow";
import hrmsRecruitmentRouter from "./hrmsRecruitment";
import hrmsSurveyActionsRouter from "./hrmsSurveyActions";
import hrmsSurveyRouter from "./hrmsSurvey";
import hrmsTrainingAnalyticsRouter from "./hrmsTrainingAnalytics";
import hrmsDashboardRouter from "./hrmsDashboard";
import { requireAuth } from "../middlewares/auth";
import orgChartRouter from "./orgChart";
import tutorialRouter from "./tutorial";
import fteIcsRouter, { auditFteDenials } from "./fteIcs";

const router: IRouter = Router();
// Public — no session required. Sign-in and sign-out are only through Lenog
// (ssoAuth); devAuth adds a code-based way in that exists only in the dev
// preview — it is inert whenever NODE_ENV is "production".
router.use(healthRouter);
router.use(authRouter);
router.use(ssoAuthRouter);
router.use(devAuthRouter);
// Lenog's server-to-server calls carry their own Bearer JWT instead of a
// session; the admin test route in the same router guards itself.
router.use(lenogIntegrationRouter);
// ODOS pulls the external manpower table with its shared-secret Bearer
// token; the admin routes in the same router guard themselves.
router.use(odosIntegrationRouter);
// The Admin System's OPEX pulls approved FTE & ICS payroll totals with its own bearer key.
router.use(opexIntegrationRouter);
// Everything below requires an approved, authenticated user. View-only is
// enforced by each HRMS router's requireModule("hrms") gate.
router.use(["/admin/users/:id/fte-ics", "/fte-ics", "/auth/fte-ics-access"], auditFteDenials);
router.use(requireAuth);
router.use(fteIcsRouter);
router.use(orgChartRouter);
router.use(freelancePayrollRouter);
router.use(ecsPayrollRouter);
router.use(externalManpowerRouter);
router.use(adminUsersRouter);
router.use(companiesRouter);
router.use(subDepartmentsRouter);
router.use(employeesRouter);
router.use(hrmsTrainingRouter);
router.use(hrmsTrainingDirectoryRouter);
router.use(hrmsRecruitmentRouter);
router.use(recruitmentWorkflowRouter);
router.use(rrfWorkflowRouter);
router.use(hrmsSurveyRouter);
router.use(hrmsSurveyActionsRouter);
router.use(hrmsTrainingAnalyticsRouter);
router.use(hrmsDashboardRouter);
// Every signed-in user's own tutorial progress; no module gate, since the
// tutorial is open to everyone.
router.use(tutorialRouter);
export default router;
