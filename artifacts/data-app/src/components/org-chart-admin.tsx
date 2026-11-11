import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import {
  fetchOrgAdmin,
  fetchOrgAudit,
  fetchOrgReference,
  proposeOrgChange,
  reviewOrgChange,
  type OrgChart,
  type OrgOperation,
  type OrgPosition,
} from "@/lib/org-chart-api";

const selectClass = "h-10 w-full rounded-md border bg-background px-3 text-sm";
const blank = (): OrgPosition => ({
  id: crypto.randomUUID(),
  title: "",
  parentId: null,
  departmentId: null,
  subDepartmentId: null,
  displayOrder: 0,
  capacity: 1,
  status: "active",
});
export function OrgChartAdmin({ chart }: { chart: OrgChart }) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["hrms-organisation-chart", "admin"],
    queryFn: fetchOrgAdmin,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
  });
  const reference = useQuery({
    queryKey: ["hrms-organisation-chart", "reference"],
    queryFn: fetchOrgReference,
  });
  const audit = useQuery({
    queryKey: ["hrms-organisation-chart", "audit"],
    queryFn: fetchOrgAudit,
  });
  const [position, setPosition] = useState<OrgPosition>(blank);
  const [employeeId, setEmployeeId] = useState(""),
    [assignmentPosition, setAssignmentPosition] = useState(""),
    [managerId, setManagerId] = useState("");
  const [mapping, setMapping] = useState<Record<string, string>>({}),
    [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [error, setError] = useState("");
  const data = query.data;
  async function run(fn: () => Promise<unknown>, success: string) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await fn();
      setMessage(success);
      await queryClient.invalidateQueries({
        queryKey: ["hrms-organisation-chart"],
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const propose = (title: string, operations: OrgOperation[]) =>
    run(
      () => proposeOrgChange(title, chart.version, operations),
      "Draft saved. Review its details below before approval.",
    );
  if (query.isLoading) return <p>Loading organisation administration…</p>;
  if (query.error || !data)
    return (
      <p role="alert">{query.error?.message ?? "Administration unavailable"}</p>
    );
  const selectedPosition = data.positions.find(
    (p) => p.id === assignmentPosition,
  );
  const managerCandidates = data.assignments
    .filter((a) => a.positionId === selectedPosition?.parentId)
    .flatMap((a) => data.employees.filter((e) => e.id === a.employeeId));
  function positionName(id: string | null) {
    return (
      data!.positions.find((p) => p.id === id)?.title ??
      (id ? "New position in this draft" : "Company root")
    );
  }
  function employeeName(id: number | null) {
    return (
      data!.employees.find((e) => e.id === id)?.fullName ??
      (id ? "Inactive employee" : "Parent position")
    );
  }
  function proposedPositionName(id: string | null, operations: OrgOperation[]) {
    const found = operations.find(
      (op) => op.type === "position" && op.position.id === id,
    );
    return found?.type === "position" ? found.position.title : positionName(id);
  }
  return (
    <div className="space-y-6" data-org-admin>
      <p className="rounded-lg border bg-card p-4 text-sm">
        Changes are saved as drafts. Approval applies the reviewed structure
        immediately. Employee master records are never changed here.
      </p>
      {error && (
        <p
          className="rounded border border-destructive p-3 text-sm text-destructive"
          role="alert"
        >
          {error}
        </p>
      )}
      {message && (
        <p
          className="rounded border border-primary/30 p-3 text-sm"
          role="status"
        >
          {message}
        </p>
      )}
      <section className="rounded-xl border bg-card p-5">
        <h2 className="mb-4 text-lg font-semibold">
          Positions and reporting structure
        </h2>
        <Label htmlFor="org-edit-position">Edit an existing position</Label>
        <select
          id="org-edit-position"
          className={selectClass + " mb-4"}
          value={
            data.positions.some((p) => p.id === position.id) ? position.id : ""
          }
          onChange={(e) =>
            setPosition(
              data.positions.find((p) => p.id === e.target.value) ?? blank(),
            )
          }
        >
          <option value="">Create a new position</option>
          {data.positions.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title} ·{" "}
              {chart.departments.find((d) => d.id === p.departmentId)?.name ??
                "Company-wide"}
            </option>
          ))}
        </select>
        <form
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            void propose(`Position: ${position.title}`, [
              { type: "position", position },
            ]);
          }}
        >
          <div>
            <Label htmlFor="org-title">Position title</Label>
            <Input
              id="org-title"
              required
              maxLength={160}
              value={position.title}
              onChange={(e) =>
                setPosition({ ...position, title: e.target.value })
              }
            />
          </div>
          <div>
            <Label htmlFor="org-parent">Reports to position</Label>
            <select
              id="org-parent"
              className={selectClass}
              value={position.parentId ?? ""}
              onChange={(e) =>
                setPosition({ ...position, parentId: e.target.value || null })
              }
            >
              <option value="">Company root</option>
              {data.positions
                .filter((p) => p.id !== position.id && p.status === "active")
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
            </select>
          </div>
          <div>
            <Label htmlFor="org-department">Department</Label>
            <select
              id="org-department"
              className={selectClass}
              value={position.departmentId ?? ""}
              onChange={(e) =>
                setPosition({
                  ...position,
                  departmentId: Number(e.target.value) || null,
                  subDepartmentId: null,
                })
              }
            >
              <option value="">Company-wide</option>
              {chart.departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <Label htmlFor="org-subdepartment">Subdepartment</Label>
            <select
              id="org-subdepartment"
              className={selectClass}
              value={position.subDepartmentId ?? ""}
              onChange={(e) =>
                setPosition({
                  ...position,
                  subDepartmentId: Number(e.target.value) || null,
                })
              }
            >
              <option value="">None</option>
              {data.subDepartments
                .filter((d) => d.departmentId === position.departmentId)
                .map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
            </select>
          </div>
          <div>
            <Label htmlFor="org-capacity">Approved places</Label>
            <Input
              id="org-capacity"
              type="number"
              min={1}
              max={1000}
              required
              value={position.capacity}
              onChange={(e) =>
                setPosition({ ...position, capacity: Number(e.target.value) })
              }
            />
          </div>
          <div>
            <Label htmlFor="org-order">Display order</Label>
            <Input
              id="org-order"
              type="number"
              min={0}
              max={100000}
              required
              value={position.displayOrder}
              onChange={(e) =>
                setPosition({
                  ...position,
                  displayOrder: Number(e.target.value),
                })
              }
            />
          </div>
          <div>
            <Label htmlFor="org-position-status">Position status</Label>
            <select
              id="org-position-status"
              className={selectClass}
              value={position.status}
              onChange={(e) =>
                setPosition({
                  ...position,
                  status: e.target.value as OrgPosition["status"],
                })
              }
            >
              <option value="active">Active</option>
              <option value="retired">Retired</option>
            </select>
          </div>
          <div className="flex items-end">
            <Button type="submit" disabled={busy}>
              Save position draft
            </Button>
          </div>
        </form>
      </section>
      <section className="rounded-xl border bg-card p-5">
        <h2 className="mb-2 text-lg font-semibold">Employee assignments</h2>
        <p className="mb-4 text-sm text-muted-foreground">
          Use an existing active employee. A reassignment closes their previous
          assignment while retaining its history. Department-specific positions
          require the employee’s saved department to match.
        </p>
        <form
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            void propose(`Assign ${employeeName(Number(employeeId))}`, [
              {
                type: "assign",
                assignment: {
                  id: crypto.randomUUID(),
                  employeeId: Number(employeeId),
                  positionId: assignmentPosition,
                  managerEmployeeId: Number(managerId) || null,
                },
              },
            ]);
          }}
        >
          <div>
            <Label htmlFor="org-assignment-employee">Employee</Label>
            <select
              id="org-assignment-employee"
              className={selectClass}
              required
              value={employeeId}
              onChange={(e) => setEmployeeId(e.target.value)}
            >
              <option value="">Select employee</option>
              {data.employees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.fullName} · {e.departmentName ?? "No department"}
                </option>
              ))}
            </select>
          </div>
          <div>
            <Label htmlFor="org-assignment-position">Approved position</Label>
            <select
              id="org-assignment-position"
              className={selectClass}
              required
              value={assignmentPosition}
              onChange={(e) => {
                setAssignmentPosition(e.target.value);
                setManagerId("");
              }}
            >
              <option value="">Select position</option>
              {data.positions
                .filter((p) => p.status === "active")
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title} ·{" "}
                    {chart.departments.find((d) => d.id === p.departmentId)
                      ?.name ?? "Company-wide"}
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
              onChange={(e) => setManagerId(e.target.value)}
            >
              <option value="">Report to parent position</option>
              {managerCandidates
                .filter((e) => e.id !== Number(employeeId))
                .map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.fullName}
                  </option>
                ))}
            </select>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <Button type="submit" disabled={busy}>
              Save assignment draft
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={
                busy ||
                !employeeId ||
                !data.assignments.some(
                  (a) => a.employeeId === Number(employeeId),
                )
              }
              onClick={() =>
                void propose(`Unassign ${employeeName(Number(employeeId))}`, [
                  { type: "unassign", employeeId: Number(employeeId) },
                ])
              }
            >
              Mark employee unassigned
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={busy || !assignmentPosition}
              onClick={() =>
                void propose(`Vacate ${positionName(assignmentPosition)}`, [
                  { type: "vacate", positionId: assignmentPosition },
                ])
              }
            >
              Mark position vacant
            </Button>
          </div>
        </form>
      </section>
      <section className="rounded-xl border bg-card p-5">
        <h2 className="mb-3 text-lg font-semibold">
          HR reconciliation · {data.issues.length}
        </h2>
        <ul className="space-y-2 text-sm">
          {data.issues.map((i) => (
            <li key={i.employeeId}>
              <strong>{i.employeeName}</strong> — {i.reason}
            </li>
          ))}
        </ul>
        {!data.issues.length && (
          <p className="text-sm text-muted-foreground">
            No assignment issues identified.
          </p>
        )}
      </section>
      <section className="rounded-xl border bg-card p-5">
        <h2 className="mb-3 text-lg font-semibold">Proposed changes</h2>
        {!data.changes.length && (
          <p className="text-sm text-muted-foreground">No proposals yet.</p>
        )}
        <div className="space-y-3">
          {data.changes.map((change) => (
            <details
              key={change.id}
              className="rounded-lg border p-3"
              data-org-change={change.id}
            >
              <summary className="cursor-pointer text-sm font-semibold">
                {change.title} · {change.status}
              </summary>
              <p className="my-2 text-xs text-muted-foreground">
                Prepared {new Date(change.createdAt).toLocaleString()} ·{" "}
                {change.operations.length} operation(s)
              </p>
              <ul className="space-y-2 text-sm">
                {change.operations.map((op, i) => (
                  <li key={i}>
                    {op.type === "position" ? (
                      <>
                        <strong>{op.position.title}</strong> →{" "}
                        {proposedPositionName(
                          op.position.parentId,
                          change.operations,
                        )}
                        <br />
                        Department:{" "}
                        {chart.departments.find(
                          (d) => d.id === op.position.departmentId,
                        )?.name ?? "Company-wide"}
                        ; places: {op.position.capacity}; status:{" "}
                        {op.position.status}.<br />
                        Previously:{" "}
                        {data.positions.find((p) => p.id === op.position.id)
                          ?.title ?? "New position"}
                        ; parent:{" "}
                        {positionName(
                          data.positions.find((p) => p.id === op.position.id)
                            ?.parentId ?? null,
                        )}
                      </>
                    ) : op.type === "assign" ? (
                      <>
                        Assign{" "}
                        <strong>
                          {employeeName(op.assignment.employeeId)}
                        </strong>{" "}
                        to {positionName(op.assignment.positionId)}; reports to{" "}
                        {employeeName(op.assignment.managerEmployeeId)}
                      </>
                    ) : op.type === "unassign" ? (
                      <>Unassign {employeeName(op.employeeId)}</>
                    ) : (
                      <>Vacate {positionName(op.positionId)}</>
                    )}
                  </li>
                ))}
              </ul>
              {change.status === "draft" && (
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    disabled={busy || change.baseVersion !== chart.version}
                    onClick={() =>
                      void run(
                        () => reviewOrgChange(change.id, "approve"),
                        "Reviewed change approved and applied.",
                      )
                    }
                  >
                    Approve reviewed change
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() =>
                      void run(
                        () => reviewOrgChange(change.id, "reject"),
                        "Change rejected.",
                      )
                    }
                  >
                    Reject
                  </Button>
                  {change.baseVersion !== chart.version && (
                    <p className="text-sm text-amber-700">
                      The structure has changed. Reject this stale draft and
                      prepare a new one.
                    </p>
                  )}
                </div>
              )}
            </details>
          ))}
        </div>
      </section>
      <details className="rounded-xl border bg-card p-5">
        <summary className="cursor-pointer font-semibold">
          2026 PDF structural reference
        </summary>
        {reference.error && <p role="alert">{reference.error.message}</p>}
        {reference.data && (
          <div className="mt-3 space-y-4">
            <p className="text-sm">{reference.data.warning}</p>
            <p className="text-xs text-muted-foreground">
              Source: {reference.data.source}
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              {reference.data.departments.map((d) => (
                <div key={d}>
                  <Label htmlFor={"map-" + d}>{d} maps to</Label>
                  <select
                    id={"map-" + d}
                    className={selectClass}
                    value={mapping[d] ?? ""}
                    onChange={(e) =>
                      setMapping({ ...mapping, [d]: e.target.value })
                    }
                  >
                    <option value="">Choose existing department</option>
                    {chart.departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
            <Link
              href="/hrms/reference"
              className="text-sm text-primary underline"
            >
              Manage HRMS reference departments
            </Link>
            <div className="max-h-80 overflow-auto rounded border">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="bg-muted">
                    <th className="p-2">Position</th>
                    <th className="p-2">Reports to</th>
                    <th className="p-2">PDF occupant hint — verify</th>
                  </tr>
                </thead>
                <tbody>
                  {reference.data.nodes.map((n) => (
                    <tr key={n.key} className="border-t">
                      <td className="p-2">{n.title}</td>
                      <td className="p-2">
                        {reference.data!.nodes.find(
                          (p) => p.key === n.parentKey,
                        )?.title ?? "Company root"}
                      </td>
                      <td className="p-2">{n.referenceOccupant}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
              />
              I reviewed the reference links and department mappings. All
              positions will start vacant; employee matching requires separate
              HR verification.
            </label>
            <Button
              disabled={
                busy ||
                data.positions.length > 0 ||
                !confirmed ||
                reference.data.departments.some((d) => !mapping[d])
              }
              onClick={() => {
                const ids = Object.fromEntries(
                  reference.data!.nodes.map((n) => [
                    n.key,
                    crypto.randomUUID(),
                  ]),
                );
                void propose(
                  "2026 PDF structure — HR reviewed, no employee assignments",
                  reference.data!.nodes.map((n, index) => ({
                    type: "position",
                    position: {
                      id: ids[n.key],
                      title: n.title,
                      departmentId: n.department
                        ? Number(mapping[n.department])
                        : null,
                      subDepartmentId: null,
                      parentId: n.parentKey ? ids[n.parentKey] : null,
                      capacity: 1,
                      displayOrder: index,
                      status: "active",
                    },
                  })),
                );
              }}
            >
              Prepare reference structure draft
            </Button>
            {data.positions.length > 0 && (
              <p className="text-xs text-muted-foreground">
                An official structure already exists. Use individual position
                changes to avoid duplicating it.
              </p>
            )}
          </div>
        )}
      </details>
      <details className="rounded-xl border bg-card p-5">
        <summary className="cursor-pointer font-semibold">
          Organisational audit trail
        </summary>
        {audit.error && <p role="alert">{audit.error.message}</p>}
        <ul className="mt-3 space-y-2 text-sm">
          {audit.data?.map((a) => (
            <li key={a.id}>
              {new Date(a.createdAt).toLocaleString()} · {a.action} · user{" "}
              {a.actorId} ·{" "}
              {data.changes.find((c) => c.id === a.changeSetId)?.title ??
                "Earlier proposal"}
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}
