import { FTE_PATH, useFteAccess } from "@/hooks/use-fte-access";
import {
  Switch,
  Route,
  Router as WouterRouter,
  Redirect,
  useRoute,
} from "wouter";
import { lazy, Suspense } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/not-found";
import { AppLayout } from "@/components/layout";
import { AuthProvider, useAuth } from "@/components/auth-provider";
import { ModuleScope, FteScope } from "@/components/module-scope";
import { TutorialProvider } from "@/tutorial/tutorial-provider";
import type { ModuleKey } from "@/lib/auth-api";
import Login from "@/pages/login";
import DevLogin from "@/pages/dev-login";
import AccountStatus from "@/pages/account-status";

import { queryClient } from "@/lib/query-client";

// Each page loads on first visit instead of all up front, so sign-in and the
// first page are not held up by every other page (and by xlsx and jspdf,
// which only some pages use).
const AdminUsers = lazy(() => import("@/pages/admin-users"));
const HrmsEmployees = lazy(() => import("@/pages/hrms-employees"));
const HrmsReference = lazy(() => import("@/pages/hrms-reference"));
const HrmsAttrition = lazy(() => import("@/pages/hrms-attrition"));
const HrmsEndOfContract = lazy(() => import("@/pages/hrms-end-of-contract"));
const HrmsTraining = lazy(() => import("@/pages/hrms-training"));
const RrfChecklists = lazy(() => import("@/pages/rrf-checklists"));
const RecruitmentWorkflow = lazy(() => import("@/pages/recruitment-workflow"));
const HrmsRecruitment = lazy(() => import("@/pages/hrms-recruitment"));
const HrmsSatisfaction = lazy(() => import("@/pages/hrms-satisfaction"));
const HrmsDashboard = lazy(() => import("@/pages/hrms-dashboard"));
const HrmsOrganisationChart = lazy(
  () => import("@/pages/hrms-organisation-chart"),
);
const PayrollBatchWorkflow = lazy(
  () => import("@/pages/payroll-batch-workflow"),
);
const FteIcsAdministration = lazy(() => import("@/pages/fte-ics-administration"));
const IndependantContractorPayroll = lazy(
  () => import("@/pages/independant-contractor-payroll"),
);
const DocumentSubmissionTracker = lazy(
  () => import("@/pages/document-submission-tracker"),
);
const ExternalManpower = lazy(() => import("@/pages/external-manpower"));
const EcsPayroll = lazy(() => import("@/pages/ecs-payroll"));
const ProjectLocations = lazy(() => import("@/pages/project-locations"));

// Where a signed-out visitor was headed, so Lenog brings them back there.
// The full browser path, base included, because the server redirects to it
// as-is once sign-in completes.
function currentReturnTo(): string {
  const path = `${window.location.pathname}${window.location.search}`;
  return path === import.meta.env.BASE_URL
    ? ""
    : `?returnTo=${encodeURIComponent(path)}`;
}

// Routes reachable without a signed-in session. Sign-in is only through
// Lenog, so /login hands straight over to it. /dev-login is the development
// preview's code-based way in — the server refuses it in production, so on
// the published site the page only says so.
function PublicRouter() {
  return (
    <Switch>
      <Route path="/login" component={Login} />
      <Route path="/dev-login" component={DevLogin} />
      <Route path="/account-status" component={AccountStatus} />
      <Route>
        <Redirect to={`/login${currentReturnTo()}`} />
      </Route>
    </Switch>
  );
}

// Routes that require role = super_admin on top of being signed in.
function SuperAdminRoute({
  component: Component,
}: {
  component: React.ComponentType;
}) {
  const { user } = useAuth();
  if (user?.role !== "super_admin") return <NotFound />;
  return <Component />;
}

// Frontend mirror of `hasModuleAccess` on the server. A user whose
// moduleAccess has never been set by a super admin keeps full access.
function ModuleRoute({
  moduleKey,
  component: Component,
}: {
  moduleKey: ModuleKey;
  component: React.ComponentType;
}) {
  const { user } = useAuth();
  if (!user) return <NotFound />;
  const allowed =
    user.role === "super_admin" ||
    (user.role === "hr_super_admin" && moduleKey === "hrms") ||
    user.moduleAccess == null ||
    user.moduleAccess.includes(moduleKey);
  if (!allowed) return <NotFound />;
  return (
    <ModuleScope moduleKey={moduleKey}>
      <Component />
    </ModuleScope>
  );
}

function HomeRedirect() {
  const { user } = useAuth();
  if (!user) return <NotFound />;
  if (
    user.role === "super_admin" ||
    user.role === "hr_super_admin" ||
    user.moduleAccess == null ||
    user.moduleAccess.includes("hrms")
  ) {
    return <Redirect to="/hrms/dashboard" />;
  }
  return <AdministrationHome />;
}

function AdministrationHome() {
  const { user } = useAuth();
  if (!user) return <NotFound />;
  if (user.role === "super_admin" || user.moduleAccess == null || user.moduleAccess.includes("hr-administration")) {
    return <Redirect to="/hr-administration/independant-contractor-payroll" />;
  }
  return <FteFallback />;
}

function FteUnavailable() {
  return (
    <p role="alert" className="p-8 text-muted-foreground">
      FTE &amp; ICS access could not be verified. Please try again later.
    </p>
  );
}

function FteFallback() {
  const { loading, allowed, unavailable } = useFteAccess();
  if (loading) return <PageLoading />;
  if (unavailable) return <FteUnavailable />;
  return allowed ? <Redirect to={FTE_PATH} /> : <NotFound />;
}

