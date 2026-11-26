import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText, Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { payrollMoney, PayrollField } from "./freelance-payroll-forms";
import { PayrollTableScroll } from "./payroll-table-scroll";
import { PayrollPaymentStatus } from "./payroll-payment-status";
import {
  getPayrollPaymentDate,
  payrollStepAssignee,
  payrollWorkflowStep,
  type PayrollDuplicateWarning,
} from "@workspace/db/freelance-payroll";
import {
  createPayrollBatch,
  fetchPayrollBatchHistory,
  fetchPayrollAssignableUsers,
  fetchPayrollEmailStatus,
  PayrollDuplicateError,
  sendPayrollTestEmail,
  type PayrollBatch,
  type PayrollRecord,
} from "@/lib/freelance-payroll-api";
import { useAuth } from "@/components/auth-provider";
import { useCanWrite } from "@/components/module-scope";
import { SearchSelect } from "@/components/search-select";
import {
  batchClosureActions,
  batchClosureLabels,
  PayrollBatchCloseDialog,
  PayrollDuplicateMatches,
  payrollBatchNumber,
} from "./payroll-batch-audit";

export { payrollBatchNumber } from "./payroll-batch-audit";
export function PayrollBatchReports({
  batches,
  onOpen,
}: {
  batches: PayrollBatch[];
  onOpen: (id: number) => void;
}) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const canWrite = useCanWrite();
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<"all" | "rejected" | "history">("all");
  const [closing, setClosing] = useState<PayrollBatch | null>(null);
  const history = useQuery({
    queryKey: ["payroll-batch-history"],
    queryFn: fetchPayrollBatchHistory,
    enabled: tab === "history",
  });
  const rejectedOnly = tab === "rejected";
  const rejectedBatches = batches.filter((batch) => batch.workflow.rejected);
  const shown = (rejectedOnly ? rejectedBatches : batches).filter((batch) =>
    `${payrollBatchNumber(batch.id)} ${batch.name} ${batch.preparedBy}`
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  const historical = history.data?.filter(({ id, name, closure }) =>
    `${payrollBatchNumber(id)} ${name} ${closure.name}`
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  return (
    <Card className="overflow-hidden shadow-sm">
      <div className="p-4 border-b space-y-2">
        <h2 className="text-sm font-semibold">Payroll batch reports</h2>
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Batch report status"
            className="flex flex-wrap gap-2"
          >
            <Button
              size="sm"
              variant={tab === "all" ? "default" : "outline"}
              aria-pressed={tab === "all"}
              onClick={() => setTab("all")}
            >
              All batches
            </Button>
            <Button
              size="sm"
              variant={rejectedOnly ? "default" : "outline"}
              aria-pressed={rejectedOnly}
              onClick={() => setTab("rejected")}
            >
              Rejected batches ({rejectedBatches.length})
            </Button>
            <Button
              size="sm"
              variant={tab === "history" ? "default" : "outline"}
              aria-pressed={tab === "history"}
              onClick={() => setTab("history")}
            >
              Batch history
            </Button>
          </div>
          <Input
            className="max-w-md"
            aria-label="Search batch reports"
            placeholder={
              tab === "history"
                ? "Search batch number, name or actor…"
                : "Search batch number, name or preparer…"
            }
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
      </div>
      {tab === "history" ? (
        <div className="divide-y">
          {history.isPending && (
            <p className="p-4 text-sm">Loading batch history…</p>
          )}
          {history.error && (
            <p role="alert" className="p-4 text-sm text-destructive">
              {history.error.message}
            </p>
          )}
          {historical?.length === 0 && (
            <p className="p-4 text-sm">No closed batches match your search.</p>
          )}
          {historical?.map(({ id, name, total, closure }) => (
            <div
              key={id}
              className="flex flex-wrap items-start justify-between gap-3 p-4 text-sm"
            >
              <div className="space-y-1">
                <p className="font-medium">
                  {payrollBatchNumber(id)} · {name} · {payrollMoney(total)}
                </p>
                <p>
                  {batchClosureLabels[closure.action]} by {closure.name} ·{" "}
                  {new Date(closure.at).toLocaleString("en-GB")}
                </p>
                <p className="whitespace-pre-wrap break-words">
                  {closure.reason}
                </p>
                {closure.financeReference && (
                  <p>Finance reference · {closure.financeReference}</p>
                )}
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => onOpen(id)}
                aria-label={`Show historical report ${payrollBatchNumber(id)}`}
              >
                Show report
              </Button>
            </div>
          ))}
        </div>
      ) : (
        <PayrollTableScroll label="Payroll batch reports table">
          <table className="w-full text-xs">
            <thead className="sticky top-0 z-10 bg-muted text-left">
              <tr>
                {[
                  "Batch",
                  "Report name",
                  "Created",
                  "Prepared by",
                  "Entries",
                  "Total (RM)",
                  "Current flow",
                  "Payment status",
                  "Expected payment date",
                  "Report",
                ].map((label) => (
                  <th key={label} className="px-4 py-3 whitespace-nowrap">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {shown.map((batch) => {
                const action = batch.closureAction;
                const permitted =
                  canWrite &&
                  action &&
                  (user?.role === "super_admin" ||
                    (user?.isPayrollHr && action === "deleted"));
                return (
                  <tr key={batch.id}>
                    <td className="px-4 py-3 font-semibold whitespace-nowrap">
                      {payrollBatchNumber(batch.id)}
                      {batch.sourceBatchId != null && (
                        <p className="font-normal text-muted-foreground">
                          From {payrollBatchNumber(batch.sourceBatchId)}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3 min-w-44">{batch.name}</td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {new Date(batch.createdAt).toLocaleString("en-GB")}
                    </td>
                    <td className="px-4 py-3">{batch.preparedBy}</td>
                    <td className="px-4 py-3">{batch.records.length}</td>
                    <td className="px-4 py-3 font-semibold whitespace-nowrap">
                      {payrollMoney(batch.total)}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {batch.workflow?.rejected ? (
                        <span className="font-semibold text-red-700 dark:text-red-300">
                          Rejected
                        </span>
                      ) : batch.workflow?.finalised ? (
                        "Finalised"
                      ) : (
                        <BatchStage batch={batch} />
                      )}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <PayrollPaymentStatus status={batch.paymentStatus} />
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {getPayrollPaymentDate(batch) ?? "Not set"}
                    </td>
                    <td className="px-4 py-3">
                      <Button
                        size="sm"
                        variant="outline"
                        aria-label={`${batch.workflow.rejected ? "View rejected batch" : "Show report"} ${payrollBatchNumber(batch.id)}`}
                        onClick={() => onOpen(batch.id)}
                      >
                        <FileText className="w-3.5 h-3.5 mr-1.5" />
                        {batch.workflow.rejected
                          ? "View rejected batch"
                          : "Show report"}
                      </Button>
                      {permitted && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="ml-1 text-destructive"
                          aria-label={`${batchClosureActions[action]} ${payrollBatchNumber(batch.id)}`}
                          onClick={() => setClosing(batch)}
                        >
                          {batchClosureActions[action]}
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </PayrollTableScroll>
      )}
      {tab !== "history" && !shown.length && (
        <p className="p-10 text-center text-sm text-muted-foreground">
          {rejectedOnly && !rejectedBatches.length
            ? "No rejected batches. Reports appear here when a batch is rejected and can be opened to check which entries are available for resubmission."
            : batches.length
              ? "No batch reports match your search."
              : "No batch reports yet. Select entries in Payroll Register, then choose Create batch report."}
        </p>
      )}
      {closing?.closureAction && (
        <PayrollBatchCloseDialog
          batch={closing}
          action={closing.closureAction}
          onClose={() => setClosing(null)}
          onSaved={async (saved) => {
            qc.setQueryData(["payroll-batch", saved.id], saved);
            await Promise.all([
              qc.invalidateQueries({ queryKey: ["freelance-payroll"] }),
              qc.invalidateQueries({ queryKey: ["payroll-batch-history"] }),
            ]);
            setClosing(null);
          }}
        />
      )}
    </Card>
  );
}
/** The step a batch is waiting on, and who it's waiting for if named. */
function BatchStage({ batch }: { batch: PayrollBatch }) {
  const next = payrollWorkflowStep(batch.workflow);
  const label = ["Prepared by", "Reviewed by", "Approved by", "Finalisation"][
    next
  ];
  const who =
    next === 1 || next === 2
      ? payrollStepAssignee(
          batch.workflow,
          next === 1 ? "reviewed" : "approved",
        )
      : null;
  return (
    <span>
      {label}
      {who && (
        <span className="block text-xs text-muted-foreground">
          Waiting for {who.name}
        </span>
      )}
    </span>
  );
}

export function PayrollBatchDialog({
  rows,
  defaultName,
  sourceBatchId,
  onCreated,
  onBusyChange,
  onClose,
}: {
  rows: PayrollRecord[];
  defaultName: string;
  sourceBatchId?: number;
  onCreated: (batch: PayrollBatch) => void | Promise<void>;
  onBusyChange?: (busy: boolean) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(defaultName);
  const [approverId, setApproverId] = useState<number | null>(null);
  const [reviewerId, setReviewerId] = useState<number | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [warning, setWarning] = useState<PayrollDuplicateWarning | null>(null);
  const [overrideReason, setOverrideReason] = useState("");
  const isRecovery = sourceBatchId !== undefined;
  const { user } = useAuth();
  const users = useQuery({
    queryKey: ["payroll-assignable-users"],
    queryFn: fetchPayrollAssignableUsers,
  });
  const email = useQuery({
    queryKey: ["payroll-email-status"],
    queryFn: fetchPayrollEmailStatus,
  });
  const [testing, setTesting] = useState<string | null>(null);
  const people = users.data ?? [];
  // Approver: Management only. Reviewer: anyone. Both must be able to sign.
  const approverOptions = people
    .filter((u) => u.isManagement)
    .map((u) => ({
      value: u.id,
      label: u.name,
      detail: u.position || undefined,
      disabledReason: u.blockedReason,
    }));
  const reviewerOptions = people.map((u) => ({
    value: u.id,
    label: u.name,
    detail:
      [u.position, u.isManagement ? "Management" : ""]
        .filter(Boolean)
        .join(" · ") || undefined,
    disabledReason: u.blockedReason,
  }));
  async function submit(override?: { token: string; reason: string }) {
    if (
      busy ||
      !name.trim() ||
      approverId === null ||
      (isRecovery && reviewerId === null)
    )
      return;
    setBusy(true);
    onBusyChange?.(true);
    setError("");
    try {
      const saved = await createPayrollBatch(
        name.trim(),
        rows,
        { approverId, reviewerId },
        sourceBatchId,
        override,
      );
      await onCreated(saved);
    } catch (err) {
      if (err instanceof PayrollDuplicateError) {
        setWarning(err.warning);
        setOverrideReason("");
      } else {
        setError(
          err instanceof Error ? err.message : "Could not create the batch.",
        );
      }
    } finally {
      setBusy(false);
      onBusyChange?.(false);
    }
  }
  function cancelWarning() {
    setWarning(null);
    setOverrideReason("");
    setError("");
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) {
          if (warning) cancelWarning();
          else onClose();
        }
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        {warning ? (
          <>
            <DialogHeader>
              <DialogTitle>Potential duplicate payroll detected</DialogTitle>
              <DialogDescription>
                {warning.canProceed
                  ? "Review the existing batches before creating this report. Enter a reason to proceed."
                  : "The selection changed or includes an entry that is already allocated. Return to the register and refresh the selection."}
              </DialogDescription>
            </DialogHeader>
            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                if (warning.canProceed && overrideReason.trim())
                  void submit({
                    token: warning.token,
                    reason: overrideReason.trim(),
                  });
              }}
            >
              <PayrollDuplicateMatches matches={warning.matches} />
              {warning.canProceed && (
                <label className="block space-y-1 text-sm">
                  <span>Override reason</span>
                  <Textarea
                    required
                    maxLength={2000}
                    disabled={busy}
                    value={overrideReason}
                    onChange={(event) => setOverrideReason(event.target.value)}
                  />
                </label>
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
                  onClick={cancelWarning}
                >
                  Cancel
                </Button>
                {warning.canProceed && (
                  <Button disabled={busy || !overrideReason.trim()}>
                    {busy ? "Saving…" : "Proceed Anyway"}
                  </Button>
                )}
              </div>
            </form>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>
                {isRecovery
                  ? "Create replacement batch"
                  : "Create payroll batch report"}
              </DialogTitle>
              <DialogDescription>
                {sourceBatchId !== undefined
                  ? `Submit the selected entries from ${payrollBatchNumber(sourceBatchId)}. This signs Prepared by and sends the new report to the assigned reviewer.`
                  : "Save the selected entries, then use Show report to prepare, review, approve and finalise the batch. Payment is set in Finalisation."}
              </DialogDescription>
            </DialogHeader>
            <form
              className="space-y-4"
              onSubmit={async (event) => {
                event.preventDefault();
                setTried(true);
                await submit();
              }}
            >
              <PayrollField label="Report name">
                <Input
                  aria-label="Batch report name"
                  required
                  maxLength={150}
                  value={name}
                  disabled={busy}
                  onChange={(event) => setName(event.target.value)}
                />
              </PayrollField>
              <div className="grid gap-3 sm:grid-cols-2">
                <PayrollField label="Approver * (Management)">
                  <SearchSelect
                    ariaLabel="Approver"
                    options={approverOptions}
                    value={approverId}
                    onChange={setApproverId}
                    disabled={busy || users.isLoading}
                    invalid={tried && approverId === null}
                    placeholder={
                      users.isLoading ? "Loading users…" : "Choose the approver"
                    }
                    searchPlaceholder="Search Management users…"
                    emptyText="No Management user matches. A super admin assigns the Management approval role under Users."
                  />
                </PayrollField>
                <PayrollField
                  label={isRecovery ? "Reviewer *" : "Reviewer (optional)"}
                >
                  <SearchSelect
                    ariaLabel="Reviewer"
                    options={reviewerOptions}
                    value={reviewerId}
                    onChange={setReviewerId}
                    clearable={!isRecovery}
                    invalid={tried && isRecovery && reviewerId === null}
                    disabled={busy || users.isLoading}
                    placeholder={
                      users.isLoading
                        ? "Loading users…"
                        : isRecovery
                          ? "Choose the reviewer"
                          : "No reviewer"
                    }
                    searchPlaceholder="Search users…"
                  />
                </PayrollField>
              </div>
              {tried && approverId === null && (
                <p role="alert" className="text-sm text-destructive">
                  Choose an approver.
                </p>
              )}
              {tried && isRecovery && reviewerId === null && (
                <p role="alert" className="text-sm text-destructive">
                  Choose a reviewer.
                </p>
              )}
              {error && (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              )}
              {users.error && (
                <p role="alert" className="text-sm text-destructive">
                  Could not load the user list: {(users.error as Error).message}
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                Only the people named here can sign Reviewed by and Approved by.
                {!isRecovery && reviewerId === null
                  ? " With no reviewer, the review step is left out and the batch goes straight to the approver."
                  : ""}
              </p>
              {email.data && (
                <div className="flex items-start gap-2 text-xs text-muted-foreground">
                  <Mail className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <div className="space-y-1">
                    <p>
                      {!email.data.configured
                        ? "Email notifications are off: email isn't set up for HRMS yet, so nobody will be emailed."
                        : isRecovery
                          ? "Submitting emails the reviewer. After review, the approver is emailed. You're emailed when it's approved or rejected."
                          : reviewerId === null
                            ? "Once you sign Prepared by, the approver is emailed. You're emailed when it's approved or rejected."
                            : "Once you sign Prepared by, the reviewer is emailed, then the approver after review. You're emailed when it's approved or rejected."}
                      {user?.role === "super_admin" &&
                        email.data.configured && (
                          <>
                            {" "}
                            <button
                              type="button"
                              className="text-primary hover:underline"
                              disabled={testing === "…"}
                              onClick={async () => {
                                setTesting("…");
                                try {
                                  setTesting(
                                    (await sendPayrollTestEmail()).message,
                                  );
                                } catch (e) {
                                  setTesting(
                                    e instanceof Error ? e.message : "Failed.",
                                  );
                                }
                              }}
                            >
                              Send me a test email
                            </button>
                          </>
                        )}
                    </p>
                    {testing && testing !== "…" && <p>{testing}</p>}
                  </div>
                </div>
              )}
              <p className="text-sm font-semibold">
                {rows.length} entries ·{" "}
                {payrollMoney(
                  rows.reduce((sum, row) => sum + Number(row.grandTotal), 0),
                )}
              </p>
              <div className="max-h-64 overflow-auto rounded border text-xs divide-y">
                {rows.map((row) => (
                  <div className="p-3 flex justify-between gap-4" key={row.id}>
                    <div>
                      <p className="font-medium">{row.details.name}</p>
                      <p className="text-muted-foreground">
                        {row.details.reference} · {row.details.month}/
                        {row.details.year}
                      </p>
                    </div>
                    <span>{payrollMoney(row.grandTotal)}</span>
                  </div>
                ))}
              </div>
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
                  disabled={
                    busy || !name.trim() || !rows.length || users.isLoading
                  }
                >
                  {busy
                    ? "Saving…"
                    : isRecovery
                      ? "Create and submit for review"
                      : "Save batch report"}
                </Button>
              </div>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
