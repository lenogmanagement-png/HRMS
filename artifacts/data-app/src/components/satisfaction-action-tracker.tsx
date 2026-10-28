import { CARD_SURFACE } from "./report-ui";
import { SATISFACTION_HEADING, SATISFACTION_BADGE } from "./satisfaction-ui";
import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, Pencil, Trash2 } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { useCanWrite } from "@/components/module-scope";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  listSurveyActions,
  saveSurveyAction,
  deleteSurveyAction,
  SURVEY_ACTION_STATUSES,
  type SurveyAction,
  type SurveyActionInput,
} from "@/lib/hrms-api";

const tones = {
  not_started:
    "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200",
  in_progress: "bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300",
  completed:
    "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300",
  on_hold:
    "bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-300",
};
const blank: SurveyActionInput = {
  issue: "",
  action: "",
  owner: "",
  targetDate: null,
  status: "not_started",
};

/** Key this component by round so an open form never moves to another survey. */
export function SatisfactionActionTracker({
  roundId,
  roundLabel,
}: {
  roundId?: number;
  roundLabel?: string;
}) {
  const { user } = useAuth();
  const canWrite = useCanWrite();
  const { toast } = useToast();
  const client = useQueryClient();
  const [form, setForm] = useState<SurveyActionInput>(blank);
  const [editing, setEditing] = useState<SurveyAction | null>(null);
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState<SurveyAction | null>(null);
  const queryKey = ["hrms-survey-actions", roundId];
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => listSurveyActions(roundId!, signal),
    enabled: !!roundId,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  const canManage =
    canWrite &&
    !!user &&
    ["super_admin", "hr_super_admin"].includes(user.role) &&
    query.data?.canManage === true;
  const ready = query.data?.storageReady === true;
  const reportError = (e: Error) =>
    toast({
      title: "Improvement action not saved",
      description: e.message,
      variant: "destructive",
    });
  const save = useMutation({
    mutationFn: () => saveSurveyAction(roundId!, form, editing?.id),
    onSuccess: async () => {
      setOpen(false);
      await client.invalidateQueries({ queryKey });
      toast({ title: "Improvement action saved" });
    },
    onError: reportError,
  });
  const remove = useMutation({
    mutationFn: () => deleteSurveyAction(roundId!, removing!.id),
    onSuccess: async () => {
      setRemoving(null);
      await client.invalidateQueries({ queryKey });
      toast({ title: "Improvement action deleted" });
    },
    onError: (e: Error) =>
      toast({
        title: "Could not delete improvement action",
        description: e.message,
        variant: "destructive",
      }),
  });
  function edit(action?: SurveyAction) {
    setEditing(action ?? null);
    setForm(
      action
        ? {
            issue: action.issue,
            action: action.action,
            owner: action.owner,
            targetDate: action.targetDate,
            status: action.status,
          }
        : { ...blank },
    );
    save.reset();
    setOpen(true);
  }
  return (
    <section
      aria-labelledby="improvement-action-heading"
      className={`${CARD_SURFACE} min-w-0 p-4`}
      data-satisfaction-actions
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 id="improvement-action-heading" className={SATISFACTION_HEADING}>
          <span className={SATISFACTION_BADGE}>
            8
          </span>
          <span className="sr-only"> — </span>Improvement Action Tracker
        </h2>
        {canManage && (
          <Button
            size="sm"
            className="gap-1.5"
            disabled={!ready}
            onClick={() => edit()}
          >
            <Plus className="h-3.5 w-3.5" />
            Add Action
          </Button>
        )}
      </div>
      <p className="mb-3 text-xs text-muted-foreground">
        {roundLabel ? `${roundLabel} · ` : ""}Actions follow the survey round
        and are shared across departments. Record aggregate findings only;
        exclude respondent identities and confidential comments.
      </p>
      {!roundId ? (
        <p className="py-6 text-center text-sm text-muted-foreground">
          Select a survey round to view improvement actions.
        </p>
      ) : query.isPending ? (
        <p role="status" className="py-6 text-sm text-muted-foreground">
          Loading improvement actions…
        </p>
      ) : query.isError ? (
        <p role="alert" className="text-sm">
          Could not load improvement actions.{" "}
          <Button size="sm" variant="link" onClick={() => void query.refetch()}>
            Try again
          </Button>
        </p>
      ) : (
        <>
          {!ready && (
            <p
              role="status"
              className="mb-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
            >
              Action tracking is awaiting storage activation. Saving is not
              available yet.
            </p>
          )}
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full min-w-[700px] text-left text-xs">
              <thead className="bg-muted/50">
                <tr>
                  {[
                    "Key Feedback / Issue",
                    "Improvement Action",
                    "Owner",
                    "Target Date",
                    "Status",
                  ].map((title) => (
                    <th
                      key={title}
                      scope="col"
                      className="px-3 py-2.5 font-medium"
                    >
                      {title}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {query.data?.actions.map((action) => (
                  <tr
                    key={action.id}
                    className="border-t align-top"
                    data-action-id={action.id}
                  >
                    <td className="max-w-xs whitespace-pre-wrap break-words px-3 py-3">
                      {action.issue}
                    </td>
                    <td className="max-w-sm whitespace-pre-wrap break-words px-3 py-3">
                      {action.action}
                    </td>
                    <td className="max-w-40 whitespace-pre-wrap break-words px-3 py-3">
                      {action.owner}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 tabular-nums">
                      {action.targetDate
                        ? new Date(
                            `${action.targetDate}T12:00:00`,
                          ).toLocaleDateString("en-GB", {
                            day: "2-digit",
                            month: "short",
                            year: "numeric",
                          })
                        : "Not set"}
                    </td>
                    <td className="px-3 py-3">
                      <span
                        className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-1 text-[10px] font-medium ${tones[action.status]}`}
                      >
                        {SURVEY_ACTION_STATUSES[action.status]}
                      </span>
                      {canManage && (
                        <div className="mt-2 flex gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 px-2"
                            aria-label={`Edit action: ${action.issue}`}
                            onClick={() => edit(action)}
                          >
                            <Pencil className="mr-1 h-3 w-3" />
                            Edit
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 px-2 text-destructive"
                            aria-label={`Delete action: ${action.issue}`}
                            onClick={() => {
                              remove.reset();
                              setRemoving(action);
                            }}
                          >
                            <Trash2 className="mr-1 h-3 w-3" />
                            Delete
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
                {!query.data?.actions.length && (
                  <tr>
                    <td
                      colSpan={5}
                      className="py-8 text-center text-muted-foreground"
                    >
                      No improvement actions recorded
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
      <Dialog
        open={open && canManage}
        onOpenChange={(value) => {
          if (!save.isPending) setOpen(value);
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {editing ? "Edit Improvement Action" : "Add Improvement Action"}
            </DialogTitle>
            <DialogDescription>
              {roundLabel}. Enter an aggregate finding without identifying
              survey respondents.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (canManage && ready) save.mutate();
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="action-issue">Key Feedback / Issue</Label>
              <Textarea
                id="action-issue"
                required
                maxLength={2000}
                value={form.issue}
                onChange={(e) => setForm({ ...form, issue: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="action-description">Improvement Action</Label>
              <Textarea
                id="action-description"
                required
                maxLength={4000}
                value={form.action}
                onChange={(e) => setForm({ ...form, action: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="action-owner">Owner</Label>
              <Input
                id="action-owner"
                required
                maxLength={200}
                placeholder="Responsible person or team"
                value={form.owner}
                onChange={(e) => setForm({ ...form, owner: e.target.value })}
              />
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="action-target">Target Date</Label>
                <Input
                  id="action-target"
                  type="date"
                  min="1900-01-01"
                  max="9999-12-31"
                  value={form.targetDate ?? ""}
                  onChange={(e) =>
                    setForm({ ...form, targetDate: e.target.value || null })
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="action-status">Status</Label>
                <select
                  id="action-status"
                  className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                  value={form.status}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      status: e.target.value as SurveyActionInput["status"],
                    })
                  }
                >
                  {Object.entries(SURVEY_ACTION_STATUSES).map(
                    ([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ),
                  )}
                </select>
              </div>
            </div>
            {save.isError && (
              <p role="alert" className="text-xs text-destructive">
                {save.error.message}
              </p>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={save.isPending}
                onClick={() => setOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={
                  save.isPending ||
                  !form.issue.trim() ||
                  !form.action.trim() ||
                  !form.owner.trim()
                }
              >
                {save.isPending ? "Saving…" : "Save Action"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!removing && canManage}
        onOpenChange={(value) => {
          if (!value && !remove.isPending) setRemoving(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete improvement action?</DialogTitle>
            <DialogDescription>
              This will permanently delete the action “{removing?.issue}” from{" "}
              {roundLabel}. Survey responses and other actions are unaffected.
            </DialogDescription>
          </DialogHeader>
          {remove.isError && (
            <p role="alert" className="text-xs text-destructive">
              {remove.error.message}
            </p>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              disabled={remove.isPending}
              onClick={() => setRemoving(null)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={remove.isPending}
              onClick={() => remove.mutate()}
            >
              {remove.isPending ? "Deleting…" : "Delete Action"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
