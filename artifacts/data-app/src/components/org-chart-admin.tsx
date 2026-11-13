import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { OrgAssignmentManager } from "./org-chart-assignment";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { OrgChartCanvas } from "./org-chart-canvas";
import { referenceStructurePreview } from "@/lib/org-chart-api";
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
export type OrgAdminSection =
  | "departments"
  | "positions"
  | "relationships"
  | "assignments"
  | "drafts"
  | "issues"
  | "reference"
  | "audit";
export function OrgChartAdmin({
  chart,
  section = "positions",
  onDraftPrepared,
  onApplied,
  onResolve,
  initialEmployeeId,
}: {
  chart: OrgChart;
  section?: OrgAdminSection;
  onDraftPrepared?: () => void;
  onApplied?: () => void;
  onResolve?: (id: number) => void;
  initialEmployeeId?: number;
}) {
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
  const [referenceStep, setReferenceStep] = useState(0);
  const [reviewed, setReviewed] = useState<Set<string>>(new Set());
  const [history, setHistory] = useState(false);
  const [queueFilter, setQueueFilter] = useState("all");
  const [position, setPosition] = useState<OrgPosition>(blank);
  const [assignmentPosition, setAssignmentPosition] = useState("");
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
    run(async () => {
      await proposeOrgChange(title, chart.version, operations);
      if (section === "reference") {
        setReferenceStep(0);
        setConfirmed(false);
      }
      onDraftPrepared?.();
    }, "Draft saved. Open Review & Approve to review the change.");
  if (query.isLoading) return <p>Loading organisation administration…</p>;
  if (query.error || !data)
    return (
      <p role="alert">{query.error?.message ?? "Administration unavailable"}</p>
    );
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
      {section === "departments" && (
        <section className="rounded-xl border bg-card p-5">
          <h2 className="text-lg font-semibold">Departments</h2>
          <p className="my-3 text-sm text-muted-foreground">
            Use the existing HRMS department register. Position changes
            reference these same departments.
          </p>
          <ul className="mb-4 grid gap-2 sm:grid-cols-2">
            {chart.departments.map((d) => (
              <li key={d.id} className="rounded border p-3 text-sm">
                {d.name}
              </li>
            ))}
          </ul>
          <Button asChild variant="outline">
            <Link href="/hrms/reference">
              Manage HRMS reference departments
            </Link>
          </Button>
        </section>
      )}
      {(section === "positions" || section === "relationships") && (
        <>
          <section className="rounded-xl border bg-card p-5">
            <h2 className="mb-4 text-lg font-semibold">
              {section === "relationships"
                ? "Reporting Relationships"
                : "Organisational Positions"}
            </h2>
            <Label htmlFor="org-edit-position">Edit an existing position</Label>
            <select
              id="org-edit-position"
              className={selectClass + " mb-4"}
              value={
                data.positions.some((p) => p.id === position.id)
                  ? position.id
                  : ""
              }
              onChange={(e) =>
                setPosition(
                  data.positions.find((p) => p.id === e.target.value) ??
                    blank(),
                )
              }
            >
              <option value="">Create a new position</option>
              {data.positions.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title} ·{" "}
                  {chart.departments.find((d) => d.id === p.departmentId)
                    ?.name ?? "Company-wide"}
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
                    setPosition({
                      ...position,
                      parentId: e.target.value || null,
                    })
                  }
                >
                  <option value="">Company root</option>
                  {data.positions
                    .filter(
                      (p) => p.id !== position.id && p.status === "active",
                    )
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
                    setPosition({
                      ...position,
                      capacity: Number(e.target.value),
                    })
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
        </>
      )}
      {section === "assignments" && (
        <>
          <OrgAssignmentManager
            showSummary={false}
            showDraftReview={false}
            initialEmployeeId={initialEmployeeId}
            onDraftSaved={onDraftPrepared}
          />
          <section className="space-y-3 rounded-xl border bg-card p-5">
            <h2 className="font-semibold">Vacate an approved position</h2>
            <p className="text-sm text-muted-foreground">
              Preparing a vacancy draft does not remove employees or their
              history. Approval closes the selected position's current
              assignments.
            </p>
            <Label htmlFor="org-vacate-position">Position to vacate</Label>
            <select
              id="org-vacate-position"
              className={selectClass}
              value={assignmentPosition}
              onChange={(e) => setAssignmentPosition(e.target.value)}
            >
              <option value="">Select position</option>
              {data.positions
                .filter((p) => p.status === "active")
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
            </select>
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
          </section>
        </>
      )}
      {section === "issues" && (
        <>
          <section className="rounded-xl border bg-card p-5">
            <h2 className="mb-3 text-lg font-semibold">
              HR reconciliation · {data.issues.length}
            </h2>
            <ul className="space-y-2 text-sm">
              {data.issues.map((i) => (
                <li key={i.employeeId}>
                  <strong>{i.employeeName}</strong> · Employee ID {i.employeeId}{" "}
                  — {i.reason}
                  <Button
                    className="ml-2"
                    size="sm"
                    variant="outline"
                    onClick={() => onResolve?.(i.employeeId)}
                  >
                    Resolve assignment
                  </Button>
                </li>
              ))}
            </ul>
            {!data.issues.length && (
              <p className="text-sm text-muted-foreground">
                No assignment issues identified.
              </p>
            )}
          </section>
        </>
      )}
      {section === "drafts" && (
        <>
          <section className="rounded-xl border bg-card p-5">
            <h2 className="mb-3 text-lg font-semibold">Pending approvals</h2>
            <div className="mb-4 flex flex-wrap items-center gap-3 text-sm">
              <label>
                Change type{" "}
                <select
                  aria-label="Approval queue filter"
                  className={selectClass}
                  value={queueFilter}
                  onChange={(e) => setQueueFilter(e.target.value)}
                >
                  <option value="all">All changes</option>
                  <option value="position">Structure</option>
                  <option value="assignment">Employee assignments</option>
                  <option value="vacate">Vacancy changes</option>
                </select>
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={history}
                  onChange={(e) => setHistory(e.target.checked)}
                />
                Show reviewed history
              </label>
            </div>
            {!data.changes.some((c) => c.status === "draft") && (
              <p className="text-sm text-muted-foreground">
                No changes awaiting approval.
              </p>
            )}
            <div className="space-y-3">
              {data.changes
                .filter(
                  (change) =>
                    (history || change.status === "draft") &&
                    (queueFilter === "all" ||
                      change.operations.some((op) =>
                        queueFilter === "assignment"
                          ? ["assign", "unassign"].includes(op.type)
                          : op.type === queueFilter,
                      )),
                )
                .map((change) => (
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
                              {data.positions.find(
                                (p) => p.id === op.position.id,
                              )?.title ?? "New position"}
                              ; parent:{" "}
                              {positionName(
                                data.positions.find(
                                  (p) => p.id === op.position.id,
                                )?.parentId ?? null,
                              )}
                            </>
                          ) : op.type === "assign" ? (
                            <>
                              Assign{" "}
                              <strong>
                                {employeeName(op.assignment.employeeId)}
                              </strong>{" "}
                              · Employee ID {op.assignment.employeeId} · to{" "}
                              {proposedPositionName(
                                op.assignment.positionId,
                                change.operations,
                              )}
                              ; reports to{" "}
                              {employeeName(op.assignment.managerEmployeeId)}
                              {op.matchingRule && (
                                <p className="mt-1 text-xs">
                                  Reviewed matching evidence:{" "}
                                  {op.matchingRule.sourceTitle} →{" "}
                                  {op.matchingRule.targetTitle}; department #
                                  {op.matchingRule.departmentId ?? "none"}, team
                                  #{op.matchingRule.subDepartmentId ?? "none"}.
                                  Employee source fields are revalidated at
                                  approval.
                                </p>
                              )}
                            </>
                          ) : op.type === "unassign" ? (
                            <>
                              Unassign {employeeName(op.employeeId)} · Employee
                              ID {op.employeeId}
                            </>
                          ) : (
                            <>Vacate {positionName(op.positionId)}</>
                          )}
                        </li>
                      ))}
                    </ul>
                    {change.status === "draft" && (
                      <label className="mt-3 flex items-start gap-2 text-xs">
                        <input
                          type="checkbox"
                          aria-label={"Confirm review of " + change.title}
                          checked={reviewed.has(change.id)}
                          onChange={(e) =>
                            setReviewed((previous) => {
                              const next = new Set(previous);
                              e.target.checked
                                ? next.add(change.id)
                                : next.delete(change.id);
                              return next;
                            })
                          }
                        />
                        I verified these position, employee ID and reporting
                        changes against current records.
                      </label>
                    )}
                    {change.status === "draft" && (
                      <div className="mt-3 flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          disabled={
                            busy ||
                            !reviewed.has(change.id) ||
                            change.baseVersion !== chart.version
                          }
                          onClick={() =>
                            void run(async () => {
                              await reviewOrgChange(change.id, "approve");
                              onApplied?.();
                            }, "Reviewed change approved and applied.")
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
                            The structure has changed. Reject this stale draft
                            and prepare a new one.
                          </p>
                        )}
                      </div>
                    )}
                  </details>
                ))}
            </div>
          </section>
        </>
      )}
      {section === "reference" && (
        <>
          <section
            className="rounded-xl border bg-card p-5"
            data-org-reference-wizard
          >
            <h2 className="text-lg font-semibold">
              Review 2026 Reference Structure
            </h2>
            <ol className="my-4 grid gap-2 text-xs sm:grid-cols-4">
              {[
                "Departments & positions",
                "Reporting & vacancies",
                "Preview structure",
                "Prepare approval draft",
              ].map((step, i) => (
                <li
                  key={step}
                  className={
                    "rounded border p-3 " +
                    (i === referenceStep
                      ? "border-primary bg-primary/5 font-semibold"
                      : "text-muted-foreground")
                  }
                  aria-current={i === referenceStep ? "step" : undefined}
                >
                  {i + 1}. {step}
                </li>
              ))}
            </ol>
            {reference.error && <p role="alert">{reference.error.message}</p>}
            {reference.data && (
              <div className="mt-3 space-y-4">
                <p className="text-sm text-muted-foreground">
                  Structure-only review. All positions start unassigned; PDF
                  names are hints, not employee links.
                </p>
                <p className="text-xs text-muted-foreground">
                  Source: {reference.data.source}
                </p>
                {referenceStep === 0 && (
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
                )}
                {referenceStep === 0 && (
                  <Link
                    href="/hrms/reference"
                    className="text-sm text-primary underline"
                  >
                    Manage HRMS reference departments
                  </Link>
                )}
                {(referenceStep === 0 || referenceStep === 1) && (
                  <div className="max-h-80 overflow-auto rounded border">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="bg-muted">
                          <th className="p-2">Position</th>
                          <th className="p-2">Reports to</th>
                          <th className="p-2">PDF occupant hint — verify</th>
                          <th className="p-2">Required review</th>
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
                            <td className="p-2">
                              Unassigned ·{" "}
                              {["Name", "TBF", ""].includes(
                                n.referenceOccupant.trim(),
                              )
                                ? "Confirm vacancy"
                                : "Verify occupant against Directory"}
                              {reference.data!.nodes.filter(
                                (p) => p.title === n.title,
                              ).length > 1 && (
                                <p>Repeated title · verify reporting branch</p>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {referenceStep === 1 && (
                  <p className="rounded border p-3 text-sm">
                    {reference.data.nodes.length} positions will remain vacant
                    until employees are separately approved. Repeated titles,
                    placeholder names and reporting branches require HR
                    verification; no employee match is inferred.
                  </p>
                )}
                {referenceStep === 2 && (
                  <OrgChartCanvas
                    nodes={referenceStructurePreview(reference.data).positions}
                    density="compact"
                    initialDepth="all"
                    label="2026 reference structure · not approved"
                    onEmployee={() => {}}
                  />
                )}
                {referenceStep === 3 && (
                  <>
                    <label className="flex items-start gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={confirmed}
                        onChange={(e) => setConfirmed(e.target.checked)}
                      />
                      I reviewed the reference links and department mappings.
                      All positions will start vacant; employee matching
                      requires separate HR verification.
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
                  </>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    disabled={referenceStep === 0}
                    onClick={() => setReferenceStep((step) => step - 1)}
                  >
                    Back
                  </Button>
                  <Button
                    disabled={
                      referenceStep === 3 ||
                      (referenceStep === 0 &&
                        reference.data.departments.some((d) => !mapping[d]))
                    }
                    onClick={() => setReferenceStep((step) => step + 1)}
                  >
                    Continue
                  </Button>
                </div>
                {data.positions.length > 0 && (
                  <p className="text-xs text-muted-foreground">
                    An official structure already exists. Use individual
                    position changes to avoid duplicating it.
                  </p>
                )}
              </div>
            )}
          </section>
        </>
      )}
      {section === "audit" && (
        <details open className="rounded-xl border bg-card p-5">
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
      )}
    </div>
  );
}
