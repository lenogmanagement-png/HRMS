import { malaysiaToday } from "@workspace/db/calendar";
import { useState, useMemo } from "react";
import { Link } from "wouter";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Network,
  Plus,
  Pencil,
  UserMinus,
  Search,
  Users,
  Link2,
  Settings2,
  History,
  CalendarClock,
  Trash2,
  Upload,
  ShieldAlert,
  CalendarX2,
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
  DialogDescription,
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
import { OrgAssignmentManager } from "@/components/org-chart-assignment";
import { useCanWrite } from "@/components/module-scope";
import { SpreadsheetImportDialog } from "@/components/spreadsheet-import-dialog";
import { EdpDueCell, EdpReminder, EdpAssessmentDialog } from "@/components/employee-edp";
import { EmployeeWorkBased } from "@/components/employee-work-based";
import {
  canImportHrms,
  makeLookup,
  EMPLOYEE_IMPORT_COLUMNS,
  EMPLOYMENT_PERIOD_IMPORT_COLUMNS,
} from "@/lib/hrms-import-columns";
import {
  listEmployees,
  getDeleteImpact,
  deleteEmployeePermanently,
  updateEmploymentPeriod,
  listDepartments,
  listSubDepartments,
  listGrades,
  createEmployee,
  updateEmployee,
  exitEmployee,
  listMissingNric,
  listEmploymentHistory,
  createEmploymentPeriod,
  deleteEmploymentPeriod,
  canonicalState,
  EDUCATION_LEVELS,
  MALAYSIAN_STATES,
  FIXED_TERM_TYPES,
  EMPLOYMENT_CHANGE_REASONS,
  type ExitType,
  type Employee,
  type EmploymentType,
  type EmploymentPeriod,
  type DeleteImpact,
} from "@/lib/hrms-api";

const EMPLOYMENT_TYPES = ["FTE", "ICS", "Intern"] as const;
const GENDERS = ["Male", "Female"] as const;

/** A contract inside this window is close enough to need HR's attention. */
const CONTRACT_WARN_DAYS = 60;

const formSchema = z
  .object({
    empCode: z.string().min(1, "Required"),
    fullName: z.string().min(1, "Required"),
    nric: z.string().optional().nullable(),
    dateOfBirth: z.string().optional().nullable(),
    gender: z.enum(GENDERS).optional().nullable(),
    educationLevel: z.string().optional().nullable(),
    education: z.string().optional().nullable(),
    departmentId: z.string().optional().nullable(),
    subDepartmentId: z.string().optional().nullable(),
    gradeId: z.string().optional().nullable(),
    position: z.string().optional().nullable(),
    employmentType: z.enum(EMPLOYMENT_TYPES),
    location: z.string().optional().nullable(),
    workBased: z.string().optional().nullable(),
    joinDate: z.string().optional().nullable(),
    contractEndDate: z.string().optional().nullable(),
    email: z.string().optional().nullable(),
    phone: z.string().optional().nullable(),
  })
  // Mirrors the rule the server enforces, so the message lands on the field
  // instead of arriving as a toast after a failed save.
  .superRefine((v, ctx) => {
    const fixedTerm = FIXED_TERM_TYPES.includes(v.employmentType);
    if (fixedTerm && !v.joinDate)
      ctx.addIssue({
        code: "custom",
        path: ["joinDate"],
        message: `${v.employmentType} contracts must have a start date`,
      });
    if (fixedTerm && !v.contractEndDate)
      ctx.addIssue({
        code: "custom",
        path: ["contractEndDate"],
        message: `${v.employmentType} contracts must have an end date`,
      });
    if (v.joinDate && v.contractEndDate && v.contractEndDate < v.joinDate)
      ctx.addIssue({
        code: "custom",
        path: ["contractEndDate"],
        message: "End date is before the join date",
      });
  });
type FormValues = z.infer<typeof formSchema>;

const EMPTY: FormValues = {
  empCode: "",
  fullName: "",
  nric: "",
  dateOfBirth: "",
  gender: null,
  educationLevel: null,
  education: "",
  departmentId: null,
  subDepartmentId: null,
  gradeId: null,
  position: "",
  employmentType: "FTE",
  location: "",
  workBased: "",
  joinDate: "",
  contractEndDate: "",
  email: "",
  phone: "",
};

/** Blank strings must become null so unique constraints don't collide on "". */
function clean<T extends Record<string, unknown>>(v: T) {
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(v)) {
    out[k] = val === "" ? null : val;
  }
  return out;
}

const TODAY = () => malaysiaToday();

/** A blank employment period, for both the add and the edit-in-place forms. */
const EMPTY_PERIOD = {
  employmentType: "ICS" as EmploymentType,
  empCode: "",
  startDate: "",
  endDate: "",
  departmentId: "",
  subDepartmentId: "",
  gradeId: "",
  position: "",
  changeReason: "",
  remark: "",
};

function KpiTile({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="bg-card border rounded-lg p-3">
      <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">
        {label}
      </p>
      <p className="text-xl font-bold mt-0.5 tabular-nums">{value}</p>
    </div>
  );
}

/** Contract-end cell: the date, plus how close it is when that matters. */
function ContractCell({ e }: { e: Employee }) {
  if (!e.contractEndDate) {
    return (
      <span className="text-muted-foreground">
        {e.employmentType === "FTE" ? "Permanent" : "—"}
      </span>
    );
  }
  const d = e.contractDaysRemaining;
  const tone =
    d == null
      ? ""
      : d < 0
        ? "text-destructive font-medium"
        : d <= CONTRACT_WARN_DAYS
          ? "text-amber-600 dark:text-amber-400 font-medium"
          : "";
  return (
    <span className={tone}>
      {e.contractEndDate}
      {d != null && d < 0 && " · expired"}
      {d != null && d >= 0 && d <= CONTRACT_WARN_DAYS && ` · ${d}d left`}
    </span>
  );
}

