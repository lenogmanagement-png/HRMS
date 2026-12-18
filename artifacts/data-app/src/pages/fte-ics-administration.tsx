import { Route, Switch } from "wouter";
import type { FteWorkflow } from "@/lib/auth-api";
import { FtePage } from "@/components/fte-page";
import { CycleList } from "@/components/fte-ics/cycles";
import { CycleView } from "@/components/fte-ics/cycle";
import { ApprovedPayroll } from "@/components/fte-ics/approved";
import { StaffTracker } from "@/components/fte-ics/tracker";
import { Section } from "@/components/fte-ics/shared";

/* FTE & ICS Administration, nested under /fte-ics (App.tsx). */

export default function FteIcsAdministration({
  workflow,
  canWrite,
}: {
  workflow: FteWorkflow;
  canWrite: boolean;
}) {
  const seesAll = workflow.initiator || workflow.ceo;
  return (
    <Switch>
      <Route path="/cycles/:id">
        {(params) => (
          <FtePage>
            <CycleView id={params.id} />
          </FtePage>
        )}
      </Route>
      <Route path="/approved">
        <FtePage
          title="Approved Payroll"
          description="Every employee line from approved FTE & ICS payroll reports, by company, month and department."
        >
          <ApprovedPayroll />
        </FtePage>
      </Route>
      <Route path="/tracker">
        <FtePage
          title="Staff Payroll Tracker"
          description="Who is paid each month, checked against the Employee Directory."
        >
          {seesAll ? (
            <StaffTracker />
          ) : (
            <Section>
              <p className="text-sm text-muted-foreground">The staff tracker is for HR and the CEO.</p>
            </Section>
          )}
        </FtePage>
      </Route>
      <Route>
        <FtePage>
          <CycleList workflow={workflow} canWrite={canWrite} />
        </FtePage>
      </Route>
    </Switch>
  );
}
