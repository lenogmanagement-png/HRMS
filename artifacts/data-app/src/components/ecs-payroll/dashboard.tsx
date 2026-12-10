import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowUpRight,
  Building2,
  CheckCircle2,
  ChevronRight,
  CircleDashed,
  Plus,
  Settings2,
} from "lucide-react";
import { Link, useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  ecsPath,
  overallStatuses,
  type AccountOption,
  type ContractRecord,
  type Cycle,
  type Dashboard,
  type DashboardFilter,
  type Task,
} from "@workspace/db/ecs-payroll";
import { ecsKey, ecsRequest } from "@/lib/ecs-payroll-api";
import { ContractForm, CycleConfigForm } from "./configuration";
import {
  cellClass,
  ErrorText,
  Field,
  formatCost,
  headingClass,
  Panel,
  ProgressBar,
  selectClass,
  Status,
} from "./shared";

type FiltersProps = {
  data: Dashboard | undefined;
  filters: DashboardFilter;
  setFilters: (filters: DashboardFilter) => void;
};
const months = Array.from({ length: 12 }, (_, i) => [
  String(i + 1).padStart(2, "0"),
  new Intl.DateTimeFormat("en", { month: "long", timeZone: "UTC" }).format(
    Date.UTC(2026, i, 1),
  ),
]);

