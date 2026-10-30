import { useState } from "react";
import { FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
import { payrollWorkflowStep } from "@workspace/db/freelance-payroll";
import type { PayrollBatch, PayrollRecord } from "@/lib/freelance-payroll-api";

export const payrollBatchNumber = (id: number) =>
  `IC-${String(id).padStart(6, "0")}`;
export function PayrollBatchReports({
  batches,
  onOpen,
}: {
  batches: PayrollBatch[];
  onOpen: (batch: PayrollBatch) => void;
}) {
  const [search, setSearch] = useState("");
  const shown = batches.filter((batch) =>
    `${payrollBatchNumber(batch.id)} ${batch.name} ${batch.preparedBy}`
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  return (
    <Card className="overflow-hidden shadow-sm">
      <div className="p-4 border-b space-y-2">
        <h2 className="text-sm font-semibold">Payroll batch reports</h2>
        <p className="text-xs text-muted-foreground">
          Select Show report to open Prepared by → Reviewed by → Approved by →
          Finalisation. Each payroll entry can belong to one batch only.
        </p>
        <Input
          className="max-w-md"
          aria-label="Search batch reports"
          placeholder="Search batch number, name or preparer…"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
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
            {shown.map((batch) => (
              <tr key={batch.id}>
                <td className="px-4 py-3 font-semibold whitespace-nowrap">
                  {payrollBatchNumber(batch.id)}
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
                    [
                      "1 · Prepared by",
                      "2 · Reviewed by",
                      "3 · Approved by",
                      "4 · Finalisation",
                    ][payrollWorkflowStep(batch.workflow)]
                  )}
                </td>
                <td className="px-4 py-3">
                  <PayrollPaymentStatus status={batch.paymentStatus} />
                </td>
                <td className="px-4 py-3 whitespace-nowrap">
                  {batch.paymentDate ?? "Not set"}
                </td>
                <td className="px-4 py-3">
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={`Show report ${payrollBatchNumber(batch.id)}`}
                    onClick={() => onOpen(batch)}
                  >
                    <FileText className="w-3.5 h-3.5 mr-1.5" />
                    Show report
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </PayrollTableScroll>
      {!shown.length && (
        <p className="p-10 text-center text-sm text-muted-foreground">
          {batches.length
            ? "No batch reports match your search."
            : "No batch reports yet. Select entries in Payroll Register, then choose Create batch report."}
        </p>
      )}
    </Card>
  );
}
export function PayrollBatchDialog({
  rows,
  defaultName,
  busy,
  onCreate,
  onClose,
}: {
  rows: PayrollRecord[];
  defaultName: string;
  busy: boolean;
  onCreate: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(defaultName);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Create payroll batch report</DialogTitle>
          <DialogDescription>
            Save the selected entries, then use Show report to prepare, review,
            approve and finalise the batch. Payment is set in Finalisation.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={async (event) => {
            event.preventDefault();
            if (!busy && name.trim()) await onCreate(name.trim());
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
            <Button disabled={busy || !name.trim() || !rows.length}>
              {busy ? "Saving…" : "Save batch report"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
