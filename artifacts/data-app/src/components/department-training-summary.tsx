import { AlertCircle } from "lucide-react";
import type { AnnualTrainingReport } from "@/lib/hrms-api";
import {
  CARD_SURFACE,
  CardTitle,
  KpiRow,
  KpiTile,
  ReportCard,
  SectionHeader,
} from "@/components/report-ui";
import { useAccents } from "@/lib/chart-palette";

const number = (value: number) =>
  value.toLocaleString("en-MY", { maximumFractionDigits: 2 });

/** Presentation only: all KPI values and employee shortfalls come from annual analytics. */
export function DepartmentTrainingSummary({
  data,
}: {
  data: AnnualTrainingReport;
}) {
  const accents = useAccents();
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
    },
    {
      label: "Employees Trained",
      value: data.summary.employeesTrained,
    },
    {
      label: "Employees Not Trained",
      value: data.summary.employeesNotTrained,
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
      <KpiRow cols={3}>
        {cards.map(({ label, value }) => (
          <KpiTile
            key={label}
            label={label}
            value={<span data-training-kpi={label}>{number(value)}</span>}
            accent="green"
          />
        ))}
      </KpiRow>
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 items-stretch">
        <ReportCard
          title="Training Completion by Department"
          className="min-w-0 flex flex-col"
          bodyClassName="flex flex-1 flex-col"
        >
          <p className="mb-2 min-h-8 text-[10.5px] leading-snug text-muted-foreground">
            Active training-hours KPI completion · employee targets credited
            individually
          </p>
          <div className="space-y-2">
            {rows.map((d) => (
              <div
                key={d.departmentId ?? "unassigned"}
                data-completion-department={d.name}
                className="space-y-1.5 sm:space-y-0 sm:grid sm:grid-cols-[8rem_1fr_6rem] sm:gap-3 sm:items-center sm:min-h-12"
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
                  className="h-3 overflow-hidden rounded bg-muted sm:order-2"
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
                    className="h-full rounded"
                    style={{
                      backgroundColor: accents.green,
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
          <p className="mt-3 text-[10.5px] leading-snug text-muted-foreground">
            Scale: 0–100% of employee training-hour requirements
          </p>
        </ReportCard>
        <ReportCard
          title="Training Hours — Actual vs Required"
          className="min-w-0 flex flex-col"
          bodyClassName="flex flex-1 flex-col"
        >
          <div className="mb-2 flex min-h-8 flex-wrap content-start items-start gap-x-4 gap-y-1.5 text-[10.5px] text-muted-foreground">
            <div
              aria-label="Training employment status legend"
              className="flex flex-wrap gap-x-4 gap-y-1.5"
            >
              {[
                { label: "Active employees", color: accents.green },
                { label: "Resigned employees", color: accents.orange },
              ].map(({ label, color }) => (
                <span key={label} className="flex items-center gap-1.5">
                  <i
                    aria-hidden="true"
                    className="h-2.5 w-2.5 rounded-sm"
                    style={{ backgroundColor: color }}
                  />
                  {label}
                </span>
              ))}
            </div>
            <span className="flex items-center gap-1.5">
              <i
                aria-hidden="true"
                className="h-2.5 w-2.5 rounded-sm bg-muted-foreground/50"
              />
              Active Required Hours
            </span>
          </div>
          <div className="space-y-2">
            {rows.map((d) => (
              <div
                key={d.departmentId ?? "unassigned"}
                data-hours-department={d.name}
                className="space-y-1 sm:space-y-0 sm:grid sm:grid-cols-[8rem_1fr] sm:gap-x-3 sm:items-center sm:min-h-12"
              >
                <p className="text-xs font-medium break-words sm:row-span-3">
                  {d.name}
                </p>
                {[
                  {
                    label: "Active",
                    value: d.activeTrainingHours,
                    color: accents.green,
                    employees: d.activeTrainingEmployees,
                  },
                  {
                    label: "Resigned",
                    value: d.resignedTrainingHours,
                    color: accents.orange,
                    employees: d.resignedTrainingEmployees,
                  },
                  {
                    label: "Required",
                    value: d.requiredHours,
                    color: "hsl(var(--muted-foreground) / 0.5)",
                    employees: d.eligibleEmployees,
                  },
                ].map(({ label, value, color, employees }) => (
                  <div
                    key={label}
                    className="grid grid-cols-[1fr_6rem] gap-2 items-center text-xs"
                    aria-label={`${d.name}: ${label} ${value === null ? "target not set" : `${number(value)} hours`}`}
                    title={`${d.name} · ${label} · ${employees} ${label === "Required" ? "active eligible" : "trained"} employees · ${value ?? "Target not set"} hours`}
                  >
                    <div className="h-3 border-l border-border">
                      <div
                        className="h-full rounded-r-sm"
                        style={{
                          backgroundColor: color,
                          width: `${((value ?? 0) / maxHours) * 100}%`,
                        }}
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
          <p className="mt-3 text-[10.5px] leading-snug text-muted-foreground">
            Shared scale: 0–{number(maxHours)} hours
          </p>
        </ReportCard>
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
        className={`${CARD_SURFACE} flex gap-3 p-4 text-xs`}
      >
        <AlertCircle
          aria-hidden="true"
          className="h-5 w-5 shrink-0 text-primary"
        />
        <div className="space-y-1 min-w-0">
          <CardTitle>Priority Insights</CardTitle>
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
