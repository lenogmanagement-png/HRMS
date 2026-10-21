import { useState } from "react";
import { useAnnualTraining } from "@/hooks/use-annual-training";
import { useLocation } from "wouter";
import {
  BarChart,
  Bar,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from "recharts";
import {
  useChartPalette,
  tooltipStyle,
  gridStyle,
  axisTick,
} from "@/lib/chart-palette";
import {
  ChartCard,
  DataTable,
  KpiRow,
  KpiTile,
  SectionHeader,
  ReportCard,
} from "@/components/report-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
const money = (n: number | null) =>
  n === null
    ? "Not Set"
    : `RM ${n.toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const percent = (n: number | null) => (n === null ? "Not Set" : `${n}%`);

export function AnnualTrainingDashboard({
  departmentId,
  employmentType,
  gradeId,
}: {
  departmentId: string;
  employmentType: string;
  gradeId: string;
}) {
  const [year, setYear] = useState(new Date().getFullYear());
  const palette = useChartPalette();
  const [, navigate] = useLocation();
  const { data, isPending, error, isFetching } = useAnnualTraining(
    year,
    departmentId,
    employmentType,
    gradeId,
  );
  const years = Array.from(
    { length: Math.max(new Date().getFullYear() + 1, year) - 2024 + 1 },
    (_, i) => 2024 + i,
  );
  const controls = (
    <div className="flex gap-3 items-center flex-wrap">
      <label className="flex gap-2 items-center text-xs">
        Reporting year
        <Input
          aria-label="Training reporting year"
          type="number"
          list="annual-training-years"
          min="2024"
          max="2100"
          className="w-24 h-9"
          value={year}
          onChange={(e) => {
            const n = Number(e.target.value);
            if (Number.isInteger(n) && n >= 2024 && n <= 2100) setYear(n);
          }}
        />
        <datalist id="annual-training-years">
          {years.map((y) => (
            <option key={y} value={y} />
          ))}
        </datalist>
      </label>
      <Button
        size="sm"
        variant="outline"
        onClick={() =>
          navigate(
            `/hrms/training?tab=annual&year=${year}&departmentId=${departmentId}&employmentType=${employmentType}&gradeId=${gradeId}`,
          )
        }
      >
        Manage Training & Competency
      </Button>
      {isFetching && (
        <span role="status" className="text-xs">
          Updating training analytics…
        </span>
      )}
    </div>
  );
  if (isPending)
    return (
      <>
        {controls}
        <p role="status">Loading annual training analytics…</p>
      </>
    );
  if (error || !data)
    return (
      <>
        {controls}
        <p role="alert">Could not load training analytics: {error?.message}</p>
      </>
    );
  const summary = data.summary,
    rows = data.departments;
  const allocated = summary.annualBudget;
  const remaining =
    allocated === null
      ? null
      : Math.round((allocated - summary.allocatedSpend) * 100) / 100;
  const utilisation =
    allocated === null || allocated === 0
      ? null
      : Math.round((summary.allocatedSpend / allocated) * 10000) / 100;
  const chart = (
    title: string,
    cols: string[],
    table: (string | number | null)[][],
    children: React.ReactNode,
  ) => (
    <ChartCard
      title={title}
      height={260}
      table={
        <DataTable
          cols={cols}
          rows={table.map((r) => r.map((v) => v ?? "Not Set"))}
        />
      }
    >
      {children}
    </ChartCard>
  );
  return (
    <div className="space-y-3 min-w-0" aria-label="Annual training analytics">
      <SectionHeader>Training Analytics</SectionHeader>
      {controls}
      <p className="text-xs text-muted-foreground">
        Eligible workforce at {data.cutoff}: interns and employees who exited by
        the reporting cutoff are excluded. Reliable employment periods determine
        historical departments; missing historical assignments remain
        unverified. Names and positions come from Employee Directory. Finance
        follows department and year; employment type and grade filters apply to
        workforce figures only.
      </p>
      {!data.storageReady && (
        <p role="status" className="text-amber-700 text-xs">
          Annual budget storage is not installed. Attendance analytics remain
          available; an additive migration is required before budgets or cost
          allocations can be saved.
        </p>
      )}
      <KpiRow>
        <KpiTile
          label="Annual Budget Allocated (RM)"
          value={money(allocated)}
          sub={`${summary.budgetsNotSet} departments Not Set`}
          accent="teal"
        />
        <KpiTile
          label="Budget Utilised (RM)"
          value={money(summary.allocatedSpend)}
          sub="Explicit departmental cost allocations"
          accent="amber"
        />
        <KpiTile
          label="Remaining Budget (RM)"
          value={money(remaining)}
          sub={
            summary.budgetsNotSet
              ? "Known allocations only; allocation incomplete"
              : "Negative amounts indicate overspend"
          }
          accent="blue"
        />
        <KpiTile
          label="Budget Utilisation"
          value={allocated === 0 ? "N/A" : percent(utilisation)}
          sub={
            allocated === 0
              ? summary.allocatedSpend
                ? "Spending against a zero budget"
                : "Explicit zero budget; ratio not applicable"
              : summary.budgetsNotSet
                ? "Known budget allocations only"
                : "Allocated session spending / annual budget"
          }
          accent="purple"
        />
        <KpiTile
          label="Employees Trained"
          value={summary.employeesTrained}
          sub={`${summary.employeesNotTrained} with zero completed hours`}
          accent="green"
        />
        <KpiTile
          label="Training Hours Completed"
          value={summary.completedHours}
          sub="Completed attendance; official reporting dates"
          accent="orange"
        />
      </KpiRow>
      <p className="text-xs text-amber-700 dark:text-amber-400">
        Company-wide unallocated spending: {money(summary.unallocatedSpend)} of{" "}
        {money(summary.totalRecordedSpend)} recorded session costs in {year}.
        These expenses are counted once and are not assigned to filtered
        departments. {summary.missingCostCount} completed sessions have no cost
        recorded; {summary.invalidAllocationCount} cost splits require review;{" "}
        {summary.undatedCompletedSessions} undated completed sessions are
        excluded from annual spending. {summary.historicalDepartmentUnverified}{" "}
        employee department assignments are historically unverified.{" "}
        {summary.historicalEligibilityUnverified} employees lack reliable
        historical employment dates and are excluded pending review.
      </p>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 [&>*]:min-w-0">
        {chart(
          "Budget Utilisation by Department",
          [
            "Department",
            "Annual budget",
            "Utilised",
            "Remaining",
            "Utilisation",
          ],
          rows.map((d) => [
            d.name,
            money(d.annualBudget),
            money(d.spent),
            money(d.remainingBudget),
            d.annualBudget === 0
              ? "Zero budget — ratio N/A"
              : percent(d.budgetUtilisation),
          ]),
          <ResponsiveContainer>
            <BarChart data={rows}>
              <CartesianGrid {...gridStyle} vertical={false} />
              <XAxis dataKey="name" tick={axisTick} />
              <YAxis tick={axisTick} />
              <Tooltip
                contentStyle={tooltipStyle}
                formatter={(v: number) => money(v)}
              />
              <Legend />
              <Bar
                dataKey="annualBudget"
                name="Annual Budget (RM)"
                fill={palette[2]}
              />
              <Bar dataKey="spent" name="Utilised (RM)" fill={palette[0]} />
            </BarChart>
          </ResponsiveContainer>,
        )}
        {chart(
          "Target vs Actual Training Hours by Department",
          ["Department", "Required", "Actual", "Remaining", "Completion"],
          rows.map((d) => [
            d.name,
            d.requiredHours,
            d.actualHours,
            d.remainingHours,
            d.eligibleEmployees ? percent(d.completionPercentage) : "N/A",
          ]),
          <ResponsiveContainer>
            <BarChart data={rows}>
              <CartesianGrid {...gridStyle} vertical={false} />
              <XAxis dataKey="name" tick={axisTick} />
              <YAxis tick={axisTick} />
              <Tooltip contentStyle={tooltipStyle} />
              <Legend />
              <Bar
                dataKey="requiredHours"
                name="Required Hours"
                fill={palette[2]}
              />
              <Bar
                dataKey="actualHours"
                name="Completed Hours"
                fill={palette[0]}
              />
            </BarChart>
          </ResponsiveContainer>,
        )}
        {chart(
          "Employees Trained vs Not Trained by Department",
          ["Department", "Eligible", "Trained", "Zero hours"],
          rows.map((d) => [
            d.name,
            d.eligibleEmployees,
            d.employeesTrained,
            d.employeesNotTrained,
          ]),
          <ResponsiveContainer>
            <BarChart data={rows}>
              <CartesianGrid {...gridStyle} vertical={false} />
              <XAxis dataKey="name" tick={axisTick} />
              <YAxis tick={axisTick} allowDecimals={false} />
              <Tooltip contentStyle={tooltipStyle} />
              <Legend />
              <Bar
                dataKey="employeesTrained"
                name="Trained"
                stackId="employees"
                fill={palette[0]}
              />
              <Bar
                dataKey="employeesNotTrained"
                name="Zero completed hours"
                stackId="employees"
                fill={palette[2]}
              />
            </BarChart>
          </ResponsiveContainer>,
        )}
        {chart(
          "Annual Training Performance Trends",
          [
            "Year",
            "Eligible",
            "Trained",
            "Zero hours",
            "Completed hours",
            "Known budget",
            "Allocated spending",
            "Unallocated spending",
          ],
          data.trend.map((t) => [
            t.year,
            t.eligibleEmployees,
            t.employeesTrained,
            t.employeesNotTrained,
            t.completedHours,
            money(t.annualBudget),
            money(t.allocatedSpend),
            money(t.unallocatedSpend),
          ]),
          <ResponsiveContainer>
            <LineChart data={data.trend}>
              <CartesianGrid {...gridStyle} />
              <XAxis dataKey="year" tick={axisTick} />
              <YAxis yAxisId="hours" tick={axisTick} />
              <YAxis
                yAxisId="people"
                orientation="right"
                tick={axisTick}
                allowDecimals={false}
              />
              <Tooltip contentStyle={tooltipStyle} />
              <Legend />
              <Line
                yAxisId="hours"
                type="monotone"
                dataKey="completedHours"
                name="Completed Hours"
                stroke={palette[0]}
              />
              <Line
                yAxisId="people"
                type="monotone"
                dataKey="employeesTrained"
                name="Employees Trained"
                stroke={palette[2]}
              />
            </LineChart>
          </ResponsiveContainer>,
        )}
      </div>
      <ReportCard
        title="Department Training Summary"
        bodyClassName="overflow-x-auto"
      >
        <DataTable
          cols={[
            "Department",
            "Eligible Employees",
            "Employees Trained",
            "Employees Not Trained",
            "Required Hours",
            "Actual Completed Hours",
            "Remaining Hours",
            "Completion",
            "Annual Budget",
            "Budget Utilised",
            "Remaining Budget",
          ]}
          rows={rows.map((d) => [
            d.name,
            d.eligibleEmployees,
            d.employeesTrained,
            d.employeesNotTrained,
            d.requiredHours ?? "Not Set",
            d.actualHours,
            d.remainingHours ?? "Not Set",
            d.eligibleEmployees ? percent(d.completionPercentage) : "N/A",
            money(d.annualBudget),
            money(d.spent),
            money(d.remainingBudget),
          ])}
        />
        <p className="text-xs text-muted-foreground mt-2">
          Trained means positive completed hours. Remaining hours sum employee
          shortfalls; excess hours from one employee do not satisfy another
          employee’s KPI. Unknown targets remain Not Set.
        </p>
      </ReportCard>
    </div>
  );
}
