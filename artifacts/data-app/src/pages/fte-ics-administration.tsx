import { useEffect, lazy, Suspense } from "react";
import type { FteWorkflow } from "@/lib/auth-api";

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
  const preview = assigned && workflow?.developmentUrl;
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
      <main className="space-y-4 p-6">
        <h1 className="text-xl font-semibold">Payroll test workspace</h1>
        {preview ? (
          <a
            href={preview}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-block rounded bg-primary px-4 py-2 text-primary-foreground"
          >
            Open dummy payroll dashboard ↗
          </a>
        ) : (
          <p role="alert">
            The test link requires a workflow role and a configured Replit
            development origin.
          </p>
        )}
      </main>
    );
  if (!launch && TestWorkspace)
    return (
      <Suspense fallback={<p>Loading payroll…</p>}>
        <TestWorkspace embedded />
      </Suspense>
    );
  return (
    <main className="space-y-4 p-6">
      <h1 className="text-xl font-semibold">Payroll Review &amp; Approval</h1>
      {launch ? (
        <a
          href="/api/fte-ics/launch"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-block rounded bg-primary px-4 py-2 text-primary-foreground"
        >
          Open secure payroll dashboard ↗
        </a>
      ) : (
        <section className="space-y-4">
          {assigned ? (
            <>
              <h2 className="font-medium">Production payroll is locked</h2>
              <ul role="alert" className="list-disc pl-5 text-sm">
                {(workflow?.workspaceIssues?.length
                  ? workflow.workspaceIssues
                  : ["The production workspace has not been verified."]
                ).map((issue) => (
                  <li key={issue}>{issue}</li>
                ))}
              </ul>
              {workflow?.developmentUrl && (
                <a
                  href={workflow.developmentUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-block rounded bg-primary px-4 py-2 text-primary-foreground"
                >
                  Open Replit test dashboard ↗
                </a>
              )}
              <p className="text-sm text-muted-foreground">
                For dummy documents, use the development workspace at
                /fte-ics/preview. Test accounts and documents are separate from
                production.
              </p>
            </>
          ) : (
            <p role="alert">
              A payroll workflow role is required. Contact your administrator.
            </p>
          )}
        </section>
      )}
    </main>
  );
}