export default function HrmsEmployeesPage() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Employee | null>(null);
  const [edpEmployeeId, setEdpEmployeeId] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [deptFilter, setDeptFilter] = useState("__all__");
  const [typeFilter, setTypeFilter] = useState("__all__");
  const [historyFor, setHistoryFor] = useState<Employee | null>(null);
  /**
   * The date an employment change takes effect. Only surfaced once the form
   * actually changes an employment field — asking for it on every edit would
   * make correcting a phone number look like a transition.
   */
  const [effectiveDate, setEffectiveDate] = useState("");
  const [importOpen, setImportOpen] = useState<null | "employees" | "periods">(
    null,
  );
  const { user } = useAuth();
  const canWrite = useCanWrite();
  const mayImport = canImportHrms(user?.role) && canWrite;
  /**
   * The same two roles that may import. Recording an exit stays available to
   * everyone who holds the module — this is the irreversible one.
   */
  const mayDelete =
    user?.role === "super_admin" || user?.role === "hr_super_admin";
  const [deleting, setDeleting] = useState<Employee | null>(null);

  const { data: employees, isLoading } = useQuery({
    queryKey: ["hrms-employees"],
    queryFn: () => listEmployees(),
    // Recompute date-based reminders while the directory stays open.
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
  // `error` is read, not discarded: a dropdown built from a failed request
  // renders exactly like one built from an empty table, and "no options" is a
  // very different problem from "the list would not load".
  const { data: departments, error: departmentsError } = useQuery({
    queryKey: ["hrms-departments"],
    queryFn: listDepartments,
  });
  const { data: subDepartments } = useQuery({
    queryKey: ["hrms-sub-departments"],
    queryFn: () => listSubDepartments(),
  });
  const { data: grades, error: gradesError } = useQuery({
    queryKey: ["hrms-grades"],
    queryFn: listGrades,
  });
  const { data: missingNric } = useQuery({
    queryKey: ["hrms-missing-nric"],
    queryFn: listMissingNric,
  });

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    watch,
    formState: { errors, isDirty },
  } = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: EMPTY,
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["hrms-employees"] });
    queryClient.invalidateQueries({ queryKey: ["hrms-missing-nric"] });
    queryClient.invalidateQueries({ queryKey: ["hrms-dashboard"] });
  };

  const createMutation = useMutation({
    mutationFn: createEmployee,
    onSuccess: () => {
      invalidate();
      setOpen(false);
      toast({ title: "Employee added" });
    },
    onError: (e: Error) =>
      toast({ title: "Could not save", description: e.message, variant: "destructive" }),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, input }: { id: number; input: Record<string, unknown> }) =>
      updateEmployee(id, clean(input) as never),
    onSuccess: (_res, vars) => {
      invalidate();
      queryClient.invalidateQueries({
        queryKey: ["hrms-employee-history", vars.id],
      });
      setOpen(false);
      toast({ title: "Employee updated" });
    },
    onError: (e: Error) =>
      toast({ title: "Could not save", description: e.message, variant: "destructive" }),
  });

  /**
   * Both ways out of the directory, which differ in one thing: whether the
   * departure counts against attrition.
   *
   * A resignation is somebody the company lost. A contract reaching its agreed
   * end date is not — nobody was trying to keep them past a term both sides
   * signed up to — so counting the two together makes the attrition rate jump
   * every time a batch of ICS contracts lapses on schedule, which is exactly
   * when the number gets read. Everything else about the two is identical: the
   * row survives, the exit date is today, and headcount history stays correct.
   */
  const exitMutation = useMutation({
    mutationFn: ({ id, exitType }: { id: number; exitType: ExitType }) =>
      exitEmployee(id, undefined, undefined, exitType),
    onSuccess: (_res, vars) => {
      invalidate();
      // Both exit registers: which of the two the person lands on depends on
      // the button that was pressed, and the other one must not keep a stale
      // count of the total.
      queryClient.invalidateQueries({ queryKey: ["hrms-exits"] });
      toast({
        title:
          vars.exitType === "end_of_tenure"
            ? "End of tenure recorded"
            : "Exit recorded",
        description:
          vars.exitType === "end_of_tenure"
            ? "They are out of headcount, and this does not count as attrition."
            : "The record is kept so headcount history stays correct.",
      });
    },
    onError: (e: Error) =>
      toast({ title: "Could not record exit", description: e.message, variant: "destructive" }),
  });

  function openNew() {
    setEditing(null);
    setEffectiveDate("");
    reset(EMPTY);
    setOpen(true);
  }

  function openEdit(e: Employee) {
    setEditing(e);
    setEffectiveDate(TODAY());
    reset({
      empCode: e.empCode,
      fullName: e.fullName,
      nric: e.nric ?? "",
      dateOfBirth: e.dateOfBirth ?? "",
      gender: e.gender,
      educationLevel: e.educationLevel,
      education: e.education ?? "",
      departmentId: e.departmentId ? String(e.departmentId) : null,
      subDepartmentId: e.subDepartmentId ? String(e.subDepartmentId) : null,
      gradeId: e.gradeId ? String(e.gradeId) : null,
      position: e.position ?? "",
      employmentType: e.employmentType,
      // Records written before the state list was completed carry the short
      // form; map them so the dropdown opens on the right option.
      location: canonicalState(e.location),
      workBased: e.workBased ?? "",
      joinDate: e.joinDate ?? "",
      contractEndDate: e.contractEndDate ?? "",
      email: e.email ?? "",
      phone: e.phone ?? "",
    });
    setOpen(true);
  }

  const employmentType = watch("employmentType");
  const fixedTerm = FIXED_TERM_TYPES.includes(employmentType);

  /**
   * Whether this edit changes the engagement itself. Drives the effective-date
   * prompt, and is the same set of fields the server diffs to decide whether
   * to close one employment period and open another.
   */
  const watchedCode = watch("empCode");
  const watchedDept = watch("departmentId");
  const watchedSubDept = watch("subDepartmentId");
  const watchedGrade = watch("gradeId");
  const watchedPosition = watch("position");
  const employmentChanged = useMemo(() => {
    if (!editing) return false;
    return (
      employmentType !== editing.employmentType ||
      (watchedCode || "") !== editing.empCode ||
      (watchedDept ? Number(watchedDept) : null) !== editing.departmentId ||
      (watchedSubDept ? Number(watchedSubDept) : null) !==
        editing.subDepartmentId ||
      (watchedGrade ? Number(watchedGrade) : null) !== editing.gradeId ||
      (watchedPosition || null) !== (editing.position || null)
    );
  }, [
    editing,
    employmentType,
    watchedCode,
    watchedDept,
    watchedSubDept,
    watchedGrade,
    watchedPosition,
  ]);

  /**
   * Only the chosen department's teams. A sub-department belongs to exactly
   * one department and the server rejects a mismatched pair, so offering the
   * whole list would be offering choices that cannot be saved.
   */
  const subDeptOptions = useMemo(
    () =>
      (subDepartments ?? []).filter(
        (sd) => sd.active && String(sd.departmentId) === watchedDept,
      ),
    [subDepartments, watchedDept],
  );

  function onSubmit(v: FormValues) {
    const payload: Record<string, unknown> = {
      ...clean(v),
      workBased: v.workBased?.trim() || null,
      departmentId: v.departmentId ? Number(v.departmentId) : null,
      subDepartmentId: v.subDepartmentId ? Number(v.subDepartmentId) : null,
      gradeId: v.gradeId ? Number(v.gradeId) : null,
    };
    if (editing) {
      if (employmentChanged) payload.effectiveDate = effectiveDate || TODAY();
      updateMutation.mutate({ id: editing.id, input: payload });
    } else {
      createMutation.mutate(payload as never);
    }
  }

  const filtered = useMemo(() => {
    let rows = employees ?? [];
    const q = search.trim().toLowerCase();
    if (q) {
      rows = rows.filter(
        (r) =>
          r.fullName.toLowerCase().includes(q) ||
          r.empCode.toLowerCase().includes(q) ||
          (r.position ?? "").toLowerCase().includes(q),
      );
    }
    if (deptFilter !== "__all__")
      rows = rows.filter((r) => r.departmentName === deptFilter);
    if (typeFilter !== "__all__")
      rows = rows.filter((r) => r.employmentType === typeFilter);
    return rows;
  }, [employees, search, deptFilter, typeFilter]);

  const kpis = useMemo(() => {
    const rows = employees ?? [];
    const byType = (t: string) => rows.filter((r) => r.employmentType === t).length;
    const fte = byType("FTE");
    const ics = byType("ICS");
    const ages = rows.map((r) => r.age).filter((a): a is number => a != null);
    return {
      // listEmployees returns active employees from the same employees table
      // as the dashboard: total headcount is FTE + ICS, excluding interns.
      total: fte + ics,
      fte,
      ics,
      intern: byType("Intern"),
      avgAge: ages.length
        ? (ages.reduce((s, a) => s + a, 0) / ages.length).toFixed(1)
        : "—",
    };
  }, [employees]);

  /** Fixed-term staff whose contract has lapsed or is about to. */
  const contractAlerts = useMemo(() => {
    const rows = employees ?? [];
    return {
      missing: rows.filter(
        (r) => FIXED_TERM_TYPES.includes(r.employmentType) && !r.contractEndDate,
      ),
      expiring: rows.filter(
        (r) =>
          r.contractDaysRemaining != null &&
          r.contractDaysRemaining <= CONTRACT_WARN_DAYS,
      ),
    };
  }, [employees]);

  const referenceError = departmentsError ?? gradesError;
  // Built from the lists the page has already loaded, so an import resolves
  // names without a round trip per row.
  const deptLookup = useMemo(
    () => makeLookup(departments, (d) => [d.name], "Department"),
    [departments],
  );
  const subDeptLookup = useMemo(
    () =>
      makeLookup(
        subDepartments,
        // Qualified alias first so "Operation / Warehouse" resolves even when
        // two departments both have a "Warehouse"; the bare name still works
        // wherever it happens to be unique.
        (sd) => [`${sd.departmentName} / ${sd.name}`, sd.name],
        "Sub-department",
      ),
    [subDepartments],
  );
  const gradeLookup = useMemo(
    () => makeLookup(grades, (g) => [g.code], "Grade"),
    [grades],
  );

  const noReferenceData =
    !referenceError &&
    departments != null &&
    grades != null &&
    departments.length === 0 &&
    grades.length === 0;

  return (
    <div className="p-6 space-y-5 max-w-[1600px] mx-auto">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          <Users className="w-5 h-5 text-primary" />
          <h1 className="text-lg font-semibold">Employee Directory</h1>
          <Badge variant="outline" className="text-[10px]">
            HRMS
          </Badge>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild size="sm" variant="outline" className="gap-1.5">
            <Link href="/hrms/organisation-chart">
              <Network className="w-4 h-4" /> Company Organisation Chart
            </Link>
          </Button>
          {mayImport && (
            <Button
              onClick={() => setImportOpen("employees")}
              size="sm"
              variant="outline"
              className="gap-1.5"
            >
              <Upload className="w-4 h-4" /> Import
            </Button>
          )}
          <Button asChild size="sm" variant="outline" className="gap-1.5">
            <Link href="/hrms/reference">
              <Settings2 className="w-4 h-4" /> Departments &amp; Grades
            </Link>
          </Button>
          <Button
            onClick={openNew}
            size="sm"
            className="gap-1.5"
            disabled={!canWrite}
          >
            <Plus className="w-4 h-4" /> Add Employee
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <KpiTile label="Total Headcount" value={kpis.total} />
        <KpiTile label="FTE" value={kpis.fte} />
        <KpiTile label="ICS" value={kpis.ics} />
        <KpiTile label="Intern" value={kpis.intern} />
        <KpiTile label="Average Age" value={kpis.avgAge} />
      </div>

      {/* An empty dropdown has two causes that look identical on screen: the
          list is genuinely empty, or fetching it failed. Name which one. */}
      {referenceError && (
        <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs">
          <Settings2 className="w-4 h-4 text-destructive shrink-0 mt-0.5" />
          <div>
            <p className="font-medium text-destructive">
              The department and grade lists could not be loaded
            </p>
            <p className="text-destructive/80 mt-0.5">
              {referenceError.message} — until this succeeds the Department and
              Grade dropdowns will have nothing in them, even though the lists
              exist. If this says you lack access, ask a super admin to grant
              your account the HRMS module.
            </p>
          </div>
        </div>
      )}

      {noReferenceData && (
        <div className="flex items-start gap-2 rounded-lg border border-blue-300 bg-blue-50 dark:bg-blue-950/30 p-3 text-xs">
          <Settings2 className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-medium text-blue-900 dark:text-blue-200">
              No departments or grades have been set up yet
            </p>
            <p className="text-blue-800/80 dark:text-blue-300/80 mt-0.5">
              The Department and Grade dropdowns stay empty until these lists
              exist. Open{" "}
              <Link href="/hrms/reference" className="underline font-medium">
                Departments &amp; Grades
              </Link>{" "}
              to add them — they are shared by the recruitment, training and
              dashboard modules.
            </p>
          </div>
        </div>
      )}

      {(contractAlerts.missing.length > 0 ||
        contractAlerts.expiring.length > 0) && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/30 p-3 text-xs">
          <CalendarClock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            {contractAlerts.expiring.length > 0 && (
              <p className="font-medium text-amber-900 dark:text-amber-200">
                {contractAlerts.expiring.length} contract
                {contractAlerts.expiring.length === 1 ? " has" : "s have"} ended
                or end within {CONTRACT_WARN_DAYS} days:{" "}
                {contractAlerts.expiring
                  .slice(0, 4)
                  .map((r) => r.fullName)
                  .join(", ")}
                {contractAlerts.expiring.length > 4 && " …"}
              </p>
            )}
            {contractAlerts.missing.length > 0 && (
              <p className="text-amber-800/80 dark:text-amber-300/80">
                {contractAlerts.missing.length} ICS/Intern record
                {contractAlerts.missing.length === 1 ? " has" : "s have"} no
                contract end date. Editing the record now requires one — the
                engagement has a fixed term, so its end has to be on file.
              </p>
            )}
          </div>
        </div>
      )}

      <EdpReminder employees={employees ?? []} onSelect={setEdpEmployeeId} />

      {/* Cross-module linking depends on NRIC — surface the gap rather than
          letting it silently block the backfill later. */}
      {missingNric && missingNric.length > 0 && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/30 p-3 text-xs">
          <Link2 className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-medium text-amber-900 dark:text-amber-200">
              {missingNric.length} employee
              {missingNric.length === 1 ? "" : "s"} have no NRIC recorded
            </p>
            <p className="text-amber-800/80 dark:text-amber-300/80 mt-0.5">
              NRIC is what links an employee to their HSE certificate record and
              worker-portal login. Until it's filled in, those records stay
              separate and the same person has to be maintained twice.
            </p>
          </div>
        </div>
      )}

      <div className="flex gap-2 flex-wrap items-center">
        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input
            data-tour="employee-search"
            placeholder="Search name, code, position…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-8 h-9 w-64"
          />
        </div>
        <Select value={deptFilter} onValueChange={setDeptFilter}>
          <SelectTrigger className="h-9 w-52" data-tour="employee-department-filter">
            <SelectValue placeholder="All departments" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">All departments</SelectItem>
            {(departments ?? []).map((d) => (
              <SelectItem key={d.id} value={d.name}>
                {d.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={typeFilter} onValueChange={setTypeFilter}>
          <SelectTrigger className="h-9 w-40">
            <SelectValue placeholder="All types" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">All types</SelectItem>
            {EMPLOYMENT_TYPES.map((t) => (
              <SelectItem key={t} value={t}>
                {t}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="text-xs text-muted-foreground ml-auto" data-tour="employee-count">
          {filtered.length} of {employees?.length ?? 0}
        </span>
      </div>

      <div className="border rounded-lg overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="text-xs">Code</TableHead>
              <TableHead className="text-xs">Name</TableHead>
              <TableHead className="text-xs">Department</TableHead>
              <TableHead className="text-xs">Sub-Department</TableHead>
              <TableHead className="text-xs">Position</TableHead>
              <TableHead className="text-xs">Grade</TableHead>
              <TableHead className="text-xs">Type</TableHead>
              <TableHead className="text-xs">Education</TableHead>
              <TableHead className="text-xs">State</TableHead>
              <TableHead className="text-xs">Work Location</TableHead>
              <TableHead className="text-xs text-right">Age</TableHead>
              <TableHead className="text-xs">Joined</TableHead>
              <TableHead className="text-xs">Contract End</TableHead>
              <TableHead className="text-xs">EDP Due Date</TableHead>
              <TableHead className="text-xs w-24"></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading && (
              <TableRow>
                <TableCell colSpan={15} className="text-center text-xs py-8 text-muted-foreground">
                  Loading…
                </TableCell>
              </TableRow>
            )}
            {!isLoading && filtered.length === 0 && (
              <TableRow>
                <TableCell colSpan={15} className="text-center text-xs py-8 text-muted-foreground">
                  No employees match these filters.
                </TableCell>
              </TableRow>
            )}
            {filtered.map((e) => (
              <TableRow key={e.id}>
                <TableCell className="text-xs font-mono">{e.empCode}</TableCell>
                <TableCell className="text-xs font-medium">{e.fullName}</TableCell>
                <TableCell className="text-xs">{e.departmentName ?? "—"}</TableCell>
                <TableCell className="text-xs">{e.subDepartmentName ?? "—"}</TableCell>
                <TableCell className="text-xs">{e.position ?? "—"}</TableCell>
                <TableCell className="text-xs">{e.gradeCode ?? "—"}</TableCell>
                <TableCell className="text-xs">
                  <Badge variant="outline" className="text-[10px]">
                    {e.employmentType}
                  </Badge>
                </TableCell>
                <TableCell className="text-xs">
                  {e.educationLevel ?? "—"}
                </TableCell>
                <TableCell className="text-xs">
                  {canonicalState(e.location) || "—"}
                </TableCell>
                <TableCell className="text-xs">
                  <EmployeeWorkBased employee={e} canWrite={canWrite} />
                </TableCell>
                <TableCell className="text-xs text-right tabular-nums">
                  {e.age ?? "—"}
                </TableCell>
                <TableCell className="text-xs">{e.joinDate ?? "—"}</TableCell>
                <TableCell className="text-xs whitespace-nowrap">
                  <ContractCell e={e} />
                </TableCell>
                <TableCell className="text-xs">
                  <EdpDueCell employee={e} onClick={() => setEdpEmployeeId(e.id)} />
                </TableCell>
                <TableCell>
                  <div className="flex gap-1 justify-end">
                    <button
                      onClick={() => setHistoryFor(e)}
                      className="text-muted-foreground hover:text-primary transition-colors"
                      title="Employment history"
                    >
                      <History className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => openEdit(e)}
                      className="text-muted-foreground hover:text-primary transition-colors"
                      title="Edit"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => {
                        if (
                          confirm(
                            `Record an exit for ${e.fullName}? The record is kept, not deleted, so headcount history stays correct. This counts as attrition — use End of Tenure if their contract simply ran out.`,
                          )
                        )
                          exitMutation.mutate({
                            id: e.id,
                            exitType: "resignation",
                          });
                      }}
                      className="text-muted-foreground hover:text-destructive transition-colors"
                      title="Record exit (resignation — counts as attrition)"
                    >
                      <UserMinus className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => {
                        if (
                          confirm(
                            `Record end of tenure for ${e.fullName}? Their contract ran its course — they leave the active directory, but this is NOT counted as attrition.`,
                          )
                        )
                          exitMutation.mutate({
                            id: e.id,
                            exitType: "end_of_tenure",
                          });
                      }}
                      className="text-muted-foreground hover:text-amber-600 transition-colors"
                      title="End of tenure (contract ended — not attrition)"
                    >
                      <CalendarX2 className="w-3.5 h-3.5" />
                    </button>
                    {mayDelete && (
                      <button
                        onClick={() => setDeleting(e)}
                        className="text-muted-foreground hover:text-destructive transition-colors"
                        title="Delete permanently"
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

      {edpEmployeeId != null && employees?.find((e) => e.id === edpEmployeeId) && (
        <EdpAssessmentDialog key={edpEmployeeId}
          employee={employees.find((e) => e.id === edpEmployeeId)!}
          canManage={canWrite && mayDelete} onClose={() => setEdpEmployeeId(null)} />
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editing ? `Edit ${editing.fullName}` : "Add Employee"}
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* While editing, the staff number and employment type are set
                  in the Employment Change panel below instead of here. Both
                  are reissued on a conversion, and both need a date attached
                  so the history records what the person was before. */}
              <Field
                label="Employee Code"
                error={errors.empCode?.message}
                hint={editing ? "Change it under Employment Change below" : undefined}
              >
                <Input
                  {...register("empCode")}
                  placeholder="LENOG-001"
                  className="h-9"
                  readOnly={!!editing}
                  disabled={!!editing}
                />
              </Field>
              <Field label="Full Name" error={errors.fullName?.message}>
                <Input {...register("fullName")} className="h-9" />
              </Field>
              <Field
                label="NRIC"
                hint="Links this person to HSE and the worker portal"
              >
                <Input {...register("nric")} className="h-9" />
              </Field>
              <Field label="Date of Birth" hint="Age is calculated from this">
                <Input type="date" {...register("dateOfBirth")} className="h-9" />
              </Field>
              <Field label="Gender">
                <Select
                  value={watch("gender") ?? ""}
                  onValueChange={(v) => setValue("gender", v as never, { shouldDirty: true })}
                >
                  <SelectTrigger className="h-9">
                    <SelectValue placeholder="Select…" />
                  </SelectTrigger>
                  <SelectContent>
                    {GENDERS.map((g) => (
                      <SelectItem key={g} value={g}>
                        {g}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field
                label="Education Level"
                hint="Highest qualification — this is what the dashboard charts"
              >
                <Select
                  value={watch("educationLevel") ?? ""}
                  onValueChange={(v) =>
                    setValue("educationLevel", v, { shouldDirty: true })
                  }
                >
                  <SelectTrigger className="h-9">
                    <SelectValue placeholder="Select…" />
                  </SelectTrigger>
                  <SelectContent>
                    {EDUCATION_LEVELS.map((l) => (
                      <SelectItem key={l} value={l}>
                        {l}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field
                label="Field of Study"
                hint="The discipline, e.g. Mechanical Engineering"
              >
                <Input
                  {...register("education")}
                  placeholder="Mechanical Engineering"
                  className="h-9"
                />
              </Field>
              <Field
                label="Department"
                hint={
                  departmentsError
                    ? "Could not load the department list — see the message above"
                    : (departments ?? []).length === 0
                      ? "No departments set up yet — add them under Reference Lists"
                      : undefined
                }
              >
                <Select
                  value={watch("departmentId") ?? ""}
                  onValueChange={(v) => {
                    setValue("departmentId", v, { shouldDirty: true });
                    // The team belongs to the old department and would be
                    // rejected on save; clearing it beats leaving an
                    // invalid pair on screen.
                    setValue("subDepartmentId", null, { shouldDirty: true });
                  }}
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
              </Field>
              <Field
                label="Sub-Department"
                hint={
                  !watchedDept
                    ? "Pick a department first — teams belong to one"
                    : subDeptOptions.length === 0
                      ? "This department has no sub-departments; add them under Reference Lists"
                      : "Optional — leave blank for departments that aren't divided"
                }
              >
                <Select
                  value={watch("subDepartmentId") ?? ""}
                  onValueChange={(v) =>
                    setValue("subDepartmentId", v, { shouldDirty: true })
                  }
                  disabled={!watchedDept || subDeptOptions.length === 0}
                >
                  <SelectTrigger className="h-9">
                    <SelectValue placeholder="Select…" />
                  </SelectTrigger>
                  <SelectContent>
                    {subDeptOptions.map((sd) => (
                      <SelectItem key={sd.id} value={String(sd.id)}>
                        {sd.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field
                label="Grade"
                hint={
                  gradesError
                    ? "Could not load the grade list — see the message above"
                    : (grades ?? []).length === 0
                      ? "No grades set up yet — add them under Reference Lists"
                      : "Drives the payroll band"
                }
              >
                <Select
                  value={watch("gradeId") ?? ""}
                  onValueChange={(v) => setValue("gradeId", v, { shouldDirty: true })}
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
              </Field>
              <Field label="Position">
                <Input {...register("position")} className="h-9" />
              </Field>
              <Field
                label="Employment Type"
                error={errors.employmentType?.message}
                hint={editing ? "Change it under Employment Change below" : undefined}
              >
                {editing ? (
                  <Input value={employmentType} readOnly disabled className="h-9" />
                ) : (
                  <Select
                    value={employmentType}
                    onValueChange={(v) => {
                      setValue("employmentType", v as never, { shouldDirty: true });
                      if (v === "FTE")
                        setValue("contractEndDate", "", { shouldDirty: true });
                    }}
                  >
                    <SelectTrigger className="h-9">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {EMPLOYMENT_TYPES.map((t) => (
                        <SelectItem key={t} value={t}>
                          {t}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </Field>
              <Field label="State">
                <Select
                  value={watch("location") ?? ""}
                  onValueChange={(v) => setValue("location", v, { shouldDirty: true })}
                >
                  <SelectTrigger className="h-9">
                    <SelectValue placeholder="Select…" />
                  </SelectTrigger>
                  <SelectContent>
                    {MALAYSIAN_STATES.map((l) => (
                      <SelectItem key={l} value={l}>
                        {l}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field label="Work Location" hint="Current work location, separate from the registered state">
                <Input aria-label="Work Location" {...register("workBased")} disabled={!canWrite} className="h-9" placeholder="Enter any work location" />
              </Field>
              <Field
                label={fixedTerm ? "Join Date / Contract Start" : "Join Date"}
                error={errors.joinDate?.message}
                required={fixedTerm}
              >
                <Input type="date" {...register("joinDate")} className="h-9" />
              </Field>
              {/* Not shown at all for FTE. Permanent employment has no
                  contracted end, so an empty box there is a question with no
                  answer — and the server clears the column for FTE anyway. */}
              {fixedTerm && (
                <Field
                  label="Contract End Date"
                  error={errors.contractEndDate?.message}
                  required
                  hint={`${employmentType} engagements run for a fixed term, so the end of that term is required`}
                >
                  <Input type="date" {...register("contractEndDate")} className="h-9" />
                </Field>
              )}
              <Field label="Email">
                <Input type="email" {...register("email")} className="h-9" />
              </Field>
              <Field label="Phone">
                <Input {...register("phone")} className="h-9" />
              </Field>
            </div>

            {/* Always present while editing, because this is where the two
                fields a conversion changes now live. Changing either — or a
                department, team, grade or position above — closes the period
                in force and opens a new one from the effective date. The
                reason is no longer asked for: the server names the transition
                from what actually changed ("Converted from ICS"), which is
                one fewer thing to fill in and one fewer thing to get wrong. */}
            {editing && (
              <div className="rounded-lg border border-blue-300 bg-blue-50 dark:bg-blue-950/30 p-3 space-y-2.5">
                <p className="text-xs font-medium text-blue-900 dark:text-blue-200">
                  Employment Change
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="space-y-1.5">
                    <Label className="text-xs">New Employment Type</Label>
                    <Select
                      value={employmentType}
                      onValueChange={(v) => {
                        setValue("employmentType", v as never, {
                          shouldDirty: true,
                        });
                        // Converting to FTE makes the contract end date
                        // meaningless; leaving it in the form would submit a
                        // value the server then discards.
                        if (v === "FTE")
                          setValue("contractEndDate", "", { shouldDirty: true });
                      }}
                    >
                      <SelectTrigger className="h-9">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {EMPLOYMENT_TYPES.map((t) => (
                          <SelectItem key={t} value={t}>
                            {t}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="text-[10px] text-blue-800/80 dark:text-blue-300/80">
                      Currently {editing.employmentType}
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs">New Employee Code</Label>
                    <Input
                      className="h-9"
                      {...register("empCode")}
                      placeholder={editing.empCode}
                    />
                    <p className="text-[10px] text-blue-800/80 dark:text-blue-300/80">
                      Currently {editing.empCode}
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs">Effective From</Label>
                    <Input
                      type="date"
                      className="h-9"
                      value={effectiveDate}
                      onChange={(ev) => setEffectiveDate(ev.target.value)}
                    />
                    <p className="text-[10px] text-blue-800/80 dark:text-blue-300/80">
                      The previous period closes the day before.
                    </p>
                  </div>
                </div>
                {employmentChanged ? (
                  <p className="text-[11px] text-blue-900 dark:text-blue-200">
                    This will be saved as a new period in their employment
                    history, with everything they were before kept on the
                    closed one.
                  </p>
                ) : (
                  <p className="text-[11px] text-blue-800/70 dark:text-blue-300/70">
                    Nothing here has changed yet, so no history period will be
                    written.
                  </p>
                )}
              </div>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" size="sm" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={createMutation.isPending || updateMutation.isPending}
              >
                {editing ? "Save Changes" : "Add Employee"}
              </Button>
            </DialogFooter>
          </form>
          {editing && mayDelete && user && user.id > 0 && canWrite && <OrgAssignmentManager key={editing.id} employeeId={editing.id} hasUnsavedChanges={isDirty} />}
          {!editing && mayDelete && <p className="text-xs text-muted-foreground">Save the employee first. The saved Directory record will then be available for reviewed Organisation Chart placement.</p>}
        </DialogContent>
      </Dialog>

      <EmploymentHistoryDialog
        employee={historyFor}
        onOpenChange={(v) => !v && setHistoryFor(null)}
      />
      <DeleteEmployeeDialog
        employee={deleting}
        onOpenChange={(v) => !v && setDeleting(null)}
        onDeleted={() => {
          setDeleting(null);
          invalidate();
        }}
      />

      {mayImport && (
        <SpreadsheetImportDialog
          title="Import Employees"
          description="Download the template, fill in one row per person, then upload it. Department, Sub-Department and Grade are matched by name — a name that doesn't match an existing one is reported rather than created, so the reference lists stay under control. ICS and Intern rows need both a join date and a contract end date, the same rule the form enforces."
          fileName="HRMS_Employee_Import_Template"
          columns={EMPLOYEE_IMPORT_COLUMNS}
          createRow={(v) => {
            const deptId = deptLookup(v.department as string);
            const subId = subDeptLookup(v.subDepartment as string);
            // Caught here rather than left to the server so the message names
            // both teams by name — the server only sees ids.
            if (subId != null) {
              const sub = (subDepartments ?? []).find((sd) => sd.id === subId);
              if (sub && sub.departmentId !== deptId) {
                throw new Error(
                  `Sub-department "${sub.name}" belongs to ${sub.departmentName}, not "${v.department}"`,
                );
              }
            }
            const {
              department: _d,
              subDepartment: _s,
              grade: _g,
              ...rest
            } = v;
            return createEmployee({
              ...rest,
              departmentId: deptId,
              subDepartmentId: subId,
              gradeId: gradeLookup(v.grade as string),
            } as never);
          }}
          open={importOpen === "employees"}
          onOpenChange={(v) => setImportOpen(v ? "employees" : null)}
          onImported={invalidate}
        />
      )}
    </div>
  );
}

function Field({
  label,
  hint,
  error,
  required,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs">
        {label}
        {required && <span className="text-destructive ml-0.5">*</span>}
      </Label>
      {children}
      {hint && !error && (
        <p className="text-[10px] text-muted-foreground">{hint}</p>
      )}
      {error && <p className="text-[10px] text-destructive">{error}</p>}
    </div>
  );
}

/**
 * One person's employment periods, and the place to backfill the ones that
 * predate the system.
 */
function EmploymentHistoryDialog({
  employee,
  onOpenChange,
}: {
  employee: Employee | null;
  onOpenChange: (v: boolean) => void;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { user } = useAuth();
  const mayImport = canImportHrms(user?.role);
  const [importOpen, setImportOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  /** The period being rewritten in place, or null. HR super admins only. */
  const [editingId, setEditingId] = useState<number | null>(null);
  const [draft, setDraft] = useState({ ...EMPTY_PERIOD });

  const { data: periods, isLoading } = useQuery({
    queryKey: ["hrms-employee-history", employee?.id],
    queryFn: () => listEmploymentHistory(employee!.id),
    enabled: employee != null,
  });
  const { data: departments } = useQuery({
    queryKey: ["hrms-departments"],
    queryFn: listDepartments,
    enabled: employee != null,
  });
  const { data: subDepartments } = useQuery({
    queryKey: ["hrms-sub-departments"],
    queryFn: () => listSubDepartments(),
    enabled: employee != null,
  });
  const { data: grades } = useQuery({
    queryKey: ["hrms-grades"],
    queryFn: listGrades,
    enabled: employee != null,
  });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["hrms-employee-history", employee?.id] });
    qc.invalidateQueries({ queryKey: ["hrms-employees"] });
  };

  /** Whether this reader may rewrite history — answered by the server. */
  const mayEdit = periods?.[0]?.editable ?? false;

  const draftPayload = () => ({
    employmentType: draft.employmentType,
    empCode: draft.empCode || null,
    startDate: draft.startDate,
    endDate: draft.endDate || null,
    departmentId: draft.departmentId ? Number(draft.departmentId) : null,
    subDepartmentId: draft.subDepartmentId ? Number(draft.subDepartmentId) : null,
    gradeId: draft.gradeId ? Number(draft.gradeId) : null,
    position: draft.position || null,
    changeReason: draft.changeReason || null,
    remark: draft.remark || null,
  });

  const closeDraft = () => {
    setAdding(false);
    setEditingId(null);
    setDraft({ ...EMPTY_PERIOD });
    refresh();
  };

  const savePeriod = useMutation({
    mutationFn: () =>
      editingId != null
        ? updateEmploymentPeriod(editingId, draftPayload())
        : createEmploymentPeriod(employee!.id, draftPayload()),
    onSuccess: closeDraft,
    onError: (e: Error) =>
      toast({ title: "Could not save period", description: e.message, variant: "destructive" }),
  });

  /** Only the teams belonging to the department chosen in the draft. */
  const draftSubDepts = (subDepartments ?? []).filter(
    (sd) => String(sd.departmentId) === draft.departmentId,
  );

  function editPeriod(p: EmploymentPeriod) {
    setAdding(false);
    setEditingId(p.id);
    setDraft({
      employmentType: p.employmentType,
      empCode: p.empCode ?? "",
      startDate: p.startDate ?? "",
      endDate: p.endDate ?? "",
      departmentId: p.departmentId ? String(p.departmentId) : "",
      subDepartmentId: p.subDepartmentId ? String(p.subDepartmentId) : "",
      gradeId: p.gradeId ? String(p.gradeId) : "",
      position: p.position ?? "",
      changeReason: p.changeReason ?? "",
      remark: p.remark ?? "",
    });
  }

  const removePeriod = useMutation({
    mutationFn: (id: number) => deleteEmploymentPeriod(id),
    onSuccess: refresh,
    onError: (e: Error) =>
      toast({ title: "Could not delete", description: e.message, variant: "destructive" }),
  });

  const synthetic = periods?.some((p) => p.synthetic) ?? false;

  return (
    <Dialog open={employee != null} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            Employment History — {employee?.fullName}
          </DialogTitle>
          <DialogDescription className="text-xs">
            One record per person for their whole time here. A move from ICS or
            Intern to FTE is a new period below, not a second employee — that is
            what keeps their service length, training record and HSE
            certificates attached to one person. HR super admins can edit any
            period directly and add earlier ones, which is how service that
            predates this system gets recorded.
          </DialogDescription>
        </DialogHeader>

        {synthetic && (
          <p className="text-[11px] rounded-md border border-amber-300 bg-amber-50 dark:bg-amber-950/30 p-2 text-amber-900 dark:text-amber-200">
            No periods were recorded for this employee, so the one below is
            inferred from their current record. Any change you make from now on
            is recorded properly; use <strong>Add earlier period</strong> to
            enter the ones that came before.
          </p>
        )}

        <div className="border rounded-lg overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="text-xs">Type</TableHead>
                <TableHead className="text-xs">Staff No</TableHead>
                <TableHead className="text-xs">Department</TableHead>
                <TableHead className="text-xs">Sub-Dept</TableHead>
                <TableHead className="text-xs">Position</TableHead>
                <TableHead className="text-xs">Grade</TableHead>
                <TableHead className="text-xs">From</TableHead>
                <TableHead className="text-xs">To</TableHead>
                <TableHead className="text-xs">Reason</TableHead>
                <TableHead className="text-xs w-10"></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading && (
                <TableRow>
                  <TableCell colSpan={10} className="text-center text-xs py-6 text-muted-foreground">
                    Loading…
                  </TableCell>
                </TableRow>
              )}
              {(periods ?? []).map((p, i) => (
                <TableRow key={p.id ?? `synthetic-${i}`}>
                  <TableCell className="text-xs">
                    <Badge variant="outline" className="text-[10px]">
                      {p.employmentType}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-xs font-mono">
                    {p.empCode ?? "—"}
                  </TableCell>
                  <TableCell className="text-xs">{p.departmentName ?? "—"}</TableCell>
                  <TableCell className="text-xs">{p.subDepartmentName ?? "—"}</TableCell>
                  <TableCell className="text-xs">{p.position ?? "—"}</TableCell>
                  <TableCell className="text-xs">{p.gradeCode ?? "—"}</TableCell>
                  <TableCell className="text-xs">{p.startDate ?? "—"}</TableCell>
                  <TableCell className="text-xs">
                    {p.endDate ?? (
                      <span className="text-emerald-600 font-medium">Current</span>
                    )}
                  </TableCell>
                  <TableCell className="text-xs">{p.changeReason ?? "—"}</TableCell>
                  <TableCell>
                    {p.id != null && mayEdit && (
                      <div className="flex gap-1 justify-end">
                        <button
                          onClick={() => editPeriod(p)}
                          className="text-muted-foreground hover:text-primary transition-colors"
                          title="Edit this period"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => {
                            if (confirm("Delete this employment period?"))
                              removePeriod.mutate(p.id!);
                          }}
                          className="text-muted-foreground hover:text-destructive transition-colors"
                          title="Delete period"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>

        {adding || editingId != null ? (
          <div className="border rounded-lg p-3 space-y-3">
            <p className="text-xs font-medium">
              {editingId != null
                ? "Edit employment period"
                : "Add an earlier period"}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Type</Label>
                <Select
                  value={draft.employmentType}
                  onValueChange={(v) =>
                    setDraft({ ...draft, employmentType: v as EmploymentType })
                  }
                >
                  <SelectTrigger className="h-9">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {EMPLOYMENT_TYPES.map((t) => (
                      <SelectItem key={t} value={t}>
                        {t}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Staff Number</Label>
                <Input
                  className="h-9"
                  placeholder={employee?.empCode}
                  value={draft.empCode}
                  onChange={(e) => setDraft({ ...draft, empCode: e.target.value })}
                />
                <p className="text-[10px] text-muted-foreground">
                  The number they carried then, if it differed.
                </p>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Position</Label>
                <Input
                  className="h-9"
                  value={draft.position}
                  onChange={(e) => setDraft({ ...draft, position: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">From</Label>
                <Input
                  type="date"
                  className="h-9"
                  value={draft.startDate}
                  onChange={(e) => setDraft({ ...draft, startDate: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">To</Label>
                <Input
                  type="date"
                  className="h-9"
                  value={draft.endDate}
                  onChange={(e) => setDraft({ ...draft, endDate: e.target.value })}
                />
                <p className="text-[10px] text-muted-foreground">
                  {editingId != null
                    ? "Blank means this is the period in force."
                    : "Required — the current period is the one on their record."}
                </p>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Grade</Label>
                <Select
                  value={draft.gradeId}
                  onValueChange={(v) => setDraft({ ...draft, gradeId: v })}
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
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Department</Label>
                <Select
                  value={draft.departmentId}
                  onValueChange={(v) =>
                    // The team belongs to the old department; clear it rather
                    // than leave a pair the server will reject.
                    setDraft({ ...draft, departmentId: v, subDepartmentId: "" })
                  }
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
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Sub-Department</Label>
                <Select
                  value={draft.subDepartmentId}
                  onValueChange={(v) => setDraft({ ...draft, subDepartmentId: v })}
                  disabled={!draft.departmentId || draftSubDepts.length === 0}
                >
                  <SelectTrigger className="h-9">
                    <SelectValue placeholder="Select…" />
                  </SelectTrigger>
                  <SelectContent>
                    {draftSubDepts.map((sd) => (
                      <SelectItem key={sd.id} value={String(sd.id)}>
                        {sd.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Reason</Label>
                <Select
                  value={draft.changeReason}
                  onValueChange={(v) => setDraft({ ...draft, changeReason: v })}
                >
                  <SelectTrigger className="h-9">
                    <SelectValue placeholder="Select…" />
                  </SelectTrigger>
                  <SelectContent>
                    {EMPLOYMENT_CHANGE_REASONS.map((r) => (
                      <SelectItem key={r} value={r}>
                        {r}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5 sm:col-span-3">
                <Label className="text-xs">Remark</Label>
                <Input
                  className="h-9"
                  value={draft.remark}
                  onChange={(e) => setDraft({ ...draft, remark: e.target.value })}
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setAdding(false);
                  setEditingId(null);
                  setDraft({ ...EMPTY_PERIOD });
                }}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                disabled={
                  !draft.startDate ||
                  // A new period must be closed; an existing one may be the
                  // open one, so only the add form insists on an end date.
                  (editingId == null && !draft.endDate) ||
                  savePeriod.isPending
                }
                onClick={() => savePeriod.mutate()}
              >
                {editingId != null ? "Save Period" : "Add Period"}
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex justify-end gap-2">
            {mayImport && (
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                onClick={() => setImportOpen(true)}
              >
                <Upload className="w-4 h-4" /> Import periods
              </Button>
            )}
            {mayEdit && (
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                onClick={() => {
                  setDraft({ ...EMPTY_PERIOD });
                  setAdding(true);
                }}
              >
                <Plus className="w-4 h-4" /> Add earlier period
              </Button>
            )}
          </div>
        )}

        {mayImport && (
          <EmploymentPeriodImportDialog
            open={importOpen}
            onOpenChange={setImportOpen}
            onImported={() => {
              refresh();
              qc.invalidateQueries({ queryKey: ["hrms-employees"] });
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * Bulk backfill of historical employment periods, for every employee at once
 * rather than the one whose history is open.
 *
 * A conversion history is usually reconstructed from an HR spreadsheet
 * covering the whole workforce, so scoping the import to one person would mean
 * opening it forty times. Each row names its own employee.
 */
function EmploymentPeriodImportDialog({
  open,
  onOpenChange,
  onImported,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onImported: () => void;
}) {
  const { data: employees } = useQuery({
    queryKey: ["hrms-employees-all"],
    // Exited staff included: their past periods are exactly what needs
    // backfilling, and the default list hides them.
    queryFn: () => listEmployees(true),
    enabled: open,
  });
  const { data: departments } = useQuery({
    queryKey: ["hrms-departments"],
    queryFn: listDepartments,
    enabled: open,
  });
  const { data: subDepartments } = useQuery({
    queryKey: ["hrms-sub-departments"],
    queryFn: () => listSubDepartments(),
    enabled: open,
  });
  const { data: grades } = useQuery({
    queryKey: ["hrms-grades"],
    queryFn: listGrades,
    enabled: open,
  });

  // Full name is offered as a last resort and refuses to resolve when two
  // people share one, which is the whole reason the code column comes first.
  const employeeLookup = useMemo(
    () =>
      makeLookup(
        employees,
        (e) => [e.empCode, e.nric, e.fullName],
        "Employee",
      ),
    [employees],
  );
  const deptLookup = useMemo(
    () => makeLookup(departments, (d) => [d.name], "Department"),
    [departments],
  );
  const subDeptLookup = useMemo(
    () =>
      makeLookup(
        subDepartments,
        (sd) => [`${sd.departmentName} / ${sd.name}`, sd.name],
        "Sub-department",
      ),
    [subDepartments],
  );
  const gradeLookup = useMemo(
    () => makeLookup(grades, (g) => [g.code], "Grade"),
    [grades],
  );

  return (
    <SpreadsheetImportDialog
      title="Import Employment Periods"
      description="One row per closed period — the ICS or Intern term someone served before converting. The period they are in now lives on their employee record and is not imported; a row with no end date is rejected, because an employee can only have one open period."
      fileName="HRMS_Employment_Period_Import_Template"
      columns={EMPLOYMENT_PERIOD_IMPORT_COLUMNS}
      createRow={(v) =>
        createEmploymentPeriod(
          employeeLookup(v.employee as string, { required: true })!,
          {
            employmentType: v.employmentType as EmploymentType,
            startDate: v.startDate as string,
            endDate: v.endDate as string,
            departmentId: deptLookup(v.department as string),
            subDepartmentId: subDeptLookup(v.subDepartment as string),
            gradeId: gradeLookup(v.grade as string),
            position: (v.position as string) ?? null,
            changeReason: (v.changeReason as string) ?? null,
            remark: (v.remark as string) ?? null,
          },
        )
      }
      open={open}
      onOpenChange={onOpenChange}
      onImported={onImported}
    />
  );
}

/**
 * Permanent deletion, for HR super admins.
 *
 * Kept firmly apart from "record an exit", which is the ordinary way to remove
 * someone and keeps every linked record intact. This one is for a row that
 * should never have existed — a duplicate, a test entry, a mistyped hire that
 * never joined.
 *
 * The dialog leads with what will actually happen rather than a generic "are
 * you sure": the counts come from the server, split into rows that are
 * destroyed with the employee and rows that survive with the link severed.
 * Typing the employee code is what enables the button — the same value the
 * server checks, so a mis-click on the wrong row cannot get through.
 */
function DeleteEmployeeDialog({
  employee,
  onOpenChange,
  onDeleted,
}: {
  employee: Employee | null;
  onOpenChange: (v: boolean) => void;
  onDeleted: () => void;
}) {
  const { toast } = useToast();
  const [confirmText, setConfirmText] = useState("");

  const { data: impact, isLoading } = useQuery({
    queryKey: ["hrms-delete-impact", employee?.id],
    queryFn: () => getDeleteImpact(employee!.id),
    enabled: employee != null,
  });

  const deleteMutation = useMutation({
    mutationFn: () => deleteEmployeePermanently(employee!.id, employee!.empCode),
    onSuccess: (res) => {
      setConfirmText("");
      onDeleted();
      toast({
        title: "Employee deleted",
        description: `${res.empCode} — ${res.fullName} has been removed permanently.`,
      });
    },
    onError: (e: Error) =>
      toast({ title: "Could not delete", description: e.message, variant: "destructive" }),
  });

  const rows = (obj: Record<string, number> | undefined, labels: Record<string, string>) =>
    Object.entries(obj ?? {})
      .filter(([, n]) => n > 0)
      .map(([k, n]) => `${n} ${labels[k] ?? k}`);

  const destroyed = rows(impact?.destroyed, {
    employmentPeriods: "employment period(s)",
    trainingRecords: "training record(s)",
  });
  const unlinked = rows(impact?.unlinked, {
    hseManpower: "HSE certificate record(s)",
    manpowerUsers: "worker-portal login(s)",
    manpower: "contract manpower row(s)",
    ppeIssuances: "PPE issuance(s)",
    surveyResponses: "survey response(s)",
    recruitmentRequests: "recruitment request(s)",
  });

  return (
    <Dialog
      open={employee != null}
      onOpenChange={(v) => {
        onOpenChange(v);
        if (!v) setConfirmText("");
      }}
    >
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-destructive">
            <ShieldAlert className="w-4 h-4" />
            Delete {employee?.fullName} permanently
          </DialogTitle>
          <DialogDescription className="text-xs">
            This cannot be undone. If the person has simply left,{" "}
            <strong>record an exit instead</strong> — that keeps their record,
            their history and their training so headcount and reporting stay
            correct.
          </DialogDescription>
        </DialogHeader>

        {isLoading ? (
          <p className="text-xs text-muted-foreground">Checking what this affects…</p>
        ) : (
          <div className="space-y-3 text-xs">
            {destroyed.length > 0 && (
              <div className="rounded-md border border-destructive/40 bg-destructive/10 p-2.5">
                <p className="font-medium text-destructive">Deleted with them</p>
                <ul className="mt-1 list-disc pl-4 text-destructive/90">
                  {destroyed.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              </div>
            )}
            {unlinked.length > 0 && (
              <div className="rounded-md border border-amber-300 bg-amber-50 dark:bg-amber-950/30 p-2.5">
                <p className="font-medium text-amber-900 dark:text-amber-200">
                  Kept, but no longer linked to anyone
                </p>
                <ul className="mt-1 list-disc pl-4 text-amber-800/90 dark:text-amber-300/90">
                  {unlinked.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
                <p className="mt-1 text-amber-800/80 dark:text-amber-300/80">
                  These fall back to the name they store themselves, and will
                  have to be matched to a person by hand if they are ever
                  needed again.
                </p>
              </div>
            )}
            {destroyed.length === 0 && unlinked.length === 0 && (
              <p className="text-muted-foreground">
                Nothing else in the system points at this record.
              </p>
            )}

            <div className="space-y-1.5">
              <Label className="text-xs">
                Type <span className="font-mono">{employee?.empCode}</span> to
                confirm
              </Label>
              <Input
                className="h-9"
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                placeholder={employee?.empCode}
                autoComplete="off"
              />
            </div>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            size="sm"
            disabled={
              confirmText.trim() !== employee?.empCode || deleteMutation.isPending
            }
            onClick={() => deleteMutation.mutate()}
          >
            Delete permanently
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
