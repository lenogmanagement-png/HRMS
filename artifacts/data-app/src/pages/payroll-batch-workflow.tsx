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
} from "@/lib/freelance-payroll-api";
import {
  PAYROLL_SIGNING_STEPS,
  getPayrollPaymentDate,
  payrollReviewRequired,
  payrollStepAssignee,
  payrollWorkflowStep,
} from "@workspace/db/freelance-payroll";
import { PayrollReportContent } from "@/components/freelance-payroll-report";
import { payrollBatchNumber } from "@/components/freelance-payroll-batches";
import { printArea } from "@/lib/print-utils";

const labels = ["Prepared by", "Reviewed by", "Approved by", "Finalisation"];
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
}: {
  id: number;
  onClose: () => void;
  onBusyChange?: (busy: boolean) => void;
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
  const title = `${payrollBatchNumber(batch.id)} · ${batch.name}`;
  const report = (
    <PayrollReportContent
      rows={batch.records}
      preparedBy={batch.preparedBy}
      preparedOn={batch.createdAt}
      title={title}
      payment={payment}
      workflow={workflow}
      preview
    />
  );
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
                  title,
                  batch.createdAt,
                  payment,
                  workflow,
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
            title={title}
            payment={payment}
            workflow={workflow}
          />
        </div>,
        document.body,
      )}
    </div>
  );
}
