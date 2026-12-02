import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { malaysiaToday } from "@workspace/db/calendar";
import {
  ecsPath,
  hasSubmittedRun,
  isDraft,
  rollup,
  trackerDeletionConfirmation,
  type Cycle,
  type CycleDetails,
} from "@workspace/db/ecs-payroll";
import { ecsKey, ecsRequest } from "@/lib/ecs-payroll-api";
import { Button } from "@/components/ui/button";
import { AuditTrail } from "./activity";
import { CycleConfigForm } from "./configuration";
import { EditDialog, type Editor, type SaveAction } from "./cycle-fields";
import { PostPayroll } from "./post-payroll";
import { Processing } from "./processing";
import { PrePayroll } from "./pre-payroll";
import {
  ActionForm,
  ErrorText,
  formString,
  Panel,
  ProgressBar,
  Status,
  TextField,
} from "./shared";

export function EcsWorkspace({
  id,
  canWrite,
}: {
  id: string;
  canWrite: boolean;
}) {
  const query = useQuery({
    queryKey: [...ecsKey, "cycle", id],
    queryFn: () =>
      ecsRequest<CycleDetails>(`/cycles/${encodeURIComponent(id)}`),
    refetchInterval: 60_000,
  });
  return (
    <>
      <Link
        href={ecsPath}
        className="text-sm font-medium text-primary hover:underline"
      >
        ← Back to payroll dashboard
      </Link>
      <ErrorText error={query.error} />
      {query.isPending && (
        <p className="text-sm text-muted-foreground">
          Loading contract payroll…
        </p>
      )}
      {!query.error && query.data && (
        <CycleContent key={id} details={query.data} canWrite={canWrite} />
      )}
    </>
  );
}

function CycleContent({
  details,
  canWrite,
}: {
  details: CycleDetails;
  canWrite: boolean;
}) {
  const { cycle } = details;
  const qc = useQueryClient();
  const [, navigate] = useLocation();
  const [showHistory, setShowHistory] = useState(false);
  const [editor, setEditor] = useState<Editor | null>(null);
  const close = () => setEditor(null);
  const editable =
    canWrite &&
    details.operator &&
    isDraft(cycle.state.workflow) &&
    !hasSubmittedRun(cycle);
  const save: SaveAction = async (command, attachment) => {
    const saved = await ecsRequest<Cycle>(
      `/cycles/${cycle.id}/actions`,
      "POST",
      { version: cycle.version, command, attachment },
    );
    qc.setQueryData<CycleDetails>(
      [...ecsKey, "cycle", String(cycle.id)],
      (previous) => previous && { ...previous, cycle: saved },
    );
    await qc.invalidateQueries({ queryKey: ecsKey });
  };
  useEffect(() => {
    const target = window.location.hash.slice(1);
    if (target === "pre" || target === "processing" || target === "post") {
      document.getElementById(target)?.scrollIntoView({ block: "start" });
    }
  }, [cycle.id]);
  const summary = details.operator
    ? rollup(cycle, malaysiaToday())
    : details.summary;
  const closed = cycle.state.workflow === "Closed";
  const canDelete =
    canWrite && details.operator && (!closed || details.canAuthorizeExceptions);
  return (
    <>
      <Panel
        title={`${cycle.contractNumber} · ${cycle.contractName} · ${cycle.period}`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-2">
            <Status value={summary.status} />
            <Status value={summary.workflow} />
          </div>
          {editable && (
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                setEditor({
                  title: "Configure payroll cycle",
                  description:
                    "Settings apply to this contract and payroll period.",
                  form: (
                    <CycleConfigForm
                      cycle={cycle}
                      users={details.users}
                      onConfig={async (config) => {
                        await save({ action: "configure", config });
                        close();
                      }}
                    />
                  ),
                })
              }
            >
              Cycle settings
            </Button>
          )}
          {canDelete && (
            <Button
              variant="destructive"
              size="sm"
              onClick={() => {
                const confirmation = trackerDeletionConfirmation(cycle);
                setEditor({
                  title: "Delete Payroll Tracker",
                  description: `${closed ? "Closed payroll tracker. " : ""}Contract ${cycle.contractNumber} · Payroll month ${cycle.period}. This permanently deletes the tracker and its associated records.`,
                  form: (
                    <ActionForm
                      label="Permanently delete tracker"
                      onSave={async (form) => {
                        const answer = formString(form, "confirmation");
                        if (answer !== confirmation)
                          throw new Error(
                            "Enter the exact contract number and payroll month.",
                          );
                        await ecsRequest(`/cycles/${cycle.id}`, "DELETE", {
                          version: cycle.version,
                          confirmation: answer,
                        });
                        void qc.invalidateQueries({
                          queryKey: ecsKey,
                          refetchType: "none",
                        });
                        close();
                        navigate(ecsPath);
                      }}
                    >
                      <TextField
                        label={`Type ${confirmation} to confirm deletion`}
                        name="confirmation"
                        required
                      />
                    </ActionForm>
                  ),
                });
              }}
            >
              Delete Payroll Tracker
            </Button>
          )}
        </div>
        <p className="text-sm text-muted-foreground">
          {cycle.projectCode && `${cycle.projectCode} · `}Cut-off{" "}
          {cycle.config.cutoffStart} to {cycle.config.cutoffEnd} · Timesheet
          deadline {cycle.config.deadline}
        </p>
        <div className="grid gap-4 md:grid-cols-3">
          <ProgressBar label="Pre-payroll" value={summary.pre} />
          <ProgressBar
            label="Payroll processing"
            value={summary.processing}
            color="bg-blue-600"
          />
          <ProgressBar
            label="Post-payroll"
            value={summary.post}
            color="bg-teal-600"
          />
        </div>
      </Panel>
      <PrePayroll
        details={details}
        editable={editable}
        save={save}
        summary={summary}
      />
      <Processing
        details={details}
        editable={editable}
        canWrite={canWrite}
        save={save}
        summary={summary}
      />
      <PostPayroll
        details={details}
        editable={
          canWrite && details.operator && cycle.state.workflow === "Approved"
        }
        save={save}
        summary={summary}
        canWrite={canWrite}
      />
      {details.operator && (
        <>
          <Button
            variant="outline"
            aria-expanded={showHistory}
            onClick={() => setShowHistory(!showHistory)}
          >
            {showHistory ? "Hide audit history" : "View audit history"}
          </Button>
          {showHistory && <AuditTrail cycleId={cycle.id} />}
        </>
      )}
      <EditDialog editor={editor} close={close} />
    </>
  );
}