function Filters({ data, filters, setFilters }: FiltersProps) {
  function field(
    key: keyof DashboardFilter,
    label: string,
    choices: string[][],
  ) {
    return (
      <Field label={label}>
        <select
          className={selectClass}
          value={filters[key] ?? ""}
          onChange={(e) =>
            setFilters({ ...filters, [key]: e.target.value || undefined })
          }
        >
          <option value="">All</option>
          {choices.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </Field>
    );
  }
  return (
    <Card className="grid grid-cols-2 gap-3 p-4 lg:grid-cols-5">
      {field(
        "year",
        "Payroll year",
        (data?.years ?? []).map((year) => [year, year]),
      )}
      {field("month", "Payroll month", months)}
      {field(
        "contract",
        "Contract number",
        (data?.contracts ?? []).map((contract) => [
          contract.number,
          contract.number,
        ]),
      )}
      {field(
        "project",
        "Project code",
        (data?.projects ?? []).map((project) => [project, project]),
      )}
      {field(
        "status",
        "Overall status",
        overallStatuses.map((status) => [status, status]),
      )}
    </Card>
  );
}

function TaskText({
  contract,
  period,
  task,
}: {
  contract: string;
  period: string;
  task: Task;
}) {
  return (
    <span>
      <span
        className={task.urgent ? "font-medium text-destructive" : "font-medium"}
      >
        {task.label}
      </span>
      <span className="block text-xs text-muted-foreground">
        {contract} · {period}
        {task.assigneeId ? " · Assigned to you" : ""}
      </span>
    </span>
  );
}

export function EcsDashboard({
  operator,
  canWrite,
}: {
  operator: boolean;
  canWrite: boolean;
}) {
  const [filters, setFilters] = useState<DashboardFilter>({});
  const [manage, setManage] = useState(false);
  const [removing, setRemoving] = useState<ContractRecord | null>(null);
  const [modal, setModal] = useState<ContractRecord | "new" | "cycle" | null>(
    null,
  );
  const [, navigate] = useLocation();
  const qc = useQueryClient();
  const removal = useMutation({
    mutationFn: ({ number, version }: ContractRecord) =>
      ecsRequest(`/contracts/${encodeURIComponent(number)}`, "DELETE", {
        version,
      }),
    onSuccess: (_, { number }) => {
      setRemoving(null);
      setFilters((current) =>
        current.contract === number
          ? { ...current, contract: undefined }
          : current,
      );
      void qc.invalidateQueries({ queryKey: ecsKey });
    },
  });
  const query = useQuery({
    queryKey: [...ecsKey, "dashboard", filters],
    queryFn: () =>
      ecsRequest<Dashboard>(
        `/dashboard?${new URLSearchParams(
          Object.entries(filters).filter(
            (entry): entry is [string, string] => typeof entry[1] === "string",
          ),
        )}`,
      ),
    placeholderData: (previous) => previous,
    refetchInterval: 60_000,
  });
  const assignees = useQuery({
    queryKey: [...ecsKey, "assignees"],
    queryFn: () => ecsRequest<AccountOption[]>("/assignees"),
    enabled: modal !== null && operator && canWrite,
  });
  const data = query.error ? undefined : query.data;
  const deletionBlock = removing
    ? data?.contractDeletionBlocks?.[removing.number]
    : null;
  const active = data?.contracts.filter((contract) => contract.active) ?? [];
  const tasks = (
    data?.cycles.flatMap((cycle) =>
      cycle.tasks.map((task) => ({ cycle, task })),
    ) ?? []
  ).sort((a, b) => Number(b.task.urgent) - Number(a.task.urgent));
  function saved(cycle?: Cycle) {
    setModal(null);
    void qc.invalidateQueries({ queryKey: ecsKey });
    if (cycle) navigate(`${ecsPath}/cycle/${cycle.id}`);
  }
  return (
    <>
      {operator && canWrite && (
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            variant="outline"
            onClick={() => setManage(!manage)}
            aria-expanded={manage}
          >
            <Settings2 className="size-4" /> Manage contracts
          </Button>
          <Button onClick={() => setModal("cycle")} disabled={!active.length}>
            <Plus className="size-4" /> Create payroll cycle
          </Button>
        </div>
      )}
      {manage && operator && canWrite && (
        <Panel title="ECS contracts">
          <div className="flex justify-end">
            <Button size="sm" onClick={() => setModal("new")}>
              <Plus className="size-4" /> Register contract
            </Button>
          </div>
          {!data?.contracts.length && (
            <p className="text-sm text-muted-foreground">
              Register a contract or import the ECS master list to get started.
            </p>
          )}
          <ul className="divide-y">
            {data?.contracts.map((contract) => (
              <li
                className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
                key={contract.number}
              >
                <span>
                  <strong>{contract.number}</strong> · {contract.name}{" "}
                  {contract.projectCode && `· ${contract.projectCode}`}{" "}
                  {contract.active ? "" : "· Inactive"}
                </span>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setModal(contract)}
                  >
                    Configure
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="text-destructive"
                    aria-label={`Delete contract ${contract.number}`}
                    onClick={() => {
                      removal.reset();
                      setRemoving(contract);
                    }}
                  >
                    Delete
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      <Filters data={data} filters={filters} setFilters={setFilters} />
      <ErrorText error={query.error} />
      {query.isPending && (
        <p className="text-sm text-muted-foreground">
          Loading payroll dashboard…
        </p>
      )}
      {data && (
        <>
          <div
            className="grid grid-cols-2 gap-3 xl:grid-cols-4"
            aria-live="polite"
          >
            {[
              {
                label: "Active contracts",
                value: data.summary.active,
                Icon: Building2,
                accent: "bg-emerald-100 text-emerald-800",
              },
              {
                label: "Completed payroll cycles",
                value: data.summary.completed,
                Icon: CheckCircle2,
                accent: "bg-teal-100 text-teal-800",
              },
              {
                label: "In progress",
                value: data.summary.inProgress,
                Icon: CircleDashed,
                accent: "bg-blue-100 text-blue-800",
              },
              {
                label: "Needs attention",
                value: data.summary.attention,
                Icon: AlertTriangle,
                accent: "bg-amber-100 text-amber-900",
              },
            ].map(({ label, value, Icon, accent }) => (
              <Card className="flex items-start gap-3 p-4" key={label}>
                <span className={`rounded-lg p-2 ${accent}`}>
                  <Icon className="size-4" />
                </span>
                <div>
                  <p className="text-xs font-medium text-muted-foreground">
                    {label}
                  </p>
                  <p className="mt-1 text-2xl font-semibold tabular-nums">
                    {value}
                  </p>
                </div>
              </Card>
            ))}
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Panel title="Payroll cycle progress">
              <ProgressBar label="Pre-payroll" value={data.summary.pre} />
              <ProgressBar
                label="Payroll processing"
                color="bg-blue-600"
                value={data.summary.processing}
              />
              <ProgressBar
                label="Post-payroll"
                color="bg-teal-600"
                value={data.summary.post}
              />
            </Panel>
            <Panel title="Outstanding tasks">
              {tasks.length ? (
                <ul className="max-h-64 divide-y overflow-auto">
                  {tasks.map(({ cycle, task }) => (
                    <li key={`${cycle.id}-${task.label}`}>
                      {cycle.canOpen ? (
                        <Link
                          className="flex items-center justify-between gap-3 rounded px-1 py-2 text-sm hover:bg-muted focus-visible:outline focus-visible:outline-primary"
                          href={`${ecsPath}/cycle/${cycle.id}#${task.section}`}
                        >
                          <TaskText
                            contract={cycle.contractNumber}
                            period={cycle.period}
                            task={task}
                          />
                          <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                        </Link>
                      ) : (
                        <div className="px-1 py-2 text-sm">
                          <TaskText
                            contract={cycle.contractNumber}
                            period={cycle.period}
                            task={task}
                          />
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">
                  No outstanding tasks for the selected filters.
                </p>
              )}
            </Panel>
          </div>
          <Panel title="Payroll costing overview">
            {data.summary.costing ? (
              <dl className="grid gap-3 text-sm sm:grid-cols-3">
                {[
                  ["Gross earnings", data.summary.costing.earnings],
                  ["Deductions", data.summary.costing.deductions],
                  [
                    "Net payroll",
                    data.summary.costing.earnings -
                      data.summary.costing.deductions,
                  ],
                ].map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="font-semibold">
                      {formatCost(Number(value))}
                    </dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className="text-sm text-muted-foreground">
                No payroll calculations recorded for the selected filters.
              </p>
            )}
          </Panel>
          <Panel title="Contract-level payroll tracker">
            {data.cycles.length ? (
              <div className="overflow-auto">
                <table className="w-full text-sm">
                  <thead className={headingClass}>
                    <tr>
                      {[
                        "Contract / Period",
                        "Manpower",
                        "Timesheets received",
                        "Pre-payroll",
                        "Processing",
                        "Post-payroll",
                        "Basic salary",
                        "OT",
                        "Payslips generated",
                        "Net payroll",
                        "Overall status",
                      ].map((label) => (
                        <th key={label} className={cellClass}>
                          {label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {data.cycles.map((cycle) => (
                      <tr key={cycle.id} className="hover:bg-muted/35">
                        <td className={cellClass}>
                          {cycle.canOpen ? (
                            <Link
                              href={`${ecsPath}/cycle/${cycle.id}`}
                              className="font-semibold text-primary hover:underline"
                            >
                              {cycle.contractNumber}{" "}
                              <ArrowUpRight className="inline size-3" />
                            </Link>
                          ) : (
                            <span className="font-semibold">
                              {cycle.contractNumber}
                            </span>
                          )}
                          <p className="text-xs text-muted-foreground">
                            {cycle.contractName} · {cycle.period}
                            {cycle.projectCode && ` · ${cycle.projectCode}`}
                          </p>
                        </td>
                        <td className={cellClass}>{cycle.timesheets.total}</td>
                        <td className={cellClass}>
                          {cycle.timesheets.received}/{cycle.timesheets.total} ·{" "}
                          {cycle.timesheets.submissionRate}%
                        </td>
                        <td className={cellClass}>
                          <Status value={cycle.pre.label} />
                        </td>
                        <td className={cellClass}>
                          <Status value={cycle.processing.label} />
                        </td>
                        <td className={cellClass}>
                          <Status value={cycle.post.label} />
                        </td>
                        {(["Basic Salary", "Overtime (OT)"] as const).map(
                          (type) => (
                            <td key={type} className={cellClass}>
                              <Status value={cycle.payments[type] ?? "—"} />
                              {cycle.runWorkflows?.[type] && (
                                <p className="mt-1 text-xs text-muted-foreground">
                                  {cycle.runWorkflows[type]}
                                </p>
                              )}
                            </td>
                          ),
                        )}
                        <td className={cellClass}>
                          {cycle.payslips.generated}/{cycle.payslips.expected}
                        </td>
                        <td className={cellClass}>
                          {cycle.costing
                            ? formatCost(
                                cycle.costing.earnings -
                                  cycle.costing.deductions,
                              )
                            : "—"}
                        </td>
                        <td className={cellClass}>
                          <Status value={cycle.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                No payroll cycles match the selected filters.
              </p>
            )}
          </Panel>
        </>
      )}
      <Dialog
        open={modal !== null}
        onOpenChange={(open) => {
          if (!open) setModal(null);
        }}
      >
        <DialogContent className="ecs-payroll-theme max-h-[90vh] overflow-auto text-foreground sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {modal === "cycle"
                ? "Create payroll cycle"
                : modal === "new"
                  ? "Register ECS contract"
                  : "Configure ECS contract"}
            </DialogTitle>
            <DialogDescription>
              {modal === "cycle"
                ? "The payroll cycle starts with a snapshot of the assignments in its cut-off period."
                : "Set the default payment runs, document requirements and approval routing for new cycles."}
            </DialogDescription>
          </DialogHeader>
          <ErrorText error={assignees.error} />
          {assignees.isLoading && (
            <p className="text-sm text-muted-foreground">
              Loading eligible accounts…
            </p>
          )}
          {assignees.data &&
            (modal === "cycle" ? (
              <CycleConfigForm
                contracts={active}
                users={assignees.data}
                onCreated={saved}
              />
            ) : (
              modal && (
                <ContractForm
                  contract={modal === "new" ? undefined : modal}
                  users={assignees.data}
                  onSaved={() => saved()}
                />
              )
            ))}
        </DialogContent>
      </Dialog>
      <Dialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open && !removal.isPending) setRemoving(null);
        }}
      >
        <DialogContent className="ecs-payroll-theme text-foreground">
          <DialogHeader>
            <DialogTitle>Delete ECS contract</DialogTitle>
            <DialogDescription>
              {deletionBlock ? (
                deletionBlock
              ) : (
                <>
                  Permanently delete {removing?.number} · {removing?.name}?
                  {removing?.active === false &&
                    " This also permanently deletes any manpower assignments for this contract and profiles with no other assignments."}
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          <ErrorText error={removal.error} />
          <div className="flex justify-end gap-2">
            <Button
              variant="outline"
              disabled={removal.isPending}
              onClick={() => setRemoving(null)}
            >
              {deletionBlock ? "Close" : "Cancel"}
            </Button>
            {removing && !deletionBlock && (
              <Button
                variant="destructive"
                disabled={removal.isPending}
                onClick={() => removal.mutate(removing)}
              >
                {removal.isPending ? "Deleting…" : "Delete contract"}
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
