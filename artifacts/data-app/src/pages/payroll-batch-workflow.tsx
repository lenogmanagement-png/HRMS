import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useParams } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { useAuth } from "@/components/auth-provider";
import { useCanWrite } from "@/components/module-scope";
import {
  fetchPayrollBatch,
  signPayrollBatch,
  finalisePayrollBatch,
  confirmPayrollBatchPayment,
  rejectPayrollBatch,
  type PayrollBatch,
} from "@/lib/freelance-payroll-api";
import {
  PAYROLL_MONTHS,
  PAYROLL_SIGNING_STEPS,
  getPayrollPaymentDate,
  payrollReviewRequired,
  payrollStepAssignee,
  payrollWorkflowStep,
} from "@workspace/db/freelance-payroll";
import { PayrollReportContent } from "@/components/freelance-payroll-report";
import {
  PayrollBatchDialog,
  payrollBatchNumber,
} from "@/components/freelance-payroll-batches";
import {
  batchClosureLabels,
  PayrollDuplicateAudit,
} from "@/components/payroll-batch-audit";
import { payrollMoney } from "@/components/freelance-payroll-forms";
import { PayrollTableScroll } from "@/components/payroll-table-scroll";
import { PayrollRejectionNotice } from "@/components/payroll-rejection-notice";
import { IcpBatchMarginPanel } from "@/components/icp-srf";
import { printArea } from "@/lib/print-utils";
import logo from "@assets/logo_lenog_1783142058982.jpeg?inline";

const labels = ["Prepared by", "Reviewed by", "Approved by", "Finalisation"];
const batchReportUrl = (id: number) =>
  `${import.meta.env.BASE_URL}hr-administration/payroll-batches/${id}/report`;

export default function PayrollBatchWorkflow() {
  const id = Number(useParams<{ id: string }>().id);
  return (
    <PayrollBatchWorkflowContent
      id={id}
      onClose={() =>
        window.location.assign(
          `${import.meta.env.BASE_URL}hr-administration/independant-contractor-payroll`,
        )
      }
    />
  );
}

