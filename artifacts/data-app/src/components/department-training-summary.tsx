import { TrainingEmploymentLegend } from "@/components/training-employment-legend";
import { AlertCircle, UserCheck, Users, UserX } from "lucide-react";
import type { AnnualTrainingReport } from "@/lib/hrms-api";
import { SectionHeader } from "@/components/report-ui";

const number = (value: number) =>
  value.toLocaleString("en-MY", { maximumFractionDigits: 2 });

/** Presentation only: all KPI values and employee shortfalls come from annual analytics. */
export function DepartmentTrainingSummary({
  data,
}: {
  data: AnnualTrainingReport;
}) {
  const rows = data.departments;
  const zero = rows.filter(
    (d) => d.eligibleEmployees > 0 && d.completionPercentage === 0,
  );
  const gaps = rows
    .filter((d) => d.remainingHours !== null && d.remainingHours > 0)
    .sort(
      (a, b) =>
        b.remainingHours! - a.remainingHours! || a.name.localeCompare(b.name),
    );
  // Include ties at the second-largest gap rather than arbitrarily hiding a priority.
  const largest = gaps.filter(
    (d) =>
      d.remainingHours! >= gaps[Math.min(1, gaps.length - 1)].remainingHours!,
  );
  const untargeted = rows.filter((d) => d.requiredHours === null);
  const maxHours = Math.max(
    1,
    ...rows.flatMap((d) => [
      d.activeTrainingHours,
      d.resignedTrainingHours,
      d.requiredHours ?? 0,
    ]),
  );
  const cards = [
    {
      label: "Total Eligible Employees",
      value: data.summary.eligibleEmployees,
      icon: Users,
      green: false,
    },
    {
      label: "Employees Trained",
      value: data.summary.employeesTrained,
      icon: UserCheck,
      green: true,
    },
    {
      label: "Employees Not Trained",
      value: data.summary.employeesNotTrained,
      icon: UserX,
      green: false,
    },
  ];
  const state = (d: (typeof rows)[number]) =>
    d.requiredHours === null
      ? "Target not set"
      : !d.eligibleEmployees
        ? "No eligible employees"
        : d.completionPercentage === null
          ? "N/A"
          : `${number(d.completionPercentage)}%`;
  const headerClass =
    "bg-[#193b53] px-4 py-3 font-display text-[12px] font-bold uppercase tracking-[0.12em] text-white";
  return (
    <section
      aria-label="Department Training Summary"
      className="space-y-3 min-w-0 font-sans text-xs"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <SectionHeader>Department Training Summary</SectionHeader>
        <span className="text-xs text-muted-foreground">
          Reporting year {data.year}
        </span>
      </div>
      <p className="text-xs text-muted-foreground">
        Active workforce KPIs · resigned employees are excluded from eligible
        headcount, requirements and completion.
      </p>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {cards.map(({ label, value, icon: Icon, green }) => (
          <div
            key={label}
            className={`flex items-center gap-4 rounded-xl p-4 sm:p-5 ${green ? "bg-green-50 text-green-900 dark:bg-green-950/40 dark:text-green-100" : "bg-slate-100 text-[#102f49] dark:bg-slate-800 dark:text-slate-100"}`}
          >
            <div
              className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-full text-white ${green ? "bg-[#397b35]" : "bg-[#102f49]"}`}
            >
              <Icon className="h-7 w-7" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-semibold uppercase tracking-wider leading-tight">
                {label}
              </p>
              <p
                className="font-display text-[30px] font-extrabold leading-none tabular-nums mt-1"
                data-training-kpi={label}
              >
                {number(value)}
              </p>
            </div>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 items-start">
        <div className="rounded-lg border bg-card overflow-hidden min-w-0">
          <h3 className={headerClass}>Training Completion by Department</h3>
          <p className="px-4 pt-3 text-xs text-muted-foreground">
            Active training-hours KPI completion · employee targets credited
            individually
          </p>
          <div className="p-4 space-y-3">
            {rows.map((d) => (
              <div
                key={d.departmentId ?? "unassigned"}
                data-completion-department={d.name}
                className="space-y-1.5 sm:space-y-0 sm:grid sm:grid-cols-[8rem_1fr_6rem] sm:gap-3 sm:items-center sm:min-h-14"
              >
                <div className="flex justify-between gap-3 text-xs sm:contents">
                  <span className="font-medium break-words min-w-0">
                    {d.name}
                  </span>
                  <span className="shrink-0 font-semibold tabular-nums sm:order-3 text-xs">
                    {state(d)}
                  </span>
                </div>
                <div
                  role={
                    d.completionPercentage === null ? undefined : "progressbar"
                  }
                  aria-label={`${d.name} training-hours KPI completion`}
                  aria-valuemin={
                    d.completionPercentage === null ? undefined : 0
                  }
                  aria-valuemax={
                    d.completionPercentage === null ? undefined : 100
                  }
                  aria-valuenow={d.completionPercentage ?? undefined}
                  aria-valuetext={state(d)}
                  className="h-4 overflow-hidden rounded bg-slate-100 dark:bg-slate-800 sm:order-2"
                  style={
                    d.requiredHours === null
                      ? {
                          backgroundImage:
                            "repeating-linear-gradient(135deg, transparent, transparent 4px, rgb(148 163 184 / 20%) 4px, rgb(148 163 184 / 20%) 8px)",
                        }
                      : undefined
                  }
                >
                  <div
                    className="h-full bg-green-700 dark:bg-green-400 rounded"
                    style={{
                      width: `${Math.min(100, Math.max(0, d.completionPercentage ?? 0))}%`,
                    }}
                  />
                </div>
              </div>
            ))}
            {!rows.length && (
              <p className="text-xs text-muted-foreground">
                No departments match the current filters.
              </p>
            )}
          </div>
          <p className="px-4 pb-3 text-xs text-muted-foreground">
            Scale: 0–100% of employee training-hour requirements
          </p>
        </div>
        <div className="rounded-lg border bg-card overflow-hidden min-w-0">
          <h3 className={headerClass}>Training Hours — Actual vs Required</h3>
          <div className="flex flex-wrap justify-end gap-4 px-4 pt-3 text-xs">
            <TrainingEmploymentLegend />
            <span className="flex items-center gap-1.5">
              <i aria-hidden="true" className="h-2.5 w-2.5 bg-slate-400" />
              Active Required Hours
            </span>
          </div>
          <div className="p-4 space-y-3">
            {rows.map((d) => (
              <div
                key={d.departmentId ?? "unassigned"}
                data-hours-department={d.name}
                className="space-y-1 sm:space-y-0 sm:grid sm:grid-cols-[8rem_1fr] sm:gap-x-3 sm:items-center sm:min-h-14"
              >
                <p className="text-xs font-medium break-words sm:row-span-3">
                  {d.name}
                </p>
                {[
                  {
                    label: "Active",
                    value: d.activeTrainingHours,
                    color: "bg-green-700 dark:bg-green-400",
                    employees: d.activeTrainingEmployees,
                  },
                  {
                    label: "Resigned",
                    value: d.resignedTrainingHours,
                    color: "bg-orange-700 dark:bg-orange-400",
                    employees: d.resignedTrainingEmployees,
                  },
                  {
                    label: "Required",
                    value: d.requiredHours,
                    color: "bg-slate-400",
                    employees: d.eligibleEmployees,
                  },
                ].map(({ label, value, color, employees }) => (
                  <div
                    key={label}
                    className="grid grid-cols-[1fr_6rem] gap-2 items-center text-xs"
                    aria-label={`${d.name}: ${label} ${value === null ? "target not set" : `${number(value)} hours`}`}
                    title={`${d.name} · ${label} · ${employees} ${label === "Required" ? "active eligible" : "trained"} employees · ${value ?? "Target not set"} hours`}
                  >
                    <div className="h-3.5 border-l border-border">
                      <div
                        className={`h-full ${color}`}
                        style={{ width: `${((value ?? 0) / maxHours) * 100}%` }}
                      />
                    </div>
                    <span className="tabular-nums">
                      {value === null ? "Target not set" : `${number(value)} h`}
                    </span>
                  </div>
                ))}
              </div>
            ))}
            {!rows.length && (
              <p className="text-xs text-muted-foreground">
                No departments match the current filters.
              </p>
            )}
          </div>
          <p className="px-4 pb-3 text-xs text-muted-foreground">
            Shared scale: 0–{number(maxHours)} hours
          </p>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        Historical hour bars distinguish Active (green) and Resigned (orange)
        employees at the selected reporting cutoff; departments follow the
        training date. Trained means positive completed hours. Completion uses
        active individual training-hour KPIs, not employee participation.
        Remaining hours sum employee shortfalls; excess hours do not offset
        another employee’s requirement.
        {untargeted.length > 0 &&
          ` Target not set: ${untargeted.map((d) => d.name).join(", ")}; excluded from KPI completion and required-hours comparisons. Actual hours remain visible.`}
      </p>
      <aside
        aria-label="Priority Insights"
        className="flex gap-3 rounded-xl bg-green-50 dark:bg-green-950/40 border border-green-200 dark:border-green-900 p-4 text-xs"
      >
        <AlertCircle
          aria-hidden="true"
          className="h-6 w-6 shrink-0 text-[#397b35] dark:text-green-400"
        />
        <div className="space-y-1 min-w-0">
          <h3 className="font-display text-[12px] font-bold uppercase tracking-[0.12em] text-[#397b35] dark:text-green-400">
            Priority Insights
          </h3>
          {!data.summary.eligibleEmployees ? (
            <p>
              No eligible employees match the selected reporting year and
              filters.
            </p>
          ) : (
            <>
              <p>
                {zero.length
                  ? `${zero.map((d) => d.name).join(", ")} ${zero.length === 1 ? "has" : "have"} 0% training-hours KPI completion.`
                  : "No departments with a set target and eligible employees have 0% completion."}
              </p>
              <p>
                {largest.length
                  ? `Largest remaining training-hour gaps: ${largest.map((d) => `${d.name} (${number(d.remainingHours!)} h)`).join(", ")}.`
                  : "No remaining training-hour gaps among departments with set targets."}
              </p>
            </>
          )}
        </div>
      </aside>
    </section>
  );
}
