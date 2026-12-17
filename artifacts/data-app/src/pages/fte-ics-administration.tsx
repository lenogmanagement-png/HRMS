import { ClipboardCheck, FileSignature, FileText } from "lucide-react";
import { useCanWrite } from "@/components/module-scope";
import { Card, CardContent } from "@/components/ui/card";
import type { FteWorkflow } from "@/lib/auth-api";

export default function FteIcsAdministration({
  workflow,
}: {
  workflow?: FteWorkflow;
}) {
  const canWrite = useCanWrite();
  const roles = [
    {
      visible: workflow?.initiator,
      icon: FileText,
      title: "Payroll Initiator",
      description:
        canWrite && workflow?.canCreate
          ? "Prepare department summaries from Infotech PDFs, submit them to the HOD and correct returned versions."
          : "View your department submissions, status and returned comments.",
    },
    {
      visible: workflow?.reviewerDepartment,
      icon: ClipboardCheck,
      title: `HOD Review Inbox · ${workflow?.reviewerDepartment}`,
      description: canWrite
        ? "Review summaries across your assigned departments. Forward them or return them with mandatory comments."
        : "View only the summaries in your assigned departments.",
    },
    {
      visible: workflow?.ceo,
      icon: FileSignature,
      title: "CEO Approver",
      description: canWrite
        ? "Review assigned monthly batches and sign each department PDF before approval. Rejection requires a reason."
        : "View assigned monthly batches and the department summaries they contain.",
    },
  ].filter((role) => role.visible);

  return (
    <div className="w-full space-y-4 px-4 py-5 sm:px-6">
      <header>
        <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
          <FileSignature className="h-5 w-5 shrink-0" /> FTE &amp; ICS
          Administration
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          FTE &amp; ICS Payroll Document Review &amp; Approval
        </p>
      </header>
      {import.meta.env.DEV && <a className="block text-sm font-medium underline" href="/fte-ics/preview">Preview department assignments and HOD Review Inbox with sample data</a>}
      {roles.length > 0 &&
        (workflow?.workspaceReady ? (
          <a
            className="inline-flex rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
            href="/api/fte-ics/launch"
            target="_blank"
            rel="noopener noreferrer"
          >
            Open payroll workspace ↗
          </a>
        ) : (
          <p className="text-sm text-muted-foreground">
            The secure payroll workspace has not been configured for this
            environment.
          </p>
        ))}
      <Card>
        <CardContent className="p-6 text-sm">
          <h2 className="font-medium">Your workflow permissions</h2>
          {roles.length ? (
            <ul className="mt-2 divide-y">
              {roles.map(({ title, description, icon: Icon }) => (
                <li key={title} className="flex gap-3 py-3 last:pb-0">
                  <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                  <div>
                    <h3 className="font-medium">{title}</h3>
                    <p className="mt-1 text-muted-foreground">{description}</p>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-muted-foreground">
              No payroll workflow roles assigned.
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