export function PayrollBatchWorkflowContent({
  id,
  onClose,
  onBusyChange,
  onOpenBatch,
}: {
  id: number;
  onClose: () => void;
  onBusyChange?: (busy: boolean) => void;
  onOpenBatch?: (id: number) => void;
}) {
  const qc = useQueryClient(),
    { user } = useAuth(),
    canWrite = useCanWrite();
  const query = useQuery({
    queryKey: ["payroll-batch", id],
    queryFn: () => fetchPayrollBatch(id),
    enabled: Number.isInteger(id) && id > 0,
    refetchInterval: 5000,
  });
  const [page, setPage] = useState<number | null>(null),
    [date, setDate] = useState(""),
    [completedDate, setCompletedDate] = useState("");
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [rejectError, setRejectError] = useState("");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);
  if (!Number.isInteger(id) || id < 1)
    return <p className="p-8">Invalid report.</p>;
  if (query.isLoading) return <p className="p-8">Loading report…</p>;
  if (!query.data)
    return (
      <div className="p-8 space-y-3">
        <p role="alert">{query.error?.message ?? "Report not found."}</p>
        <Button onClick={() => query.refetch()}>Retry</Button>
      </div>
    );
  const batch = query.data,
    workflow = batch.workflow ?? {},
    next = payrollWorkflowStep(workflow),
    current = page ?? next;
  // With no reviewer assigned, Reviewed by isn't part of this batch at all.
  const flows = payrollReviewRequired(workflow) ? [0, 1, 2, 3] : [0, 2, 3];
  const position = Math.max(0, flows.indexOf(current));
  const signed =
    current < 3 ? workflow[PAYROLL_SIGNING_STEPS[current]] : undefined;
  const rejected = workflow.rejected;
  // The person named for Reviewed by / Approved by, if the batch names one.
  const assignee =
    current === 1 || current === 2
      ? payrollStepAssignee(workflow, PAYROLL_SIGNING_STEPS[current])
      : null;
  const isAssignee = !!assignee && assignee.userId === user?.id;
  const allowed =
    canWrite &&
    !rejected &&
    (assignee
      ? isAssignee && (current !== 2 || Boolean(user?.isManagement))
      : current === 2
        ? Boolean(user?.isManagement)
        : current === 3
          ? Boolean(user?.isPayrollHr)
          : true);
  const done = Boolean(workflow.finalised);
  const paymentDone = batch.paymentStatus === "DONE";
  const payment = {
    paymentStatus: batch.paymentStatus,
    paymentDate: getPayrollPaymentDate(batch),
  };
  const canReject =
    allowed &&
    !busy &&
    !done &&
    !rejected &&
    current === next &&
    batch.paymentStatus !== "DONE";
  const payrollReference = payrollBatchNumber(batch.id);
  const title = `${payrollReference} · ${batch.name}`;
  const report = (
    <PayrollReportContent
      rows={batch.records}
      preparedBy={batch.preparedBy}
      preparedOn={batch.createdAt}
      title={batch.name}
      payrollReference={payrollReference}
      payment={payment}
      workflow={workflow}
      preview
    />
  );
  const override = workflow.duplicateOverride;
  if (workflow.closure) {
    const closure = workflow.closure;
    return (
      <div className="space-y-4 p-4">
        <header className="flex items-start justify-between gap-3">
          <div>
            <h2 className="font-semibold">{title}</h2>
            <p className="text-sm">
              {batchClosureLabels[closure.action]} by {closure.name} ·{" "}
              {new Date(closure.at).toLocaleString("en-GB")}
            </p>
            <p className="whitespace-pre-wrap break-words text-sm">
              {closure.reason}
            </p>
            {closure.financeReference && (
              <p className="text-sm">
                Finance reference · {closure.financeReference}
              </p>
            )}
          </div>
          <Button variant="outline" onClick={onClose}>
            Close report
          </Button>
        </header>
        <PayrollRejectionNotice rejection={workflow.rejected} />
        {override && <PayrollDuplicateAudit override={override} />}
        <Card className="overflow-hidden">{report}</Card>
      </div>
    );
  }
  async function act() {
    setBusy(true);
    setError("");
    try {
      const saved =
        current === 3
          ? done
            ? await confirmPayrollBatchPayment(batch, completedDate)
            : await finalisePayrollBatch(batch, date)
          : await signPayrollBatch(batch, PAYROLL_SIGNING_STEPS[current]);
      qc.setQueryData(["payroll-batch", id], saved);
      // Follow the batch to whichever step is next (Reviewed by may be skipped).
      setPage(current === 3 ? 3 : null);
      await qc.invalidateQueries({ queryKey: ["freelance-payroll"] });
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "Could not save this step.",
      );
      await query.refetch();
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="bg-muted/20 p-4 pt-10 sm:p-6 sm:pt-10 space-y-4">
      <header className="flex flex-wrap justify-between items-center gap-3">
        <div>
          <h1 className="text-xl font-semibold">{title}</h1>
          {batch.sourceBatchId != null && (
            <p className="text-sm text-muted-foreground">
              Original batch{" "}
              <BatchHistoryLink id={batch.sourceBatchId} onOpen={onOpenBatch} />
            </p>
          )}
          <p className="text-sm text-muted-foreground">
            {rejected
              ? "Rejected"
              : done
                ? paymentDone
                  ? "Finalised · Done"
                  : "Sent for payment · Pending"
                : `Flow ${position + 1} of ${flows.length} · ${labels[current]}`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={busy}
            onClick={async () => {
              setError("");
              setBusy(true);
              try {
                const { createPayrollPdf, payrollPdfFileName } =
                  await import("@/lib/freelance-payroll-pdf");
                await createPayrollPdf(
                  batch.records,
                  batch.preparedBy,
                  batch.name,
                  batch.createdAt,
                  payment,
                  workflow,
                  { logo, payrollReference },
                ).save(payrollPdfFileName(title), { returnPromise: true });
              } catch (error) {
                setError(
                  error instanceof Error
                    ? error.message
                    : "Could not download PDF.",
                );
              } finally {
                setBusy(false);
              }
            }}
          >
            Download PDF
          </Button>
          <Button
            variant="outline"
            onClick={() =>
              printArea("payroll-summary", { isolate: true, fileName: title })
            }
          >
            Print
          </Button>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Close report
          </Button>
        </div>
      </header>
      <div className="grid grid-cols-[6rem_minmax(0,1fr)] sm:grid-cols-[13rem_minmax(0,1fr)] gap-3 sm:gap-4 items-start">
        <nav
          aria-label="Report flows"
          className="sticky top-0 flex flex-col gap-2 rounded-lg border bg-background p-2 shadow-sm"
        >
          <p className="px-1 py-2 text-xs font-semibold text-muted-foreground">
            Report flows
          </p>
          {flows.map((index, n) => (
            <Button
              key={index}
              className="h-auto min-h-12 w-full justify-start whitespace-normal px-2 py-3 text-left text-xs leading-snug sm:px-3 sm:text-sm"
              variant={current === index ? "default" : "outline"}
              disabled={busy}
              aria-current={current === index ? "step" : undefined}
              onClick={() => {
                setPage(index);
                setError("");
              }}
            >
              {n + 1}. {labels[index]}
              {index < next || (index === 3 && done) ? " ✓" : ""}
            </Button>
          ))}
        </nav>
        <div className="min-w-0 space-y-4">
          {override && <PayrollDuplicateAudit override={override} />}
          {rejected && (
            <RejectedBatchRecovery
              batch={batch}
              canRecover={canWrite && Boolean(user?.isPayrollHr)}
              onOpenBatch={onOpenBatch}
              onBusyChange={setBusy}
            />
          )}
          <IcpBatchMarginPanel batchId={batch.id} />
          <Card className="min-w-0 overflow-hidden">{report}</Card>
          <Card className="p-4 space-y-3">
            <h2 className="font-semibold">
              Flow {position + 1}: {labels[current]}
            </h2>
            {rejected ? (
              <p className="text-sm font-medium text-red-700 dark:text-red-300">
                This report has been rejected. Further signing and payment are
                blocked.
              </p>
            ) : current < 3 ? (
              <>
                <p className="text-sm text-muted-foreground">
                  {signed
                    ? `Signed by ${signed.name} on ${new Date(signed.signedAt).toLocaleString("en-GB")}.`
                    : assignee && !isAssignee
                      ? `Assigned to ${assignee.name}. Only they can sign or reject this step.`
                      : !assignee && current === 2
                        ? "Management approval role is required to sign this step."
                        : "Review the report above, then sign with your registered signature. If none is registered, a Signed stamp will be used."}
                </p>
              </>
            ) : paymentDone ? (
              <p className="text-sm">
                Payment completed on {batch.paymentDate}
                {workflow.paymentConfirmed &&
                  ` · Confirmed by ${workflow.paymentConfirmed.name}`}
              </p>
            ) : (
              <form
                className="flex flex-wrap items-end gap-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (
                    !busy &&
                    allowed &&
                    next === 3 &&
                    (done ? completedDate : date)
                  )
                    act();
                }}
              >
                <label className="text-sm font-medium space-y-1 block">
                  {done ? "Completed payment date" : "Expected payment date"}
                  <Input
                    aria-label={
                      done ? "Completed payment date" : "Expected payment date"
                    }
                    type="date"
                    required
                    disabled={busy || !allowed || next !== 3}
                    value={done ? completedDate : date}
                    onChange={(event) =>
                      (done ? setCompletedDate : setDate)(event.target.value)
                    }
                  />
                </label>
                <Button
                  disabled={
                    busy ||
                    !allowed ||
                    next !== 3 ||
                    !(done ? completedDate : date)
                  }
                >
                  {busy
                    ? "Saving…"
                    : done
                      ? "Confirm Payment"
                      : "Send for Payment"}
                </Button>
                <p className="w-full text-xs text-muted-foreground">
                  {done
                    ? `Sent for payment. Expected payment date: ${workflow.finalised!.expectedPaymentDate}. Confirm only after payment has been completed.`
                    : "Send for Payment records the expected date. Payroll stays Pending until payment is confirmed."}
                </p>
              </form>
            )}
            <div className="flex flex-wrap gap-2">
              {!rejected && current < 3 && (
                <Button
                  disabled={
                    busy ||
                    !allowed ||
                    Boolean(signed) ||
                    next !== current ||
                    done
                  }
                  onClick={act}
                >
                  {busy
                    ? "Signing…"
                    : signed
                      ? "Signed"
                      : `Sign as ${labels[current]}`}
                </Button>
              )}
              {!rejected && !done && batch.paymentStatus !== "DONE" && (
                <Button
                  variant="destructive"
                  disabled={!canReject}
                  onClick={() => {
                    setRejectReason("");
                    setRejectError("");
                    setRejectOpen(true);
                  }}
                >
                  Reject
                </Button>
              )}
            </div>
            {!canWrite && (
              <p className="text-sm text-muted-foreground">
                View only. Edit access to HR Administration is required to sign
                or finalise.
              </p>
            )}
            {current === 2 && !assignee && !user?.isManagement && (
              <p className="text-sm text-muted-foreground">
                Ask a super admin to assign the Management approval role under
                Users.
              </p>
            )}
            {current === 3 && !user?.isPayrollHr && (
              <p className="text-sm text-muted-foreground">
                Ask a super admin to assign HR payroll finalisation under Users.
              </p>
            )}
            {current > next && (
              <p className="text-sm text-muted-foreground">
                Complete the previous signing flows first.
              </p>
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </Card>
        </div>
      </div>
      <Dialog
        open={rejectOpen}
        onOpenChange={(open) => {
          if (!busy) setRejectOpen(open);
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Reject report?</DialogTitle>
            <DialogDescription>
              Enter why this report is rejected. Rejection stops further signing
              and payment for this batch and keeps its earlier signatures as
              history.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={async (event) => {
              event.preventDefault();
              if (!canReject || !rejectReason.trim()) return;
              setBusy(true);
              setRejectError("");
              try {
                const steps = [
                  ...PAYROLL_SIGNING_STEPS,
                  "finalisation",
                ] as const;
                const saved = await rejectPayrollBatch(
                  batch,
                  steps[current],
                  rejectReason.trim(),
                );
                qc.setQueryData(["payroll-batch", id], saved);
                setRejectOpen(false);
                await qc.invalidateQueries({ queryKey: ["freelance-payroll"] });
              } catch (error) {
                setRejectError(
                  error instanceof Error
                    ? error.message
                    : "Could not reject report.",
                );
                await query.refetch();
              } finally {
                setBusy(false);
              }
            }}
          >
            <label className="block text-sm font-medium space-y-2">
              Reason for rejection
              <Textarea
                aria-label="Rejection reason"
                required
                maxLength={2000}
                rows={4}
                value={rejectReason}
                disabled={busy}
                onChange={(event) => setRejectReason(event.target.value)}
              />
            </label>
            {rejectError && (
              <p role="alert" className="text-sm text-destructive">
                {rejectError}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setRejectOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="destructive"
                disabled={!canReject || !rejectReason.trim()}
              >
                {busy ? "Rejecting…" : "Reject report"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
      {createPortal(
        <div className="payroll-summary-print-area hidden print:block">
          <PayrollReportContent
            rows={batch.records}
            preparedBy={batch.preparedBy}
            preparedOn={batch.createdAt}
            title={batch.name}
            payrollReference={payrollReference}
            payment={payment}
            workflow={workflow}
          />
        </div>,
        document.body,
      )}
    </div>
  );
}

function BatchHistoryLink({
  id,
  onOpen,
}: {
  id: number;
  onOpen?: (id: number) => void;
}) {
  return (
    <a
      className="font-medium text-primary underline"
      href={batchReportUrl(id)}
      onClick={(event) => {
        if (
          !onOpen ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey ||
          event.altKey
        )
          return;
        event.preventDefault();
        onOpen(id);
      }}
    >
      {payrollBatchNumber(id)}
    </a>
  );
}

function RejectedBatchRecovery({
  batch,
  canRecover,
  onOpenBatch,
  onBusyChange,
}: {
  batch: PayrollBatch;
  canRecover: boolean;
  onOpenBatch?: (id: number) => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const qc = useQueryClient();
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [showSelection, setShowSelection] = useState(false);
  const [creating, setCreating] = useState(false);
  const rejection = batch.workflow.rejected;
  const entries = batch.recovery?.entries ?? [];
  const eligible = new Map(entries.map((row) => [row.id, row]));
  const rows = entries.filter((row) => selected.has(row.id));
  const reviewer =
    batch.workflow.reviewed?.name ??
    batch.workflow.assigned?.reviewer?.name ??
    (rejection?.step === "reviewed" ? rejection.name : null);
  const approver =
    batch.workflow.approved?.name ??
    batch.workflow.assigned?.approver.name ??
    (rejection?.step === "approved" ? rejection.name : null);
  return (
    <Card className="min-w-0 space-y-3 p-4">
      <PayrollRejectionNotice rejection={rejection} />
      {(reviewer || approver) && (
        <p className="text-sm text-muted-foreground">
          {[
            reviewer && `Reviewer · ${reviewer}`,
            approver && `Approver · ${approver}`,
          ]
            .filter(Boolean)
            .join(" / ")}
        </p>
      )}
      {Boolean(batch.recovery?.replacementBatchIds.length) && (
        <div className="flex flex-wrap gap-x-2 text-sm">
          <span>Replacement batches</span>
          {batch.recovery?.replacementBatchIds.map((id) => (
            <BatchHistoryLink key={id} id={id} onOpen={onOpenBatch} />
          ))}
        </div>
      )}
      {canRecover ? (
        <>
          <Button
            variant="outline"
            aria-expanded={showSelection}
            onClick={() => setShowSelection(!showSelection)}
          >
            Select manpower for resubmission
          </Button>
          {showSelection && (
            <>
              <p className="text-sm text-muted-foreground">
                {entries.length
                  ? "Make any corrections in Payroll Register before creating a replacement batch."
                  : "This report has no entries available for resubmission."}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!entries.length}
                  onClick={() => setSelected(new Set(eligible.keys()))}
                >
                  Select all
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!rows.length}
                  onClick={() => setSelected(new Set())}
                >
                  Deselect all
                </Button>
                <Button
                  size="sm"
                  disabled={!rows.length}
                  onClick={() => setCreating(true)}
                >
                  Create new batch ({rows.length})
                </Button>
              </div>
              <PayrollTableScroll label="Rejected manpower">
                <table className="w-full text-left text-xs">
                  <thead className="bg-muted">
                    <tr>
                      {[
                        "Select",
                        "Manpower name",
                        "NRIC / Identification",
                        "Contract / Project",
                        "Payroll period",
                        "Payroll amount",
                        "Original batch",
                        "Rejection status",
                      ].map((label) => (
                        <th
                          key={label}
                          scope="col"
                          className="whitespace-nowrap px-3 py-2"
                        >
                          {label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {batch.records.map((snapshot) => {
                      const current = eligible.get(snapshot.id);
                      const row = current ?? snapshot;
                      return (
                        <tr key={row.id} className="[&>td]:px-3 [&>td]:py-2">
                          <td>
                            <input
                              type="checkbox"
                              aria-label={`Select ${row.details.name}, payroll entry ${row.id}`}
                              disabled={!current}
                              checked={Boolean(current && selected.has(row.id))}
                              onChange={(event) => {
                                const checked = event.target.checked;
                                setSelected((previous) => {
                                  const next = new Set(previous);
                                  if (checked) next.add(row.id);
                                  else next.delete(row.id);
                                  return next;
                                });
                              }}
                            />
                          </td>
                          <td>{row.details.name}</td>
                          <td>{row.details.nric}</td>
                          <td>
                            {row.categoryName} · {row.details.reference}
                          </td>
                          <td>
                            {PAYROLL_MONTHS[row.details.month - 1]}{" "}
                            {row.details.year}
                          </td>
                          <td className="whitespace-nowrap">
                            {payrollMoney(row.grandTotal)}
                          </td>
                          <td>{payrollBatchNumber(batch.id)}</td>
                          <td>
                            {current
                              ? "Rejected · Available"
                              : "Rejected · Unavailable"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </PayrollTableScroll>
            </>
          )}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          Resubmission requires the HR payroll finalisation role and HR
          Administration edit access.
        </p>
      )}
      {creating && (
        <PayrollBatchDialog
          rows={rows}
          defaultName={batch.name}
          sourceBatchId={batch.id}
          onBusyChange={onBusyChange}
          onClose={() => setCreating(false)}
          onCreated={(saved) => {
            qc.setQueryData(["payroll-batch", saved.id], saved);
            void qc.invalidateQueries({ queryKey: ["freelance-payroll"] });
            void qc.invalidateQueries({
              queryKey: ["payroll-batch", batch.id],
            });
            setCreating(false);
            if (onOpenBatch) onOpenBatch(saved.id);
            else window.location.assign(batchReportUrl(saved.id));
          }}
        />
      )}
    </Card>
  );
}
