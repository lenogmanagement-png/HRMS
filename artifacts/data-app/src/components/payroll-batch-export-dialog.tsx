import { useState } from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  PAYROLL_REPORT_DEPARTMENTS,
  type PayrollBatchReport,
  type PayrollBatchReportFilters,
} from "@workspace/db/freelance-payroll";
import { fetchPayrollBatchReport } from "@/lib/freelance-payroll-api";
import { PAYROLL_STATUS_LABELS } from "@/lib/freelance-payroll-register";
import {
  PayrollField,
  payrollMoney,
  payrollSelectClass,
} from "./freelance-payroll-forms";
import { PayrollPaymentStatus } from "./payroll-payment-status";
import { PayrollTableScroll } from "./payroll-table-scroll";

const columns = [
  "Contractor",
  "Identification number",
  "Job position / description",
  "Department",
  "Contract / project category",
  "Payment date",
  "Payment amount",
  "Payroll status",
];

export function PayrollBatchExportDialog({ onClose }: { onClose: () => void }) {
  const [filters, setFilters] = useState<PayrollBatchReportFilters>({
    paymentDate: "",
    department: "Operation",
    status: "all",
  });
  const [report, setReport] = useState<PayrollBatchReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function updateFilters(values: Partial<PayrollBatchReportFilters>) {
    setFilters((previous) => ({ ...previous, ...values }));
    setReport(null);
    setError("");
  }

  async function preview() {
    setBusy(true);
    setError("");
    setReport(null);
    try {
      setReport(await fetchPayrollBatchReport(filters));
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Could not load the report.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function download() {
    if (!report?.rows.length) return;
    setBusy(true);
    setError("");
    try {
      const [{ createPayrollBatchReportPdf }, { default: logo }] =
        await Promise.all([
          import("@/lib/freelance-payroll-batch-export"),
          import("@assets/logo_lenog_1783142058982.jpeg?inline"),
        ]);
      const { department, paymentDate } = report.filters;
      createPayrollBatchReportPdf(report, logo).save(
        `Lenog Payroll Batch - ${department} - ${paymentDate}.pdf`,
      );
    } catch {
      setError("Could not download the payroll batch PDF. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent className="max-h-[94vh] w-[calc(100vw-1.5rem)] max-w-6xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Generate Batch Report</DialogTitle>
          <DialogDescription>
            Preview payroll for a payment date and department before
            downloading. Departments come from Reference Lists.
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!busy && filters.paymentDate) void preview();
          }}
        >
          <fieldset disabled={busy} className="flex flex-wrap items-end gap-3">
            <PayrollField label="Payment date">
              <Input
                aria-label="Batch report payment date"
                type="date"
                required
                value={filters.paymentDate}
                onChange={(event) =>
                  updateFilters({ paymentDate: event.target.value })
                }
              />
            </PayrollField>
            <PayrollField label="Department">
              <select
                aria-label="Batch report department"
                className={payrollSelectClass}
                value={filters.department}
                onChange={(event) =>
                  updateFilters({
                    department: event.target
                      .value as PayrollBatchReportFilters["department"],
                  })
                }
              >
                {PAYROLL_REPORT_DEPARTMENTS.map((department) => (
                  <option key={department}>{department}</option>
                ))}
              </select>
            </PayrollField>
            <PayrollField label="Payroll status">
              <select
                aria-label="Batch report payroll status"
                className={payrollSelectClass}
                value={filters.status}
                onChange={(event) =>
                  updateFilters({
                    status: event.target
                      .value as PayrollBatchReportFilters["status"],
                  })
                }
              >
                <option value="all">All</option>
                {Object.entries(PAYROLL_STATUS_LABELS).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </PayrollField>
            <Button
              type="submit"
              variant="outline"
              disabled={!filters.paymentDate || busy}
            >
              {busy && !report ? "Loading…" : "Preview records"}
            </Button>
          </fieldset>
        </form>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {report && (
          <>
            {report.unmapped.length > 0 && (
              <div
                role="status"
                className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm"
              >
                <p className="font-semibold">Unmapped / Unassigned</p>
                <p>
                  These entries are excluded from the report and its totals.
                  Check their categories in Reference Lists.
                </p>
                <ul className="max-h-32 list-disc overflow-y-auto pl-5">
                  {report.unmapped.map(({ id, contract, reference }) => (
                    <li key={id}>
                      Payroll #{id}
                      {contract && ` · ${contract}`}
                      {reference && ` · ${reference}`}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <dl
              className="grid grid-cols-2 gap-3 rounded-md border bg-muted/30 p-3 text-sm sm:grid-cols-4"
              aria-label="Batch report summary"
            >
              {[
                ["Contractors", report.contractorCount],
                ["Total payment amount", payrollMoney(report.total)],
                ["Payment date", report.filters.paymentDate],
                ["Department", report.filters.department],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="font-semibold">{value}</dd>
                </div>
              ))}
            </dl>
            {report.rows.length ? (
              <PayrollTableScroll label="Batch report matching payroll records">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-muted">
                    <tr>
                      {columns.map((column, i) => (
                        <th
                          key={column}
                          className={`p-2 ${i === 6 ? "text-right" : ""}`}
                        >
                          {column}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {report.rows.map((row) => (
                      <tr key={row.id} className="align-top">
                        <td className="p-2 font-medium">{row.name}</td>
                        <td className="p-2">{row.nric}</td>
                        <td className="p-2">{row.position}</td>
                        <td className="p-2">{row.department}</td>
                        <td className="p-2">
                          {row.contract}
                          {row.reference && (
                            <div className="text-muted-foreground">
                              {row.reference}
                            </div>
                          )}
                        </td>
                        <td className="whitespace-nowrap p-2">
                          {row.paymentDate}
                        </td>
                        <td className="whitespace-nowrap p-2 text-right tabular-nums">
                          {payrollMoney(row.amount)}
                        </td>
                        <td className="p-2">
                          <PayrollPaymentStatus status={row.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </PayrollTableScroll>
            ) : (
              <p className="text-sm text-muted-foreground">
                No payroll records match these filters.
              </p>
            )}
          </>
        )}
        <DialogFooter>
          <Button disabled={busy || !report?.rows.length} onClick={download}>
            <Download className="mr-1.5 h-4 w-4" /> Download PDF
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
