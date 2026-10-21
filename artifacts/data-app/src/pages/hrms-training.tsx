import { AnnualTrainingManagement } from "@/components/annual-training-management";
import { useState, useMemo } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import {
  GraduationCap,
  Plus,
  CalendarClock,
  AlertTriangle,
  Users,
  Check,
  Target,
  Upload,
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
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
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
import { SpreadsheetImportDialog } from "@/components/spreadsheet-import-dialog";
import {
  canImportHrms,
  makeLookup,
  splitList,
  COURSE_IMPORT_COLUMNS,
  SESSION_IMPORT_COLUMNS,
  TRAINING_RECORD_IMPORT_COLUMNS,
} from "@/lib/hrms-import-columns";
import {
  getMatrix,
  listCourses,
  createCourse,
  createTrainingRecord,
  listSessions,
  createSession,
  recordAttendance,
  listExpiring,
  getTrainingSummary,
  listEmployees,
  listDepartments,
  TRAINING_STATUS_CODE,
  TRAINING_STATUS_LABEL,
  type TrainingStatus,
  listTrainingTargets,
  setTrainingTarget,
  type MatrixCell,
} from "@/lib/hrms-api";

const CELL_STYLE: Record<TrainingStatus, string> = {
  completed: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  in_progress: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  planned: "bg-blue-500/15 text-blue-700 dark:text-blue-400",
  not_required: "bg-muted/50 text-muted-foreground",
};

function MatrixCellView({ cell }: { cell: MatrixCell }) {
  // Required but never recorded — the case the prototype couldn't show,
  // because a blank cell meant both "not applicable" and "missing".
  if (!cell.status) {
    return (
      <span
        className={`inline-flex items-center justify-center w-6 h-6 rounded text-[10px] font-semibold ${
          cell.required
            ? "bg-rose-500/15 text-rose-700 dark:text-rose-400 ring-1 ring-rose-500/30"
            : "text-muted-foreground/40"
        }`}
        title={cell.required ? "Required — no record" : "Not assigned"}
      >
        {cell.required ? "!" : "—"}
      </span>
    );
  }
  const expired =
    cell.expiryDate && new Date(cell.expiryDate) < new Date() ? true : false;
  return (
    <span
      className={`inline-flex items-center justify-center w-6 h-6 rounded text-[10px] font-semibold ${
        expired
          ? "bg-rose-500/15 text-rose-700 dark:text-rose-400 ring-1 ring-rose-500/30"
          : CELL_STYLE[cell.status]
      }`}
      title={
        `${TRAINING_STATUS_LABEL[cell.status]}` +
        (cell.completedDate ? ` · ${cell.completedDate}` : "") +
        (cell.expiryDate ? ` · expires ${cell.expiryDate}` : "") +
        (expired ? " (EXPIRED)" : "")
      }
    >
      {expired ? "!" : TRAINING_STATUS_CODE[cell.status]}
    </span>
  );
}

function Tile({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: string | number;
  tone?: "default" | "warn";
}) {
  return (
    <div className="bg-card border rounded-lg p-3">
      <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">
        {label}
      </p>
      <p
        className={`text-xl font-bold mt-0.5 tabular-nums ${
          tone === "warn" ? "text-amber-600" : ""
        }`}
      >
        {value}
      </p>
    </div>
  );
}

export default function HrmsTrainingPage() {
  const { toast } = useToast();
  const [tab, setTab] = useState(() => {
    const requested = new URLSearchParams(window.location.search).get("tab") ?? "matrix";
    return ["matrix", "sessions", "courses", "directory", "targets", "annual"].includes(requested) ? requested : "matrix";
  });
  const [sessionOpen, setSessionOpen] = useState(false);
  const [attendOpen, setAttendOpen] = useState(false);
  const [attendSessionId, setAttendSessionId] = useState<number | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [deptFilter, setDeptFilter] = useState("__all__");
  const [importOpen, setImportOpen] = useState<
    null | "courses" | "sessions" | "records"
  >(null);
  const { user } = useAuth();
  const mayImport = canImportHrms(user?.role);

  const { data: matrix, isLoading } = useQuery({
    queryKey: ["hrms-matrix"],
    queryFn: getMatrix,
  });
  const { data: courses } = useQuery({
    queryKey: ["hrms-courses"],
    queryFn: listCourses,
  });
  const { data: sessions } = useQuery({
    queryKey: ["hrms-sessions"],
    queryFn: () => listSessions(),
  });
  const { data: expiring } = useQuery({
    queryKey: ["hrms-expiring"],
    queryFn: () => listExpiring(90),
  });
  const { data: summary } = useQuery({
    queryKey: ["hrms-training-summary"],
    queryFn: getTrainingSummary,
  });
  const { data: employees } = useQuery({
    queryKey: ["hrms-employees"],
    queryFn: () => listEmployees(),
  });
  // Named `deptRows`, not `departments` — that name is already taken further
  // down by the distinct department names derived from the matrix.
  const { data: deptRows } = useQuery({
    queryKey: ["hrms-departments"],
    queryFn: listDepartments,
  });

  /** Everything an import needs to turn codes and names into ids. */
  const courseLookup = useMemo(
    () => makeLookup(courses, (c) => [c.code, c.name, c.shortName], "Course"),
    [courses],
  );
  const employeeLookup = useMemo(
    () =>
      makeLookup(employees, (e) => [e.empCode, e.nric, e.fullName], "Employee"),
    [employees],
  );
  const deptLookup = useMemo(
    () => makeLookup(deptRows, (d) => [d.name], "Department"),
    [deptRows],
  );

  const [form, setForm] = useState({
    title: "",
    courseId: "",
    sessionDate: "",
    status: "planned",
    trainer: "",
    hours: "",
    cost: "",
    budget: "",
    departmentScope: "",
  });

  const createSessionMutation = useMutation({
    mutationFn: () =>
      createSession({
        title: form.title,
        courseId: form.courseId ? Number(form.courseId) : null,
        sessionDate: form.sessionDate || null,
        status: form.status as never,
        trainer: form.trainer || null,
        hours: form.hours || null,
        cost: form.cost || null,
        budget: form.budget || null,
        departmentScope: form.departmentScope || null,
      }),
    onSuccess: () => {
      setSessionOpen(false);
      setForm({
        title: "",
        courseId: "",
        sessionDate: "",
        status: "planned",
        trainer: "",
        hours: "",
        cost: "",
        budget: "",
        departmentScope: "",
      });
      toast({ title: "Session created" });
    },
    onError: (e: Error) =>
      toast({ title: "Could not save", description: e.message, variant: "destructive" }),
  });

  const attendanceMutation = useMutation({
    mutationFn: () => recordAttendance(attendSessionId!, [...picked]),
    onSuccess: (r) => {
      setAttendOpen(false);
      setPicked(new Set());
      toast({
        title: `${r.added} attendee${r.added === 1 ? "" : "s"} recorded`,
        description: r.alreadyRecordedEmployeeIds?.length
          ? `${r.alreadyRecordedEmployeeIds.length} already recorded for this session. The competency matrix has been updated.`
          : "The competency matrix has been updated.",
      });
    },
    onError: (e: Error) =>
      toast({ title: "Could not record", description: e.message, variant: "destructive" }),
  });

  const departments = useMemo(
    () =>
      [...new Set((matrix?.rows ?? []).map((r) => r.departmentName).filter(Boolean))] as string[],
    [matrix],
  );

  const rows = useMemo(() => {
    const all = matrix?.rows ?? [];
    return deptFilter === "__all__"
      ? all
      : all.filter((r) => r.departmentName === deptFilter);
  }, [matrix, deptFilter]);

  const gaps = useMemo(
    () =>
      (matrix?.rows ?? []).reduce(
        (n, r) => n + r.cells.filter((c) => c.required && !c.status).length,
        0,
      ),
    [matrix],
  );

  const totalHours = useMemo(
    () => (summary?.byDepartment ?? []).reduce((s, d) => s + (d.actual_hours ?? 0), 0),
    [summary],
  );

  return (
    <div className="p-4 sm:p-6 space-y-5 max-w-[1700px] mx-auto min-w-0">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2 flex-wrap">
          <GraduationCap className="w-5 h-5 text-primary" />
          <h1 className="text-lg font-semibold">Training & Competency</h1>
          <Badge variant="outline" className="text-[10px]">
            HRMS
          </Badge>
        </div>
        <div className="flex gap-2 flex-wrap">
          {/* Three separate imports rather than one, because the three files
              are genuinely different shapes — a course catalogue, a schedule
              of sessions, and the matrix of who holds what. */}
          {mayImport && (
            <>
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                onClick={() => setImportOpen("courses")}
              >
                <Upload className="w-4 h-4" /> Courses
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                onClick={() => setImportOpen("sessions")}
              >
                <Upload className="w-4 h-4" /> Sessions
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                onClick={() => setImportOpen("records")}
              >
                <Upload className="w-4 h-4" /> Records
              </Button>
            </>
          )}
          <Button size="sm" className="gap-1.5" onClick={() => setSessionOpen(true)}>
            <Plus className="w-4 h-4" /> New Session
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <Tile label="Courses" value={courses?.length ?? 0} />
        <Tile label="Total Hours Delivered" value={totalHours} />
        <Tile label="Sessions" value={sessions?.length ?? 0} />
        <Tile
          label="Expiring ≤90 days"
          value={expiring?.length ?? 0}
          tone={(expiring?.length ?? 0) > 0 ? "warn" : "default"}
        />
        <Tile label="Required, Not Done" value={gaps} tone={gaps > 0 ? "warn" : "default"} />
      </div>

      {expiring && expiring.length > 0 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/30 p-3">
          <div className="flex items-center gap-2 mb-2">
            <AlertTriangle className="w-4 h-4 text-amber-600" />
            <p className="text-xs font-medium text-amber-900 dark:text-amber-200">
              {expiring.length} certificate{expiring.length === 1 ? "" : "s"} expiring
              within 90 days
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {expiring.slice(0, 12).map((c, i) => (
              <Badge key={i} variant="outline" className="text-[10px] bg-card">
                {c.full_name} · {c.course_code} · {c.days_remaining}d
              </Badge>
            ))}
          </div>
        </div>
      )}

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="h-auto flex-wrap justify-start max-w-full">
          <TabsTrigger value="matrix" className="text-xs">
            Competency Matrix
          </TabsTrigger>
          <TabsTrigger value="sessions" className="text-xs">
            Sessions
          </TabsTrigger>
          <TabsTrigger value="courses" className="text-xs">
            Course Catalogue
          </TabsTrigger>
          <TabsTrigger value="directory" className="text-xs">Employee Training Directory</TabsTrigger>
          <TabsTrigger value="annual" className="text-xs">Annual Training</TabsTrigger>
          <TabsTrigger value="targets" className="text-xs">
            Annual Targets
          </TabsTrigger>
        </TabsList>

        {/* ── Matrix ── */}
        <TabsContent value="matrix" className="mt-3 space-y-3">
          <div className="flex items-center gap-2 flex-wrap">
            <Select value={deptFilter} onValueChange={setDeptFilter}>
              <SelectTrigger className="h-9 w-56">
                <SelectValue placeholder="All departments" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__all__">All departments</SelectItem>
                {departments.map((d) => (
                  <SelectItem key={d} value={d}>
                    {d}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className="flex items-center gap-3 ml-auto text-[10px] text-muted-foreground flex-wrap">
              <span className="flex items-center gap-1">
                <span className="inline-block w-3 h-3 rounded bg-emerald-500/15 ring-1 ring-emerald-500/30" /> Completed
              </span>
              <span className="flex items-center gap-1">
                <span className="inline-block w-3 h-3 rounded bg-amber-500/15 ring-1 ring-amber-500/30" /> In progress
              </span>
              <span className="flex items-center gap-1">
                <span className="inline-block w-3 h-3 rounded bg-blue-500/15 ring-1 ring-blue-500/30" /> Planned
              </span>
              <span className="flex items-center gap-1">
                <span className="inline-block w-3 h-3 rounded bg-rose-500/15 ring-1 ring-rose-500/30" /> Required / expired
              </span>
            </div>
          </div>

          <div className="border rounded-lg overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b bg-muted/40">
                  <th className="text-left p-2 font-semibold sticky left-0 bg-muted/40 min-w-[180px]">
                    Employee
                  </th>
                  <th className="text-left p-2 font-semibold min-w-[110px]">Department</th>
                  {(matrix?.courses ?? []).map((c) => (
                    <th
                      key={c.id}
                      className="p-2 font-semibold text-center align-bottom"
                      title={`${c.name}${c.hours ? ` · ${c.hours}h` : ""}`}
                    >
                      <span className="block text-[9px] leading-tight whitespace-pre-line">
                        {(c.shortName ?? c.name).replace(/ /g, "\n")}
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {isLoading && (
                  <tr>
                    <td colSpan={99} className="text-center py-8 text-muted-foreground">
                      Loading…
                    </td>
                  </tr>
                )}
                {rows.map((r) => (
                  <tr key={r.employeeId} className="border-b hover:bg-muted/30">
                    <td className="p-2 sticky left-0 bg-background">
                      <span className="font-medium">{r.fullName}</span>
                      <span className="block text-[10px] text-muted-foreground font-mono">
                        {r.empCode}
                      </span>
                    </td>
                    <td className="p-2 text-muted-foreground">{r.departmentName ?? "—"}</td>
                    {r.cells.map((cell) => (
                      <td key={cell.courseId} className="p-1 text-center">
                        <MatrixCellView cell={cell} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </TabsContent>

        {/* ── Sessions ── */}
        <TabsContent value="sessions" className="mt-3">
          <div className="border rounded-lg overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-xs">Title</TableHead>
                  <TableHead className="text-xs">Course</TableHead>
                  <TableHead className="text-xs">Date</TableHead>
                  <TableHead className="text-xs">Status</TableHead>
                  <TableHead className="text-xs">Trainer</TableHead>
                  <TableHead className="text-xs text-right">Cost</TableHead>
                  <TableHead className="text-xs text-right">Attendees</TableHead>
                  <TableHead className="text-xs w-28"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(sessions ?? []).length === 0 && (
                  <TableRow>
                    <TableCell colSpan={8} className="text-center text-xs py-8 text-muted-foreground">
                      No sessions yet. Create one, then record who attended.
                    </TableCell>
                  </TableRow>
                )}
                {(sessions ?? []).map((s) => (
                  <TableRow key={s.id}>
                    <TableCell className="text-xs font-medium">{s.title}</TableCell>
                    <TableCell className="text-xs">{s.courseName ?? "—"}</TableCell>
                    <TableCell className="text-xs">{s.sessionDate ?? "—"}</TableCell>
                    <TableCell className="text-xs">
                      <Badge variant="outline" className="text-[10px]">
                        {s.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs">{s.trainer ?? "—"}</TableCell>
                    <TableCell className="text-xs text-right tabular-nums">
                      {s.cost ? `RM ${Number(s.cost).toLocaleString()}` : "—"}
                    </TableCell>
                    <TableCell className="text-xs text-right tabular-nums">
                      {s.attendeeCount}
                    </TableCell>
                    <TableCell>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-[10px] gap-1"
                        onClick={() => {
                          setAttendSessionId(s.id);
                          setPicked(new Set());
                          setAttendOpen(true);
                        }}
                      >
                        <Users className="w-3 h-3" /> Attendance
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </TabsContent>

        {/* ── Courses ── */}
        <TabsContent value="courses" className="mt-3">
          <div className="border rounded-lg overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-xs">Code</TableHead>
                  <TableHead className="text-xs">Course</TableHead>
                  <TableHead className="text-xs">Category</TableHead>
                  <TableHead className="text-xs text-right">Hours</TableHead>
                  <TableHead className="text-xs text-right">Valid (months)</TableHead>
                  <TableHead className="text-xs">HSE Certificate</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(courses ?? []).map((c) => (
                  <TableRow key={c.id}>
                    <TableCell className="text-xs font-mono">{c.code}</TableCell>
                    <TableCell className="text-xs font-medium">{c.name}</TableCell>
                    <TableCell className="text-xs">
                      {c.category && (
                        <Badge variant="outline" className="text-[10px]">
                          {c.category}
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-xs text-right tabular-nums">
                      {c.hours ?? "—"}
                    </TableCell>
                    <TableCell className="text-xs text-right tabular-nums">
                      {c.validityMonths ?? "never"}
                    </TableCell>
                    <TableCell className="text-xs">
                      {c.hseCertificateKey ? (
                        <span className="text-emerald-600 flex items-center gap-1">
                          <Check className="w-3 h-3" />
                          {c.hseCertificateKey}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </TabsContent>
        {(tab === "directory" || tab === "annual") && (
          <TabsContent value={tab} className="mt-3 min-w-0">
            <AnnualTrainingManagement
              view={tab}
              onTargets={(year) => {
                const params = new URLSearchParams(window.location.search);
                params.set("year", String(year));
                params.set("tab", "targets");
                window.history.replaceState(
                  null,
                  "",
                  `${window.location.pathname}?${params}`,
                );
                setTab("targets");
              }}
            />
          </TabsContent>
        )}
        {/* ── Annual training targets ── */}
        <TabsContent value="targets" className="mt-3">
          <TargetsPanel />
        </TabsContent>
      </Tabs>

      {mayImport && (
        <>
          <SpreadsheetImportDialog
            title="Import Course Catalogue"
            description="One row per course. 'Required Departments' is a comma-separated list of department names — leave it blank to mean every department, which is what the catalogue already treats an empty value as."
            fileName="HRMS_Course_Import_Template"
            columns={COURSE_IMPORT_COLUMNS}
            createRow={(v) => {
              const names = splitList((v.requiredDepartments as string) ?? "");
              const { requiredDepartments: _r, ...rest } = v;
              return createCourse({
                ...rest,
                // Stored as ids, not names, so renaming a department later
                // cannot orphan the requirement.
                requiredDepartmentIds: names.length
                  ? names.map((n) => deptLookup(n, { required: true })!)
                  : null,
              } as never);
            }}
            open={importOpen === "courses"}
            onOpenChange={(v) => setImportOpen(v ? "courses" : null)}
          />
          <SpreadsheetImportDialog
            title="Import Training Sessions"
            description="One row per delivery of a course. The course is matched by code, name or short name and must already exist. Importing a session does not record who attended — use the Records import, or the attendance dialog on the session."
            fileName="HRMS_Training_Session_Import_Template"
            columns={SESSION_IMPORT_COLUMNS}
            createRow={(v) => {
              const { course: _c, ...rest } = v;
              return createSession({
                ...rest,
                courseId: courseLookup(v.course as string),
              } as never);
            }}
            open={importOpen === "sessions"}
            onOpenChange={(v) => setImportOpen(v ? "sessions" : null)}
          />
          <SpreadsheetImportDialog
            title="Import Training Records"
            description="One row per employee and course — this is the competency matrix. Leave Expiry Date blank and the server derives it from the course's validity period; fill it in only for an externally-issued certificate that carries its own date."
            fileName="HRMS_Training_Record_Import_Template"
            columns={TRAINING_RECORD_IMPORT_COLUMNS}
            createRow={(v) =>
              createTrainingRecord({
                employeeId: employeeLookup(v.employee as string, {
                  required: true,
                })!,
                courseId: courseLookup(v.course as string, { required: true })!,
                status: v.status as TrainingStatus,
                completedDate: (v.completedDate as string) ?? null,
                expiryDate: (v.expiryDate as string) ?? null,
                hours: (v.hours as string) ?? null,
                remark: (v.remark as string) ?? null,
              })
            }
            open={importOpen === "records"}
            onOpenChange={(v) => setImportOpen(v ? "records" : null)}
          />
        </>
      )}

      {/* New session dialog */}
      <Dialog open={sessionOpen} onOpenChange={setSessionOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CalendarClock className="w-4 h-4" /> New Training Session
            </DialogTitle>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2 space-y-1.5">
              <Label className="text-xs">Title</Label>
              <Input
                className="h-9"
                placeholder="Safety Induction Batch 2"
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Course</Label>
              <Select
                value={form.courseId}
                onValueChange={(v) => setForm({ ...form, courseId: v })}
              >
                <SelectTrigger className="h-9">
                  <SelectValue placeholder="Select…" />
                </SelectTrigger>
                <SelectContent>
                  {(courses ?? []).map((c) => (
                    <SelectItem key={c.id} value={String(c.id)}>
                      {c.code} — {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Date</Label>
              <Input
                type="date"
                className="h-9"
                value={form.sessionDate}
                onChange={(e) => setForm({ ...form, sessionDate: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Status</Label>
              <Select
                value={form.status}
                onValueChange={(v) => setForm({ ...form, status: v })}
              >
                <SelectTrigger className="h-9">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="planned">Planned</SelectItem>
                  <SelectItem value="completed">Completed</SelectItem>
                  <SelectItem value="cancelled">Cancelled</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Trainer</Label>
              <Input
                className="h-9"
                placeholder="NIOSH (External)"
                value={form.trainer}
                onChange={(e) => setForm({ ...form, trainer: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Hours</Label>
              <Input
                type="number"
                className="h-9"
                value={form.hours}
                onChange={(e) => setForm({ ...form, hours: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">
                {form.status === "completed" ? "Cost (RM)" : "Budget (RM)"}
              </Label>
              <Input
                type="number"
                className="h-9"
                value={form.status === "completed" ? form.cost : form.budget}
                onChange={(e) =>
                  setForm({
                    ...form,
                    [form.status === "completed" ? "cost" : "budget"]: e.target.value,
                  })
                }
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setSessionOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={!form.title || createSessionMutation.isPending}
              onClick={() => createSessionMutation.mutate()}
            >
              Create
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Attendance dialog — pick real employees, never type names */}
      <Dialog open={attendOpen} onOpenChange={setAttendOpen}>
        <DialogContent className="max-w-lg max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Record Attendance</DialogTitle>
          </DialogHeader>
          <p className="text-xs text-muted-foreground -mt-2">
            Attendees are selected from the employee directory, so training
            hours land on a real person and the matrix updates automatically.
          </p>
          <div className="border rounded-lg divide-y max-h-[45vh] overflow-y-auto">
            {(employees ?? []).map((e) => {
              const on = picked.has(e.id);
              return (
                <button
                  key={e.id}
                  onClick={() => {
                    const next = new Set(picked);
                    on ? next.delete(e.id) : next.add(e.id);
                    setPicked(next);
                  }}
                  className={`w-full text-left px-3 py-2 flex items-center gap-2 hover:bg-muted/50 transition-colors ${
                    on ? "bg-primary/5" : ""
                  }`}
                >
                  <span
                    className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                      on ? "bg-primary border-primary" : "border-input"
                    }`}
                  >
                    {on && <Check className="w-3 h-3 text-primary-foreground" />}
                  </span>
                  <span className="text-xs font-medium">{e.fullName}</span>
                  <span className="text-[10px] text-muted-foreground ml-auto">
                    {e.departmentName ?? "—"}
                  </span>
                </button>
              );
            })}
          </div>
          <DialogFooter>
            <span className="text-xs text-muted-foreground mr-auto self-center">
              {picked.size} selected
            </span>
            <Button variant="outline" size="sm" onClick={() => setAttendOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={picked.size === 0 || attendanceMutation.isPending}
              onClick={() => attendanceMutation.mutate()}
            >
              Record
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/**
 * Annual training-hour target per department, per year.
 *
 * Targets are per employee, so the department total scales with headcount —
 * a department that grows doesn't silently become "under target" against a
 * fixed number. Keyed on department id and year, so adding or reordering a
 * department can't shift targets onto the wrong one (which the prototype's
 * positional array could).
 */
function TargetsPanel() {
  const { user } = useAuth();
  const canEdit = !!user && (user.role === "super_admin" || user.role === "hr_super_admin" || !user.moduleViewOnly?.includes("hrms"));
  const { toast } = useToast();
  const thisYear = new Date().getFullYear();
  const requestedYear = Number(new URLSearchParams(window.location.search).get("year"));
  const [year, setYear] = useState(Number.isInteger(requestedYear)&&requestedYear>=2024&&requestedYear<=2100?requestedYear:thisYear);
  const [draft, setDraft] = useState<Record<number, string>>({});

  const { data: targets } = useQuery({
    queryKey: ["hrms-targets", year],
    queryFn: () => listTrainingTargets(year),
  });

  const saveMutation = useMutation({
    mutationFn: ({ deptId, hours }: { deptId: number; hours: number }) =>
      setTrainingTarget(deptId, year, hours),
    onSuccess: () => {
      toast({ title: "Target saved" });
    },
    onError: (e: Error) =>
      toast({ title: "Could not save", description: e.message, variant: "destructive" }),
  });

  const years = Array.from({length:Math.max(thisYear+1,year)-2024+1},(_,i)=>2024+i);

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 flex-wrap">
        <Target className="w-4 h-4 text-primary" />
        <span className="text-xs font-semibold">Training hours target per employee</span>
        <Select value={String(year)} onValueChange={(v) => setYear(Number(v))}>
          <SelectTrigger className="h-8 w-28 ml-auto text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {years.map((y) => (
              <SelectItem key={y} value={String(y)}>
                {y}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="border rounded-lg overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="text-xs">Department</TableHead>
              <TableHead className="text-xs text-right w-40">Hours / employee / year</TableHead>
              <TableHead className="text-xs w-24"></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {(targets ?? []).map((t) => {
              const value = draft[t.department_id] ?? (t.target_hours === null ? "" : String(t.target_hours));
              const changed = value !== "" && Number(value) !== t.target_hours;
              return (
                <TableRow key={t.department_id}>
                  <TableCell className="text-xs font-medium">{t.department}</TableCell>
                  <TableCell className="text-right">
                    <Input
                      type="number"
                      min="0"
                      max="10000"
                      placeholder="Not set"
                      disabled={!canEdit}
                      className="h-8 w-28 ml-auto text-xs text-right"
                      value={value}
                      onChange={(e) =>
                        setDraft({ ...draft, [t.department_id]: e.target.value })
                      }
                    />
                  </TableCell>
                  <TableCell>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-[10px]"
                      disabled={!canEdit || !changed || !Number.isInteger(Number(value)) || Number(value) < 0 || Number(value) > 10000 || saveMutation.isPending}
                      onClick={() =>
                        saveMutation.mutate({
                          deptId: t.department_id,
                          hours: Number(value) || 0,
                        })
                      }
                    >
                      Save
                    </Button>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      <p className="text-[10px] text-muted-foreground">
        The dashboard compares actual completed hours against target × current
        headcount, so the target stays meaningful as a department grows.
      </p>
    </div>
  );
}
