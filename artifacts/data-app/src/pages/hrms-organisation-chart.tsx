import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import {
  Network,
  RefreshCw,
  Search,
  FileDown,
  ImageDown,
  ArrowLeft,
  X,
  GitBranch,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { DashboardShell, DashboardHeader } from "@/components/report-ui";
import {
  fetchOrgChart,
  fetchOrgReferencePreview,
  fetchOrgMatchingPreview,
  type OrgMatchOptions,
  type OrgMatchReport,
  type OrgChart,
  type OrgNode,
} from "@/lib/org-chart-api";
import {
  layoutChart,
  selectNodes,
  branchNodes,
  overviewNodes,
  positionTier,
} from "@/lib/org-chart-layout";
import { exportOrgChart } from "@/lib/org-chart-export";
import { OrgChartCanvas } from "@/components/org-chart-canvas";
import { OrgChartOverview } from "@/components/org-chart-overview";
import { OrgChartAdmin } from "@/components/org-chart-admin";
import { OrgChartMatching } from "@/components/org-chart-matching";
import { OrgAssignmentManager } from "@/components/org-chart-assignment";

type View = "overview" | "department" | "branch" | "full";
const selectClass =
  "h-10 w-full min-w-0 rounded-lg border bg-background px-3 text-sm";
export default function HrmsOrganisationChart() {
  const chart = useQuery({
    queryKey: ["hrms-organisation-chart", "official"],
    queryFn: fetchOrgChart,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });
  const isReference =
    import.meta.env.DEV && !!chart.data && !chart.data.positions.length;
  const [matchingOptions, setMatchingOptions] = useState<OrgMatchOptions>({});
  const [reviewMatching, setReviewMatching] = useState(false);
  const showMatching =
    !!chart.data?.canAdmin && (isReference || reviewMatching);
  const matching = useQuery({
    queryKey: ["hrms-organisation-chart", "matching-preview", matchingOptions],
    queryFn: () => fetchOrgMatchingPreview(matchingOptions),
    enabled: showMatching && !!chart.data?.ready,
    staleTime: 0,
    refetchOnWindowFocus: true,
    retry: false,
  });
  const reference = useQuery({
    queryKey: ["hrms-organisation-chart", "reference-preview"],
    queryFn: fetchOrgReferencePreview,
    enabled: isReference && !showMatching,
    retry: false,
  });
  const displayed = showMatching
    ? matching.data?.chart
    : isReference
      ? reference.data
      : chart.data;
  const all = displayed?.positions;
  const [requestedEmployee, setRequestedEmployee] = useState(() => {
    const id = Number(
      new URLSearchParams(window.location.search).get("employeeId"),
    );
    return Number.isInteger(id) && id > 0 ? id : undefined;
  });
  const [viewRevision, setViewRevision] = useState(0);
  const [density, setDensity] = useState<"compact" | "detailed">("compact");
  const [placementNotice, setPlacementNotice] = useState("");
  const [view, setView] = useState<View>(() =>
    window.matchMedia("(max-width: 640px)").matches ? "department" : "overview",
  );
  const [department, setDepartment] = useState(""),
    [branch, setBranch] = useState("");
  const [search, setSearch] = useState(""),
    [focusId, setFocusId] = useState<string>();
  const [selectedId, setSelectedId] = useState<string>(),
    [employeeId, setEmployeeId] = useState<number>();
  const [admin, setAdmin] = useState(false),
    [exporting, setExporting] = useState(false),
    [exportError, setExportError] = useState("");
  const [exportScope, setExportScope] = useState("current");
  const departments = useMemo(
    () =>
      displayed?.departments.filter((d) =>
        all?.some((n) => n.departmentId === d.id),
      ) ?? [],
    [displayed?.departments, all],
  );
  const roots = useMemo(
    () => new Set(all?.filter((n) => !n.parentId).map((n) => n.id)),
    [all],
  );
  const branches = useMemo(
    () => all?.filter((n) => n.parentId && roots.has(n.parentId)) ?? [],
    [all, roots],
  );
  const activeDepartment = department || String(departments[0]?.id ?? "");
  const activeBranch = branch || branches[0]?.id || "";
  const label =
    view === "overview"
      ? "Company Overview"
      : view === "full"
        ? "Full Organisation Chart"
        : view === "department"
          ? (departments.find((d) => String(d.id) === activeDepartment)?.name ??
            "Department")
          : (branches.find((n) => n.id === activeBranch)?.title ??
            "Executive branch");
  const results = useMemo(() => {
    const term = search.trim().toLocaleLowerCase();
    return term
      ? (all ?? []).filter((n) =>
          [
            n.title,
            ...n.occupants.flatMap((e) => [
              e.fullName,
              e.empCode ?? "",
              e.position ?? "",
            ]),
          ].some((s) => s.toLocaleLowerCase().includes(term)),
        )
      : [];
  }, [all, search]);
  const nodes = useMemo(() => {
    const source = all ?? [];
    if (search.trim()) return selectNodes(source, search, "");
    if (view === "overview") return overviewNodes(source);
    if (view === "department") return selectNodes(source, "", activeDepartment);
    if (view === "branch") return branchNodes(source, activeBranch);
    return source;
  }, [all, search, view, activeDepartment, activeBranch]);
  const anchor = !search.trim()
    ? view === "department"
      ? nodes.find(
          (n) =>
            String(n.departmentId) === activeDepartment &&
            all?.find((p) => p.id === n.parentId)?.departmentId !==
              n.departmentId,
        )
      : view === "branch"
        ? nodes.find((n) => n.id === activeBranch)
        : undefined
    : undefined;
  const reportingContext = useMemo(() => {
    const path: OrgNode[] = [],
      seen = new Set<string>();
    let n = anchor;
    while (n && !seen.has(n.id)) {
      path.unshift(n);
      seen.add(n.id);
      n = all?.find((p) => p.id === n!.parentId);
    }
    return path;
  }, [anchor, all]);
  const selected = all?.find((n) => n.id === selectedId);
  const employee = all
    ?.flatMap((n) => n.occupants)
    .find((e) => e.id === employeeId);
  const currentParent = all?.find((n) => n.id === selected?.parentId);
  const directReports = all?.filter((n) => n.parentId === selected?.id) ?? [];
  function navigate(next: View, id = "") {
    setView(next);
    setViewRevision((v) => v + 1);
    if (next === "full") setDensity("compact");
    setSearch("");
    setFocusId(undefined);
    setExportError("");
    if (next === "department") setDepartment(id);
    if (next === "branch") setBranch(id);
  }
  function reveal(n: OrgNode) {
    setSearch("");
    if (!n.parentId) {
      setView("full");
    } else if (branches.some((b) => b.id === n.id)) {
      setBranch(n.id);
      setView("branch");
    } else if (n.departmentId !== null) {
      setDepartment(String(n.departmentId));
      setView("department");
    } else {
      setView("branch");
      const p = branches.find((b) =>
        branchNodes(all ?? [], b.id).some((x) => x.id === n.id),
      );
      if (p) setBranch(p.id);
      else setView("full");
    }
    setFocusId(n.id);
  }
  useEffect(() => {
    if (
      !requestedEmployee ||
      !all ||
      chart.isFetching ||
      chart.error ||
      (showMatching && (matching.isFetching || matching.error)) ||
      (isReference &&
        !showMatching &&
        (reference.isFetching || reference.error))
    )
      return;
    const assigned = all.find((n) =>
      n.occupants.some((e) => e.id === requestedEmployee),
    );
    if (assigned) {
      reveal(assigned);
      if (
        assigned.occupants.some(
          (e) =>
            e.id === requestedEmployee &&
            e.assignmentId.startsWith("proposed:"),
        )
      )
        setPlacementNotice(
          "This is a proposed Directory match, not an approved placement. HR confirmation is required.",
        );
    } else
      setPlacementNotice(
        "This employee has no current approved chart placement. HR can review the assignment queue.",
      );
    setRequestedEmployee(undefined);
  }, [
    requestedEmployee,
    all,
    chart.isFetching,
    chart.error,
    isReference,
    reference.isFetching,
    reference.error,
    showMatching,
    matching.isFetching,
    matching.error,
  ]);
  async function exportChart(kind: "pdf" | "png") {
    setExporting(true);
    setExportError("");
    try {
      const latest = showMatching
        ? await matching.refetch()
        : await (isReference ? reference.refetch() : chart.refetch());
      const latestChart = showMatching
        ? (latest.data as OrgMatchReport | undefined)?.chart
        : (latest.data as OrgChart | undefined);
      if (latest.error || !latestChart?.ready)
        throw Error("Refresh failed. Export was cancelled.");
      const source = latestChart.positions;
      const selected =
        exportScope === "full"
          ? source
          : search.trim()
            ? selectNodes(source, search, "")
            : view === "overview"
              ? overviewNodes(source)
              : view === "department"
                ? selectNodes(source, "", activeDepartment)
                : view === "branch"
                  ? branchNodes(source, activeBranch)
                  : source;
      const scope =
        exportScope === "full"
          ? "Full Organisation Chart"
          : search.trim()
            ? `Search: ${search.trim()}`
            : label;
      await exportOrgChart(
        layoutChart(
          selected,
          new Set(),
          view === "full" ? density : "detailed",
        ),
        kind,
        (showMatching ? "PROPOSED - HR confirmation required · " : "") + scope,
      );
    } catch (e) {
      setExportError((e as Error).message);
    } finally {
      setExporting(false);
    }
  }
  const showCanvas = view !== "overview" || !!search.trim();
  const empty = !all?.length;
  return (
    <DashboardShell>
      <DashboardHeader
        title="Company Organisation Chart"
        icon={<Network className="h-5 w-5" />}
      />
      <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Explore company leadership, departments and reporting relationships.
          </p>
          <div className="mt-3 flex flex-wrap gap-2 text-xs" data-org-stats>
            <span className="rounded-full border bg-card px-3 py-1.5">
              <strong>{all?.length ?? 0}</strong> positions
            </span>
            <span className="rounded-full border bg-card px-3 py-1.5">
              <strong>
                {all?.reduce((sum, n) => sum + n.occupants.length, 0) ?? 0}
              </strong>{" "}
              {showMatching
                ? "employees shown (preview)"
                : "assigned employees"}
            </span>
            <span className="rounded-full border bg-card px-3 py-1.5">
              <strong>{all?.filter((n) => n.vacant).length ?? 0}</strong>{" "}
              {showMatching
                ? "unmatched preview positions"
                : isReference
                  ? "unassigned reference positions"
                  : "vacant positions"}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href="/hrms/employees">Employee Directory</Link>
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              void chart.refetch();
              if (showMatching) void matching.refetch();
              else if (isReference) void reference.refetch();
            }}
            disabled={chart.isFetching}
          >
            <RefreshCw className="mr-1 h-4 w-4" />
            Refresh
          </Button>
          {chart.data?.canAdmin && chart.data.ready && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setAdmin(!admin)}
            >
              {admin ? "View official chart" : "HR administration"}
            </Button>
          )}
        </div>
      </div>
      {chart.isLoading && <p role="status">Loading organisation chart…</p>}
      {placementNotice && (
        <p role="status" className="rounded-lg border p-3 text-sm">
          {placementNotice}
        </p>
      )}
      {chart.error && (
        <p
          role="alert"
          className="mb-4 rounded-lg border border-destructive p-4 text-sm text-destructive"
        >
          {chart.error.message}
        </p>
      )}
      {chart.data && !chart.data.ready && (
        <p className="mb-4 rounded-xl border p-4">
          Organisation chart setup is pending. Contact HR for availability.
        </p>
      )}
      {isReference && !admin && (
        <div
          data-org-reference
          className="mb-5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950"
        >
          <p className="font-semibold">
            {showMatching
              ? "Employee Directory Matching Preview — Not Yet Approved"
              : "Reference Structure — Not Yet Approved"}
          </p>
          <p className="mt-1 text-xs leading-relaxed">
            {showMatching
              ? "Real Directory names are shown only for unique title/context matches. These are proposed placements, not saved assignments. HR must confirm the bulk preview before any assignment or initial structure is written."
              : "Development preview of the 2026 hierarchy. No employee names are imported from the PDF. HR must approve reporting links and placements."}
          </p>
        </div>
      )}
      {showMatching && matching.isLoading && (
        <p role="status">Matching saved Employee Directory records…</p>
      )}
      {showMatching && matching.error && (
        <p role="alert">{matching.error.message} Use Refresh to retry.</p>
      )}
      {isReference && !showMatching && reference.isLoading && (
        <p role="status">Loading reference structure…</p>
      )}
      {isReference && reference.error && (
        <p role="alert">{reference.error.message} Use Refresh to retry.</p>
      )}
      {displayed?.ready &&
        (admin && chart.data?.canAdmin ? (
          <OrgChartAdmin chart={chart.data} />
        ) : (
          <>
            {chart.data?.canAdmin && !isReference && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setReviewMatching(!reviewMatching);
                  setMatchingOptions({});
                }}
              >
                {reviewMatching
                  ? "Return to approved chart"
                  : "Review automatic Directory matching"}
              </Button>
            )}
            {showMatching && matching.data && (
              <OrgChartMatching
                report={matching.data}
                options={matchingOptions}
                onChange={(v) => {
                  setMatchingOptions(v);
                  navigate("overview");
                }}
                initialOpen={reviewMatching}
                onApplied={() => {
                  setMatchingOptions({});
                  setReviewMatching(false);
                  void chart.refetch();
                }}
              />
            )}
            {chart.data?.canAdmin && chart.data.ready && (
              <OrgAssignmentManager collapsible />
            )}
            <nav
              aria-label="Organisation views"
              className="mb-3 flex flex-wrap items-end gap-3 rounded-2xl border bg-card p-3"
            >
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant={
                    view === "overview" && !search ? "default" : "outline"
                  }
                  onClick={() => navigate("overview")}
                >
                  Company Overview
                </Button>
                <Button
                  size="sm"
                  variant={view === "full" && !search ? "default" : "outline"}
                  onClick={() => navigate("full")}
                >
                  View Full Organisation Chart
                </Button>
              </div>
              <div>
                <Label
                  htmlFor="org-layout-mode"
                  className="mb-1 block text-xs text-muted-foreground"
                >
                  Chart layout
                </Label>
                <select
                  id="org-layout-mode"
                  className={selectClass}
                  value={
                    view === "department" || view === "branch"
                      ? "focus"
                      : density
                  }
                  onChange={(e) => {
                    if (e.target.value === "focus")
                      navigate("department", activeDepartment);
                    else {
                      navigate("full");
                      setDensity(e.target.value as "compact" | "detailed");
                    }
                  }}
                >
                  <option value="compact">Compact</option>
                  <option value="detailed">Detailed</option>
                  <option value="focus">Department Focus</option>
                </select>
              </div>
              <div className="grid min-w-0 flex-1 basis-[360px] gap-3 sm:grid-cols-2">
                <div>
                  <Label
                    htmlFor="org-branch"
                    className="mb-1 block text-xs text-muted-foreground"
                  >
                    Executive branch
                  </Label>
                  <select
                    id="org-branch"
                    className={selectClass}
                    value={view === "branch" ? activeBranch : ""}
                    onChange={(e) =>
                      e.target.value
                        ? navigate("branch", e.target.value)
                        : navigate("overview")
                    }
                  >
                    <option value="">Company Overview</option>
                    {branches.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.title}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <Label
                    htmlFor="org-filter"
                    className="mb-1 block text-xs text-muted-foreground"
                  >
                    Department
                  </Label>
                  <select
                    id="org-filter"
                    className={selectClass}
                    value={view === "department" ? activeDepartment : ""}
                    onChange={(e) =>
                      e.target.value
                        ? navigate("department", e.target.value)
                        : navigate("overview")
                    }
                  >
                    <option value="">Company Overview</option>
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </nav>
            <div className="mb-4 flex flex-wrap items-end gap-3 rounded-2xl border bg-card p-4">
              <div className="min-w-0 flex-1 basis-64">
                <Label
                  htmlFor="org-search"
                  className="mb-1 block text-xs text-muted-foreground"
                >
                  Find an employee or position
                </Label>
                <div className="relative">
                  <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                  <Input
                    id="org-search"
                    className="pl-9 pr-10"
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      setFocusId(undefined);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && results[0]) reveal(results[0]);
                      if (e.key === "Escape") setSearch("");
                    }}
                    placeholder="Search across the whole company"
                    aria-controls="org-search-results"
                  />
                  {search && (
                    <button
                      aria-label="Clear search"
                      className="absolute right-2 top-2 rounded p-1"
                      onClick={() => setSearch("")}
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
              <div className="min-w-0 basis-44">
                <Label
                  htmlFor="org-export-scope"
                  className="mb-1 block text-xs text-muted-foreground"
                >
                  Export scope
                </Label>
                <select
                  id="org-export-scope"
                  className={selectClass}
                  value={exportScope}
                  onChange={(e) => setExportScope(e.target.value)}
                >
                  <option value="current">Current view</option>
                  <option value="full">Full organisation</option>
                </select>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  disabled={
                    exporting ||
                    empty ||
                    chart.isError ||
                    (!nodes.length && exportScope === "current")
                  }
                  onClick={() => void exportChart("pdf")}
                >
                  <FileDown className="mr-1 h-4 w-4" />
                  Export PDF
                </Button>
                <Button
                  variant="outline"
                  disabled={
                    exporting ||
                    empty ||
                    chart.isError ||
                    (!nodes.length && exportScope === "current")
                  }
                  onClick={() => void exportChart("png")}
                >
                  <ImageDown className="mr-1 h-4 w-4" />
                  Export PNG
                </Button>
              </div>
            </div>
            {search.trim() && (
              <div
                id="org-search-results"
                className="mb-4 rounded-xl border bg-card p-4"
              >
                <p role="status" className="mb-2 text-sm font-medium">
                  {results.length} matching position(s). Select a result to
                  reveal its reporting context.
                </p>
                <ul className="max-h-64 space-y-1 overflow-auto">
                  {results.slice(0, 20).map((n) => (
                    <li key={n.id}>
                      <button
                        data-search-result={n.id}
                        className="w-full rounded-lg p-3 text-left text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary"
                        onClick={() => reveal(n)}
                      >
                        <strong>{n.title}</strong>
                        <span className="mt-1 block text-muted-foreground">
                          {n.occupants.map((e) => e.fullName).join(", ") ||
                            "Unassigned"}{" "}
                          · {n.departmentName ?? "Company-wide"}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
                {results.length > 20 && (
                  <p className="mt-2 text-xs">
                    Showing the first 20 matches. Refine your search to narrow
                    the results.
                  </p>
                )}
              </div>
            )}
            {exporting && (
              <p role="status" className="mb-3 text-sm">
                Preparing complete selected chart…
              </p>
            )}
            {exportError && (
              <p role="alert" className="mb-3 text-sm text-destructive">
                {exportError}
              </p>
            )}
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <p className="flex items-center gap-2 text-sm font-medium">
                <GitBranch className="h-4 w-4 text-primary" />
                {search.trim() ? "Search results" : label}
                <span className="font-normal text-muted-foreground">
                  · {nodes.length} positions
                  {showCanvas ? " including reporting context" : ""}
                </span>
              </p>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => navigate("overview")}
              >
                <ArrowLeft className="mr-1 h-3 w-3" />
                Reset to overview
              </Button>
            </div>
            {!!reportingContext.length && (
              <ol
                aria-label="Reporting context"
                className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground"
              >
                {reportingContext.map((n, i) => (
                  <li key={n.id} className="flex items-center gap-2">
                    {i > 0 && <span aria-hidden>›</span>}
                    <button
                      className="text-left hover:text-primary hover:underline"
                      onClick={() => reveal(n)}
                    >
                      {n.title}
                    </button>
                  </li>
                ))}
              </ol>
            )}
            {empty ? (
              <div className="rounded-2xl border bg-card p-10 text-center">
                <Network className="mx-auto mb-3 h-9 w-9 text-primary" />
                <p>No approved organisation structure yet.</p>
              </div>
            ) : !nodes.length ? (
              <p role="status" className="rounded-xl border p-6">
                No matching employees or positions.
              </p>
            ) : showCanvas ? (
              <OrgChartCanvas
                key={`${view}:${activeDepartment}:${activeBranch}:${search}:${viewRevision}`}
                nodes={nodes}
                density={
                  view === "full" && !search.trim() ? density : "detailed"
                }
                onResetLayout={() => {
                  setFocusId(undefined);
                  setDensity("compact");
                }}
                focusId={focusId}
                anchorId={anchor?.id}
                label={label}
                onEmployee={(e) => setEmployeeId(e.id)}
                onPosition={(n) => setSelectedId(n.id)}
              />
            ) : (
              <OrgChartOverview
                nodes={all ?? []}
                onDepartment={(id) => navigate("department", id)}
                onBranch={(id) => navigate("branch", id)}
                onPosition={(n) => setSelectedId(n.id)}
              />
            )}
            <details className="mt-5 rounded-xl border bg-card p-4">
              <summary className="cursor-pointer text-sm font-semibold">
                Accessible organisation list
              </summary>
              <ul className="mt-3 space-y-3 text-sm">
                {nodes.map((n) => (
                  <li key={n.id}>
                    <button
                      className="text-left font-semibold text-primary underline"
                      onClick={() => setSelectedId(n.id)}
                    >
                      {n.title}
                    </button>{" "}
                    · {n.departmentName ?? "Company-wide"}
                    <p className="text-muted-foreground">
                      Reports to{" "}
                      {all?.find((p) => p.id === n.parentId)?.title ??
                        "company root"}
                    </p>
                    <p>
                      {n.occupants.map((e) => e.fullName).join(", ") ||
                        (n.requiresReview
                          ? "Placement review required"
                          : isReference
                            ? "Unassigned · reference only"
                            : "Vacant")}
                    </p>
                  </li>
                ))}
              </ul>
            </details>
          </>
        ))}
      <Dialog
        open={!!selected}
        onOpenChange={(open) => {
          if (!open) setSelectedId(undefined);
        }}
      >
        <DialogContent className="max-h-[85vh] overflow-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="break-words leading-relaxed">
              {selected?.title}
            </DialogTitle>
            <DialogDescription>
              Position details ·{" "}
              {isReference
                ? "Unapproved reference structure"
                : selected
                  ? positionTier(selected)
                  : ""}
            </DialogDescription>
          </DialogHeader>
          <dl className="grid gap-4 text-sm">
            <div>
              <dt className="text-xs text-muted-foreground">Department</dt>
              <dd className="mt-1 font-medium">
                {selected?.departmentName ?? "Company-wide"}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Reports to</dt>
              <dd className="mt-1">{currentParent?.title ?? "Company root"}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Status</dt>
              <dd className="mt-1">
                {selected?.matchingPreview &&
                selected.occupants.some((e) =>
                  e.assignmentId.startsWith("proposed:"),
                )
                  ? "Proposed Directory match — not approved"
                  : selected?.requiresReview
                    ? "Placement review required — HR must resolve conflicting assignments"
                    : selected?.vacant
                      ? isReference
                        ? "Unassigned reference position — HR approval pending"
                        : "Vacant"
                      : "Occupied"}
                {selected?.openPlaces
                  ? ` · ${selected.openPlaces} open place(s)`
                  : ""}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">
                Assigned employees
              </dt>
              <dd className="mt-2 space-y-2">
                {selected?.occupants.length
                  ? selected.occupants.map((e) => (
                      <button
                        key={e.id}
                        onClick={() => setEmployeeId(e.id)}
                        className="flex items-center gap-3 text-left text-primary underline"
                      >
                        {e.photo && (
                          <img
                            src={e.photo}
                            alt=""
                            className="h-10 w-10 rounded-full object-cover"
                          />
                        )}
                        {e.fullName}
                      </button>
                    ))
                  : "No employee assigned"}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">
                Direct reporting positions ({directReports.length})
              </dt>
              <dd>
                <ul className="mt-2 space-y-2">
                  {directReports.map((n) => (
                    <li key={n.id}>
                      <button
                        className="text-left text-primary underline"
                        onClick={() => {
                          setSelectedId(undefined);
                          reveal(n);
                        }}
                      >
                        {n.title}
                      </button>
                    </li>
                  ))}
                  {!directReports.length && <li>No direct reports</li>}
                </ul>
              </dd>
            </div>
          </dl>
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!employee}
        onOpenChange={(open) => {
          if (!open) setEmployeeId(undefined);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{employee?.fullName}</DialogTitle>
            <DialogDescription>Employee organisation profile</DialogDescription>
          </DialogHeader>
          <dl className="space-y-3 text-sm">
            <div>
              <dt className="text-muted-foreground">
                Employee code / stable ID
              </dt>
              <dd>
                {employee?.empCode} · #{employee?.id}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">
                {showMatching
                  ? "Proposed / approved organisational position (see matching review)"
                  : "Approved organisational position"}
              </dt>
              <dd>
                {all?.find((n) =>
                  n.occupants.some((e) => e.id === employee?.id),
                )?.title ?? "Unassigned"}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Current job title</dt>
              <dd>{employee?.position ?? "Not recorded"}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Current department</dt>
              <dd>{employee?.departmentName ?? "Not recorded"}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Current subdepartment</dt>
              <dd>{employee?.subDepartmentName ?? "Not recorded"}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">
                Employment type / status
              </dt>
              <dd>
                {employee?.employmentType} · {employee?.employmentStatus}
              </dd>
            </div>
          </dl>
        </DialogContent>
      </Dialog>
    </DashboardShell>
  );
}
