import {
  filterTrainingEmployees,
  UNASSIGNED_DEPARTMENT,
} from "@/lib/training-directory-filters";
import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableHeader,
  TableHead,
  TableRow,
  TableBody,
  TableCell,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import {
  getTrainingDirectory,
  listCourses,
  saveDirectoryTraining,
  removeDirectoryTraining,
  trainingDocumentUrl,
  uploadTrainingDocument,
  type TrainingDirectoryEmployee,
  type DirectoryTrainingRecord,
  type DirectoryTrainingInput,
} from "@/lib/hrms-api";

const selectStyle =
  "h-9 rounded-md border border-input bg-background px-3 text-xs";
const blank = {
  courseId: "",
  trainingName: "",
  completedDate: "",
  hours: "",
  trainingPrice: "0.00",
  certificateRequired: false,
  certificateReceived: false,
};
export function EmployeeTrainingDirectory({
  onTargets,
  reportingYear,
  onReportingYearChange,
  initialYear,
  employeeIds,
  performance,
}: {
  onTargets: () => void;
  reportingYear?: number;
  initialYear?: number;
  onReportingYearChange?: (year: number) => void;
  employeeIds?: number[];
  performance?: Pick<
    TrainingDirectoryEmployee,
    | "id"
    | "employmentStatus"
    | "effectiveExitDate"
    | "departmentName"
    | "requiredHours"
    | "completedHours"
    | "remainingHours"
    | "progress"
    | "kpiStatus"
    | "certificateStatus"
    | "trainingAttended"
    | "latestTrainingDate"
  >[];
}) {
  const { toast } = useToast();
  const [localYear, setLocalYear] = useState(
    initialYear ?? new Date().getFullYear(),
  );
  const year = reportingYear ?? localYear;
  const setYear = (value: number) => {
    setLocalYear(value);
    onReportingYearChange?.(value);
  };
  const [search, setSearch] = useState("");
  const [department, setDepartment] = useState("");
  const [employmentStatus, setEmploymentStatus] = useState("");
  const [training, setTraining] = useState("");
  const [certificate, setCertificate] = useState("");
  const [kpi, setKpi] = useState("");
  const [employeeId, setEmployeeId] = useState<number | null>(null);
  const [editing, setEditing] = useState<DirectoryTrainingRecord | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState(blank);
  const [file, setFile] = useState<File | null>(null);
  const [removeId, setRemoveId] = useState<number | null>(null);
  const [savedId, setSavedId] = useState<number | null>(null);
  const { data, isLoading, error } = useQuery({
    queryKey: ["hrms-training-directory", year],
    queryFn: ({ signal }) => getTrainingDirectory(year, signal),
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    refetchOnReconnect: "always",
    refetchInterval: 60_000,
  });
  const { data: courses = [] } = useQuery({
    queryKey: ["hrms-courses"],
    queryFn: listCourses,
  });
  const scopedEmployees = (data?.employees ?? [])
    .filter((e) => employeeIds === undefined || employeeIds.includes(e.id))
    .map((e) => ({
      ...e,
      ...performance?.find((p) => p.id === e.id),
      history:
        reportingYear === undefined
          ? e.history
          : e.history.filter((r) =>
              (r.sessionId === null
                ? r.completedDate
                : r.sessionDate
              )?.startsWith(`${year}-`),
            ),
    }));
  const employee = scopedEmployees.find((e) => e.id === employeeId);
  const canEdit = data?.canEdit ?? false;
  const reportError = (e: Error) =>
    toast({
      title: "Could not save training",
      description: e.message,
      variant: "destructive",
    });
  const save = useMutation({
    mutationFn: async () => {
      if (!employee) throw new Error("Select an employee");
      if (
        file &&
        (!["application/pdf", "image/jpeg", "image/png"].includes(file.type) ||
          !file.size ||
          file.size > 5242880)
      )
        throw new Error("Choose a PDF, JPEG or PNG file of at most 5 MB");
      const input: DirectoryTrainingInput = {
        employeeId: employee.id,
        courseId: form.courseId ? Number(form.courseId) : null,
        trainingName: form.trainingName,
        completedDate: form.completedDate,
        hours: Number(form.hours),
        ...(data?.priceStorageReady && !editing?.sessionId
          ? { trainingPrice: form.trainingPrice.trim() || null }
          : {}),
        certificateRequired: form.certificateRequired,
        certificateReceived: form.certificateReceived,
      };
      const row = await saveDirectoryTraining(
        input,
        editing?.id ?? savedId ?? undefined,
      );
      // Retain the saved ID if upload fails so retry updates this record rather than duplicating it.
      setSavedId(row.id);
      if (file) await uploadTrainingDocument(row.id, file);
    },
    onSuccess: () => {
      setFormOpen(false);
      setSavedId(null);
      toast({ title: "Training record saved" });
    },
    onError: reportError,
  });
  const remove = useMutation({
    mutationFn: () => removeDirectoryTraining(removeId!),
    onSuccess: () => {
      setRemoveId(null);
      toast({ title: "Training record removed" });
    },
    onError: reportError,
  });
  const upload = useMutation({
    mutationFn: ({ id, file }: { id: number; file: File }) =>
      uploadTrainingDocument(id, file),
    onSuccess: () => {
      toast({ title: "Document saved" });
    },
    onError: reportError,
  });
  const openForm = (r?: DirectoryTrainingRecord) => {
    setEditing(r ?? null);
    setFile(null);
    setSavedId(null);
    setForm(
      r
        ? {
            courseId: r.courseId ? String(r.courseId) : "",
            trainingName: r.trainingName,
            completedDate: r.completedDate ?? "",
            hours: r.hours ?? "0",
            trainingPrice: r.trainingPrice ?? "",
            certificateRequired: r.certificateRequired,
            certificateReceived: r.certificateReceived,
          }
        : blank,
    );
    setFormOpen(true);
  };
  const employees = scopedEmployees;
  const departments = [
    ...new Set([
      ...employees.map((e) => e.departmentName ?? UNASSIGNED_DEPARTMENT),
      ...(department ? [department] : []),
    ]),
  ].sort();
  const trainings = [
    ...new Set([
      ...employees.flatMap((e) => e.trainingAttended),
      ...(training ? [training] : []),
    ]),
  ].sort();
  const rows = filterTrainingEmployees(employees, {
    search,
    employmentStatus,
    department,
    training,
    certificate,
    kpi,
  });
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2 items-center">
        <Input
          className="h-9 max-w-md text-xs"
          aria-label="Search employee training"
          placeholder="Search code, name, department, position or training…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          aria-label="Employment Status"
          className={selectStyle}
          value={employmentStatus}
          onChange={(e) => setEmploymentStatus(e.target.value)}
        >
          <option value="">All Employees</option>
          <option value="Active">Active</option>
          <option value="Resigned">Resigned</option>
        </select>
        <select
          aria-label="Department"
          className={selectStyle}
          value={department}
          onChange={(e) => setDepartment(e.target.value)}
        >
          <option value="">All departments</option>
          {departments.map((name) => (
            <option key={name} value={name}>
              {name === UNASSIGNED_DEPARTMENT ? "Unassigned department" : name}
            </option>
          ))}
        </select>
        <select
          aria-label="Training Name"
          className={selectStyle}
          value={training}
          onChange={(e) => setTraining(e.target.value)}
        >
          <option value="">All training names</option>
          {trainings.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
        <Label className="text-xs" htmlFor="training-reporting-year">
          Reporting year
        </Label>
        <Input
          id="training-reporting-year"
          type="number"
          min={2000}
          max={2100}
          className="h-9 w-24"
          value={year}
          onChange={(e) => {
            const n = Number(e.target.value);
            if (Number.isInteger(n) && n >= 2000 && n <= 2100) setYear(n);
          }}
        />
        <select
          aria-label="Certificate status"
          className={selectStyle}
          value={certificate}
          onChange={(e) => setCertificate(e.target.value)}
        >
          <option value="">All certificate statuses</option>
          {["Yes", "No", "Not Applicable"].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <select
          aria-label="KPI status"
          className={selectStyle}
          value={kpi}
          onChange={(e) => setKpi(e.target.value)}
        >
          <option value="">All KPI statuses</option>
          {["Complete", "Incomplete", "Not set"].map((s) => (
            <option key={s} value={s}>
              {s === "Complete"
                ? "KPI Achieved"
                : s === "Incomplete"
                  ? "KPI Not Achieved"
                  : "Target not set"}
            </option>
          ))}
        </select>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setSearch("");
            setDepartment("");
            setEmploymentStatus("");
            setTraining("");
            setCertificate("");
            setKpi("");
          }}
        >
          Clear filters
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Training Name filters completed attendance in the selected reporting
        year. Completed hours and certificate status cover {year}. Employment
        status follows the selected reporting cutoff; training on the effective
        exit date is included, later training is excluded from totals. Resigned
        employees do not contribute to active KPIs.{" "}
        {reportingYear === undefined
          ? "Open an employee for their full history."
          : "Employee history follows the selected year; turn off the eligible workforce limit to view full history."}{" "}
        Session attendance uses the official session date; undated sessions are
        excluded pending HR review. KPI targets follow their department’s Annual
        Targets for the selected year.
      </p>
      {isLoading ? (
        <p role="status">Loading employee training…</p>
      ) : error ? (
        <p role="alert" className="text-destructive">
          Could not load training: {error.message}
        </p>
      ) : (
        <div className="border rounded-lg overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                {[
                  "Employee Code",
                  "Employee Name",
                  "Employment Status",
                  "Department",
                  "Position",
                  "Training Hours KPI (Required Hours)",
                  "Training Hours Completed",
                  "KPI Progress / Remaining",
                  "Certificate Received",
                  "Upload File",
                  "Training Date (Latest)",
                  "List of Training Attended",
                ].map((h) => (
                  <TableHead className="text-xs" key={h}>
                    {h}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={12} className="text-center py-8">
                    No employees match these filters.
                  </TableCell>
                </TableRow>
              )}
              {rows.map((e) => (
                <TableRow key={e.id}>
                  <TableCell className="text-xs font-mono">
                    {e.empCode}
                  </TableCell>
                  <TableCell>
                    <button
                      className="text-xs font-medium text-primary underline text-left"
                      onClick={() => setEmployeeId(e.id)}
                    >
                      {e.fullName}
                    </button>
                    {!!e.potentialDuplicateCount && (
                      <span className="block text-xs text-amber-700 dark:text-amber-400">
                        HR review: {e.potentialDuplicateCount} potential
                        duplicate records
                      </span>
                    )}
                    {e.dateReviewCount > 0 && (
                      <span className="block text-xs text-amber-700 dark:text-amber-400">
                        HR review: {e.dateReviewCount} attendance{" "}
                        {e.dateReviewCount === 1 ? "date issue" : "date issues"}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="text-xs">
                    <Badge
                      variant="outline"
                      className={
                        e.employmentStatus === "Resigned"
                          ? "text-orange-700 dark:text-orange-300 border-orange-400"
                          : e.employmentStatus === "Exited"
                            ? "text-muted-foreground"
                            : "text-green-700 dark:text-green-300 border-green-400"
                      }
                    >
                      {e.employmentStatus === "Exited"
                        ? "Exited (end of tenure)"
                        : (e.employmentStatus ?? "Active")}
                    </Badge>
                    {e.effectiveExitDate && (
                      <span className="block text-muted-foreground text-[10px]">
                        Effective exit: {e.effectiveExitDate}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="text-xs">
                    {e.departmentName ?? "—"}
                  </TableCell>
                  <TableCell className="text-xs">{e.position ?? "—"}</TableCell>
                  <TableCell className="text-xs">
                    {e.employmentStatus && e.employmentStatus !== "Active"
                      ? "Not applicable"
                      : (e.requiredHours ?? "Not set")}
                  </TableCell>
                  <TableCell className="text-xs tabular-nums">
                    {e.completedHours}
                  </TableCell>
                  <TableCell className="text-xs min-w-32">
                    {e.employmentStatus && e.employmentStatus !== "Active" ? (
                      "Historical contribution · excluded from active KPI"
                    ) : e.progress === null ? (
                      "Target not set"
                    ) : (
                      <>
                        <progress
                          aria-label={`${e.fullName} KPI progress`}
                          className="w-full h-2 accent-primary"
                          max={100}
                          value={e.progress}
                        />
                        <span aria-label="KPI completion">
                          {e.progress}% · {e.remainingHours} h remaining
                        </span>
                        <span
                          className="block"
                          aria-label="KPI achievement status"
                        >
                          {e.kpiStatus === "Complete"
                            ? "KPI Achieved"
                            : "KPI Not Achieved"}
                        </span>
                      </>
                    )}
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant="outline"
                      className="text-[10px] whitespace-nowrap"
                    >
                      {e.certificateStatus}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-xs"
                      onClick={() => setEmployeeId(e.id)}
                    >
                      {canEdit ? "Manage files" : "View files"}
                    </Button>
                  </TableCell>
                  <TableCell className="text-xs whitespace-nowrap">
                    {e.latestTrainingDate ?? "—"}
                  </TableCell>
                  <TableCell className="text-xs min-w-48">
                    {e.trainingAttended.join(", ") || "—"}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <Button size="sm" variant="outline" onClick={onTargets}>
        {canEdit ? "Manage KPI in Annual Targets" : "View Annual Targets"}
      </Button>
      <Dialog
        open={employeeId !== null}
        onOpenChange={(v) => {
          if (!v) setEmployeeId(null);
        }}
      >
        <DialogContent className="max-w-5xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{employee?.fullName} · Training History</DialogTitle>
          </DialogHeader>
          <p className="text-xs text-muted-foreground">
            {employee?.empCode} · {employee?.departmentName} ·{" "}
            {employee?.position}.{" "}
            {reportingYear === undefined
              ? "All reporting years."
              : `Reporting year ${year}.`}
          </p>
          {canEdit && (
            <Button size="sm" className="w-fit" onClick={() => openForm()}>
              Add training record
            </Button>
          )}
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  {[
                    "Training Name",
                    "Training Date",
                    "Hours",
                    "Training Price (RM)",
                    "Status / Source",
                    "Certificate Required",
                    "Certificate Received",
                    "Documents",
                    "Actions",
                  ].map((h) => (
                    <TableHead key={h} className="text-xs">
                      {h}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {!employee?.history.length && (
                  <TableRow>
                    <TableCell colSpan={9}>
                      No training history recorded.
                    </TableCell>
                  </TableRow>
                )}
                {employee?.history.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="text-xs">{r.trainingName}</TableCell>
                    <TableCell className="text-xs">
                      {r.completedDate ?? "—"}
                      <span className="block text-muted-foreground">
                        Department at training:{" "}
                        {r.historicalDepartmentName ?? "Unverified"}
                      </span>
                      {r.outsideEmployment && (
                        <span className="block text-orange-700 dark:text-orange-300">
                          Outside employment · excluded from reported hours
                        </span>
                      )}
                      {r.sessionId !== null && (
                        <span className="block text-muted-foreground">
                          Official session: {r.sessionDate ?? "Missing"}
                        </span>
                      )}
                      {!!r.potentialDuplicateRecordIds?.length && (
                        <span className="block text-amber-700 dark:text-amber-400">
                          HR review: potential duplicate of record(s){" "}
                          {r.potentialDuplicateRecordIds.join(", ")}. Separate
                          sessions or historical entries; verify attendance.
                        </span>
                      )}
                      {r.dateReview && (
                        <span className="block text-amber-700 dark:text-amber-400">
                          {r.dateReview}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="text-xs">{r.hours ?? "—"}</TableCell>
                    <TableCell className="text-xs tabular-nums">
                      {r.sessionId
                        ? "Managed in Sessions"
                        : r.trainingPrice == null
                          ? "Not assigned"
                          : `RM ${Number(r.trainingPrice).toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                    </TableCell>
                    <TableCell className="text-xs">
                      {r.status} ·{" "}
                      {r.sessionId ? "Session attendance" : "Individual record"}
                    </TableCell>
                    <TableCell className="text-xs">
                      {r.certificateRequired ? "Yes" : "No"}
                    </TableCell>
                    <TableCell className="text-xs">
                      {r.certificateReceived ? "Yes" : "No"}
                    </TableCell>
                    <TableCell className="text-xs space-y-1">
                      {r.fileName && (
                        <>
                          <span className="block">{r.fileName}</span>
                          <a
                            className="text-primary underline mr-2"
                            href={trainingDocumentUrl(r.id)}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            Preview
                          </a>
                          <a
                            className="text-primary underline"
                            href={trainingDocumentUrl(r.id, true)}
                          >
                            Download
                          </a>
                        </>
                      )}
                      {canEdit && (
                        <label className="block text-primary cursor-pointer">
                          {upload.isPending
                            ? "Uploading…"
                            : r.fileName
                              ? "Replace document"
                              : "Upload document"}
                          <input
                            aria-label={`Upload document for ${r.trainingName}`}
                            disabled={upload.isPending}
                            type="file"
                            accept="application/pdf,image/jpeg,image/png"
                            className="block text-xs max-w-48"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (
                                f &&
                                (!r.fileName ||
                                  window.confirm(`Replace ${r.fileName}?`))
                              )
                                upload.mutate({ id: r.id, file: f });
                              e.target.value = "";
                            }}
                          />
                        </label>
                      )}
                    </TableCell>
                    <TableCell>
                      {canEdit && (
                        <div className="flex gap-1">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => openForm(r)}
                          >
                            Edit
                          </Button>
                          {!r.sessionId && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => setRemoveId(r.id)}
                            >
                              Remove
                            </Button>
                          )}
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <p className="text-xs text-muted-foreground">
            PDF, JPEG and PNG, up to 5 MB. Supporting documents do not
            automatically mark a certificate as received. Session attendance
            details remain managed in Sessions.
          </p>
        </DialogContent>
      </Dialog>
      <Dialog
        open={formOpen}
        onOpenChange={(v) => {
          if (!save.isPending) setFormOpen(v);
        }}
      >
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editing ? "Edit" : "Add"} Training Record
            </DialogTitle>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate();
            }}
          >
            <label className="block text-xs space-y-1">
              Course Catalogue (optional)
              <select
                className={`${selectStyle} w-full`}
                disabled={!!editing?.sessionId}
                value={form.courseId}
                onChange={(e) => {
                  const c = courses.find(
                    (c) => c.id === Number(e.target.value),
                  );
                  setForm({
                    ...form,
                    courseId: e.target.value,
                    trainingName: c?.name ?? form.trainingName,
                    hours: c?.hours != null ? String(c.hours) : form.hours,
                    certificateRequired: !!c?.hseCertificateKey,
                  });
                }}
              >
                <option value="">External / uncatalogued training</option>
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} — {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-xs space-y-1">
              Training Name
              <Input
                required
                maxLength={250}
                disabled={!!editing?.sessionId}
                value={form.trainingName}
                onChange={(e) =>
                  setForm({ ...form, trainingName: e.target.value })
                }
              />
            </label>
            <label className="block text-xs space-y-1">
              Training Date
              <Input
                type="date"
                required
                disabled={!!editing?.sessionId}
                value={form.completedDate}
                onChange={(e) =>
                  setForm({ ...form, completedDate: e.target.value })
                }
              />
            </label>
            <label className="block text-xs space-y-1">
              Training Duration (Hours)
              <Input
                type="number"
                required
                min={0}
                max={10000}
                step="0.01"
                disabled={!!editing?.sessionId}
                value={form.hours}
                onChange={(e) => setForm({ ...form, hours: e.target.value })}
              />
            </label>
            <div className="space-y-1">
              <label htmlFor="training-record-price" className="block text-xs">
                Training Price (RM)
              </label>
              <Input
                id="training-record-price"
                type="text"
                inputMode="decimal"
                pattern="(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:[.][0-9]{1,2})?"
                maxLength={18}
                placeholder="0.00"
                aria-describedby="training-record-price-help"
                disabled={!data?.priceStorageReady || !!editing?.sessionId}
                value={form.trainingPrice}
                onChange={(e) =>
                  setForm({ ...form, trainingPrice: e.target.value })
                }
              />
              <p
                id="training-record-price-help"
                className="text-xs text-muted-foreground"
              >
                {editing?.sessionId
                  ? "Session costs are managed in Sessions and departmental allocations, not charged per attendee."
                  : !data?.priceStorageReady
                    ? "Price entry is awaiting database migration approval. You can still save training details."
                    : "Optional. Enter 250.00 or 1,500.00. Leave blank if no price has been assigned."}
              </p>
            </div>
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={form.certificateRequired}
                onChange={(e) =>
                  setForm({ ...form, certificateRequired: e.target.checked })
                }
              />{" "}
              Certificate required
            </label>
            <label className="block text-xs space-y-1">
              Certificate Received
              <select
                className={`${selectStyle} w-full`}
                value={form.certificateReceived ? "yes" : "no"}
                onChange={(e) =>
                  setForm({
                    ...form,
                    certificateReceived: e.target.value === "yes",
                  })
                }
              >
                <option value="no">No</option>
                <option value="yes">Yes</option>
              </select>
            </label>
            <label className="block text-xs space-y-1">
              Certificate / Supporting Document (PDF, JPEG, PNG; maximum 5 MB)
              <Input
                type="file"
                accept="application/pdf,image/jpeg,image/png"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
            </label>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={save.isPending}
                onClick={() => setFormOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={save.isPending}>
                {save.isPending ? "Saving…" : "Save training"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog
        open={removeId !== null}
        onOpenChange={(v) => {
          if (!v && !remove.isPending) setRemoveId(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove training record?</DialogTitle>
          </DialogHeader>
          <p className="text-sm">
            This removes the selected training entry and its uploaded document.
            Completed hours and competency will be recalculated.
          </p>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={remove.isPending}
              onClick={() => setRemoveId(null)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={remove.isPending}
              onClick={() => remove.mutate()}
            >
              Confirm removal
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
