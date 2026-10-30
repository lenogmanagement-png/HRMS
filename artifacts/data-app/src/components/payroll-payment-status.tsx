import type { BatchPayment } from "@/lib/freelance-payroll-api";

export function PayrollPaymentStatus({
  status,
}: {
  status?: BatchPayment["paymentStatus"];
}) {
  const paid = status === "DONE";
  const label = status ? (paid ? "Paid" : "Pending") : "Not set";
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ring-inset ${paid ? "bg-emerald-100 text-emerald-800 ring-emerald-600/20" : status ? "bg-amber-100 text-amber-800 ring-amber-600/20" : "bg-slate-100 text-slate-700 ring-slate-500/20"}`}
    >
      <span
        aria-hidden="true"
        className={`h-1.5 w-1.5 rounded-full ${paid ? "bg-emerald-600" : status ? "bg-amber-500" : "bg-slate-500"}`}
      />
      {label}
    </span>
  );
}