function FteRoute({testOnly = false}: {testOnly?: boolean}) {
  const { loading, allowed, mode, workflow, unavailable } = useFteAccess(true);
  if (loading) return <PageLoading />;
  if (unavailable) return <FteUnavailable />;
  if (!allowed) return <NotFound />;
  return (
    <FteScope canWrite={mode === "edit"}>
      <FteIcsAdministration workflow={workflow} testOnly={testOnly} />
    </FteScope>
  );
}

// Development only: the synthetic test workspace, inside the normal layout so
// the sidebar stays. Open to any signed-in tester, as the sidebar link is.
function FteTestRoute() {
  if (!FtePreview) return <FteRoute testOnly />;
  return <FtePreview embedded />;
}

function PageLoading() {
  return <div className="p-8 text-muted-foreground">Loading…</div>;
}

function AuthenticatedRouter() {
  const [reportPopup] = useRoute(
    "/hr-administration/payroll-batches/:id/report",
  );
  if (reportPopup)
    return (
      <Suspense fallback={<PageLoading />}>
        <Route path="/hr-administration/payroll-batches/:id/report">
          <ModuleRoute
            moduleKey="hr-administration"
            component={PayrollBatchWorkflow}
          />
        </Route>
      </Suspense>
    );
  return (
    <AppLayout>
      <Suspense fallback={<PageLoading />}>
        <Switch>
          <Route path="/">
            <HomeRedirect />
          </Route>
          <Route path="/hrms/dashboard">
            <ModuleRoute moduleKey="hrms" component={HrmsDashboard} />
          </Route>
          <Route path="/hrms/employees">
            <ModuleRoute moduleKey="hrms" component={HrmsEmployees} />
          </Route>
          <Route path="/hrms/organisation-chart">
            <ModuleRoute moduleKey="hrms" component={HrmsOrganisationChart} />
          </Route>
          <Route path="/hrms/attrition">
            <ModuleRoute moduleKey="hrms" component={HrmsAttrition} />
          </Route>
          <Route path="/hrms/end-of-contract">
            <ModuleRoute moduleKey="hrms" component={HrmsEndOfContract} />
          </Route>
          <Route path="/hrms/reference">
            <ModuleRoute moduleKey="hrms" component={HrmsReference} />
          </Route>
          <Route path="/hrms/training">
            <ModuleRoute moduleKey="hrms" component={HrmsTraining} />
          </Route>
          <Route path="/hrms/recruitment/checklists">
            <ModuleRoute moduleKey="hrms" component={RrfChecklists} />
          </Route>
          <Route path="/hrms/recruitment/:section/:id?">
            <ModuleRoute moduleKey="hrms" component={RecruitmentWorkflow} />
          </Route>
          <Route path="/hrms/recruitment">
            <ModuleRoute moduleKey="hrms" component={HrmsRecruitment} />
          </Route>
          <Route path="/hrms/satisfaction">
            <ModuleRoute moduleKey="hrms" component={HrmsSatisfaction} />
          </Route>
          <Route path="/admin/users">
            <SuperAdminRoute component={AdminUsers} />
          </Route>
          <Route path="/hr-administration">
            <AdministrationHome />
          </Route>
          <Route path="/hr-administration/fte-ics">
            <Redirect to={FTE_PATH} replace />
          </Route>
          <Route path="/fte-ics/preview">
            <FteTestRoute />
          </Route>
          <Route path={FTE_PATH}>
            <FteRoute />
          </Route>
          <Route path="/hr-administration/independant-contractor-payroll">
            <ModuleRoute
              moduleKey="hr-administration"
              component={IndependantContractorPayroll}
            />
          </Route>
          <Route path="/hr-administration/external/document-submissions">
            <ModuleRoute
              moduleKey="hr-administration"
              component={DocumentSubmissionTracker}
            />
          </Route>
          <Route path="/hr-administration/external/manpower">
            <ModuleRoute
              moduleKey="hr-administration"
              component={ExternalManpower}
            />
          </Route>
          <Route path="/hr-administration/external/project-locations">
            <ModuleRoute
              moduleKey="hr-administration"
              component={ProjectLocations}
            />
          </Route>
          <Route path="/hr-administration/external/payroll-process-tracking/:view?/:id?">
            <ModuleRoute moduleKey="hr-administration" component={EcsPayroll} />
          </Route>
          {/* Signed-in users hitting /login etc. just land on the dashboard. */}
          <Route path="/login">
            <Redirect to="/" />
          </Route>
          <Route path="/dev-login">
            <Redirect to="/" />
          </Route>
          <Route path="/account-status">
            <Redirect to="/" />
          </Route>
          <Route component={NotFound} />
        </Switch>
      </Suspense>
    </AppLayout>
  );
}

const FtePreview = import.meta.env.DEV ? lazy(() => import("@/pages/fte-preview")) : null;

function RootRouter() {
  const [preview] = useRoute("/fte-ics/preview");
  const { status } = useAuth();

  if (status === "checking") {
    return (
      <div className="min-h-screen flex items-center justify-center text-muted-foreground">
        Loading…
      </div>
    );
  }

  // Signed out, the test link on the sign-in page opens the test workspace on
  // its own. Signed in, AuthenticatedRouter shows it inside the layout.
  if (preview && FtePreview && status !== "signed-in")
    return (
      <Suspense fallback={<PageLoading />}>
        <FtePreview />
      </Suspense>
    );

  return status === "signed-in" ? <AuthenticatedRouter /> : <PublicRouter />;
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
          <AuthProvider>
            {/* Inside auth (it needs the signed-in person) and around
                everything else: during a lesson it swaps in the tutorial
                account and remounts the app on dummy data. */}
            <TutorialProvider>
              <RootRouter />
            </TutorialProvider>
          </AuthProvider>
        </WouterRouter>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
