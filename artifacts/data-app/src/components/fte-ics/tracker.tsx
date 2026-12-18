import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "wouter";
import * as XLSX from "xlsx";
import { Download } from "lucide-react";
import { ftePeriodLabel } from "@workspace/db/fte-ics";
import { Button } from "@/components/ui/button";
import { cycleHref, fteKey, fteRequest, type TrackerRow, type TrackerState } from "@/lib/fte-ics-api";
import { cn } from "@/lib/utils";
import { ErrorText, Section, num, rm, td, th } from "./shared";

/* The payroll individual tracker: who is paid this month, checked against
   the Employee Directory. Warnings only (Jason, 18 Dec 2026). */

const stateLabels: Record<TrackerState, string> = {
  not_included: "Not included",
  not_in_directory: "Not in directory",
  in_progress: "In progress",
  paid: "Paid (approved)",
};
const stateTheme: Record<TrackerState, string> = {
  not_included: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  not_in_directory: "bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200",
  in_progress: "bg-blue-100 text-blue-900 dark:bg-blue-950 dark:text-blue-200",
  paid: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200",
};
const paymentLabels = {
  approved: "approved",
  with_ceo: "with CEO",
  reviewed: "reviewed",
  with_reviewer: "with reviewer",
  with_hr: "with HR",
} as const;

const thisMonth = () => {
  const d = new Date(Date.now() + 8 * 3600_000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};

export function StaffTracker() {
  const search = new URLSearchParams(useSearch());
  const [period, setPeriod] = useState(search.get("period") || thisMonth());
  const [only, setOnly] = useState<TrackerState | "">("");
  const query = useQuery({
    queryKey: [...fteKey, "tracker", period],
    queryFn: () => fteRequest<{ rows: TrackerRow[] }>(`/tracker?period=${period}`),
    enabled: /^\d{4}-\d{2}$/.test(period),
  });
  const rows = query.data?.rows ?? [];
  const counts = (Object.keys(stateLabels) as TrackerState[]).map((s) => [s, rows.filter((r) => r.state === s).length] as const);
  const shown = only ? rows.filter((r) => r.state === only) : rows;
  const exportExcel = () => {
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      book,
      XLSX.utils.json_to_sheet(
        shown.map((r) => ({
          Status: stateLabels[r.state],
          Code: r.code,
          Name: r.name,
          "Directory type": r.directoryType ?? "",
          "Directory department": r.directoryDepartment ?? "",
          "Paid in": r.payments.map((p) => `${p.company} ${p.departmentName} (${paymentLabels[p.status]})`).join("; "),
          "Nett Wages": r.payments.reduce((a, p) => a + p.nettSen, 0) / 100,
          Warnings: r.notes.join(" "),
        })),
      ),
      ftePeriodLabel(period),
    );
    XLSX.writeFile(book, `FTE-ICS-staff-tracker-${period}.xlsx`);
  };
  return (
    <Section
      title="Staff payroll tracker"
      actions={
        <Button size="sm" variant="outline" disabled={!shown.length} onClick={exportExcel}>
          <Download className="size-4" /> Export to Excel
        </Button>
      }
    >
      <p className="text-sm text-muted-foreground">
        Everyone in this month's FTE &amp; ICS payroll for both companies, matched to the Employee Directory by staff
        code (or by name when the code differs), and every active FTE or ICS person in the directory who isn't paid yet.
        These are warnings only; they never stop a payroll.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1.5 text-sm font-medium">
          <span className="block">Payroll month</span>
          <input
            type="month"
            className="h-9 rounded-md border border-input bg-background px-2 text-sm"
            value={period}
            onChange={(e) => setPeriod(e.target.value)}
          />
        </label>
        <div className="flex flex-wrap gap-1.5">
          <button
            className={cn("rounded-full border px-3 py-1 text-xs", !only && "bg-primary text-primary-foreground")}
            onClick={() => setOnly("")}
          >
            All {rows.length}
          </button>
          {counts.map(([s, n]) => (
            <button
              key={s}
              className={cn("rounded-full border px-3 py-1 text-xs", only === s && "bg-primary text-primary-foreground")}
              onClick={() => setOnly(s)}
            >
              {stateLabels[s]} {n}
            </button>
          ))}
        </div>
      </div>
      {query.error ? (
        <ErrorText error={query.error} />
      ) : query.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : !shown.length ? (
        <p className="text-sm text-muted-foreground">Nobody to show for {ftePeriodLabel(period)}.</p>
      ) : (
        <div className="max-h-[70vh] overflow-auto rounded-md border">
          <table className="w-full border-collapse">
            <thead className="sticky top-0">
              <tr>
                <th className={th}>Status</th>
                <th className={th}>Code</th>
                <th className={th}>Name</th>
                <th className={th}>Directory</th>
                <th className={th}>Paid in</th>
                <th className={cn(th, "text-right")}>Nett Wages</th>
                <th className={th}>Warnings</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.key} className="border-t align-top">
                  <td className={td}>
                    <span className={cn("inline-block rounded-full px-2.5 py-1 text-xs font-medium", stateTheme[r.state])}>
                      {stateLabels[r.state]}
                    </span>
                  </td>
                  <td className={cn(td, "font-mono text-xs")}>{r.code}</td>
                  <td className={td}>{r.name}</td>
                  <td className={cn(td, "text-xs text-muted-foreground")}>
                    {r.directoryType ? `${r.directoryType}${r.directoryDepartment ? ` · ${r.directoryDepartment}` : ""}` : "·"}
                  </td>
                  <td className={cn(td, "text-xs")}>
                    {r.payments.map((p, i) => (
                      <Link key={i} href={cycleHref(p.cycleId)} className="block text-primary hover:underline">
                        {p.company} · {p.departmentName.replace(" Department", "")} · {paymentLabels[p.status]}
                      </Link>
                    ))}
                  </td>
                  <td className={cn(td, num)}>
                    {r.payments.length ? rm(r.payments.reduce((a, p) => a + p.nettSen, 0)) : ""}
                  </td>
                  <td className="max-w-md px-2.5 py-1.5 text-xs text-amber-800 dark:text-amber-300">{r.notes.join(" ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}
