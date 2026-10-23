import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import {
  listDepartments,
  listGrades,
  saveAnnualTrainingBudget,
  saveTrainingCostAllocation,
} from "@/lib/hrms-api";
import { useAnnualTraining } from "@/hooks/use-annual-training";
import { DataTable, FilterSelect } from "@/components/report-ui";
import { EmployeeTrainingDirectory } from "@/components/employee-training-directory";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
const money = (n: number | null) =>
  n === null
    ? "Not Set"
    : `RM ${n.toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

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
export function AnnualTrainingManagement({
  view,
  onTargets,
}: {
  view: "annual" | "directory";
  onTargets: (year: number) => void;
}) {
  const params = new URLSearchParams(window.location.search);
  const initialYear = Number(params.get("year"));
  const [year, setYear] = useState(
    Number.isInteger(initialYear) && initialYear >= 2024 && initialYear <= 2100
      ? initialYear
      : new Date().getFullYear(),
  );
  const [departmentId, setDepartmentId] = useState(
    params.get("departmentId") || "all",
  );
  const [employmentType, setEmploymentType] = useState(
    params.get("employmentType") || "all",
  );
  const [gradeId, setGradeId] = useState(params.get("gradeId") || "all");
  const [reportingScope, setReportingScope] = useState(false);
  const { data, isPending, error, isFetching } = useAnnualTraining(
    year,
    departmentId,
    employmentType,
    gradeId,
  );
  const { data: departments = [] } = useQuery({
    queryKey: ["hrms-departments"],
    queryFn: listDepartments,
  });
  const { data: grades = [] } = useQuery({
    queryKey: ["hrms-grades"],
    queryFn: listGrades,
  });
  const rows = data?.departments ?? [];
  return (
    <div
      className="space-y-3 min-w-0"
      aria-label="Annual training management"
      data-reporting-year={data?.year}
    >
      {(view === "annual" || reportingScope) && (
        <div className="flex flex-wrap gap-3 items-end">
          <label className="text-xs space-y-1">
            Reporting year
            <Input
              aria-label="Training reporting year"
              type="number"
              min="2024"
              max="2100"
              value={year}
              className="w-24 h-9"
              onChange={(e) => {
                const n = Number(e.target.value);
                if (Number.isInteger(n) && n >= 2024 && n <= 2100) setYear(n);
              }}
            />
          </label>
          <FilterSelect
            label="Department"
            value={departmentId}
            onChange={setDepartmentId}
            allLabel="All Departments"
            options={departments.map((d) => ({
              value: String(d.id),
              label: d.name,
            }))}
          />
          <FilterSelect
            label="Employment Type"
            value={employmentType}
            onChange={setEmploymentType}
            allLabel="All Types"
            options={[
              { value: "FTE", label: "FTE" },
              { value: "ICS", label: "ICS" },
            ]}
          />
          <FilterSelect
            label="Position Grade"
            value={gradeId}
            onChange={setGradeId}
            allLabel="All Grades"
            options={grades.map((g) => ({
              value: String(g.id),
              label: g.code,
            }))}
          />
        </div>
      )}
      {view === "directory" && (
        <label className="flex gap-2 items-center text-xs">
          <input
            type="checkbox"
            checked={reportingScope}
            onChange={(e) => setReportingScope(e.target.checked)}
          />
          Limit to reporting workforce and selected-year history (including
          resigned contributions)
        </label>
      )}
      {view === "directory" && !reportingScope ? (
        <EmployeeTrainingDirectory
          initialYear={year}
          onTargets={() => onTargets(year)}
          onReportingYearChange={setYear}
        />
      ) : isPending ? (
        <p role="status">Loading annual training records…</p>
      ) : error || !data ? (
        <p role="alert">Could not load training: {error?.message}</p>
      ) : (
        <>
          {isFetching && (
            <p role="status" className="text-xs">
              Updating training records…
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            Eligible workforce at {data.cutoff}: interns and employees who
            exited by the reporting cutoff are excluded. Historical departments
            and employment periods determine reporting eligibility. Finance
            follows department and year; employment type and grade filters apply
            to workforce figures only.
          </p>
          {!data.storageReady && (
            <p role="status" className="text-xs text-amber-700">
              Annual budget storage is not installed. Attendance records remain
              available; financial allocations cannot be saved.
            </p>
          )}
          {view === "directory" ? (
            <EmployeeTrainingDirectory
              reportingYear={year}
              onReportingYearChange={setYear}
              employeeIds={[...data.employees, ...data.resignedEmployees].map(
                (e) => e.id,
              )}
              performance={[...data.employees, ...data.resignedEmployees]}
              onTargets={() => onTargets(year)}
            />
          ) : (
            <>
              <details className="border rounded p-3 overflow-x-auto" open>
                <summary className="cursor-pointer font-medium text-sm">
                  No Training Attended
                </summary>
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
              </details>
              <details className="border rounded p-3 overflow-x-auto">
                <summary className="cursor-pointer font-medium text-sm">
                  Annual department budget allocations
                </summary>
                <DataTable
                  cols={[
                    "Department",
                    "Annual Budget",
                    ...(data.canManageBudgets
                      ? ["Update allocation (RM)"]
                      : []),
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
                                    <p className="text-xs mb-1">
                                      {source.name}
                                    </p>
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
                  allocations. No row means Not Set; zero is an explicit
                  allocation.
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
                    ...(data.canManageBudgets
                      ? ["Update department split (RM)"]
                      : []),
                  ]}
                  rows={data.costs.map((s) => [
                    s.title,
                    s.sessionDate ?? "—",
                    s.cost === null
                      ? "Cost not recorded"
                      : money(Number(s.cost)),
                    s.allocations
                      .map(
                        (a) =>
                          `${data.departmentOptions.find((d) => d.id === a.departmentId)?.name}: ${money(Number(a.amount))}`,
                      )
                      .join(", ") || "No valid allocation",
                    s.unallocated === null
                      ? "Cost not recorded"
                      : money(s.unallocated),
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
                  sessions. Saving updates that department’s split; total splits
                  cannot exceed the session cost. A zero split releases that
                  allocation. Costs are never inferred from attendees, course
                  categories or free-text department scope.
                </p>
              </details>
              <details className="border rounded p-3 overflow-x-auto">
                <summary className="cursor-pointer font-medium text-sm">
                  Company-wide individual training expenses
                </summary>
                <DataTable
                  cols={[
                    "Training",
                    "Date",
                    "Price (RM)",
                    "Department",
                    "Classification",
                  ]}
                  rows={(data.recordExpenses ?? []).map((r) => [
                    r.trainingName,
                    r.completedDate,
                    money(r.price),
                    r.departmentName,
                    r.classificationBasis,
                  ])}
                  empty="No individual training prices recorded for this reporting year."
                />
                <p className="text-xs text-muted-foreground">
                  Prices are saved against individual training records.
                  Session-linked attendance uses session costs and existing
                  allocations only. Historical department assignments use
                  employment history at the training date; unverified expenses
                  remain unallocated. Workforce-only filters do not change
                  finance totals.
                </p>
              </details>
              <details className="border rounded p-3 overflow-x-auto">
                <summary className="cursor-pointer font-medium text-sm">
                  Planned Training — Selected Year
                </summary>
                <DataTable
                  cols={["Session", "Official Date"]}
                  rows={data.plannedSessions.map((s) => [
                    s.title,
                    s.sessionDate ?? "—",
                  ])}
                  empty="No planned sessions for this reporting year."
                />
              </details>
            </>
          )}
        </>
      )}
    </div>
  );
}
