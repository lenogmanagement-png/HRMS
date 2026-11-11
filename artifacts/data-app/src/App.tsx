import {
  Switch,
  Route,
  Router as WouterRouter,
  Redirect,
  useRoute,
} from "wouter";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/not-found";
import { AppLayout } from "@/components/layout";
import { AuthProvider, useAuth } from "@/components/auth-provider";
import { ModuleScope } from "@/components/module-scope";
import type { ModuleKey } from "@/lib/auth-api";
import Login from "@/pages/login";
import DevLogin from "@/pages/dev-login";
import AccountStatus from "@/pages/account-status";
import AdminUsers from "@/pages/admin-users";
import HrmsEmployees from "@/pages/hrms-employees";
import HrmsReference from "@/pages/hrms-reference";
import HrmsAttrition from "@/pages/hrms-attrition";
import HrmsEndOfContract from "@/pages/hrms-end-of-contract";
import HrmsTraining from "@/pages/hrms-training";
import RrfChecklists from "@/pages/rrf-checklists";
import RecruitmentWorkflow from "@/pages/recruitment-workflow";
import HrmsRecruitment from "@/pages/hrms-recruitment";
import HrmsSatisfaction from "@/pages/hrms-satisfaction";
import HrmsDashboard from "@/pages/hrms-dashboard";
import HrmsOrganisationChart from "@/pages/hrms-organisation-chart";
import PayrollBatchWorkflow from "@/pages/payroll-batch-workflow";
import IndependantContractorPayroll from "@/pages/independant-contractor-payroll";
import DocumentSubmissionTracker from "@/pages/document-submission-tracker";
import ExternalManpower from "@/pages/external-manpower";
import ProjectLocations from "@/pages/project-locations";

import { queryClient } from "@/lib/query-client";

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
  component: () => React.JSX.Element;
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
  component: () => React.JSX.Element;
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
  if (user.moduleAccess.includes("hr-administration")) {
    return <Redirect to="/hr-administration/independant-contractor-payroll" />;
  }
  return <NotFound />;
}

function AuthenticatedRouter() {
  const [reportPopup] = useRoute(
    "/hr-administration/payroll-batches/:id/report",
  );
  if (reportPopup)
    return (
      <Route path="/hr-administration/payroll-batches/:id/report">
        <ModuleRoute
          moduleKey="hr-administration"
          component={PayrollBatchWorkflow}
        />
      </Route>
    );
  return (
    <AppLayout>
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
        <Route path="/hrms/recruitment/checklists"><ModuleRoute moduleKey="hrms" component={RrfChecklists}/></Route>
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
          <Redirect to="/hr-administration/independant-contractor-payroll" />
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
    </AppLayout>
  );
}

function RootRouter() {
  const { status } = useAuth();

  if (status === "checking") {
    return (
      <div className="min-h-screen flex items-center justify-center text-muted-foreground">
        Loading…
      </div>
    );
  }

  return status === "signed-in" ? <AuthenticatedRouter /> : <PublicRouter />;
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
          <AuthProvider>
            <RootRouter />
          </AuthProvider>
        </WouterRouter>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
