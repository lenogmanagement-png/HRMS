import type { PayrollRejection } from "@workspace/db/freelance-payroll";
const labels = {
  prepared: "Prepared by",
  reviewed: "Reviewed by",
  approved: "Approved by",
  finalisation: "Finalisation",
};
export function PayrollRejectionNotice({
  rejection,
}: {
  rejection?: PayrollRejection;
}) {
  if (!rejection) return null;
  return (
    <section
      className="my-3 rounded border border-red-300 bg-red-50 p-3 text-sm text-red-900"
      aria-label="Report rejection"
    >
      <p className="font-bold">REJECTED</p>
      <p className="mt-1 text-xs">
        {labels[rejection.step]} · Rejected by {rejection.name}
        {rejection.position ? ` (${rejection.position})` : ""} on{" "}
        {new Date(rejection.rejectedAt).toLocaleString("en-GB")}
      </p>
      <p className="mt-2 whitespace-pre-wrap break-words">
        <strong>Reason:</strong> {rejection.reason}
      </p>
    </section>
  );
}
