import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { matchesOrgPosition } from "@workspace/db/org-chart";
import { useAuth } from "./auth-provider";
import { useCanWrite } from "./module-scope";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import {
  fetchOrgAdmin,
  fetchOrgChart,
  proposeOrgChange,
  reviewOrgChange,
} from "@/lib/org-chart-api";

const selectClass =
  "h-10 w-full min-w-0 rounded-lg border bg-background px-3 text-sm";
/** All employee fields are read from Directory through the existing chart API.
 * Only explicit draft/approval actions write organisation assignments. */
export function OrgAssignmentManager({
  employeeId: fixedEmployeeId,
  hasUnsavedChanges = false,
  collapsible = false,
  showSummary = true,
  showDraftReview = true,
  initialEmployeeId,
  onDraftSaved,
}: {
  employeeId?: number;
  hasUnsavedChanges?: boolean;
  collapsible?: boolean;
  showSummary?: boolean;
  showDraftReview?: boolean;
  initialEmployeeId?: number;
  onDraftSaved?: () => void;
}) {
  const { user } = useAuth(),
    canWrite = useCanWrite();
  const allowed =
    !!user &&
    user.id > 0 &&
    ["super_admin", "hr_super_admin"].includes(user.role) &&
    canWrite;
  const query = useQuery({
    queryKey: ["hrms-organisation-chart", "admin"],
    queryFn: fetchOrgAdmin,
    enabled: allowed,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
  });
  const chart = useQuery({
    queryKey: ["hrms-organisation-chart", "official"],
    queryFn: fetchOrgChart,
    enabled: allowed,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  const [opened, setOpened] = useState(!collapsible),
    [search, setSearch] = useState("");
  const [employeeId, setEmployeeId] = useState(
      fixedEmployeeId
        ? String(fixedEmployeeId)
        : initialEmployeeId
          ? String(initialEmployeeId)
          : "",
    ),
    [positionId, setPositionId] = useState(""),
    [managerId, setManagerId] = useState("");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState("");
  const [confirmed, setConfirmed] = useState<Set<string>>(new Set());
  const data = query.data,
    official = chart.data;
  const summary =
    data?.summary ??
    (data && official && Array.isArray(data.unassignedEmployees)
      ? {
          totalPositions: official.positions.length,
          assignedPositions: official.positions.filter(
            (position) => position.occupants.length > 0,
          ).length,
          vacantPositions: official.positions.filter(
            (position) => position.vacant,
          ).length,
          unassignedEligibleEmployees: data.unassignedEmployees.length,
          assignmentsRequiringReview: data.issues.filter(
            (issue) => issue.kind !== "unassigned",
          ).length,
        }
      : undefined);
  useEffect(() => {
    if (initialEmployeeId && !fixedEmployeeId)
      setEmployeeId(String(initialEmployeeId));
  }, [initialEmployeeId, fixedEmployeeId]);
  const current = data?.assignments.find(
    (a) => a.employeeId === Number(employeeId),
  );
  useEffect(() => {
    setPositionId(current?.positionId ?? "");
    setManagerId(
      current?.managerEmployeeId ? String(current.managerEmployeeId) : "",
    );
    setError("");
  }, [employeeId, current?.id]);
  if (!allowed) return null;
  const section = (
    <h3 className="font-semibold">Organisation Chart assignment</h3>
  );
  if (query.isLoading || chart.isLoading)
    return (
      <section className="rounded-xl border p-4">
        {section}
        <p role="status" className="mt-2 text-sm">
          Loading saved Directory placement…
        </p>
      </section>
    );
  if (
    query.error ||
    chart.error ||
    !data ||
    !official?.ready ||
    !summary ||
    typeof data.version !== "number"
  )
    return (
      <section className="rounded-xl border p-4">
        {section}
        <p role="alert" className="mt-2 text-sm">
          {query.error?.message ??
            chart.error?.message ??
            "Organisation storage is not available. Employee editing remains available."}
        </p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            void query.refetch();
            void chart.refetch();
          }}
        >
          Retry assignment data
        </Button>
      </section>
    );
  const employee = data.employees.find((e) => e.id === Number(employeeId));
  const position = data.positions.find((p) => p.id === positionId);
  const parent = data.positions.find((p) => p.id === position?.parentId);
  const managers =
    official.positions
      .find((p) => p.id === position?.parentId)
      ?.occupants.filter((e) => e.id !== Number(employeeId)) ?? [];
  const matching =
    !!employee &&
    !!position &&
    position.status === "active" &&
    matchesOrgPosition(employee, position);
  const places = position
    ? position.capacity -
      (official.positions
        .find((p) => p.id === position.id)
        ?.occupants.filter((e) => e.id !== Number(employeeId)).length ?? 0)
    : 0;
  const managerValid =
    !managerId || managers.some((e) => e.id === Number(managerId));
  const employeeIssue = data.issues.find(
    (i) => i.employeeId === Number(employeeId),
  );
  const term = search.trim().toLocaleLowerCase();
  const filtered = data.employees.filter((e) =>
    [e.fullName, e.empCode, e.position ?? "", e.departmentName ?? ""].some(
      (v) => v.toLocaleLowerCase().includes(term),
    ),
  );
  const drafts = data.changes.filter(
    (c) =>
      c.status === "draft" &&
      c.operations.length === 1 &&
      c.operations.some(
        (op) =>
          (op.type === "assign" &&
            op.assignment.employeeId === Number(employeeId)) ||
          (op.type === "unassign" && op.employeeId === Number(employeeId)),
      ),
  );
  async function run(action: () => Promise<unknown>, success: string) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await action();
      setMessage(success);
      onDraftSaved?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="space-y-4 rounded-xl border bg-card p-4"
      data-org-assignment-manager
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        {section}
        {collapsible && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setOpened(!opened)}
          >
            {opened
              ? "Hide assignment controls"
              : "Manage employee assignments"}
          </Button>
        )}
      </div>
      {showSummary && !fixedEmployeeId && (
        <>
          <p className="text-xs text-muted-foreground">
            Approved active positions and current Employee Directory records.
            Reference-preview positions are excluded.
          </p>
          <dl
            className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-5"
            data-org-assignment-summary
          >
            {[
              ["Total organisational positions", summary.totalPositions],
              ["Assigned positions", summary.assignedPositions],
              ["Vacant positions", summary.vacantPositions],
              [
                "Unassigned eligible employees",
                summary.unassignedEligibleEmployees,
              ],
              [
                "Assignments requiring review",
                summary.assignmentsRequiringReview,
              ],
            ].map(([label, value]) => (
              <div key={label} className="rounded-lg border bg-muted/20 p-2">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="mt-1 text-lg font-semibold">{value}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
      {opened && (
        <>
          <p className="text-sm text-muted-foreground">
            Employee details come from Employee Directory. The approved position
            title defines the chart role; the Directory job title is displayed
            separately. Save employee changes before preparing or approving
            placement.
          </p>
          {hasUnsavedChanges && (
            <p
              role="status"
              className="rounded-lg border border-amber-300 p-3 text-sm"
            >
              Unsaved employee changes: save Employee Directory first, then
              reopen this editor to confirm placement against the saved
              department and team.
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {message && (
            <p role="status" className="text-sm text-primary">
              {message}
            </p>
          )}
          {!fixedEmployeeId && (
            <>
              <Label htmlFor="org-assignment-search">
                Search existing employees by name, code, title or department
              </Label>
              <Input
                id="org-assignment-search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Find an existing Directory record"
              />
              <details className="rounded-lg border p-3" data-org-unassigned>
                <summary className="cursor-pointer text-sm font-medium">
                  Unassigned Employees ({data.unassignedEmployees.length})
                </summary>
                <p className="my-2 text-xs text-muted-foreground">
                  Active employees without a valid approved occupancy, including
                  transfers awaiting placement. Choose a record to prepare a
                  reviewed assignment.
                </p>
                <ul className="max-h-56 space-y-1 overflow-auto">
                  {data.unassignedEmployees
                    .filter((e) => filtered.some((f) => f.id === e.id))
                    .map((e) => (
                      <li key={e.id}>
                        <button
                          type="button"
                          className="w-full rounded p-2 text-left text-sm hover:bg-muted"
                          onClick={() => {
                            setEmployeeId(String(e.id));
                            setSearch("");
                          }}
                        >
                          {e.empCode} · {e.fullName} ·{" "}
                          {e.departmentName ?? "No department"}
                        </button>
                      </li>
                    ))}
                </ul>
                {!data.unassignedEmployees.length && (
                  <p className="text-sm">
                    No active employees are awaiting placement.
                  </p>
                )}
              </details>
            </>
          )}
          {!data.positions.some((p) => p.status === "active") && (
            <p className="rounded-lg border p-3 text-sm">
              No approved organisational positions yet. HR must approve the
              structure before employees can be placed. Employee records remain
              unchanged.
            </p>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="org-assignment-employee">Existing employee</Label>
              <select
                id="org-assignment-employee"
                className={selectClass}
                value={employeeId}
                disabled={!!fixedEmployeeId || busy}
                onChange={(e) => setEmployeeId(e.target.value)}
              >
                <option value="">Select an active employee</option>
                {data.employees
                  .filter(
                    (e) =>
                      e.id === Number(employeeId) ||
                      filtered.some((f) => f.id === e.id),
                  )
                  .map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.empCode} · {e.fullName} ·{" "}
                      {e.departmentName ?? "No department"}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <Label htmlFor="org-assignment-position">
                Approved organisational position
              </Label>
              <select
                id="org-assignment-position"
                className={selectClass}
                value={positionId}
                disabled={!employee || busy}
                onChange={(e) => {
                  setPositionId(e.target.value);
                  setManagerId("");
                }}
              >
                <option value="">Select an approved position</option>
                {current &&
                  !data.positions.some(
                    (p) => p.id === positionId && p.status === "active",
                  ) &&
                  positionId && (
                    <option value={positionId} disabled>
                      Previous position is no longer active — choose another
                    </option>
                  )}
                {data.positions
                  .filter((p) => p.status === "active")
                  .map((p) => (
                    <option
                      key={p.id}
                      value={p.id}
                      disabled={!employee || !matchesOrgPosition(employee, p)}
                    >
                      {p.title} ·{" "}
                      {official.departments.find((d) => d.id === p.departmentId)
                        ?.name ?? "Company-wide"}
                      {p.subDepartmentId
                        ? ` / ${data.subDepartments.find((d) => d.id === p.subDepartmentId)?.name ?? "Team"}`
                        : ""}
                      {employee && !matchesOrgPosition(employee, p)
                        ? " — department/team mismatch"
                        : ""}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <Label htmlFor="org-assignment-manager">
                Specific reporting manager
              </Label>
              <select
                id="org-assignment-manager"
                className={selectClass}
                value={managerId}
                disabled={!position || busy}
                onChange={(e) => setManagerId(e.target.value)}
              >
                <option value="">Report to parent position</option>
                {managerId && !managerValid && (
                  <option value={managerId} disabled>
                    Previous manager is no longer eligible — review
                  </option>
                )}
                {managers.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.empCode} · {e.fullName}
                  </option>
                ))}
              </select>
            </div>
            <div
              className="rounded-lg bg-muted/30 p-3 text-xs"
              data-org-assignment-context
            >
              <p>
                <strong>Assignment status:</strong>{" "}
                {employeeIssue?.kind === "unassigned"
                  ? "Unassigned"
                  : employeeIssue
                    ? "Requires review"
                    : current
                      ? "Approved"
                      : "Unassigned"}
              </p>
              <p className="mt-1">
                <strong>Saved department/team:</strong>{" "}
                {employee?.departmentName ?? "Not selected"}
                {employee?.subDepartmentName
                  ? ` / ${employee.subDepartmentName}`
                  : ""}
              </p>
              <p className="mt-1">
                <strong>Reports to position:</strong>{" "}
                {parent?.title ??
                  (position ? "Company root" : "Select a position")}
              </p>
              <p className="mt-1">
                <strong>Available places:</strong>{" "}
                {position ? places : "Select a position"}
              </p>
              {employeeIssue && (
                <p className="mt-2 text-amber-700 dark:text-amber-300">
                  {employeeIssue.reason}
                </p>
              )}
            </div>
          </div>
          {fixedEmployeeId && !employee && (
            <p className="text-sm">
              This employee is inactive or unavailable for a new assignment.
              Existing records and placement history are retained.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              disabled={
                busy ||
                hasUnsavedChanges ||
                !matching ||
                !managerValid ||
                places < 1
              }
              onClick={() =>
                void run(
                  () =>
                    proposeOrgChange(
                      `Assign employee #${employee!.id}`,
                      data.version,
                      [
                        {
                          type: "assign",
                          assignment: {
                            id: crypto.randomUUID(),
                            positionId,
                            employeeId: employee!.id,
                            managerEmployeeId: Number(managerId) || null,
                          },
                        },
                      ],
                    ),
                  "Assignment draft saved. Confirm its saved employee, position and reporting relationship below before approval.",
                )
              }
            >
              Save assignment draft
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={busy || hasUnsavedChanges || !current}
              onClick={() =>
                void run(
                  () =>
                    proposeOrgChange(
                      `Unassign employee ${employeeId}`,
                      data.version,
                      [{ type: "unassign", employeeId: Number(employeeId) }],
                    ),
                  "Removal draft saved. The position will remain available after approval.",
                )
              }
            >
              Prepare removal
            </Button>
            <Link
              href={
                employeeId
                  ? `/hrms/organisation-chart?employeeId=${encodeURIComponent(employeeId)}`
                  : "/hrms/organisation-chart"
              }
              className="self-center text-sm text-primary underline"
            >
              Open Company Organisation Chart
            </Link>
          </div>
          {showDraftReview && !!drafts.length && (
            <div className="space-y-3">
              <h4 className="text-sm font-semibold">
                Review this employee's assignment drafts
              </h4>
              {drafts.map((change) => {
                const op = change.operations[0],
                  a = op.type === "assign" ? op.assignment : null;
                const target = a
                  ? data.positions.find((p) => p.id === a.positionId)
                  : undefined;
                const targetParent = data.positions.find(
                  (p) => p.id === target?.parentId,
                );
                const person = data.employees.find(
                  (e) => e.id === Number(employeeId),
                );
                const targetManager = a?.managerEmployeeId
                  ? data.employees.find((e) => e.id === a.managerEmployeeId)
                  : undefined;
                const stale = change.baseVersion !== data.version;
                return (
                  <div
                    key={change.id}
                    className="space-y-2 rounded-lg border p-3 text-sm"
                    data-org-assignment-draft={change.id}
                  >
                    <p className="font-semibold">{change.title}</p>
                    <p>
                      Employee:{" "}
                      {person
                        ? `${person.empCode} · ${person.fullName}`
                        : `#${employeeId} (inactive or unavailable)`}
                    </p>
                    <p>
                      Action:{" "}
                      {a
                        ? `Assign to ${target?.title ?? "unavailable position"}`
                        : "Remove current assignment; retain employee and vacant position"}
                    </p>
                    {a && (
                      <>
                        <p>
                          Department/team:{" "}
                          {official.departments.find(
                            (d) => d.id === target?.departmentId,
                          )?.name ?? "Company-wide"}
                          {target?.subDepartmentId
                            ? ` / ${data.subDepartments.find((d) => d.id === target.subDepartmentId)?.name ?? "Team"}`
                            : ""}
                        </p>
                        <p>
                          Reports to: {targetParent?.title ?? "Company root"}
                          {targetManager ? ` · ${targetManager.fullName}` : ""}
                        </p>
                      </>
                    )}
                    {stale && (
                      <p className="text-amber-700">
                        The approved structure changed. Reject this draft and
                        prepare a fresh one.
                      </p>
                    )}
                    <label className="flex items-start gap-2 text-xs">
                      <input
                        type="checkbox"
                        checked={confirmed.has(change.id)}
                        onChange={(e) =>
                          setConfirmed((previous) => {
                            const next = new Set(previous);
                            e.target.checked
                              ? next.add(change.id)
                              : next.delete(change.id);
                            return next;
                          })
                        }
                      />
                      I verified the employee ID, saved department/team,
                      position and reporting relationship above.
                    </label>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        size="sm"
                        disabled={
                          busy ||
                          hasUnsavedChanges ||
                          stale ||
                          !confirmed.has(change.id)
                        }
                        onClick={() =>
                          void run(
                            () => reviewOrgChange(change.id, "approve"),
                            "Assignment approved. The Organisation Chart now uses the current Employee Directory record.",
                          )
                        }
                      >
                        {a ? "Approve assignment" : "Approve removal"}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() =>
                          void run(
                            () => reviewOrgChange(change.id, "reject"),
                            "Draft rejected. No placement changed.",
                          )
                        }
                      >
                        Reject assignment draft
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </section>
  );
}
