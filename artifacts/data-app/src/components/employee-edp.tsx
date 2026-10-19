import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CalendarClock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Table, TableHeader, TableHead, TableBody, TableRow, TableCell } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { updateEmployeeEdp, type Employee } from "@/lib/hrms-api";

export function EdpDueCell({ employee, onClick }: { employee: Employee; onClick: () => void }) {
  const label = employee.edpDeadline ?? "Not Available";
  return (
    <button type="button" onClick={onClick} title={`View EDP assessment for ${employee.fullName}`}
      aria-label={`View EDP assessment for ${employee.fullName}: ${label}${employee.edpStatus ? `, ${employee.edpStatus}` : ""}`}
      className={`text-left rounded-sm hover:underline focus-visible:outline focus-visible:outline-2 ${employee.edpReminder ? "text-red-600 dark:text-red-400 font-semibold" : ""}`}>
      <span className="whitespace-nowrap">{label}</span>
      {employee.edpStatus && <span className="block text-[10px]">{employee.probationStatus === "Confirmed" ? "Confirmed" : employee.edpStatus}{employee.edpCompletedDate && ` · ${employee.edpCompletedDate}`}</span>}
    </button>
  );
}

export function EdpReminder({ employees, onSelect }: { employees: Employee[]; onSelect: (id: number) => void }) {
  const [open, setOpen] = useState(false);
  const due = employees.filter((e) => e.edpReminder).sort((a, b) => (a.edpDeadline ?? "").localeCompare(b.edpDeadline ?? ""));
  const message = due.length === 1
    ? `EDP Reminder: 1 employee's probation ends within 30 days: ${due[0].fullName}`
    : `EDP Reminder: ${due.length} employees require attention: ${due.map((e) => e.fullName).join(", ")}`;
  return (
    <>
      {due.length > 0 && <button type="button" onClick={() => setOpen(true)}
        className="flex items-start gap-2 w-full text-left rounded-lg border border-red-300 bg-red-50 dark:bg-red-950/30 p-3 text-xs text-red-900 dark:text-red-200"
        aria-label={message} aria-haspopup="dialog">
        <CalendarClock className="w-4 h-4 shrink-0 mt-0.5" />
        <span className="min-w-0 break-words"><span className="block font-medium">{message}</span>
          <span className="block mt-0.5">Click to view EDP details.</span>
        </span>
      </button>}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-5xl max-h-[85vh] overflow-auto">
          <DialogHeader>
            <DialogTitle>EDP assessments due within 30 days</DialogTitle>
            <DialogDescription>FTE employees with pending EDP assessments due today or within the next 30 Malaysia calendar days. Historical dates do not generate reminders. Confirmed employees, approved exemptions, unclassified employees, ICS employees and interns are excluded.</DialogDescription>
          </DialogHeader>
          <Table aria-label="EDP reminder employees">
            <TableHeader><TableRow>
              <TableHead>Employee Name</TableHead><TableHead>Employee Code</TableHead><TableHead>Join Date</TableHead><TableHead>EDP Due Date</TableHead><TableHead>Days Remaining</TableHead><TableHead>EDP Status</TableHead>
            </TableRow></TableHeader>
            <TableBody>{due.map((e) => <TableRow key={e.id}>
              <TableCell><button type="button" className="underline text-left" onClick={() => { setOpen(false); onSelect(e.id); }}>{e.fullName}</button></TableCell>
              <TableCell>{e.empCode}</TableCell>
              <TableCell className="whitespace-nowrap">{e.joinDate ?? "—"}</TableCell>
              <TableCell className="text-red-600 dark:text-red-400 font-semibold">{e.edpDeadline}</TableCell>
              <TableCell className="text-red-600 dark:text-red-400 tabular-nums">{e.edpDaysRemaining}</TableCell>
              <TableCell>{e.edpStatus}</TableCell>
            </TableRow>)}
              {!due.length && <TableRow><TableCell colSpan={6}>No EDP assessments need attention.</TableCell></TableRow>}
            </TableBody>
          </Table>
        </DialogContent>
      </Dialog>
    </>
  );
}

const malaysiaToday = () => new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kuala_Lumpur", year: "numeric", month: "2-digit", day: "2-digit",
}).format(new Date());

