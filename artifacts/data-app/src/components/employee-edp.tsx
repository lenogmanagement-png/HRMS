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
  const label = employee.edpApplicable
    ? employee.edpDeadline ?? "Join date not recorded"
    : employee.employmentType === "Intern" || employee.probationMonths != null ? "Not applicable" : "Not classified";
  return (
    <button type="button" onClick={onClick} title={`View EDP assessment for ${employee.fullName}`}
      aria-label={`View EDP assessment for ${employee.fullName}: ${label}${employee.edpStatus ? `, ${employee.edpStatus}` : ""}`}
      className={`text-left rounded-sm hover:underline focus-visible:outline focus-visible:outline-2 ${employee.edpReminder ? "text-red-600 dark:text-red-400 font-semibold" : ""}`}>
      <span className="whitespace-nowrap">{label}</span>
      {employee.edpStatus && <span className="block text-[10px]">{employee.edpStatus}{employee.edpCompletedDate && ` · ${employee.edpCompletedDate}`}</span>}
    </button>
  );
}

export function EdpReminder({ employees, onSelect }: { employees: Employee[]; onSelect: (id: number) => void }) {
  const [open, setOpen] = useState(false);
  const due = employees.filter((e) => e.edpReminder).sort((a, b) => (a.edpDeadline ?? "").localeCompare(b.edpDeadline ?? ""));
  const overdue = due.filter((e) => e.edpStatus === "Overdue").length;
  return (
    <>
      {due.length > 0 && <button type="button" onClick={() => setOpen(true)}
        className="flex items-start gap-2 w-full text-left rounded-lg border border-red-300 bg-red-50 dark:bg-red-950/30 p-3 text-xs text-red-900 dark:text-red-200"
        aria-label={`View EDP reminders: ${due.length} assessments need attention`}>
        <CalendarClock className="w-4 h-4 shrink-0 mt-0.5" />
        <span><span className="block font-medium">EDP probation reminder: {overdue} overdue and {due.length - overdue} due within 30 days</span>
          <span className="block mt-0.5">{due.slice(0, 4).map((e) => e.fullName).join(", ")}{due.length > 4 ? " …" : ""}. Click to view assessments.</span>
        </span>
      </button>}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-3xl max-h-[85vh] overflow-auto">
          <DialogHeader>
            <DialogTitle>EDP assessments approaching or overdue</DialogTitle>
            <DialogDescription>Active employees confirmed as having 3-month probation. Completed assessments and interns are excluded.</DialogDescription>
          </DialogHeader>
          <Table aria-label="EDP reminder employees">
            <TableHeader><TableRow>
              <TableHead>Employee Name</TableHead><TableHead>Join Date</TableHead><TableHead>EDP Due Date</TableHead><TableHead>EDP Status</TableHead>
            </TableRow></TableHeader>
            <TableBody>{due.map((e) => <TableRow key={e.id}>
              <TableCell><button type="button" className="underline text-left" onClick={() => onSelect(e.id)}>{e.fullName}</button></TableCell>
              <TableCell>{e.joinDate ?? "—"}</TableCell>
              <TableCell className="text-red-600 dark:text-red-400 font-semibold">{e.edpDeadline}</TableCell>
              <TableCell>{e.edpStatus}</TableCell>
            </TableRow>)}
              {!due.length && <TableRow><TableCell colSpan={4}>No EDP assessments need attention.</TableCell></TableRow>}
            </TableBody>
          </Table>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Mounted by employee ID so refreshing a row never discards an HR user's edits. */
export function EdpAssessmentDialog({ employee, canManage, onClose }: {
  employee: Employee; canManage: boolean; onClose: () => void;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [months, setMonths] = useState(employee.probationMonths?.toString() ?? "");
  const [dueDate, setDueDate] = useState(employee.edpDueDate ?? "");
  const [completionDate, setCompletionDate] = useState(new Date().toISOString().slice(0, 10));
  const [error, setError] = useState("");
  const settingsDirty = months !== (employee.probationMonths?.toString() ?? "") || dueDate !== (employee.edpDueDate ?? "");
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
          <DialogDescription>Only confirmed 3-month probation employees are included. Interns are excluded.</DialogDescription>
        </DialogHeader>
        <dl className="grid grid-cols-2 gap-2 text-sm">
          <dt>Join Date</dt><dd>{employee.joinDate ?? "Not recorded"}</dd>
          <dt>EDP Due Date</dt><dd className={employee.edpReminder ? "text-red-600 dark:text-red-400 font-semibold" : ""}>{employee.edpDeadline ?? "—"}</dd>
          <dt>EDP Status</dt><dd>{employee.edpStatus ?? "Not applicable / not classified"}</dd>
          {employee.edpCompletedDate && <><dt>Completed on</dt><dd>{employee.edpCompletedDate}</dd></>}
        </dl>
        {canManage ? <>
          <form className="space-y-3 border-t pt-3" onSubmit={(event) => {
            event.preventDefault();
            mutation.mutate({ probationMonths: months === "" ? null : Number(months), edpDueDate: dueDate || null });
          }}>
            <div className="space-y-1">
              <Label htmlFor="edp-probation-months">Probation period (calendar months)</Label>
              <Input id="edp-probation-months" type="number" min={0} max={120} step={1} value={months} onChange={(e) => setMonths(e.target.value)} />
              <p className="text-xs text-muted-foreground">Blank = not recorded; 0 = no probation. Enter 3 only when HR has confirmed a 3-month probation requirement.</p>
            </div>
            <div className="space-y-1">
              <Label htmlFor="edp-recorded-due">Recorded EDP due date (optional)</Label>
              <Input id="edp-recorded-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
              <p className="text-xs text-muted-foreground">A recorded date takes priority. Otherwise the deadline is Join Date plus 3 calendar months.</p>
            </div>
            <Button type="submit" disabled={mutation.isPending}>Save probation settings</Button>
          </form>
          {employee.edpApplicable && !employee.edpCompletedDate && <div className="space-y-2 border-t pt-3">
            <Label htmlFor="edp-completion-date">Completion date</Label>
            <Input id="edp-completion-date" type="date" min={employee.joinDate ?? undefined} max={new Date().toISOString().slice(0, 10)} value={completionDate} onChange={(e) => setCompletionDate(e.target.value)} />
            {settingsDirty && <p className="text-xs text-muted-foreground">Save probation settings before completing the assessment.</p>}
            <Button disabled={mutation.isPending || !completionDate || settingsDirty} onClick={() => mutation.mutate({ edpCompletedDate: completionDate })}>Mark as Completed</Button>
          </div>}
        </> : <p className="text-xs text-muted-foreground">An HR super admin can update probation settings and record completion.</p>}
        {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      </DialogContent>
    </Dialog>
  );
}
