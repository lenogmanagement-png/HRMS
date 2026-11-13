import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { Button } from "./ui/button";
import { Label } from "./ui/label";
import {
  createOrgMatchingDraft,
  reviewOrgChange,
  type OrgMatchOptions,
  type OrgMatchReport,
} from "@/lib/org-chart-api";

const selectClass =
  "h-10 w-full min-w-0 rounded-lg border bg-background px-2 text-sm";
export function OrgChartMatching({
  report,
  options,
  onChange,
  onApplied,
  initialOpen = false,
  onPreview,
  onResolve,
  rejectedEmployeeIds = [],
}: {
  report: OrgMatchReport;
  options: OrgMatchOptions;
  onChange: (v: OrgMatchOptions) => void;
  onApplied: () => void;
  initialOpen?: boolean;
  onPreview?: () => void;
  onResolve?: (id: number) => void;
  rejectedEmployeeIds?: number[];
}) {
  const [expanded, setExpanded] = useState(initialOpen),
    [confirmed, setConfirmed] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [draftId, setDraftId] = useState("");
  const [position, setPosition] = useState(""),
    [sourceTitle, setSourceTitle] = useState(""),
    [ruleDepartment, setRuleDepartment] = useState(""),
    [ruleTeam, setRuleTeam] = useState("");
  const [selectedEmployees, setSelectedEmployees] = useState<number[]>([]);
  const [decisions, setDecisions] = useState<
    Record<number, "rejected" | "reconsider">
  >({});
  const isRejected = (id: number) =>
    decisions[id] === "rejected" ||
    (decisions[id] !== "reconsider" && rejectedEmployeeIds.includes(id));
  async function rejectMatch(employeeId: number) {
    setBusy(true);
    setError("");
    try {
      const draft = await createOrgMatchingDraft(options, report.fingerprint, [
        employeeId,
      ]);
      setDraftId(draft.id);
      await reviewOrgChange(draft.id, "reject");
      setDraftId("");
      setDecisions((previous) => ({ ...previous, [employeeId]: "rejected" }));
      setSelectedEmployees((ids) => ids.filter((id) => id !== employeeId));
      setConfirmed(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const mappingEditor = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    setSelectedEmployees([]);
    setConfirmed(false);
    setDecisions({});
  }, [report.fingerprint]);
  useEffect(() => {
    setSelectedEmployees((ids) => {
      const next = ids.filter((id) => !rejectedEmployeeIds.includes(id));
      return next.length === ids.length ? ids : next;
    });
    setConfirmed(false);
  }, [rejectedEmployeeIds.join(",")]);
  const summary = report.summary;
  const pending = report.employees.filter((r) => r.status === "unmatched");
  const conflicts = report.employees.filter((r) =>
    ["ambiguous", "conflict"].includes(r.status),
  );
  function correctMatch(m: OrgMatchReport["matches"][number]) {
    setPosition(m.positionId);
    setRuleDepartment(String(m.employee.departmentId ?? ""));
    setRuleTeam(String(m.employee.subDepartmentId ?? ""));
    setSourceTitle(m.employee.position ?? "");
    setConfirmed(false);
    if (mappingEditor.current) {
      mappingEditor.current.open = true;
      mappingEditor.current.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    }
  }
  function change(next: OrgMatchOptions) {
    setConfirmed(false);
    setError("");
    onChange(next);
  }
  async function apply() {
    setBusy(true);
    setError("");
    try {
      const draft = await createOrgMatchingDraft(
        options,
        report.fingerprint,
        selectedEmployees,
      );
      setDraftId(draft.id);
      await reviewOrgChange(draft.id, "approve");
      setDraftId("");
      onApplied();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const selected = report.positions.find((p) => p.positionId === position);
  const titles = [
    ...new Set(
      report.employees
        .filter(
          (r) =>
            r.employee.employmentStatus === "active" &&
            (!ruleDepartment ||
              String(r.employee.departmentId) === ruleDepartment) &&
            (!ruleTeam || String(r.employee.subDepartmentId) === ruleTeam),
        )
        .map((r) => r.employee.position)
        .filter((s): s is string => !!s),
    ),
  ].sort();
  return (
    <section
      className="mb-4 space-y-3 rounded-xl border bg-card p-4"
      data-org-matching-review
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold">
            Automatic Employee Directory matching
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {report.matches.length} proposals · {conflicts.length} conflicts ·
            existing approved assignments are preserved.
          </p>
        </div>
        {!initialOpen && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setExpanded(!expanded)}
          >
            {expanded
              ? "Hide matching review"
              : "Review and confirm automatic matches"}
          </Button>
        )}
        {onPreview && (
          <Button size="sm" variant="outline" onClick={onPreview}>
            Preview matches on chart
          </Button>
        )}
      </div>
      <p className="text-xs text-amber-700 dark:text-amber-300">
        Names below come from saved Directory records. Proposed names and the
        reference hierarchy are not approved assignments. No matching or
        employee records are written until HR confirms the batch.
      </p>
      {expanded && (
        <>
          {report.initialStructure && (
            <div className="space-y-2">
              <h3 className="text-sm font-semibold">
                Review reference department mappings
              </h3>
              <p className="text-xs text-muted-foreground">
                Exact existing names are proposed automatically. Company
                leadership proposes the existing C-Level department. Verify all
                choices; R&D needs an explicit decision.
              </p>
              <div className="grid gap-3 sm:grid-cols-3">
                {Object.entries(report.departmentMapping).map(([name, id]) => (
                  <div key={name}>
                    <Label className="text-xs">
                      {name === "$leadership" ? "Company leadership" : name}
                    </Label>
                    <select
                      aria-label={"Match department " + name}
                      className={selectClass}
                      value={id ?? ""}
                      onChange={(e) =>
                        change({
                          ...options,
                          departmentMapping: {
                            ...options.departmentMapping,
                            [name]: e.target.value
                              ? Number(e.target.value)
                              : null,
                          },
                        })
                      }
                    >
                      <option value="">Unmapped — HR decision required</option>
                      {report.departments.map((d) => (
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
                className="inline-block text-xs text-primary underline"
              >
                Manage existing HRMS departments / create an HR-approved R&D
                department
              </Link>
            </div>
          )}
          <details
            ref={mappingEditor}
            className="space-y-3 rounded-lg border p-3"
          >
            <summary className="cursor-pointer text-sm font-semibold">
              Explicit title/team mapping table ({report.titleMappings.length})
            </summary>
            <p className="text-xs text-muted-foreground">
              No fuzzy synonyms or employee-name matches are enabled. Select the
              actual saved title and context, then review the resulting
              candidates. A naming example alone is not evidence. Ambiguous
              candidates remain unassigned.
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              <div>
                <Label className="text-xs">Organisational position</Label>
                <select
                  aria-label="Mapping target position"
                  className={selectClass}
                  value={position}
                  onChange={(e) => {
                    setPosition(e.target.value);
                    setSourceTitle("");
                    const p = report.positions.find(
                      (p) => p.positionId === e.target.value,
                    );
                    setRuleDepartment(
                      p?.departmentId ? String(p.departmentId) : "",
                    );
                    setRuleTeam(
                      p?.subDepartmentId ? String(p.subDepartmentId) : "",
                    );
                  }}
                >
                  <option value="">Select position</option>
                  {report.positions.map((p) => (
                    <option key={p.positionId} value={p.positionId}>
                      {p.title} ·{" "}
                      {report.chart.positions.find((n) => n.id === p.positionId)
                        ?.departmentName ?? "Company-wide"}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <Label className="text-xs">Verified employee department</Label>
                <select
                  aria-label="Mapping employee department"
                  className={selectClass}
                  value={ruleDepartment}
                  onChange={(e) => {
                    setRuleDepartment(e.target.value);
                    setRuleTeam("");
                    setSourceTitle("");
                  }}
                >
                  <option value="">No department</option>
                  {report.departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <Label className="text-xs">Verified employee team</Label>
                <select
                  aria-label="Mapping employee team"
                  className={selectClass}
                  value={ruleTeam}
                  onChange={(e) => {
                    setRuleTeam(e.target.value);
                    setSourceTitle("");
                  }}
                >
                  <option value="">No team</option>
                  {report.subDepartments
                    .filter((d) => String(d.departmentId) === ruleDepartment)
                    .map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <Label className="text-xs">
                  Actual saved Directory job title
                </Label>
                <select
                  aria-label="Mapping source title"
                  className={selectClass}
                  value={sourceTitle}
                  onChange={(e) => setSourceTitle(e.target.value)}
                >
                  <option value="">Choose a saved title</option>
                  {titles.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!selected || !sourceTitle}
              onClick={() => {
                change({
                  ...options,
                  titleMappings: [
                    ...(options.titleMappings ?? []),
                    {
                      positionId: position,
                      targetTitle: selected!.title,
                      sourceTitle,
                      departmentId: Number(ruleDepartment) || null,
                      subDepartmentId: Number(ruleTeam) || null,
                    },
                  ],
                });
                setSourceTitle("");
              }}
            >
              Add mapping to review preview
            </Button>
            {report.titleMappings.map((r, i) => (
              <div
                key={i}
                className="flex flex-wrap items-center justify-between gap-2 rounded border p-2 text-xs"
              >
                <span>
                  {r.sourceTitle} → {r.targetTitle} ·{" "}
                  {report.departments.find((d) => d.id === r.departmentId)
                    ?.name ?? "No department"}{" "}
                  /{" "}
                  {report.subDepartments.find((d) => d.id === r.subDepartmentId)
                    ?.name ?? "No team"}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    change({
                      ...options,
                      titleMappings: options.titleMappings?.filter(
                        (_, j) => i !== j,
                      ),
                    })
                  }
                >
                  Remove proposed mapping
                </Button>
              </div>
            ))}
          </details>
          {report.initialStructure && (
            <details className="rounded-lg border p-3">
              <summary className="cursor-pointer text-sm font-semibold">
                Reference position team mappings
              </summary>
              <p className="my-2 text-xs text-muted-foreground">
                Unknown reference teams are not guessed from employee names.
                Select a team only after verifying that position's
                organisational context.
              </p>
              <div className="max-h-64 space-y-2 overflow-auto">
                {report.positions
                  .filter((p) =>
                    report.subDepartments.some(
                      (d) => d.departmentId === p.departmentId,
                    ),
                  )
                  .map((p) => (
                    <div
                      key={p.positionId}
                      className="grid items-center gap-2 text-xs sm:grid-cols-2"
                    >
                      <span>{p.title}</span>
                      <select
                        aria-label={"Match team " + p.title}
                        className={selectClass}
                        value={
                          options.subDepartmentMapping?.[p.positionId] ?? ""
                        }
                        onChange={(e) =>
                          change({
                            ...options,
                            subDepartmentMapping: {
                              ...options.subDepartmentMapping,
                              [p.positionId]: Number(e.target.value) || null,
                            },
                          })
                        }
                      >
                        <option value="">No verified team</option>
                        {report.subDepartments
                          .filter((d) => d.departmentId === p.departmentId)
                          .map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.name}
                            </option>
                          ))}
                      </select>
                    </div>
                  ))}
              </div>
            </details>
          )}
          <p className="text-xs text-muted-foreground">
            Every selected match requires HR approval. Correct a proposed
            title/team mapping below before selecting it. For a different
            employee or reporting structure, leave the match unselected and use
            Employee Assignments in Manage Structure after the structure is
            approved. Reject proposal records an audited rejection without
            changing the employee or approved placement.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setSelectedEmployees(
                  report.matches
                    .filter((m) => !isRejected(m.employee.id))
                    .map((m) => m.employee.id),
                );
                setConfirmed(false);
              }}
            >
              Select all unambiguous matches
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setSelectedEmployees([]);
                setConfirmed(false);
              }}
            >
              Clear selection
            </Button>
            <span className="self-center text-xs">
              {selectedEmployees.length} selected
            </span>
          </div>
          <div className="overflow-x-auto rounded-lg border">
            <table
              className="w-full text-left text-sm"
              data-org-proposed-matches
            >
              <caption className="p-3 text-left font-semibold">
                Proposed employee-to-position matches — not saved
              </caption>
              <thead>
                <tr className="border-b">
                  {[
                    "Select",
                    "Employee Directory record",
                    "Saved department / team",
                    "Saved job title",
                    "Proposed position / reporting relationship",
                    "Matching reason / review",
                    "Review status / required action",
                  ].map((h) => (
                    <th key={h} className="p-3 align-top">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {report.matches.map((m) => {
                  const node = report.chart.positions.find(
                    (p) => p.id === m.positionId,
                  );
                  const parent = report.chart.positions.find(
                    (p) => p.id === node?.parentId,
                  );
                  return (
                    <tr
                      key={m.employee.id}
                      className="border-b align-top"
                      data-match-employee-id={m.employee.id}
                    >
                      <td className="p-3">
                        <input
                          type="checkbox"
                          aria-label={"Select employee " + m.employee.empCode}
                          disabled={isRejected(m.employee.id) || busy}
                          checked={
                            selectedEmployees.includes(m.employee.id) &&
                            !isRejected(m.employee.id)
                          }
                          onChange={(e) => {
                            setSelectedEmployees((ids) =>
                              e.target.checked
                                ? [...ids, m.employee.id]
                                : ids.filter((id) => id !== m.employee.id),
                            );
                            setConfirmed(false);
                          }}
                        />
                      </td>
                      <td className="p-3">
                        <strong>{m.employee.fullName}</strong>
                        <p className="text-xs">
                          {m.employee.empCode} · Employee ID {m.employee.id}
                        </p>
                      </td>
                      <td className="p-3">
                        {m.employee.departmentName ?? "No department"}
                        <p className="text-xs">
                          {m.employee.subDepartmentName ?? "No team"}
                        </p>
                      </td>
                      <td className="p-3">
                        {m.employee.position ?? "No saved title"}
                      </td>
                      <td className="p-3">
                        <strong>{m.positionTitle}</strong>
                        <p className="mt-1 text-xs">
                          {parent
                            ? "Reports to: " + parent.title
                            : "Top-level position"}
                        </p>
                        {!!parent?.occupants.length && (
                          <p className="text-xs">
                            {parent.occupants.map((e) => e.fullName).join(", ")}{" "}
                            ·{" "}
                            {parent.matchingPreview
                              ? "preview; named manager requires approval"
                              : "approved parent occupants"}
                          </p>
                        )}
                      </td>
                      <td className="p-3 text-xs">
                        {m.method === "exact-normalized-context"
                          ? "Unique saved department, team and normalized title. No competing match."
                          : "Explicit title/context mapping — HR must confirm the equivalence."}
                        <p className="mt-1">
                          {isRejected(m.employee.id)
                            ? "Rejected · audited proposal"
                            : "Proposed · HR approval required"}
                        </p>
                      </td>
                      <td className="space-y-2 p-3">
                        {isRejected(m.employee.id) ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setDecisions((previous) => ({
                                ...previous,
                                [m.employee.id]: "reconsider",
                              }));
                              setConfirmed(false);
                            }}
                          >
                            Reconsider match
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy || !!report.blockers.length}
                            title={
                              report.blockers.length
                                ? "Resolve structure mapping blockers before creating an audited rejection; leave this employee unselected meanwhile."
                                : "Create and reject a matching draft; retain current assignments"
                            }
                            onClick={() => void rejectMatch(m.employee.id)}
                          >
                            Reject proposal
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => correctMatch(m)}
                        >
                          Correct mapping
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <details className="rounded-lg border p-3">
            <summary className="cursor-pointer text-sm font-semibold">
              Conflicting or duplicate matches ({conflicts.length})
            </summary>
            <p className="my-2 text-xs">
              These employees cannot be selected for automatic approval. HR must
              resolve the placement individually.
            </p>
            <ul className="max-h-72 space-y-2 overflow-auto text-xs">
              {conflicts.map((r) => (
                <li key={r.employee.id}>
                  <strong>
                    {r.employee.fullName} · {r.employee.empCode} · ID{" "}
                    {r.employee.id}
                  </strong>
                  <p>{r.reason}</p>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => onResolve?.(r.employee.id)}
                  >
                    Resolve assignment
                  </Button>
                  <p>
                    {r.positionIds
                      .map(
                        (id) =>
                          report.positions.find((p) => p.positionId === id)
                            ?.title,
                      )
                      .filter(Boolean)
                      .join(" / ")}
                  </p>
                </li>
              ))}
            </ul>
          </details>
          <details className="rounded-lg border p-3">
            <summary className="cursor-pointer text-sm font-semibold">
              Unmatched employees ({pending.length})
            </summary>
            <ul className="mt-2 max-h-72 space-y-2 overflow-auto text-xs">
              {pending.map((r) => (
                <li key={r.employee.id}>
                  <strong>
                    {r.employee.fullName} · {r.employee.empCode} · ID{" "}
                    {r.employee.id}
                  </strong>
                  <p>
                    {r.employee.departmentName ?? "No department"} /{" "}
                    {r.employee.subDepartmentName ?? "No team"} ·{" "}
                    {r.employee.position ?? "Missing job title"}
                  </p>
                  <p>{r.reason}</p>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => onResolve?.(r.employee.id)}
                  >
                    Review employee assignment
                  </Button>
                </li>
              ))}
            </ul>
          </details>
          <details className="rounded-lg border p-3">
            <summary className="cursor-pointer text-sm font-semibold">
              {report.initialStructure
                ? "Unmatched reference positions — vacancies unconfirmed"
                : "Vacant organisational positions / placement review"}{" "}
              ({summary.unmatchedPositions})
            </summary>
            <ul className="mt-2 max-h-72 space-y-2 overflow-auto text-xs">
              {report.positions
                .filter(
                  (p) => p.status !== "approved" && p.status !== "proposed",
                )
                .map((p) => (
                  <li key={p.positionId}>
                    <strong>{p.title}</strong> · {p.status}
                    <p>{p.reason}</p>
                  </li>
                ))}
            </ul>
          </details>
          {!!report.blockers.length && (
            <div
              role="status"
              className="rounded-lg border border-amber-300 p-3 text-sm"
            >
              <p className="font-semibold">
                Before HR can confirm the initial bulk assignment:
              </p>
              <ul className="list-inside list-disc">
                {report.blockers.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            Confirm the reference's HR Non-Executive, driver-to-driver and
            Operation Engineer reporting branches before approving an initial
            structure. Existing approved positions are never renamed or
            reassigned by title matching.
          </p>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            I am an authorised HR reviewer and confirm the displayed structure,
            department/team mappings, employee IDs and proposed relationships.
            Approve only the selected unique matches shown.
          </label>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <Button
            type="button"
            disabled={
              busy ||
              !confirmed ||
              !!report.blockers.length ||
              !selectedEmployees.length
            }
            onClick={() => void apply()}
          >
            {busy ? "Applying confirmed batch…" : "Approve Selected Matches"}
          </Button>
          {draftId && (
            <p className="text-xs">
              A draft was saved but the review action did not complete. Review
              or reject it in HR administration; no partial assignment
              application is permitted.
            </p>
          )}
        </>
      )}
    </section>
  );
}
