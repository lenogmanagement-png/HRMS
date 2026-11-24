import { createPortal } from "react-dom";
import { useState } from "react";
import { Download, Printer } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { printArea } from "@/lib/print-utils";
import { PAYROLL_MONTHS, roundMoney } from "@workspace/db/freelance-payroll";
import type { PayrollRecord, BatchPayment } from "@/lib/freelance-payroll-api";
import { PayrollTableScroll } from "./payroll-table-scroll";
import { PayrollSignatures } from "./payroll-signatures";
import { PayrollRejectionNotice } from "./payroll-rejection-notice";
import { PayrollPaymentStatus } from "./payroll-payment-status";
import type { PayrollWorkflow } from "@workspace/db/freelance-payroll";
import { payrollMoney } from "./freelance-payroll-forms";

export function PayrollReportContent({
  rows,
  preparedBy,
  preparedOn,
  payment,
  title,
  preview = false,
  workflow,
}: {
  rows: PayrollRecord[];
  preparedBy: string;
  preparedOn?: string;
  payment?: BatchPayment;
  title: string;
  preview?: boolean;
  workflow?: PayrollWorkflow;
}) {
  const total = roundMoney(
    rows.reduce((sum, r) => sum + Number(r.grandTotal), 0),
  );
  const table = (
    <table
      className={`w-full border-collapse text-[10px]${preview ? " min-w-[1100px]" : ""}`}
    >
      <thead className={preview ? "sticky top-0 z-10 bg-sky-100" : undefined}>
        <tr>
          {[
            "No.",
            "Name / NRIC",
            "Contract / Reference / Period",
            "Bank / Account No.",
            "Position",
            "PIC",
            "Rate / Hours 1× · 1.5× · 2×",
            "Subtotal (RM)",
            "Adjustments (RM)",
            "Grand Total (RM)",
            "Remark / Approval",
          ].map((h) => (
            <th
              key={h}
              className="border border-slate-300 bg-sky-100 p-1.5 text-left"
            >
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={r.id}>
            <td className="border border-slate-300 p-1.5">{i + 1}</td>
            <td className="border border-slate-300 p-1.5">
              <strong>{r.details.name}</strong>
              <br />
              {r.details.nric}
            </td>
            <td className="border border-slate-300 p-1.5">
              {r.categoryName}
              <br />
              {r.details.reference}
              <br />
              {PAYROLL_MONTHS[r.details.month - 1]} {r.details.year}
            </td>
            <td className="border border-slate-300 p-1.5">
              {r.details.bankName}
              <br />
              <span className="whitespace-nowrap">{r.details.bankAccount}</span>
            </td>
            <td className="border border-slate-300 p-1.5">
              {r.details.position}
            </td>
            <td className="border border-slate-300 p-1.5">{r.details.pic}</td>
            <td className="border border-slate-300 p-1.5">
              {r.details.mode === "hourly" ? (
                <>
                  {r.details.rate.toFixed(2)}
                  <br />
                  {r.details.hours1} · {r.details.hours15} · {r.details.hours2}
                </>
              ) : (
                "Lump sum"
              )}
            </td>
            <td className="border border-slate-300 p-1.5 text-right">
              {Number(r.subtotal).toFixed(2)}
            </td>
            <td className="border border-slate-300 p-1.5 text-right">
              {r.details.adjustment.toFixed(2)}
              <br />
              {r.details.adjustment2.toFixed(2)}
            </td>
            <td className="border border-slate-300 p-1.5 text-right font-bold">
              {Number(r.grandTotal).toFixed(2)}
            </td>
            <td className="border border-slate-300 p-1.5 max-w-40 break-words">
              {r.details.remark || "—"}
              <br />
              <span className="font-medium">
                {r.approvedAt
                  ? `Approved: ${r.approvedByName}, ${r.approvedAt.slice(0, 10)}`
                  : "Awaiting approval"}
              </span>
            </td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <td
            colSpan={9}
            className="border border-slate-300 p-2 font-semibold text-right"
          >
            Batch total (RM)
          </td>
          <td className="border border-slate-300 p-2 text-right font-bold">
            {total.toFixed(2)}
          </td>
          <td colSpan={1} className="border border-slate-300" />
        </tr>
      </tfoot>
    </table>
  );
  return (
    <article className="freelance-payroll-report text-slate-900 bg-white p-5 text-xs">
      <header className="mb-4 border-b-2 border-slate-800 pb-3">
        <p className="text-lg font-bold">LENOG SDN BHD</p>
        <h2 className="text-base font-semibold">
          INDEPENDENT CONTRACTOR PAYROLL REPORT
        </h2>
        <p className="mt-1">{title}</p>
        {!preview && <PayrollRejectionNotice rejection={workflow?.rejected} />}
        <p className="mt-1">
          Payment status:{" "}
          <PayrollPaymentStatus status={payment?.paymentStatus} /> · Payment
          date: {payment?.paymentDate ?? "Not set"}
        </p>
        <p className="mt-1">
          Prepared on{" "}
          {new Date(preparedOn ?? Date.now()).toLocaleDateString("en-GB")} ·{" "}
          {rows.length} payroll entries · Currency: MYR (RM)
        </p>
        <p className="mt-1 font-medium">Grand total: {payrollMoney(total)}</p>
      </header>
      <section className="mb-5">
        {preview ? (
          <PayrollTableScroll label="Batch report preview table">
            {table}
          </PayrollTableScroll>
        ) : (
          table
        )}
      </section>
      <section className="payroll-report-signatures mt-6 border-t-2 border-slate-800 pt-3">
        <div className="text-right font-bold mb-8">
          GRAND TOTAL: {payrollMoney(total)}
        </div>
        <PayrollSignatures workflow={workflow} />
      </section>
    </article>
  );
}
export function PayrollReportDialog({
  rows,
  preparedBy,
  preparedOn,
  payment,
  title,
  onClose,
}: {
  rows: PayrollRecord[];
  preparedBy: string;
  preparedOn?: string;
  payment?: BatchPayment;
  title: string;
  onClose: () => void;
}) {
  const [exporting, setExporting] = useState(false);
  const { toast } = useToast();
  async function downloadPdf() {
    setExporting(true);
    try {
      const { createPayrollPdf, payrollPdfFileName } =
        await import("@/lib/freelance-payroll-pdf");
      await createPayrollPdf(rows, preparedBy, title, preparedOn, payment).save(
        payrollPdfFileName(title),
        { returnPromise: true },
      );
    } catch (error) {
      toast({
        title: "Could not generate PDF",
        description:
          error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setExporting(false);
    }
  }
  return (
    <>
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
      >
        <DialogContent className="sm:max-w-[95vw] max-h-[94vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Payroll report</DialogTitle>
            <DialogDescription>
              Download a PDF table of the entries shown below, including totals,
              payment details and preparation and approval lines.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-wrap justify-end gap-2">
            <Button onClick={downloadPdf} disabled={exporting || !rows.length}>
              <Download className="w-4 h-4 mr-2" />
              {exporting ? "Generating PDF…" : "Download PDF"}
            </Button>
            <Button
              variant="outline"
              onClick={() =>
                printArea("payroll-summary", {
                  isolate: true,
                  fileName: `Freelance Payroll ${title}`,
                })
              }
            >
              <Printer className="w-4 h-4 mr-2" />
              Print / Save PDF
            </Button>
          </div>
          <div className="min-w-0 rounded border">
            <PayrollReportContent
              rows={rows}
              preparedBy={preparedBy}
              preparedOn={preparedOn}
              payment={payment}
              title={title}
              preview
            />
          </div>
        </DialogContent>
      </Dialog>
      {createPortal(
        <div className="payroll-summary-print-area hidden print:block">
          <PayrollReportContent
            rows={rows}
            preparedBy={preparedBy}
            preparedOn={preparedOn}
            payment={payment}
            title={title}
          />
        </div>,
        document.body,
      )}
    </>
  );
}
