import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { closePayrollBatch } from "@/lib/freelance-payroll-api";
import type {
  PayrollBatch,
  PayrollBatchClosureAction,
  PayrollDuplicateEntry,
  PayrollDuplicateMatch,
  PayrollDuplicateOverride,
} from "@workspace/db/freelance-payroll";
import { payrollMoney } from "./freelance-payroll-forms";

export const payrollBatchNumber = (id: number) =>
  `IC-${String(id).padStart(6, "0")}`;

export const batchClosureLabels = {
  deleted: "Deleted",
  cancelled: "Cancelled",
  reversed: "Reversed",
} as const;

export const batchClosureActions = {
  deleted: "Delete",
  cancelled: "Cancel batch",
  reversed: "Record reversal",
} as const;

function DuplicateEntry({ entry }: { entry: PayrollDuplicateEntry }) {
  return (
    <dl className="space-y-0.5">
      <div>
        <dt className="sr-only">Manpower</dt>
        <dd className="font-medium">{entry.name}</dd>
      </div>
      <div>
        <dt className="inline">Manpower ID / NRIC</dt>{" "}
        <dd className="inline">
          {entry.manpowerId} / {entry.nric || "Unavailable"}
        </dd>
      </div>
      <div>
        <dt className="inline">Amount</dt>{" "}
        <dd className="inline">{payrollMoney(entry.amount)}</dd>
      </div>
      <div>
        <dt className="inline">Target payment date</dt>{" "}
        <dd className="inline">{entry.targetDate ?? "Not set"}</dd>
      </div>
      <div>
        <dt className="inline">Contract / project</dt>{" "}
        <dd className="inline">{entry.category}</dd>
      </div>
      <div>
        <dt className="inline">Reference</dt>{" "}
        <dd className="inline">{entry.reference || "Not set"}</dd>
      </div>
      {entry.projectCode && (
        <div>
          <dt className="inline">Project code</dt>{" "}
          <dd className="inline">{entry.projectCode}</dd>
        </div>
      )}
      <div>
        <dt className="inline">Payroll period</dt>{" "}
        <dd className="inline">{entry.period}</dd>
      </div>
    </dl>
  );
}

export function PayrollDuplicateMatches({
  matches,
}: {
  matches: PayrollDuplicateMatch[];
}) {
  return (
    <ul className="max-h-72 divide-y overflow-auto rounded border text-sm">
      {matches.map(
        ({ selected, existing, batchId, status, differences, allocated }) => (
          <li
            key={`${selected.entryId}-${batchId}-${existing.entryId}`}
            className="space-y-2 p-3"
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <p className="mb-1 text-xs font-semibold text-muted-foreground">
                  Selected entry
                </p>
                <DuplicateEntry entry={selected} />
              </div>
              <div>
                <p className="mb-1 text-xs font-semibold">
                  {payrollBatchNumber(batchId)} · {status}
                </p>
                <DuplicateEntry entry={existing} />
              </div>
            </div>
            {differences.length > 0 && (
              <p className="font-medium text-amber-700 dark:text-amber-300">
                Differences · {differences.join(", ")}
              </p>
            )}
            {allocated && (
              <p className="text-destructive">
                This register entry is still allocated to{" "}
                {payrollBatchNumber(batchId)}.
              </p>
            )}
          </li>
        ),
      )}
    </ul>
  );
}

export function PayrollDuplicateAudit({
  override,
}: {
  override: PayrollDuplicateOverride;
}) {
  return (
    <details className="space-y-2 rounded border p-4 text-sm">
      <summary className="cursor-pointer font-semibold">
        Duplicate warning override
      </summary>
      <p>
        Confirmed by {override.name} ·{" "}
        {new Date(override.at).toLocaleString("en-GB")}
      </p>
      <p className="whitespace-pre-wrap break-words">{override.reason}</p>
      <PayrollDuplicateMatches matches={override.matches} />
    </details>
  );
}

export function PayrollBatchCloseDialog({
  batch,
  action,
  onClose,
  onSaved,
}: {
  batch: PayrollBatch;
  action: PayrollBatchClosureAction;
  onClose: () => void;
  onSaved: (batch: PayrollBatch) => Promise<void>;
}) {
  const [reason, setReason] = useState("");
  const [financeReference, setFinanceReference] = useState("");
  const [financeConfirmed, setFinanceConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const administrative = action !== "deleted";
  const actionLabel = batchClosureActions[action];
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{actionLabel} payroll report?</DialogTitle>
          <DialogDescription>
            The report will move to batch history. Entries still allocated to
            this report will return to the Payroll Register.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={async (event) => {
            event.preventDefault();
            if (
              busy ||
              !reason.trim() ||
              (administrative &&
                (!financeConfirmed || !financeReference.trim()))
            )
              return;
            setBusy(true);
            setError("");
            try {
              const saved = await closePayrollBatch(batch, {
                action,
                reason,
                ...(administrative && {
                  financeReference,
                  financeConfirmed: true,
                }),
              });
              await onSaved(saved);
            } catch (err) {
              setError(
                err instanceof Error
                  ? err.message
                  : "Could not close the report.",
              );
            } finally {
              setBusy(false);
            }
          }}
        >
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
            <dt>Batch number</dt>
            <dd className="font-medium">{payrollBatchNumber(batch.id)}</dd>
            <dt>Report name</dt>
            <dd className="font-medium">{batch.name}</dd>
            <dt>Number of manpower</dt>
            <dd>
              {
                new Set(
                  batch.records.map((record) => record.details.manpowerId),
                ).size
              }
            </dd>
            <dt>Total amount</dt>
            <dd>{payrollMoney(batch.total)}</dd>
          </dl>
          <label className="block space-y-1 text-sm">
            <span>{action === "deleted" ? "Deletion reason" : "Reason"}</span>
            <Textarea
              required
              maxLength={2000}
              value={reason}
              disabled={busy}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
          {administrative && (
            <>
              <label className="block space-y-1 text-sm">
                <span>Finance reference</span>
                <Input
                  required
                  maxLength={150}
                  value={financeReference}
                  disabled={busy}
                  onChange={(event) => setFinanceReference(event.target.value)}
                />
              </label>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  required
                  className="mt-1"
                  checked={financeConfirmed}
                  disabled={busy}
                  onChange={(event) =>
                    setFinanceConfirmed(event.target.checked)
                  }
                />
                {action === "reversed"
                  ? "Finance has completed the payment reversal and confirmed this batch can be released."
                  : "Finance has confirmed no payment was made and any payment instruction has been cancelled."}
              </label>
            </>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={onClose}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="destructive"
              disabled={
                busy ||
                !reason.trim() ||
                (administrative &&
                  (!financeConfirmed || !financeReference.trim()))
              }
            >
              {busy ? "Saving…" : actionLabel}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
