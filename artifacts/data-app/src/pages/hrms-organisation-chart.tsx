import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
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
  fetchOrgAdmin,
  fetchOrgReference,
  referenceStructurePreview,
  type OrgMatchOptions,
  type OrgMatchReport,
  type OrgChart,
  type OrgNode,
} from "@/lib/org-chart-api";
import {
  layoutChart,
  selectNodes,
  branchNodes,
  withAncestors,
  positionTier,
  orgAssignmentStatus,
} from "@/lib/org-chart-layout";
import { exportOrgChart } from "@/lib/org-chart-export";
import {
  OrgChartCanvas,
  type OrgChartViewState,
} from "@/components/org-chart-canvas";
import { OrgChartControls } from "@/components/org-chart-controls";
import { OrgChartOverview } from "@/components/org-chart-overview";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  OrgChartAdmin,
  type OrgAdminSection,
} from "@/components/org-chart-admin";
import { OrgChartMatching } from "@/components/org-chart-matching";
import { OrgPlacementEditor } from "@/components/org-chart-placement";
import { NEEDS_PLACEMENT_ID } from "@workspace/db/org-chart";

type View = "overview" | "department" | "branch" | "full";
const selectClass =
  "h-10 w-full min-w-0 rounded-lg border bg-background px-3 text-sm";
