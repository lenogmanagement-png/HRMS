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
import {
  payrollPeriod,
  payrollReferenceDetails,
  payrollReferenceHeading,
  payrollSummaryCells,
  payrollSummaryColumnPercents,
  payrollSummaryHeaders,
  summarizePayrollBatch,
} from "@/lib/freelance-payroll-summary";
import logo from "@assets/logo_lenog_1783142058982.jpeg?inline";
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
  payrollReference,
  preview = false,
  workflow,
}: {
  rows: PayrollRecord[];
  preparedBy: string;
  preparedOn?: string;
  payment?: BatchPayment;
  title: string;
  payrollReference?: string;
  preview?: boolean;
  workflow?: PayrollWorkflow;
}) {
  const { groups, totalCents, years, period, multiplePeriods } =
    summarizePayrollBatch(rows);
  const total = payrollMoney(totalCents / 100);
  let entryNumber = 0;
  const tables = groups.map((group) => (
    <table
      key={group.key}
      aria-label={payrollReferenceHeading(group)}
      className={`w-full table-fixed border-collapse text-xs${preview ? " min-w-[1100px]" : ""}`}
    >
      <colgroup>
        {payrollSummaryColumnPercents.map((percent, index) => (
          <col key={index} style={{ width: `${percent}%` }} />
        ))}
      </colgroup>
      <thead className={preview ? "sticky top-0 z-10 bg-sky-100" : undefined}>
        <tr>
          <th
            colSpan={payrollSummaryHeaders.length}
            className="border border-slate-300 bg-slate-800 p-2 text-left text-sm text-white [overflow-wrap:anywhere]"
          >
            {payrollReferenceHeading(group)}
          </th>
        </tr>
        {payrollReferenceDetails(group).map((detail) => (
          <tr key={detail}>
            <th
              colSpan={payrollSummaryHeaders.length}
              className="border border-slate-300 bg-white p-2 text-left font-normal [overflow-wrap:anywhere]"
            >
              {detail}
            </th>
          </tr>
        ))}
        <tr>
          {payrollSummaryHeaders.map((h) => (
            <th
              key={h}
              className="border border-slate-300 bg-sky-100 p-1.5 text-left [overflow-wrap:anywhere]"
            >
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {group.records.map((record) => (
          <tr key={record.id}>
            {payrollSummaryCells(
              record,
              ++entryNumber,
              multiplePeriods ? [payrollPeriod(record)] : [],
            ).map((value, column) => (
              <td
                key={column}
                className={`border border-slate-300 p-1.5 align-top whitespace-pre-line [overflow-wrap:anywhere]${column >= 4 && column <= 11 ? " text-right tabular-nums" : ""}${column === 11 ? " font-bold" : ""}`}
              >
                {value}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
      <tfoot className="bg-sky-50">
        <tr>
          <td colSpan={4} className="border border-slate-300 p-2 font-semibold">
            Manpower entries: {group.records.length}
          </td>
          <td
            colSpan={7}
            className="border border-slate-300 p-2 font-semibold text-right"
          >
            Contract subtotal (RM)
          </td>
          <td className="border border-slate-300 p-2 text-right font-bold">
            {(group.totalCents / 100).toFixed(2)}
          </td>
          <td className="border border-slate-300" />
        </tr>
      </tfoot>
    </table>
  ));
  return (
    <article className="freelance-payroll-report text-slate-900 bg-white p-5 text-xs">
      <header className="mb-4 border-b-2 border-slate-800 pb-3">
        <div className="flex items-center gap-3">
          <img src={logo} alt="" className="h-12 w-12 object-contain" />
          <div>
            <p className="text-lg font-bold">LENOG SDN BHD</p>
            <h2 className="text-base font-semibold">
              INDEPENDENT CONTRACTOR PAYROLL REPORT
            </h2>
          </div>
        </div>
        <p className="mt-3 font-semibold">{title}</p>
        {payrollReference && (
          <p className="mt-1">Payroll reference: {payrollReference}</p>
        )}
        <p className="mt-1">Payroll year: {years}</p>
        <p className="mt-1">Payroll period: {period}</p>
        {!preview && <PayrollRejectionNotice rejection={workflow?.rejected} />}
        <p className="mt-1">
          Payment status:{" "}
          <PayrollPaymentStatus status={payment?.paymentStatus} /> · Payment
          date: {payment?.paymentDate ?? "Not set"}
        </p>
        <p className="mt-1">
          Prepared on{" "}
          {new Date(preparedOn ?? Date.now()).toLocaleDateString("en-GB")} ·
          Currency: MYR (RM)
        </p>
        <dl className="mt-3 grid grid-cols-3 gap-3 bg-sky-50 p-2">
          <div>
            <dt>Contract / reference groups</dt>
            <dd className="font-bold">{groups.length}</dd>
          </div>
          <div>
            <dt>Payroll entries</dt>
            <dd className="font-bold">{rows.length}</dd>
          </div>
          <div>
            <dt>Overall payroll total</dt>
            <dd className="font-bold">{total}</dd>
          </div>
        </dl>
      </header>
      <section className="mb-5">
        {preview ? (
          <PayrollTableScroll label="Batch report preview table">
            <div className="space-y-4">{tables}</div>
          </PayrollTableScroll>
        ) : (
          <div className="space-y-4">{tables}</div>
        )}
      </section>
      <section className="payroll-report-signatures mt-6 border-t-2 border-slate-800 pt-3">
        <PayrollSignatures workflow={workflow} />
        <div className="mt-4 bg-slate-800 p-2 text-right text-sm font-bold text-white">
          GRAND TOTAL: {total}
        </div>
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
      await createPayrollPdf(
        rows,
        preparedBy,
        title,
        preparedOn,
        payment,
        undefined,
        { logo },
      ).save(payrollPdfFileName(title), { returnPromise: true });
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
