import type { FteWorkflow } from "@/lib/auth-api";
import { Users } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";

export default function FteIcsAdministration({
  workflow,
}: {
  workflow?: FteWorkflow;
}) {
  const roles = [
    workflow?.initiator && "Payroll Initiator",
    workflow?.reviewerDepartment &&
      `HOD Reviewer · ${workflow.reviewerDepartment}`,
    workflow?.ceo && "CEO Approver",
  ].filter(Boolean);
  return (
    <div className="w-full space-y-4 px-4 py-5 sm:px-6">
      <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
        <Users className="h-5 w-5" /> FTE &amp; ICS Administration
      </h1>
      <Card>
        <CardContent className="p-6 text-sm text-muted-foreground">
          <h2 className="font-medium text-foreground">
            Your workflow permissions
          </h2>
          {roles.length ? (
            <ul className="mt-2 list-disc space-y-1 pl-5">
              {roles.map((role) => (
                <li key={String(role)}>{role}</li>
              ))}
            </ul>
          ) : (
            <p className="mt-2">No payroll workflow roles assigned.</p>
          )}
          {workflow?.canCreate && (
            <p className="mt-2">
              You can prepare and submit department summaries.
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
