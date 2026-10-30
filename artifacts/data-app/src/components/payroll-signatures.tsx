import type {
  PayrollSignature,
  PayrollWorkflow,
} from "@workspace/db/freelance-payroll";
import {
  PAYROLL_COMPANY_CHOP,
  payrollReviewRequired,
} from "@workspace/db/freelance-payroll";
export function PayrollSignatureBlock({
  label,
  signature,
  expected,
}: {
  label: string;
  signature?: PayrollSignature;
  /** Who is assigned to sign, shown until they do. */
  expected?: { name: string; position?: string } | null;
}) {
  return (
    <div className="min-w-0">
      <div className="relative h-28 flex items-center justify-center border-b border-slate-600 mb-2">
        {signature ? (
          <>
            <div className="min-w-0 w-full flex items-center justify-center">
              {signature.image ? (
                <img
                  src={signature.image}
                  alt={`${label}: ${signature.name}`}
                  className="max-h-24 max-w-[80%] object-contain"
                />
              ) : (
                <span className="text-lg font-bold italic text-blue-800">
                  Signed
                </span>
              )}
            </div>
            <img
              src={signature.chopImage ?? PAYROLL_COMPANY_CHOP}
              alt={`Company chop · ${label}`}
              className="pointer-events-none absolute inset-0 m-auto h-24 w-32 max-w-full object-contain"
            />
          </>
        ) : (
          <span className="text-slate-400 text-xs">Awaiting signature</span>
        )}
      </div>
      <p className="font-semibold">{label}</p>
      <p>
        {signature?.name ??
          (expected ? `Name: ${expected.name}` : "Name: ____________________")}
      </p>
      <p className="text-xs text-slate-600 break-words">
        {signature
          ? signature.position?.trim() || "Position not registered"
          : expected?.position?.trim()
            ? `Position: ${expected.position.trim()}`
            : "Position: __________________"}
      </p>
      <p className="mt-1">
        {signature
          ? new Date(signature.signedAt).toLocaleString("en-GB")
          : "Date: _____________________"}
      </p>
    </div>
  );
}
export function PayrollSignatures({
  workflow = {},
}: {
  workflow?: PayrollWorkflow;
}) {
  // No reviewer assigned: the batch has no review step, so no box for it.
  const review = payrollReviewRequired(workflow);
  return (
    <div className="space-y-4">
      <div className={`grid gap-6 ${review ? "grid-cols-3" : "grid-cols-2"}`}>
        <PayrollSignatureBlock
          label="Prepared by"
          signature={workflow.prepared}
        />
        {review && (
          <PayrollSignatureBlock
            label="Reviewed by"
            signature={workflow.reviewed}
            expected={workflow.assigned?.reviewer}
          />
        )}
        <PayrollSignatureBlock
          label="Approved by"
          signature={workflow.approved}
          expected={workflow.assigned?.approver}
        />
      </div>
      {workflow.finalised && (
        <p className="text-xs">
          Finalised by {workflow.finalised.name} on{" "}
          {new Date(workflow.finalised.signedAt).toLocaleString("en-GB")} · Sent
          for payment · Expected payment date:{" "}
          {workflow.finalised.expectedPaymentDate}
        </p>
      )}
    </div>
  );
}
