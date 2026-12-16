import { useQuery } from "@tanstack/react-query";
import { Bell, ClipboardList, FileCheck2 } from "lucide-react";
import { Link, useRoute } from "wouter";
import { ecsPath } from "@workspace/db/ecs-payroll";
import { useCanWrite } from "@/components/module-scope";
import {
  AuditTrail,
  Inbox,
  payrollTaskTrackerTitle,
  usePayrollInbox,
} from "@/components/ecs-payroll/activity";
import { EcsDashboard } from "@/components/ecs-payroll/dashboard";
import { EcsWorkspace } from "@/components/ecs-payroll/workspace";
import { EcsMaster } from "@/components/ecs-payroll/master";
import { SopHome, sopTitle, useSopInbox } from "@/components/ecs-payroll/sop";
import { SopSubmission } from "@/components/ecs-payroll/sop-submission";
import { ecsKey, ecsRequest } from "@/lib/ecs-payroll-api";

export default function EcsPayrollPage() {
  const [, route] = useRoute(`${ecsPath}/:view?/:id?`);
  const access = useQuery({
    queryKey: [...ecsKey, "access"],
    queryFn: () => ecsRequest<{ operator: boolean }>("/access"),
    refetchInterval: 60_000,
  });
  const canWrite = useCanWrite();
  const permission = access.error ? undefined : access.data;
  const inbox = usePayrollInbox(!!permission);
  const sopInbox = useSopInbox(!!permission);
  const sopCount =
    (sopInbox.data?.toReview ?? 0) +
    (sopInbox.data?.toApprove ?? 0) +
    (sopInbox.data?.returned ?? 0);
  const notificationCount =
    (inbox.data?.unread ?? 0) + (inbox.data?.reminders.length ?? 0);
  return (
    <div className="ecs-payroll-theme min-h-full bg-background text-foreground">
      <div className="mx-auto max-w-[1600px] space-y-5 p-4 sm:p-6">
        <header className="rounded-xl bg-[#123d32] px-6 py-6 text-white">
          <p className="text-sm text-emerald-100">External Administration</p>
          <h1 className="mt-1 flex items-center gap-2 text-2xl font-semibold">
            <ClipboardList className="size-6" /> ECS Payroll Process Tracking
          </h1>
        </header>
        <nav
          aria-label="ECS payroll"
          className="flex flex-wrap gap-4 text-sm font-medium"
        >
          <Link href={ecsPath} className="text-primary hover:underline">
            Dashboard
          </Link>
          {permission && (
            <Link
              href={`${ecsPath}/notifications`}
              className="inline-flex items-center gap-1 text-primary hover:underline"
            >
              <Bell className="size-4" /> {payrollTaskTrackerTitle}
              {notificationCount > 0 && ` (${notificationCount})`}
            </Link>
          )}
          {permission && (
            <Link
              href={`${ecsPath}/approvals`}
              className="inline-flex items-center gap-1 text-primary hover:underline"
            >
              <FileCheck2 className="size-4" /> {sopTitle}
              {sopCount > 0 && ` (${sopCount})`}
            </Link>
          )}
          {permission?.operator && (
            <Link
              href={`${ecsPath}/manpower`}
              className="text-primary hover:underline"
            >
              ECS Manpower Master List
            </Link>
          )}
        </nav>
        {access.error && (
          <p role="alert" className="text-destructive">
            {access.error.message}
          </p>
        )}
        {access.isPending && (
          <p className="text-sm text-muted-foreground">Loading ECS payroll…</p>
        )}
        {permission && !route?.view && (
          <EcsDashboard operator={permission.operator} canWrite={canWrite} />
        )}
        {permission && route?.view === "cycle" && route.id && (
          <EcsWorkspace id={route.id} canWrite={canWrite} />
        )}
        {permission && route?.view === "notifications" && (
          <Inbox canWrite={canWrite} />
        )}
        {permission && route?.view === "approvals" && (
          <SopHome canWrite={canWrite} />
        )}
        {permission && route?.view === "submission" && route.id && (
          <SopSubmission id={route.id} canWrite={canWrite} />
        )}
        {permission &&
          route?.view === "audit" &&
          (permission.operator ? (
            <AuditTrail />
          ) : (
            <p role="alert" className="text-destructive">
              Payroll HR access is required.
            </p>
          ))}
        {permission &&
          route?.view === "manpower" &&
          (permission.operator ? (
            <EcsMaster canWrite={canWrite} />
          ) : (
            <p role="alert" className="text-destructive">
              Payroll HR access is required.
            </p>
          ))}
      </div>
    </div>
  );
}
