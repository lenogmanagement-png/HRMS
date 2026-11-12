import type {
  OrgAssignment,
  OrgChart,
  OrgEmployee,
  OrgMatchOptions,
  OrgMatchReport,
  OrgNode,
  OrgPosition,
  OrgTitleMapping,
} from "@workspace/db/org-chart";

/** Formatting normalization only. Parenthesized acronyms are removed only when
 * they equal the initials of the complete preceding title. No name/fuzzy match. */
export function normalizedOrgTitle(value: string) {
  let text = value.normalize("NFKC").trim();
  const acronym = text.match(/^(.*?)\s*\(([A-Za-z]{2,8})\)\s*$/);
  if (acronym) {
    const initials = (acronym[1].match(/[\p{L}\p{N}]+/gu) ?? [])
      .map((w) => w[0])
      .join("")
      .toLowerCase();
    if (initials === acronym[2].toLowerCase()) text = acronym[1];
  }
  return text.toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}
export function matchDirectoryPositions(input: {
  positions: OrgPosition[];
  official: OrgNode[];
  employees: OrgEmployee[];
  assignments: OrgAssignment[];
  departments: { id: number; name: string }[];
  subDepartments: { id: number; departmentId: number; name: string }[];
  invalidPositions: Record<string, string>;
  options: OrgMatchOptions;
  version: number;
  initialStructure: boolean;
  departmentMapping: Record<string, number | null>;
  referenceLabels?: Record<string, string | null>;
}): Omit<OrgMatchReport, "fingerprint"> {
  const {
    positions,
    official,
    employees,
    assignments,
    departments,
    subDepartments,
    invalidPositions,
    options,
  } = input;
  const reserved = new Set(assignments.map((a) => a.employeeId));
  const active = employees.filter((e) => e.employmentStatus === "active");
  const rules = options.titleMappings ?? [];
  const candidates = new Map<
    string,
    { employee: OrgEmployee; rule?: OrgTitleMapping }[]
  >();
  const employeeTargets = new Map<number, string[]>();
  const details = positions
    .filter((p) => p.status === "active")
    .map((p) => {
      const existing = official.find((n) => n.id === p.id);
      const capacityLeft = p.capacity - (existing?.occupants.length ?? 0);
      let reason =
        invalidPositions[p.id] ??
        (existing?.requiresReview
          ? "Existing assignments require capacity review"
          : "");
      const possible: { employee: OrgEmployee; rule?: OrgTitleMapping }[] = [];
      if (!normalizedOrgTitle(p.title))
        reason = "Position title has no verified job-title text";
      if (!reason && capacityLeft > 0)
        for (const e of active) {
          if (!normalizedOrgTitle(e.position ?? "")) continue;
          if (reserved.has(e.id)) continue;
          const exact =
            e.departmentId === p.departmentId &&
            e.subDepartmentId === p.subDepartmentId &&
            !!e.position &&
            normalizedOrgTitle(e.position) === normalizedOrgTitle(p.title);
          const rule = rules.find(
            (r) =>
              r.positionId === p.id &&
              normalizedOrgTitle(r.targetTitle) ===
                normalizedOrgTitle(p.title) &&
              normalizedOrgTitle(r.sourceTitle) ===
                normalizedOrgTitle(e.position ?? "") &&
              r.departmentId === e.departmentId &&
              r.subDepartmentId === e.subDepartmentId &&
              (p.departmentId === null || p.departmentId === r.departmentId) &&
              (p.subDepartmentId === null ||
                p.subDepartmentId === r.subDepartmentId),
          );
          if (exact || rule) {
            possible.push({ employee: e, rule: exact ? undefined : rule });
            employeeTargets.set(e.id, [
              ...(employeeTargets.get(e.id) ?? []),
              p.id,
            ]);
          }
        }
      candidates.set(p.id, possible);
      if (!reason && !possible.length && !existing?.occupants.length)
        reason =
          "No exact saved department/team/title match; a reviewed title mapping may be required";
      return {
        positionId: p.id,
        title: p.title,
        departmentId: p.departmentId,
        subDepartmentId: p.subDepartmentId,
        capacityLeft,
        candidateEmployeeIds: possible.map((c) => c.employee.id),
        reason,
        status: existing?.occupants.length ? "approved" : "unmatched",
      };
    });
  const matches: OrgMatchReport["matches"] = [];
  for (const p of positions) {
    const row = details.find((r) => r.positionId === p.id);
    if (!row) continue;
    const possible = candidates.get(p.id) ?? [];
    if (
      possible.length > row.capacityLeft ||
      possible.some(
        (c) => (employeeTargets.get(c.employee.id)?.length ?? 0) > 1,
      )
    ) {
      row.status = "ambiguous";
      row.reason =
        "Multiple employees compete for capacity or an employee matches multiple positions. HR must resolve the specific relationship.";
      continue;
    }
    if (possible.length) {
      row.status = "proposed";
      row.reason =
        "Unique employee/position relationship within the exact reviewed organisational context";
      for (const c of possible)
        matches.push({
          employee: c.employee,
          positionId: p.id,
          positionTitle: p.title,
          method: c.rule
            ? "reviewed-title-mapping"
            : "exact-normalized-context",
          matchingRule: c.rule,
        });
    }
  }
  const assignedIds = new Set(
    official.flatMap((p) => p.occupants.map((e) => e.id)),
  );
  const matchedIds = new Set(matches.map((m) => m.employee.id));
  const reviews = employees.map((e) => {
    const a = assignments.find((a) => a.employeeId === e.id);
    const matched = matches.find((m) => m.employee.id === e.id);
    const potential = employeeTargets.get(e.id) ?? [];
    const status =
      e.employmentStatus !== "active"
        ? "inactive"
        : assignedIds.has(e.id)
          ? "approved"
          : a
            ? "conflict"
            : matched
              ? "proposed"
              : potential.length
                ? "ambiguous"
                : "unmatched";
    const reason =
      status === "inactive"
        ? "Directory record is inactive under its existing exit rule"
        : status === "approved"
          ? "Existing approved employee ID assignment takes priority"
          : status === "conflict"
            ? "Retained assignment needs review; matching will not override it"
            : status === "proposed"
              ? matched!.method
              : status === "ambiguous"
                ? "Position capacity or competing position matches require HR review"
                : !e.position
                  ? "Directory job title is missing"
                  : "No unique department/team/title relationship. Names and grades are not evidence of a position.";
    return {
      employee: e,
      status,
      reason,
      positionIds: a
        ? [a.positionId]
        : matched
          ? [matched.positionId]
          : potential,
    };
  });
  const chart: OrgChart = {
    ready: true,
    version: input.version,
    canAdmin: true,
    matchingPreview: true,
    generatedAt: new Date().toISOString(),
    departments,
    positions: positions
      .filter((p) => p.status === "active")
      .map((p) => {
        const existing = official.find((n) => n.id === p.id),
          proposed = matches.filter((m) => m.positionId === p.id);
        const occupants = [
          ...(existing?.occupants ?? []),
          ...proposed.map((m) => ({
            ...m.employee,
            assignmentId: `proposed:${p.id}:${m.employee.id}`,
            managerEmployeeId: null,
          })),
        ];
        return {
          ...p,
          departmentName:
            input.referenceLabels?.[p.id] ??
            departments.find((d) => d.id === p.departmentId)?.name ??
            null,
          subDepartmentName:
            subDepartments.find((d) => d.id === p.subDepartmentId)?.name ??
            null,
          occupants,
          vacant: occupants.length === 0,
          openPlaces: Math.max(0, p.capacity - occupants.length),
          requiresReview: existing?.requiresReview,
          matchingPreview: true,
          matchingStatus:
            details.find((d) => d.positionId === p.id)?.status ?? "unmatched",
        };
      }),
  };
  return {
    chart,
    initialStructure: input.initialStructure,
    departmentMapping: input.departmentMapping,
    summary: {
      employeesEvaluated: employees.length,
      activeEmployees: active.length,
      existingApprovedEmployees: assignedIds.size,
      proposedEmployees: matchedIds.size,
      unmatchedActiveEmployees:
        active.length - assignedIds.size - matchedIds.size,
      unmatchedPositions: details.filter(
        (r) =>
          !official.find((p) => p.id === r.positionId)?.occupants.length &&
          !matches.some((m) => m.positionId === r.positionId),
      ).length,
      ambiguousEmployees: reviews.filter(
        (r) => r.status === "ambiguous" || r.status === "conflict",
      ).length,
    },
    matches,
    employees: reviews,
    positions: details,
    departments,
    subDepartments,
    blockers: Object.values(invalidPositions).filter(
      (v, i, a) => a.indexOf(v) === i,
    ),
    titleMappings: rules,
  };
}
