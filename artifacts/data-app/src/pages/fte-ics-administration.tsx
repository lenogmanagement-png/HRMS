import { useEffect, lazy, Suspense } from "react";
import type { FteWorkflow } from "@/lib/auth-api";

const TestWorkspace = import.meta.env.DEV
  ? lazy(() => import("./fte-preview"))
  : null;

export default function FteIcsAdministration({
  workflow,
}: {
  workflow?: FteWorkflow;
}) {
  const assigned =
    workflow?.initiator || workflow?.reviewerDepartment || workflow?.ceo;
  const launch = !!assigned && workflow?.workspaceReady;
  useEffect(() => {
    // The certificate-bound workspace must be top-level on its own origin.
    if (launch && window.self === window.top)
      window.location.replace("/api/fte-ics/launch");
  }, [launch]);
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
        <p role="alert">
          {assigned
            ? "Payroll is locked pending secure workspace verification. Contact the payroll security team."
            : "A payroll workflow role is required. Contact your administrator."}
        </p>
      )}
    </main>
  );
}
