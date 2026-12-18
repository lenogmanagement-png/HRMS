import { Fragment, type ReactNode } from "react";
import { AlertTriangle } from "lucide-react";
import {
  FTE_FIGURE_KEYS,
  fteCycleStatusLabels,
  fteDeptStatusLabels,
  fteFigureLabels,
  formatFteRm,
  type FteCycleStatus,
  type FteDeptStatus,
  type FteLine,
  type FteSummary,
} from "@workspace/db/fte-ics";
import { cn } from "@/lib/utils";

export const rm = formatFteRm;

const deptTheme: Record<FteDeptStatus, string> = {
  draft: "bg-muted text-muted-foreground",
  with_reviewer: "bg-blue-100 text-blue-900 dark:bg-blue-950 dark:text-blue-200",
  returned: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  reviewed: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200",
  not_applicable: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
};
const cycleTheme: Record<FteCycleStatus, string> = {
  preparing: "bg-blue-100 text-blue-900 dark:bg-blue-950 dark:text-blue-200",
  with_ceo: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  approved: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200",
};

export function DeptBadge({ status }: { status: FteDeptStatus }) {
  return (
    <span className={cn("inline-block whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium", deptTheme[status])}>
      {fteDeptStatusLabels[status]}
    </span>
  );
}
export function CycleBadge({ status }: { status: FteCycleStatus }) {
  return (
    <span className={cn("inline-block whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium", cycleTheme[status])}>
      {fteCycleStatusLabels[status]}
    </span>
  );
}

export function Section({
  title,
  actions,
  children,
  className,
}: {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("rounded-lg border border-card-border bg-card p-4 sm:p-5 space-y-3", className)}>
      {(title || actions) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {title && <h2 className="text-base font-semibold">{title}</h2>}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

export function ErrorText({ error }: { error: unknown }) {
  return error ? (
    <p role="alert" className="text-sm text-destructive">
      {error instanceof Error ? error.message : String(error)}
    </p>
  ) : null;
}

export const th = "whitespace-nowrap px-2.5 py-2 text-left text-xs font-semibold text-muted-foreground bg-muted/60";
export const td = "whitespace-nowrap px-2.5 py-1.5 text-sm";
export const num = "text-right tabular-nums";

/** Every employee line with every column of the Infotech report. */
export function LinesTable({
  lines,
  totals,
  notes,
  extraColumns,
}: {
  lines: FteLine[];
  totals?: FteSummary | null;
  notes?: Record<string, string[]>;
  extraColumns?: { head: string; cell: (l: FteLine) => ReactNode }[];
}) {
  return (
    <div className="max-h-[70vh] overflow-auto rounded-md border">
      <table className="w-full border-collapse">
        <thead className="sticky top-0 z-10">
          <tr>
            {extraColumns?.map((c) => (
              <th key={c.head} className={th}>
                {c.head}
              </th>
            ))}
            <th className={th}>No</th>
            <th className={th}>Code</th>
            <th className={th}>Emp. Name</th>
            {FTE_FIGURE_KEYS.map((k) => (
              <th key={k} className={cn(th, "text-right")}>
                {fteFigureLabels[k]}
              </th>
            ))}
            <th className={cn(th, "text-right")}>Total Cost + HRDF</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l, i) => {
            const n = notes?.[l.code] ?? [];
            const items = [
              l.additionItems.some((x) => x.label !== "(no description)")
                ? `Additions: ${l.additionItems.map((x) => `${x.label} ${rm(x.sen)}`).join("; ")}`
                : "",
              l.deductionItems.some((x) => x.label !== "(no description)")
                ? `Deductions: ${l.deductionItems.map((x) => `${x.label} ${rm(x.sen)}`).join("; ")}`
                : "",
            ].filter(Boolean);
            return (
              <Fragment key={`${l.code}-${i}`}>
                <tr className="border-t hover:bg-muted/30">
                  {extraColumns?.map((c) => (
                    <td key={c.head} className={td}>
                      {c.cell(l)}
                    </td>
                  ))}
                  <td className={cn(td, "text-muted-foreground")}>{l.no ?? ""}</td>
                  <td className={cn(td, "font-mono text-xs")}>{l.code}</td>
                  <td className={td}>
                    <span className="inline-flex items-center gap-1.5">
                      {l.name}
                      {n.length > 0 && (
                        <span title={n.join("\n")} aria-label={n.join(" ")}>
                          <AlertTriangle className="size-3.5 text-amber-600" />
                        </span>
                      )}
                    </span>
                  </td>
                  {FTE_FIGURE_KEYS.map((k) => (
                    <td key={k} className={cn(td, num, k === "nett" && "font-semibold")}>
                      {rm(l.figures[k])}
                    </td>
                  ))}
                  <td className={cn(td, num)}>{rm(l.figures.totalCost + l.figures.hrdf)}</td>
                </tr>
                {(items.length > 0 || n.length > 0) && (
                  <tr>
                    <td colSpan={21 + (extraColumns?.length ?? 0)} className="px-2.5 pb-1.5 text-xs text-muted-foreground">
                      {[...items, ...n.map((x) => `⚠ ${x}`)].join("   ·   ")}
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
        {totals && (
          <tfoot className="sticky bottom-0 bg-muted font-semibold">
            <tr className="border-t-2">
              <td className={td} colSpan={3 + (extraColumns?.length ?? 0)}>
                Total · {totals.pax} {totals.pax === 1 ? "employee" : "employees"}
              </td>
              {FTE_FIGURE_KEYS.map((k) => (
                <td key={k} className={cn(td, num)}>
                  {rm(totals.figures[k])}
                </td>
              ))}
              <td className={cn(td, num)}>{rm(totals.costWithHrdf)}</td>
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

/** The figures that matter at a glance. */
export function TotalsStrip({ totals, label = "Total" }: { totals: FteSummary; label?: string }) {
  const items: [string, string][] = [
    ["Employees", String(totals.pax)],
    ["Tot Sal", rm(totals.figures.totSal)],
    ["Nett Wages", rm(totals.figures.nett)],
    ["HRDF", rm(totals.figures.hrdf)],
    ["Total Cost", rm(totals.figures.totalCost)],
    ["Total Cost + HRDF", rm(totals.costWithHrdf)],
  ];
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6" aria-label={label}>
      {items.map(([k, v]) => (
        <div key={k} className="rounded-md border bg-background px-3 py-2">
          <p className="text-xs text-muted-foreground">{k}</p>
          <p className="text-sm font-semibold tabular-nums">{k === "Employees" ? v : `RM ${v}`}</p>
        </div>
      ))}
    </div>
  );
}
