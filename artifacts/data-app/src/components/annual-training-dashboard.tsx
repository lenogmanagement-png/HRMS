import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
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
  getAnnualTraining,
  saveAnnualTrainingBudget,
  saveTrainingCostAllocation,
} from "@/lib/hrms-api";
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
import { EmployeeTrainingDirectory } from "@/components/employee-training-directory";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
const money = (n: number | null) =>
  n === null
    ? "Not Set"
    : `RM ${n.toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const percent = (n: number | null) => (n === null ? "Not Set" : `${n}%`);

function BudgetEditor({
  departmentId,
  year,
  amount,
}: {
  departmentId: number;
  year: number;
  amount: number | null;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const { toast } = useToast();
  const save = useMutation({
    mutationFn: () =>
      saveAnnualTrainingBudget(departmentId, year, draft ?? String(amount)),
    onSuccess: () => {
      setDraft(null);
      toast({ title: "Annual budget saved" });
    },
    onError: (e: Error) =>
      toast({
        title: "Budget not saved",
        description: e.message,
        variant: "destructive",
      }),
  });
  return (
    <form
      className="flex gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <Input
        aria-label={`Annual budget for department ${departmentId}`}
        type="number"
        min="0"
        step="0.01"
        max="999999999999.99"
        required
        placeholder="Not Set"
        value={draft ?? (amount === null ? "" : String(amount))}
        onChange={(e) => setDraft(e.target.value)}
        className="h-8 w-32"
      />
      <Button
        size="sm"
        variant="outline"
        disabled={save.isPending || draft === null}
      >
        Save budget
      </Button>
    </form>
  );
}
function AllocationEditor({
  sessionId,
  departments,
}: {
  sessionId: number;
  departments: { id: number; name: string }[];
}) {
  const [department, setDepartment] = useState("");
  const [amount, setAmount] = useState("");
  const { toast } = useToast();
  const save = useMutation({
    mutationFn: () =>
      saveTrainingCostAllocation(sessionId, Number(department), amount),
    onSuccess: () => toast({ title: "Session cost allocation saved" }),
    onError: (e: Error) =>
      toast({
        title: "Allocation not saved",
        description: e.message,
        variant: "destructive",
      }),
  });
  return (
    <form
      className="flex gap-2 flex-wrap"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <select
        aria-label={`Cost department for session ${sessionId}`}
        required
        value={department}
        onChange={(e) => setDepartment(e.target.value)}
        className="border rounded bg-background p-1 text-xs"
      >
        <option value="">Select department</option>
        {departments.map((d) => (
          <option value={d.id} key={d.id}>
            {d.name}
          </option>
        ))}
      </select>
      <Input
        aria-label={`Department cost for session ${sessionId}`}
        type="number"
        min="0"
        step="0.01"
        required
        value={amount}
        onChange={(e) => setAmount(e.target.value)}
        className="h-8 w-28"
      />
      <Button size="sm" variant="outline" disabled={save.isPending}>
        Save allocation
      </Button>
    </form>
  );
}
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
  const { data, isPending, error, isFetching } = useQuery({
    queryKey: [
      "hrms-training-analytics",
      year,
      departmentId,
      employmentType,
      gradeId,
    ],
    queryFn: ({ signal }) =>
      getAnnualTraining(
        year,
        {
          departmentId:
            departmentId === "all" ? undefined : Number(departmentId),
          employmentType: employmentType === "all" ? undefined : employmentType,
          gradeId: gradeId === "all" ? undefined : Number(gradeId),
        },
        signal,
      ),
    refetchInterval: 60000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: "always",
    staleTime: 0,
  });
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
        onClick={() => navigate("/hrms/training")}
      >
        Sessions, Course Catalogue & Annual Targets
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
      <SectionHeader>Training Management</SectionHeader>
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
      <ReportCard title="No Training Attended" bodyClassName="overflow-x-auto">
        <DataTable
          cols={[
            "Employee Code",
            "Employee Name",
            "Department",
            "Position",
            "Training Hours KPI",
            "Review",
          ]}
          rows={data.noTraining.map((e) => [
            e.empCode,
            e.fullName,
            e.departmentName,
            e.position ?? "—",
            e.requiredHours ?? "Not Set",
            e.completedAttendance
              ? "Attendance recorded with zero hours — review"
              : "No completed attendance",
          ])}
          empty={
            data.employees.length
              ? "All eligible employees have completed training hours in this reporting year."
              : "No eligible employees match this reporting scope."
          }
        />
      </ReportCard>
      <details className="border rounded p-3 overflow-x-auto" open>
        <summary className="cursor-pointer font-medium text-sm">
          Employee Training Directory — records, performance and certificates
        </summary>
        <p className="text-xs text-muted-foreground my-2">
          The existing directory and its save/upload workflows are reused. This
          view is scoped to the eligible reporting workforce and historical
          department assignments above; full history remains available in
          Training & Competency.
        </p>
        <EmployeeTrainingDirectory
          reportingYear={year}
          onReportingYearChange={(value) => {
            if (value >= 2024) setYear(value);
          }}
          employeeIds={data.employees.map((e) => e.id)}
          performance={data.employees}
          onTargets={() => navigate(`/hrms/training?tab=targets&year=${year}`)}
        />
      </details>
      <details className="border rounded p-3 overflow-x-auto">
        <summary className="cursor-pointer font-medium text-sm">
          Annual department budget allocations
        </summary>
        <DataTable
          cols={[
            "Department",
            "Annual Budget",
            ...(data.canManageBudgets ? ["Update allocation (RM)"] : []),
          ]}
          rows={rows
            .filter((d) => d.departmentId !== null)
            .map((d) => [
              d.name,
              money(d.annualBudget),
              ...(data.canManageBudgets
                ? [
                    <div
                      key={`${year}:${d.departmentId}`}
                      className="space-y-2"
                    >
                      {(
                        d.budgetAllocations ?? [
                          {
                            departmentId: d.departmentId,
                            name: d.name,
                            amount: d.annualBudget,
                          },
                        ]
                      ).map((source) => (
                        <div key={source.departmentId}>
                          {(d.budgetAllocations?.length ?? 1) > 1 && (
                            <p className="text-xs mb-1">{source.name}</p>
                          )}
                          <BudgetEditor
                            departmentId={source.departmentId!}
                            year={year}
                            amount={
                              source.amount === null
                                ? null
                                : Number(source.amount)
                            }
                          />
                        </div>
                      ))}
                    </div>,
                  ]
                : []),
            ])}
        />
        <p className="text-xs text-muted-foreground">
          Only HR super admins and super admins can change financial
          allocations. No row means Not Set; zero is an explicit allocation.
        </p>
      </details>
      <details className="border rounded p-3 overflow-x-auto">
        <summary className="cursor-pointer font-medium text-sm">
          Company-wide recorded session costs and department allocations
        </summary>
        <DataTable
          cols={[
            "Session",
            "Official Date",
            "Recorded Cost",
            "Department Splits",
            "Unallocated",
            ...(data.canManageBudgets ? ["Update department split (RM)"] : []),
          ]}
          rows={data.costs.map((s) => [
            s.title,
            s.sessionDate ?? "—",
            s.cost === null ? "Cost not recorded" : money(Number(s.cost)),
            s.allocations
              .map(
                (a) =>
                  `${data.departmentOptions.find((d) => d.id === a.departmentId)?.name}: ${money(Number(a.amount))}`,
              )
              .join(", ") || "No valid allocation",
            s.unallocated === null ? "Cost not recorded" : money(s.unallocated),
            ...(data.canManageBudgets
              ? [
                  <AllocationEditor
                    key={`${year}:${s.id}`}
                    sessionId={s.id}
                    departments={data.departmentOptions}
                  />,
                ]
              : []),
          ])}
          empty="No completed session costs in this reporting year."
        />
        <p className="text-xs text-muted-foreground">
          Enter an explicit amount for each department, including shared
          sessions. Saving updates that department’s split; total splits cannot
          exceed the session cost. A zero split releases that allocation. Costs
          are never inferred from attendees, course categories or free-text
          department scope.
        </p>
      </details>
      <ReportCard title="Planned Training — Selected Year">
        <DataTable
          cols={["Session", "Official Date"]}
          rows={data.plannedSessions.map((s) => [
            s.title,
            s.sessionDate ?? "—",
          ])}
          empty="No planned sessions for this reporting year."
        />
      </ReportCard>
    </div>
  );
}