export default function HrmsOrganisationChart() {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState("explore");
  const [manageSection, setManageSection] =
    useState<OrgAdminSection>("positions");
  const [reviewSection, setReviewSection] = useState<
    OrgAdminSection | "matches"
  >("drafts");
  const [assignmentEmployee, setAssignmentEmployee] = useState<number>();
  const chart = useQuery({
    queryKey: ["hrms-organisation-chart", "official"],
    queryFn: fetchOrgChart,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });
  const isReference =
    !!chart.data &&
    !chart.data.positions.length &&
    (import.meta.env.DEV || chart.data.canAdmin);
  const [matchingOptions, setMatchingOptions] = useState<OrgMatchOptions>({});
  const [reviewMatching, setReviewMatching] = useState(false);
  const showMatching = !!chart.data?.canAdmin && reviewMatching;
  const matching = useQuery({
    queryKey: ["hrms-organisation-chart", "matching-preview", matchingOptions],
    queryFn: () => fetchOrgMatchingPreview(matchingOptions),
    enabled:
      !!chart.data?.canAdmin &&
      !!chart.data.ready &&
      (showMatching || (tab === "review" && reviewSection === "matches")),
    staleTime: 0,
    refetchOnWindowFocus: true,
    retry: false,
  });
  const reference = useQuery({
    queryKey: [
      "hrms-organisation-chart",
      "reference-preview",
      !!chart.data?.canAdmin,
    ],
    queryFn: () =>
      chart.data?.canAdmin
        ? fetchOrgReference().then(referenceStructurePreview)
        : fetchOrgReferencePreview(),
    enabled: isReference,
    retry: false,
  });
  const adminData = useQuery({
    queryKey: ["hrms-organisation-chart", "admin"],
    queryFn: fetchOrgAdmin,
    enabled: !!chart.data?.canAdmin && !!chart.data.ready,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  useEffect(() => {
    if (chart.data && !chart.data.canAdmin && tab !== "explore")
      setTab("explore");
  }, [chart.data?.canAdmin, tab]);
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
  const [density, setDensity] = useState<"compact" | "detailed" | "grade">(
    "grade",
  );
  const [placementNotice, setPlacementNotice] = useState("");
  const [view, setView] = useState<View>(() =>
    window.matchMedia("(max-width: 640px)").matches ? "department" : "overview",
  );
  const [department, setDepartment] = useState(""),
    [branch, setBranch] = useState("");
  const [search, setSearch] = useState(""),
    [focusId, setFocusId] = useState<string>();
  const [searchFocus, setSearchFocus] = useState<string>();
  const viewCache = useRef(new Map<string, OrgChartViewState>());
  const [selectedId, setSelectedId] = useState<string>(),
    [employeeId, setEmployeeId] = useState<number>();
  const [exporting, setExporting] = useState(false),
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
    if (view === "overview") return source;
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
    setSearch("");
    setFocusId(undefined);
    setExportError("");
    if (next === "department") setDepartment(id);
    if (next === "branch") setBranch(id);
  }
  function clearSearch() {
    setSearch("");
    setSearchFocus(undefined);
  }
  function selectSearchResult(n: OrgNode) {
    setSearchFocus(n.id);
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
  const visibleIds = useRef<string[]>([]);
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
              ? source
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
          exportScope === "full"
            ? selected
            : withAncestors(selected, visibleIds.current),
          new Set(),
          view === "full" || view === "overview" ? density : "detailed",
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
  const empty = !all?.length;
  return (
    <DashboardShell>
      <DashboardHeader
        title="Company Organisation Chart"
        icon={<Network className="h-5 w-5" />}
      />
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          Explore reporting lines, prepare changes, and review approvals.
        </p>
        <div className="flex gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href="/hrms/employees">Employee Directory</Link>
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={chart.isFetching}
            onClick={() => {
              void queryClient.invalidateQueries({
                queryKey: ["hrms-organisation-chart"],
              });
            }}
          >
            <RefreshCw className="mr-1 h-4 w-4" />
            Refresh
          </Button>
        </div>
      </div>
      {chart.isLoading && <p role="status">Loading organisation chart…</p>}
      {chart.error && (
        <p
          role="alert"
          className="mb-3 rounded border border-destructive p-3 text-sm"
        >
          {chart.error.message}
        </p>
      )}
      {chart.data && (
        <div
          data-org-status
          data-org-reference={isReference ? "" : undefined}
          role="status"
          className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/20 px-3 py-2 text-sm"
        >
          <span>
            {!chart.data.ready
              ? "Organisation chart setup is pending."
              : showMatching
                ? "Employee matching preview · HR approval required"
                : isReference
                  ? "2026 reference preview · not approved"
                  : chart.data.positions.length
                    ? "Approved organisation structure"
                    : "No approved organisation structure yet."}
            {tab === "explore" && chart.data.ready && (
              <span className="ml-2 text-xs text-muted-foreground">
                {isReference || showMatching
                  ? `${all?.length ?? 0} preview positions · ${chart.data.positions.length} approved positions`
                  : `${chart.data.positions.length} positions · ${chart.data.positions.reduce((total, n) => total + n.occupants.length, 0)} assigned employees`}
              </span>
            )}
            {placementNotice && (
              <span className="ml-2 text-xs">{placementNotice}</span>
            )}
          </span>
          {chart.data.canAdmin &&
            chart.data.ready &&
            chart.data.positions.length === 0 && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setReviewSection("reference");
                  setTab("review");
                }}
              >
                Review 2026 Reference Structure
              </Button>
            )}
          {showMatching && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setReviewMatching(false);
                viewCache.current.clear();
                navigate("overview");
              }}
            >
              Return to approved chart
            </Button>
          )}
        </div>
      )}
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList
          aria-label="Organisation tasks"
          className={
            "mb-3 grid h-auto w-full sm:w-auto " +
            (chart.data?.canAdmin ? "grid-cols-3" : "grid-cols-1")
          }
        >
          <TabsTrigger
            className="whitespace-normal px-2 py-2 text-xs sm:text-sm"
            value="explore"
          >
            Explore Organisation
          </TabsTrigger>
          {chart.data?.canAdmin && chart.data.ready && (
            <>
              <TabsTrigger
                className="whitespace-normal px-2 py-2 text-xs sm:text-sm"
                value="manage"
              >
                Manage Structure
              </TabsTrigger>
              <TabsTrigger
                className="whitespace-normal px-2 py-2 text-xs sm:text-sm"
                value="review"
              >
                Review &amp; Approve
              </TabsTrigger>
            </>
          )}
        </TabsList>
        {chart.data?.canAdmin && tab !== "explore" && (
          <div
            data-org-kpis
            className="mb-4 grid grid-cols-2 gap-2 lg:grid-cols-5"
          >
            {[
              [
                "Approved organisational positions",
                chart.data.positions.length,
              ],
              [
                "Assigned employees",
                new Set(
                  chart.data.positions.flatMap((n) =>
                    n.occupants.map((e) => e.id),
                  ),
                ).size,
              ],
              [
                "Vacant positions",
                chart.data.positions.filter((n) => n.vacant).length,
              ],
              [
                "Pending approvals",
                adminData.data?.changes.filter((c) => c.status === "draft")
                  .length ?? "…",
              ],
              [
                "Unmatched eligible employees",
                adminData.data?.summary.unassignedEligibleEmployees ?? "…",
              ],
            ].map(([label, value]) => (
              <div key={label} className="rounded-xl border bg-card p-3">
                <p className="text-xs text-muted-foreground">{label}</p>
                <p className="mt-1 text-xl font-semibold">{value}</p>
              </div>
            ))}
          </div>
        )}
        {chart.data?.canAdmin && chart.data.ready && (
          <>
            <TabsContent value="manage">
              <p className="mb-3 text-sm text-muted-foreground">
                Changes are saved as drafts. Submit them to Review &amp; Approve
                before they affect the official chart.
              </p>
              <div
                className="mb-4 flex flex-wrap gap-2"
                aria-label="Structure management tasks"
              >
                {[
                  ["departments", "Departments"],
                  ["positions", "Organisational Positions"],
                  ["relationships", "Reporting Relationships"],
                  ["assignments", "Employee Assignments"],
                ].map(([value, label]) => (
                  <Button
                    key={value}
                    size="sm"
                    variant={manageSection === value ? "default" : "outline"}
                    onClick={() => setManageSection(value as OrgAdminSection)}
                  >
                    {label}
                  </Button>
                ))}
              </div>
              <OrgChartAdmin
                chart={chart.data}
                section={manageSection}
                initialEmployeeId={assignmentEmployee}
                onDraftPrepared={() => {
                  setReviewSection("drafts");
                  setTab("review");
                }}
              />
            </TabsContent>
            <TabsContent value="review">
              <div
                className="mb-4 flex flex-wrap gap-2"
                aria-label="Approval review queues"
              >
                {[
                  ["drafts", "Pending Changes"],
                  ["matches", "Directory Matches"],
                  ["issues", "Assignment Issues"],
                  ["reference", "Reference Structure"],
                  ["audit", "Audit Trail"],
                ].map(([value, label]) => (
                  <Button
                    key={value}
                    size="sm"
                    variant={reviewSection === value ? "default" : "outline"}
                    onClick={() =>
                      setReviewSection(value as OrgAdminSection | "matches")
                    }
                  >
                    {label}
                  </Button>
                ))}
              </div>
              {reviewSection === "matches" ? (
                <>
                  {matching.isLoading && (
                    <p role="status">
                      Matching saved Employee Directory records…
                    </p>
                  )}
                  {matching.error && (
                    <p role="alert">{matching.error.message}</p>
                  )}
                  {matching.data && (
                    <OrgChartMatching
                      report={matching.data}
                      options={matchingOptions}
                      onChange={setMatchingOptions}
                      rejectedEmployeeIds={(adminData.data?.changes ?? [])
                        .filter(
                          (c) =>
                            c.status === "rejected" &&
                            c.title.startsWith(
                              "Employee Directory bulk matching",
                            ),
                        )
                        .flatMap((c) =>
                          c.operations.flatMap((op) =>
                            op.type === "assign" &&
                            op.matchingRule &&
                            matching.data!.matches.some(
                              (m) =>
                                m.employee.id === op.assignment.employeeId &&
                                m.positionId === op.assignment.positionId &&
                                m.positionTitle ===
                                  op.matchingRule!.targetTitle &&
                                m.employee.position ===
                                  op.matchingRule!.sourceTitle &&
                                m.employee.departmentId ===
                                  op.matchingRule!.departmentId &&
                                m.employee.subDepartmentId ===
                                  op.matchingRule!.subDepartmentId,
                            )
                              ? [op.assignment.employeeId]
                              : [],
                          ),
                        )}
                      initialOpen
                      onPreview={() => {
                        setReviewMatching(true);
                        viewCache.current.clear();
                        navigate("overview");
                        setTab("explore");
                      }}
                      onResolve={(id) => {
                        setAssignmentEmployee(id);
                        setManageSection("assignments");
                        setTab("manage");
                      }}
                      onApplied={() => {
                        setMatchingOptions({});
                        setReviewMatching(false);
                        viewCache.current.clear();
                        navigate("overview");
                        setTab("explore");
                        void chart.refetch();
                      }}
                    />
                  )}
                </>
              ) : (
                <OrgChartAdmin
                  chart={chart.data}
                  section={reviewSection}
                  onApplied={() => {
                    viewCache.current.clear();
                    setReviewMatching(false);
                    navigate("overview");
                  }}
                  onDraftPrepared={() => setReviewSection("drafts")}
                  onResolve={(id) => {
                    setAssignmentEmployee(id);
                    setManageSection("assignments");
                    setTab("manage");
                  }}
                />
              )}
            </TabsContent>
          </>
        )}
        <TabsContent value="explore">
          {isReference && reference.isLoading && (
            <p role="status">Loading reference structure…</p>
          )}
          {isReference && reference.error && (
            <p role="alert">{reference.error.message}</p>
          )}
          {showMatching && matching.error && (
            <p role="alert">{matching.error.message}</p>
          )}
          {displayed?.ready && (
            <>
              <OrgChartControls label="Search, filters and export">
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
                      variant={
                        view === "full" && !search ? "default" : "outline"
                      }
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
                          if (view !== "full" && view !== "overview")
                            navigate("full");
                          setDensity(
                            e.target.value as "compact" | "detailed" | "grade",
                          );
                        }
                      }}
                    >
                      <option value="grade">Wide by grade</option>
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
                        className="pl-9 pr-32"
                        value={search}
                        onChange={(e) => {
                          setSearch(e.target.value);
                          setSearchFocus(undefined);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && results[0])
                            selectSearchResult(results[0]);
                          if (e.key === "Escape") clearSearch();
                        }}
                        placeholder="Search across the whole company"
                        aria-controls="org-search-results"
                      />
                      {search && (
                        <button
                          aria-label="Clear Search"
                          className="absolute right-2 top-2 flex items-center gap-1 rounded bg-background px-2 py-1 text-xs text-primary"
                          onClick={clearSearch}
                        >
                          <X className="h-4 w-4" /> Clear Search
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
              </OrgChartControls>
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
                          onClick={() => selectSearchResult(n)}
                        >
                          <strong>{n.title}</strong>
                          <span className="mt-1 block text-muted-foreground">
                            {n.occupants
                              .map(
                                (e) =>
                                  `${e.fullName} · ${orgAssignmentStatus(n, e).label}`,
                              )
                              .join(", ") || "Unassigned"}{" "}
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
                    {" including reporting context"}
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
              ) : (
                <div
                  data-org-overview={
                    view === "overview" && !search.trim() ? "" : undefined
                  }
                >
                  <OrgChartCanvas
                    key={`${view}:${activeDepartment}:${activeBranch}:${search.trim() ? `search:${search.trim()}` : "normal"}:${viewRevision}`}
                    nodes={nodes}
                    density={
                      view === "full" || view === "overview"
                        ? density
                        : "detailed"
                    }
                    initialDepth={search.trim() || view === "full" ? "all" : 2}
                    showAutoHint={!!chart.data?.canAdmin && !showMatching}
                    contextRoots={
                      search.trim()
                        ? []
                        : view === "department"
                          ? nodes
                              .filter(
                                (n) =>
                                  String(n.departmentId) === activeDepartment &&
                                  String(
                                    nodes.find((p) => p.id === n.parentId)
                                      ?.departmentId,
                                  ) !== activeDepartment,
                              )
                              .map((n) => n.id)
                          : view === "branch"
                            ? [activeBranch]
                            : []
                    }
                    onVisibleChange={(ids) => {
                      visibleIds.current = ids;
                    }}
                    initialState={
                      search.trim()
                        ? undefined
                        : viewCache.current.get(
                            `${view}:${activeDepartment}:${activeBranch}:${viewRevision}`,
                          )
                    }
                    onSnapshot={
                      search.trim()
                        ? undefined
                        : (snapshot) =>
                            viewCache.current.set(
                              `${view}:${activeDepartment}:${activeBranch}:${viewRevision}`,
                              snapshot,
                            )
                    }
                    focusId={
                      search.trim()
                        ? results.some((n) => n.id === searchFocus)
                          ? searchFocus
                          : results[0]?.id
                        : focusId
                    }
                    anchorId={anchor?.id}
                    label={search.trim() ? `Search: ${search.trim()}` : label}
                    onEmployee={(e) => setEmployeeId(e.id)}
                    onPosition={(n) => setSelectedId(n.id)}
                  />
                  {view === "overview" && !search.trim() && (
                    <OrgChartOverview
                      nodes={all ?? []}
                      onDepartment={(id) => navigate("department", id)}
                      onBranch={(id) => navigate("branch", id)}
                    />
                  )}
                </div>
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
                        {n.occupants
                          .map(
                            (e) =>
                              `${e.fullName} · ${orgAssignmentStatus(n, e).label}`,
                          )
                          .join(", ") ||
                          (n.requiresReview
                            ? "Placement review required"
                            : orgAssignmentStatus(n).label)}
                      </p>
                    </li>
                  ))}
                </ul>
              </details>
            </>
          )}
        </TabsContent>
      </Tabs>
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
                  : selected?.id === NEEDS_PLACEMENT_ID
                    ? "Staff with no grade, or no department below G4. HR to place them."
                    : selected?.autoPlaced
                      ? "Employee Directory record"
                      : selected?.requiresReview
                        ? "Placement review required — HR must resolve conflicting assignments"
                        : selected?.matchingPreview &&
                            !selected.occupants.length
                          ? "Unmatched position — HR review required"
                          : selected?.vacant
                            ? isReference
                              ? "Unassigned reference position — HR approval pending"
                              : "Vacant"
                            : "Approved assignment"}
                {selected?.openPlaces
                  ? ` · ${selected.openPlaces} open place(s)`
                  : ""}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">
                {selected?.matchingPreview
                  ? "Employees shown — check assignment status"
                  : "Assigned employees"}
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
                        <span>
                          {e.fullName}
                          <span className="mt-1 block text-xs text-muted-foreground">
                            {orgAssignmentStatus(selected!, e).label}
                          </span>
                        </span>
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
          {selected &&
            chart.data?.canAdmin &&
            !isReference &&
            !showMatching &&
            all && (
              <OrgPlacementEditor
                key={selected.id + ":" + chart.data.version}
                node={selected}
                all={all}
                version={chart.data.version}
                onSaved={() => setSelectedId(undefined)}
              />
            )}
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