/** Mounted by employee ID so refreshing a row never discards an HR user's edits. */
export function EdpAssessmentDialog({ employee, canManage, onClose }: {
  employee: Employee; canManage: boolean; onClose: () => void;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [classification, setClassification] = useState(
    employee.probationStatus === "Confirmed" ? "confirmed" : employee.probationStatus === "On Probation" ? "pending"
      : employee.probationStatus === "Not Applicable" ? "not_applicable" : "unclassified",
  );
  const [approved, setApproved] = useState(false);
  const [completionDate, setCompletionDate] = useState(employee.edpCompletedDate ?? malaysiaToday());
  const [error, setError] = useState("");
  const mutation = useMutation({
    mutationFn: (input: Parameters<typeof updateEmployeeEdp>[1]) => updateEmployeeEdp(employee.id, input),
    onSuccess: async () => {
      setError("");
      await queryClient.invalidateQueries({ queryKey: ["hrms-employees"] });
      toast({ title: "EDP assessment updated" });
    },
    onError: (err: Error) => setError(err.message),
  });
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-auto">
        <DialogHeader>
          <DialogTitle>EDP assessment — {employee.fullName}</DialogTitle>
          <DialogDescription>The audit date is join date + 90 calendar days for every employee type and does not establish EDP completion. Only eligible pending FTEs due today through the next 30 days receive reminders, using Malaysia time. Historical dates remain visible without reminders.</DialogDescription>
        </DialogHeader>
        <dl className="grid grid-cols-2 gap-2 text-sm">
          <dt>Employee Code</dt><dd>{employee.empCode}</dd>
          <dt>Probation Status</dt><dd>{employee.probationStatus}</dd>
          <dt>Join Date</dt><dd>{employee.joinDate ?? "Not recorded"}</dd>
          <dt>EDP Due Date</dt><dd className={employee.edpReminder ? "text-red-600 dark:text-red-400 font-semibold" : ""}>{employee.edpDeadline ?? "Not Available"}</dd>
          <dt>Reminder Start Date</dt><dd>{employee.edpReminderStartDate ?? "—"}</dd>
          <dt>Days Remaining</dt><dd>{employee.edpDaysRemaining ?? "—"}</dd>
          <dt>EDP Status</dt><dd>{employee.probationStatus === "Confirmed" ? "Confirmed" : employee.edpStatus ?? employee.probationStatus}</dd>
          {employee.edpCompletedDate && <><dt>Completed on</dt><dd>{employee.edpCompletedDate}</dd></>}
        </dl>
        {employee.employmentType !== "FTE" ? (
          <p className="text-xs text-muted-foreground">EDP reminders are Not Applicable to ICS employees and interns. Their calculated dates are shown for audit reference only.</p>
        ) : canManage ? (
          <form className="space-y-3 border-t pt-3" onSubmit={(event) => {
            event.preventDefault();
            if (classification === "unclassified") return;
            mutation.mutate({
              classification: classification as "pending" | "confirmed" | "not_applicable",
              ...(classification === "confirmed" ? { edpCompletedDate: completionDate } : {}),
              ...(classification === "not_applicable" ? { notApplicableApproved: approved } : {}),
            });
          }}>
            <div className="space-y-1">
              <Label htmlFor="edp-classification">EDP classification</Label>
              <select id="edp-classification" value={classification} onChange={(event) => { setClassification(event.target.value); setApproved(false); }}
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                disabled={mutation.isPending}>
                <option value="unclassified" disabled>Not classified — select after HR review</option>
                <option value="pending" disabled={!!employee.edpCompletedDate}>EDP Pending / On Probation</option>
                <option value="confirmed">Confirmed</option>
                <option value="not_applicable" disabled={!!employee.edpCompletedDate}>Not Applicable (HR approved)</option>
              </select>
              <p className="text-xs text-muted-foreground">Review this employee's EDP records before saving. A join date alone does not establish an incomplete assessment.</p>
            </div>
            {classification === "confirmed" && <div className="space-y-1">
              <Label htmlFor="edp-completion-date">EDP completion date</Label>
              <Input id="edp-completion-date" type="date" required min={employee.joinDate ?? undefined} max={malaysiaToday()} value={completionDate} onChange={(event) => setCompletionDate(event.target.value)} />
              <p className="text-xs text-muted-foreground">Confirm only after the required EDP process is complete.</p>
            </div>}
            {classification === "not_applicable" && <label className="flex items-start gap-2 text-xs">
              <input type="checkbox" className="mt-0.5" checked={approved} onChange={(event) => setApproved(event.target.checked)} />
              <span>I have reviewed this employee and explicitly approve EDP as Not Applicable.</span>
            </label>}
            <Button type="submit" disabled={mutation.isPending || classification === "unclassified" || (classification === "confirmed" && !completionDate) || (classification === "not_applicable" && !approved)}>Save EDP classification</Button>
          </form>
        ) : <p className="text-xs text-muted-foreground">An HR super admin can review and classify this employee's EDP assessment.</p>}
        {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      </DialogContent>
    </Dialog>
  );
}
