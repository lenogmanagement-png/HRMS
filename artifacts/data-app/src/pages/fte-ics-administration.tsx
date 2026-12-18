import { useEffect, lazy, Suspense } from "react";
import type { FteWorkflow } from "@/lib/auth-api";
import { Button } from "@/components/ui/button";
import { FteNotice, FtePage } from "@/components/fte-page";

const TestWorkspace = import.meta.env.DEV
  ? lazy(() => import("./fte-preview"))
  : null;

export default function FteIcsAdministration({
  workflow,
  testOnly = false,
}: {
  testOnly?: boolean;
  workflow?: FteWorkflow;
}) {
  const assigned =
    workflow?.initiator || workflow?.reviewerDepartment || workflow?.ceo;
  const launch =
    !testOnly && !TestWorkspace && !!assigned && workflow?.workspaceReady;
  const preview = import.meta.env.DEV && assigned && workflow?.developmentUrl;
  useEffect(() => {
    if (testOnly && preview && window.self === window.top) {
      window.location.replace(preview);
      return;
    }
    // The certificate-bound workspace must be top-level on its own origin.
    if (launch && window.self === window.top)
      window.location.replace("/api/fte-ics/launch");
  }, [launch, preview, testOnly]);
  if (testOnly && !TestWorkspace)
    return (
      <FtePage title="Payroll test workspace">
        <FteNotice role={preview ? "status" : "alert"}>
          {preview ? (
            <Button asChild>
              <a href={preview} target="_blank" rel="noopener noreferrer">
                Open dummy payroll dashboard ↗
              </a>
            </Button>
          ) : (
            <p>
              The test link requires a workflow role and a configured Replit
              development origin.
            </p>
          )}
        </FteNotice>
      </FtePage>
    );
  if (!launch && TestWorkspace)
    return (
      <Suspense
        fallback={<p className="p-8 text-muted-foreground">Loading payroll…</p>}
      >
        <TestWorkspace embedded />
      </Suspense>
    );
  return (
    <FtePage>
      {launch ? (
        <FteNotice title="Secure payroll dashboard">
          <p className="text-muted-foreground">
            Payroll documents open in the separate secure workspace.
          </p>
          <Button asChild>
            <a
              href="/api/fte-ics/launch"
              target="_blank"
              rel="noopener noreferrer"
            >
              Open secure payroll dashboard ↗
            </a>
          </Button>
        </FteNotice>
      ) : assigned ? (
        <FteNotice title="Production payroll is locked">
          <ul role="alert" className="list-disc pl-5 space-y-1">
            {(workflow?.workspaceIssues?.length
              ? workflow.workspaceIssues
              : ["The production workspace has not been verified."]
            ).map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
        </FteNotice>
      ) : (
        <FteNotice role="alert">
          <p>A payroll workflow role is required. Contact your administrator.</p>
        </FteNotice>
      )}
    </FtePage>
  );
}
