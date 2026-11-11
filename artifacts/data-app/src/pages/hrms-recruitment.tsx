import RrfWorkflowDialog from "@/components/rrf-workflow-dialog";
import RrfWorkflowTools from "@/components/rrf-workflow-tools";
import { Link } from "wouter";
import { useState, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Briefcase,
  Plus,
  Trash2,
  Info,
  Clock,
  Upload,
  AlarmClock,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/components/auth-provider";
import { useCanWrite } from "@/components/module-scope";
import { SpreadsheetImportDialog } from "@/components/spreadsheet-import-dialog";
import {
  canImportHrms,
  makeLookup,
  RECRUITMENT_IMPORT_COLUMNS,
} from "@/lib/hrms-import-columns";
import {
  listRequests,
  createRequest,
  updateRequest,
  deleteRequest,
  getRecruitmentSummary,
  listDepartments,
  listGrades,
  listEmployees,
  RECRUITMENT_STATUS_LABEL,
  RECRUITMENT_EMPLOYMENT_TYPES,
  MALAYSIAN_STATES,
  type RecruitmentRequest,
  type RecruitmentStatus,
  type RecruitmentDisplayStatus,
} from "@/lib/hrms-api";
import { listCompanies, companyLabel } from "@/lib/companies-api";
import { compareRecruitmentReferences } from "@/lib/recruitment-order";

/** The statuses a request can be SAVED as — "delayed" is not one of them. */
const STATUSES: RecruitmentStatus[] = [
  "open",
  "completed",
  "on_hold",
  "not_completed",
  "cancelled",
];

const STATUS_STYLE: Record<RecruitmentDisplayStatus, string> = {
  completed: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  open: "bg-blue-500/15 text-blue-700 dark:text-blue-400",
  on_hold: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  not_completed: "bg-rose-500/15 text-rose-700 dark:text-rose-400",
  cancelled: "bg-muted text-muted-foreground",
};

const EMPTY = {
  rrfNo: "",
  position: "",
  workLocation: "",
  companyId: "",
  departmentId: "",
  gradeId: "",
  employmentType: "",
  headcount: "1",
  requestedDate: "",
  deadline: "",
  status: "open" as RecruitmentStatus,
  closedDate: "",
  filledName: "",
  requestedBy: "",
  remark: "",
};

function Tile({
  label,
  value,
  tone,
}: {
  label: string;
  value: string | number;
  tone?: string;
}) {
  return (
    <div className="bg-card border rounded-lg p-3">
      <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">
        {label}
      </p>
      <p className={`text-xl font-bold mt-0.5 tabular-nums ${tone ?? ""}`}>
        {value}
      </p>
    </div>
  );
}

export default function HrmsRecruitmentPage() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [workflowOpen, setWorkflowOpen] = useState(false);
  const [workflowId, setWorkflowId] = useState<number | null>(null);
  const [editing, setEditing] = useState<RecruitmentRequest | null>(null);
  const [form, setForm] = useState({ ...EMPTY });
  const [statusFilter, setStatusFilter] = useState("__all__");
  const [timingFilter, setTimingFilter] = useState("__all__");
  const [companyFilter, setCompanyFilter] = useState("__all__");
  const [importOpen, setImportOpen] = useState(false);
  const { user } = useAuth();
  const canWrite = useCanWrite();
  const mayImport = canImportHrms(user?.role) && canWrite;

  const { data: requests, isLoading } = useQuery({
    queryKey: ["hrms-rrf"],
    queryFn: () => listRequests(),
  });
  const { data: summary } = useQuery({
    queryKey: ["hrms-rrf-summary"],
    queryFn: getRecruitmentSummary,
  });
  // Both lists feed dropdowns. A failed request and an empty table render the
  // same empty dropdown, so the error is kept and shown rather than dropped.
  const { data: departments, error: departmentsError } = useQuery({
    queryKey: ["hrms-departments"],
    queryFn: listDepartments,
  });
  const { data: grades } = useQuery({
    queryKey: ["hrms-grades"],
    queryFn: listGrades,
  });
  // Active entities only — a retired company must not be attachable to a new
  // request, while the ones that already name it still render it fine, because
  // the label is resolved server-side from the row's own join.
  const { data: companies, error: companiesError } = useQuery({
    queryKey: ["companies"],
    queryFn: () => listCompanies(),
  });
  const { data: employees } = useQuery({
    queryKey: ["hrms-employees"],
    queryFn: () => listEmployees(),
  });

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["hrms-rrf"] });
    qc.invalidateQueries({ queryKey: ["hrms-rrf-summary"] });
    qc.invalidateQueries({ queryKey: ["hrms-dashboard"] });
  };

  function payload() {
    return {
      rrfNo: form.rrfNo,
      position: form.position,
      workLocation: form.workLocation.trim() || null,
      companyId: form.companyId ? Number(form.companyId) : null,
      departmentId: form.departmentId ? Number(form.departmentId) : null,
      gradeId: form.gradeId ? Number(form.gradeId) : null,
      employmentType: form.employmentType || null,
      headcount: Number(form.headcount) || 1,
      requestedDate: form.requestedDate || null,
      deadline: form.deadline || null,
      status: form.status,
      closedDate: form.closedDate || null,
      // Existing employee links and their stored fallback names are maintained
      // by the API. This form only edits typed names for unlinked requests.
      ...(!editing?.filledByLinked && {
        filledName: form.filledName.trim() || null,
      }),
      requestedBy: form.requestedBy || null,
      remark: form.remark || null,
    };
  }

  const saveMutation = useMutation({
    mutationFn: () =>
      editing ? updateRequest(editing.id, payload()) : createRequest(payload()),
    onSuccess: () => {
      invalidate();
      setOpen(false);
      toast({ title: editing ? "Request updated" : "Request created" });
    },
    onError: (e: Error) =>
      toast({
        title: "Could not save",
        description: e.message,
        variant: "destructive",
      }),
  });

  const deleteMutation = useMutation({
    mutationFn: deleteRequest,
    onSuccess: () => {
      invalidate();
      toast({ title: "Request deleted" });
    },
    onError: (e: Error) =>
      toast({
        title: "Could not delete",
        description: e.message,
        variant: "destructive",
      }),
  });

  function openNew() {
    setEditing(null);
    setForm({ ...EMPTY });
    setWorkflowId(null);
    setWorkflowOpen(true);
  }

  function openEdit(r: RecruitmentRequest) {
    setEditing(r);
    setForm({
      rrfNo: r.rrfNo,
      position: r.position,
      workLocation: r.workLocation ?? "",
      companyId: r.companyId ? String(r.companyId) : "",
      departmentId: r.departmentId ? String(r.departmentId) : "",
      gradeId: r.gradeId ? String(r.gradeId) : "",
      employmentType: r.employmentType ?? "",
      headcount: String(r.headcount ?? 1),
      requestedDate: r.requestedDate ?? "",
      deadline: r.deadline ?? "",
      status: r.status,
      closedDate: r.closedDate ?? "",
      filledName: r.filledName ?? "",
      requestedBy: r.requestedBy ?? "",
      remark: r.remark ?? "",
    });
    setOpen(true);
  }

  const deptLookup = useMemo(
    () => makeLookup(departments, (d) => [d.name], "Department"),
    [departments],
  );
  const companyLookup = useMemo(
    () => makeLookup(companies, (c) => [c.name, c.code], "Company"),
    [companies],
  );
  const gradeLookup = useMemo(
    () => makeLookup(grades, (g) => [g.code], "Grade"),
    [grades],
  );
  const employeeLookup = useMemo(
    () => makeLookup(employees, (e) => [e.empCode, e.nric], "Employee"),
    [employees],
  );

  const rows = useMemo(() => {
    const all = requests ?? [];
    let list =
      statusFilter === "__all__"
        ? all
        : all.filter((r) => r.status === statusFilter);
    if (timingFilter === "overdue") list = list.filter((r) => r.delayed);
    if (companyFilter !== "__all__")
      list = list.filter((r) =>
        // "__none__" is requests raised before the register existed, which is
        // a real thing to want to find — they are the ones needing a company
        // attached, and no company id can match them.
        companyFilter === "__none__"
          ? r.companyId == null
          : String(r.companyId) === companyFilter,
      );
    // Sort a copy on every fetch/filter change; never mutate the query cache.
    return [...list].sort(compareRecruitmentReferences);
  }, [requests, statusFilter, timingFilter, companyFilter]);

  const counts = useMemo(() => {
    const m: Record<string, number> = {};
    (summary?.byStatus ?? []).forEach((s) => (m[s.status] = s.count));
    return m;
  }, [summary]);

  const unanswered = useMemo(
    () =>
      (requests ?? []).filter(
        (r) =>
          r.status === "completed" && !r.filledByName && !r.fulfilments?.length,
      ).length,
    [requests],
  );

  return (
    <div className="p-6 space-y-5 max-w-[1600px] mx-auto">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          <Briefcase className="w-5 h-5 text-primary" />
          <h1 className="text-lg font-semibold">Recruitment Requests</h1>
          <Badge variant="outline" className="text-[10px]">
            HRMS
          </Badge>
        </div>
        <div className="flex gap-2">
          {mayImport && (
            <Button
              size="sm"
              variant="outline"
              className="gap-1.5"
              onClick={() => setImportOpen(true)}
            >
              <Upload className="w-4 h-4" /> Import
            </Button>
          )}
          <Button
            size="sm"
            className="gap-1.5"
            onClick={openNew}
            disabled={!canWrite}
          >
            <Plus className="w-4 h-4" /> New RRF
          </Button>
        </div>
      </div>

      <div className="flex gap-2 flex-wrap">
        <RrfWorkflowTools
          onOpen={(id) => {
            setWorkflowId(id);
            setWorkflowOpen(true);
          }}
        />
      </div>
      <div className="grid grid-cols-2 md:grid-cols-7 gap-3">
        <Tile label="Total Requests" value={requests?.length ?? 0} />
        <Tile
          label="Completed"
          value={counts.completed ?? 0}
          tone="text-emerald-600"
        />
        <Tile label="Open" value={counts.open ?? 0} tone="text-blue-600" />
        <Tile
          label="On Hold"
          value={counts.on_hold ?? 0}
          tone="text-amber-600"
        />
        <Tile
          label="Not Completed"
          value={counts.not_completed ?? 0}
          tone="text-rose-600"
        />
        <Tile
          label="Overdue (Open)"
          value={summary?.delayed ?? 0}
          tone="text-red-600"
        />
        <Tile label="Avg Days to Fill" value={summary?.avgDaysToFill ?? "—"} />
      </div>

      {unanswered > 0 && (
        <div className="flex items-start gap-2 rounded-lg border border-blue-300 bg-blue-50 dark:bg-blue-950/30 p-3 text-xs">
          <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <p className="font-medium text-blue-900 dark:text-blue-200">
              {unanswered} completed request{unanswered === 1 ? "" : "s"} do not
              say who was hired
            </p>
            <p className="text-blue-800/80 dark:text-blue-300/80">
              Edit the completed request and enter the hired person's name in
              Filled By.
            </p>
          </div>
        </div>
      )}

      <div className="flex gap-2 items-center flex-wrap">
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="h-9 w-48">
            <SelectValue placeholder="All statuses" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">All statuses</SelectItem>
            {STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {RECRUITMENT_STATUS_LABEL[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={timingFilter} onValueChange={setTimingFilter}>
          <SelectTrigger className="h-9 w-48">
            <SelectValue placeholder="All deadline timings" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">All deadline timings</SelectItem>
            <SelectItem value="overdue">Overdue</SelectItem>
          </SelectContent>
        </Select>
        <Select value={companyFilter} onValueChange={setCompanyFilter}>
          <SelectTrigger className="h-9 w-56">
            <SelectValue placeholder="All companies" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">All companies</SelectItem>
            {(companies ?? []).map((c) => (
              <SelectItem key={c.id} value={String(c.id)}>
                {c.name}
              </SelectItem>
            ))}
            <SelectItem value="__none__">Not attributed</SelectItem>
          </SelectContent>
        </Select>
        <span className="text-xs text-muted-foreground ml-auto">
          {rows.length} of {requests?.length ?? 0}
        </span>
      </div>

      <div className="border rounded-lg overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              {/* RRF No, Department, Grade, the dates and Status are short,
                  uniform values — centring them lines the column up and stops
                  the eye tracking a ragged left edge across the row. Position
                  stays left-aligned because it is free text of varying length,
                  which centring makes harder to scan, and Days stays right so
                  the digits align. */}
              <TableHead className="text-xs text-center">RRF No</TableHead>
              <TableHead className="text-xs text-center">Company</TableHead>
              <TableHead className="text-xs">Position</TableHead>
              <TableHead className="text-xs text-center">Department</TableHead>
              <TableHead className="text-xs text-center">Grade</TableHead>
              <TableHead className="text-xs text-center">Type</TableHead>
              <TableHead className="text-xs text-center">
                Requested By
              </TableHead>
              <TableHead className="text-xs text-center">Requested</TableHead>
              <TableHead className="text-xs text-center">Deadline</TableHead>
              <TableHead className="text-xs text-center">Status</TableHead>
              <TableHead className="text-xs text-center">Filled By</TableHead>
              <TableHead className="text-xs text-right">Days</TableHead>
              <TableHead className="text-xs w-20"></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading && (
              <TableRow>
                <TableCell
                  colSpan={13}
                  className="text-center text-xs py-8 text-muted-foreground"
                >
                  Loading…
                </TableCell>
              </TableRow>
            )}
            {!isLoading && rows.length === 0 && (
              <TableRow>
                <TableCell
                  colSpan={13}
                  className="text-center text-xs py-8 text-muted-foreground"
                >
                  No requests match this filter.
                </TableCell>
              </TableRow>
            )}
            {rows.map((r) => (
              <TableRow key={r.id}>
                <TableCell className="text-xs font-mono text-center">
                  <button
                    className="underline"
                    onClick={() => {
                      setWorkflowId(r.id);
                      setWorkflowOpen(true);
                    }}
                  >
                    {r.rrfNo}
                  </button>
                  {r.workflow && (
                    <span className="block text-[10px] text-muted-foreground mt-1">
                      Stage {r.workflow.stage} of 7
                    </span>
                  )}
                </TableCell>
                <TableCell className="text-xs text-center whitespace-nowrap">
                  {/* The short code where the entity has one — a legal name
                      does not fit a table cell — with the full name on hover. */}
                  {r.companyLabel ? (
                    <span title={r.companyName ?? undefined}>
                      {r.companyLabel}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </TableCell>
                <TableCell className="text-xs font-medium">
                  {r.position}
                  <p className="text-muted-foreground font-normal">
                    Headcount: {r.headcount}
                    {r.fulfilments?.length
                      ? ` · ${r.fulfilments.length} joined via workflow`
                      : ""}
                  </p>
                </TableCell>
                <TableCell className="text-xs text-center">
                  {r.departmentName ?? "—"}
                </TableCell>
                <TableCell className="text-xs text-center">
                  {r.gradeLabel ?? "—"}
                </TableCell>
                <TableCell className="text-xs text-center">
                  {r.employmentType ?? "—"}
                </TableCell>
                <TableCell className="text-xs text-center">
                  {r.requestedBy ?? "—"}
                </TableCell>
                <TableCell className="text-xs text-center">
                  {r.requestedDate ?? "—"}
                </TableCell>
                <TableCell className="text-xs text-center whitespace-nowrap">
                  {r.deadline ? (
                    <span
                      className={r.delayed ? "text-red-600 font-medium" : ""}
                    >
                      {r.deadline}
                    </span>
                  ) : (
                    "—"
                  )}
                </TableCell>
                <TableCell className="text-center">
                  <span
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium ${STATUS_STYLE[r.displayStatus]}`}
                  >
                    {RECRUITMENT_STATUS_LABEL[r.displayStatus]}
                  </span>
                  {r.delayed && (
                    <span
                      className="ml-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-red-600/20 text-red-700 dark:text-red-300 whitespace-nowrap"
                      title={`${r.daysLate} days past the ${r.deadline} deadline`}
                    >
                      <AlarmClock className="w-3 h-3" />
                      Overdue {r.daysLate}d
                    </span>
                  )}
                </TableCell>
                <TableCell className="text-xs text-center">
                  {r.fulfilments?.map((f) => (
                    <Link
                      key={f.applicationId}
                      className="block text-primary underline"
                      href="/hrms/employees"
                    >
                      {f.employeeName} · {f.employeeCode}
                    </Link>
                  ))}
                  {r.filledByName ? (
                    <span
                      title={
                        r.filledByLinked
                          ? "Employee directory name"
                          : "Recorded hire name"
                      }
                    >
                      {r.filledByName}
                    </span>
                  ) : r.fulfilments?.length ? null : (
                    "—"
                  )}
                </TableCell>
                <TableCell className="text-xs text-right tabular-nums">
                  {r.daysToFill != null ? (
                    <span className="flex items-center justify-end gap-1">
                      <Clock className="w-3 h-3 text-muted-foreground" />
                      {r.daysToFill}
                    </span>
                  ) : (
                    "—"
                  )}
                </TableCell>
                <TableCell>
                  <div className="flex gap-1 justify-end">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setWorkflowId(r.id);
                        setWorkflowOpen(true);
                      }}
                      title="Process recruitment request"
                    >
                      Process
                    </Button>
                    {!r.workflow && (
                      <button
                        disabled={!canWrite}
                        onClick={() => {
                          if (confirm(`Delete ${r.rrfNo} — ${r.position}?`))
                            deleteMutation.mutate(r.id);
                        }}
                        className="text-muted-foreground hover:text-destructive transition-colors"
                        title="Delete"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <RrfWorkflowDialog
        open={workflowOpen}
        onClose={() => setWorkflowOpen(false)}
        requestId={workflowId}
        onCreated={setWorkflowId}
        legacy={requests?.find((r) => r.id === workflowId)}
        onLegacyEdit={
          workflowId
            ? () => {
                const r = requests?.find((r) => r.id === workflowId);
                if (r) {
                  setWorkflowOpen(false);
                  openEdit(r);
                }
              }
            : undefined
        }
      />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editing ? `Edit ${editing.rrfNo}` : "New Recruitment Request"}
            </DialogTitle>
          </DialogHeader>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">RRF Number</Label>
              <Input
                className="h-9"
                placeholder="HR-RRF-027"
                value={form.rrfNo}
                onChange={(e) => setForm({ ...form, rrfNo: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Position</Label>
              <Input
                className="h-9"
                value={form.position}
                onChange={(e) => setForm({ ...form, position: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rrf-work-location" className="text-xs">
                Work Location
              </Label>
              <Input
                id="rrf-work-location"
                className="h-9"
                list="rrf-work-location-options"
                placeholder="Enter any work location"
                disabled={!canWrite}
                value={form.workLocation}
                onChange={(e) =>
                  setForm({ ...form, workLocation: e.target.value })
                }
              />
              <datalist id="rrf-work-location-options">
                {Array.from(
                  new Set([
                    ...MALAYSIAN_STATES,
                    ...(requests ?? []).flatMap((r) =>
                      r.workLocation ? [r.workLocation] : [],
                    ),
                  ]),
                )
                  .sort()
                  .map((location) => (
                    <option key={location} value={location} />
                  ))}
              </datalist>
              <p className="text-[10px] text-muted-foreground">
                Enter any work location. Leave blank if not specified.
              </p>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Company</Label>
              <Select
                value={form.companyId}
                onValueChange={(v) => setForm({ ...form, companyId: v })}
              >
                <SelectTrigger className="h-9">
                  <SelectValue placeholder="Select…" />
                </SelectTrigger>
                <SelectContent>
                  {(companies ?? []).map((c) => (
                    <SelectItem key={c.id} value={String(c.id)}>
                      {c.name}
                      {c.code ? ` (${c.code})` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {/* The register is shared, so an empty dropdown is a setup gap
                  rather than a fault in this form — unless the request
                  failed, which looks identical and is not. */}
              {companiesError ? (
                <p className="text-[10px] text-destructive">
                  Could not load companies: {companiesError.message}
                </p>
              ) : (companies ?? []).length === 0 ? (
                <p className="text-[10px] text-amber-600 dark:text-amber-400">
                  No companies registered yet — add them under Reference Lists →
                  Companies.
                </p>
              ) : editing && editing.companyId == null ? (
                <p className="text-[10px] text-muted-foreground">
                  Raised before the company register existed. Picking one here
                  attributes it.
                </p>
              ) : null}
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Department</Label>
              <Select
                value={form.departmentId}
                onValueChange={(v) => setForm({ ...form, departmentId: v })}
              >
                <SelectTrigger className="h-9">
                  <SelectValue placeholder="Select…" />
                </SelectTrigger>
                <SelectContent>
                  {(departments ?? []).map((d) => (
                    <SelectItem key={d.id} value={String(d.id)}>
                      {d.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {/* The list is a shared reference table, so an empty dropdown is
                  a setup gap rather than a fault in this form — unless the
                  request failed, which looks identical and is not. */}
              {departmentsError ? (
                <p className="text-[10px] text-destructive">
                  Could not load departments: {departmentsError.message}
                </p>
              ) : (departments ?? []).length === 0 ? (
                <p className="text-[10px] text-amber-600 dark:text-amber-400">
                  No departments set up yet — add them under Employee Directory
                  → Departments &amp; Grades.
                </p>
              ) : null}
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Grade</Label>
              <Select
                value={form.gradeId}
                onValueChange={(v) => setForm({ ...form, gradeId: v })}
              >
                <SelectTrigger className="h-9">
                  <SelectValue placeholder="Select…" />
                </SelectTrigger>
                <SelectContent>
                  {(grades ?? []).map((g) => (
                    <SelectItem key={g.id} value={String(g.id)}>
                      {g.code}
                      {g.level ? ` — ${g.level}` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {editing?.gradeId == null && editing?.level && (
                <p className="text-[10px] text-muted-foreground">
                  Was raised as "{editing.level}" before grades were available
                  here — picking a grade replaces it.
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Employment Type</Label>
              <Select
                value={form.employmentType}
                onValueChange={(v) => setForm({ ...form, employmentType: v })}
              >
                <SelectTrigger className="h-9">
                  <SelectValue placeholder="Select…" />
                </SelectTrigger>
                <SelectContent>
                  {RECRUITMENT_EMPLOYMENT_TYPES.map((t) => (
                    <SelectItem key={t} value={t}>
                      {t}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Headcount</Label>
              <Input
                type="number"
                min="1"
                className="h-9"
                value={form.headcount}
                onChange={(e) =>
                  setForm({ ...form, headcount: e.target.value })
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Requested Date</Label>
              <Input
                type="date"
                className="h-9"
                value={form.requestedDate}
                onChange={(e) =>
                  setForm({ ...form, requestedDate: e.target.value })
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Deadline</Label>
              <Input
                type="date"
                className="h-9"
                value={form.deadline}
                onChange={(e) => setForm({ ...form, deadline: e.target.value })}
              />
              <p className="text-[10px] text-muted-foreground">
                The date this should be filled by. Past it and still open, the
                request stays Open with an Overdue indicator.
              </p>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Status</Label>
              <Select
                value={form.status}
                onValueChange={(v) =>
                  setForm({ ...form, status: v as RecruitmentStatus })
                }
              >
                <SelectTrigger className="h-9">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {STATUSES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {RECRUITMENT_STATUS_LABEL[s]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Closed Date</Label>
              <Input
                type="date"
                className="h-9"
                value={form.closedDate}
                onChange={(e) =>
                  setForm({ ...form, closedDate: e.target.value })
                }
              />
              <p className="text-[10px] text-muted-foreground">
                Fills in automatically when set to Completed
              </p>
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="rrf-filled-by" className="text-xs">
                Filled By
              </Label>
              <Input
                id="rrf-filled-by"
                className="h-9"
                placeholder="Name of the person hired"
                value={
                  editing?.filledByLinked
                    ? (editing.filledByName ?? "")
                    : form.filledName
                }
                readOnly={editing?.filledByLinked ?? false}
                aria-describedby="rrf-filled-by-help"
                onChange={(e) =>
                  setForm({ ...form, filledName: e.target.value })
                }
              />
              <p
                id="rrf-filled-by-help"
                className="text-[10px] text-muted-foreground"
              >
                {editing?.filledByLinked
                  ? "This request already uses an employee directory record. Update the employee's name in the directory."
                  : "Enter the name of the person hired, if applicable. An employee directory record is not required."}
              </p>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Requested By</Label>
              <Input
                className="h-9"
                value={form.requestedBy}
                onChange={(e) =>
                  setForm({ ...form, requestedBy: e.target.value })
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Remark</Label>
              <Input
                className="h-9"
                value={form.remark}
                onChange={(e) => setForm({ ...form, remark: e.target.value })}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={
                !canWrite ||
                !form.rrfNo ||
                !form.position ||
                saveMutation.isPending
              }
              onClick={() => saveMutation.mutate()}
            >
              {editing ? "Save Changes" : "Create"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {mayImport && (
        <SpreadsheetImportDialog
          title="Import Recruitment Requests"
          description="One row per RRF. Company and Department are matched by name. 'Filled By' records the hired person's name, even if they are not in the employee directory yet."
          fileName="HRMS_Recruitment_Request_Import_Template"
          columns={RECRUITMENT_IMPORT_COLUMNS}
          createRow={(v) => {
            const {
              department: _d,
              grade: _g,
              company: _c,
              filledName,
              ...rest
            } = v;
            const name = ((filledName as string) ?? "").trim();
            return createRequest({
              ...rest,
              companyId: companyLookup(v.company as string),
              departmentId: deptLookup(v.department as string),
              gradeId: gradeLookup(v.grade as string),
              filledName: name || null,
              // If the typed name happens to match an employee code or NRIC
              // exactly, link it straight away — but never on a name match,
              // which is a suggestion rather than an identification.
              filledEmployeeId: (() => {
                try {
                  return employeeLookup(name);
                } catch {
                  return null;
                }
              })(),
            } as never);
          }}
          open={importOpen}
          onOpenChange={setImportOpen}
          onImported={invalidate}
        />
      )}
    </div>
  );
}
