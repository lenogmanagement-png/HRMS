import { useMemo, useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { malaysiaToday } from "@workspace/db/calendar";
import {
  emptyPayment,
  emptyPayslip,
  isPayslipGenerated,
  issueStates,
  issueTypes,
  paymentStatus,
  payslipStates,
  postChecks,
  type CycleRollup,
  type Issue,
  type Payment,
} from "@workspace/db/ecs-payroll";
import { fileAttachment } from "@/lib/ecs-payroll-api";
import { AccountSelect } from "./configuration";
import {
  ManpowerFilters,
  ManpowerPagination,
  useManpowerFilters,
} from "./manpower-filters";
import {
  AttachmentField,
  ChecklistForm,
  DecisionDetails,
  DocumentLink,
  EditDialog,
  EnumField,
  exceptionControls,
  NotesField,
  retainedFile,
  type Editor,
  type StageProps,
} from "./cycle-fields";
import {
  ActionForm,
  cellClass,
  ErrorText,
  Field,
  formId,
  formString,
  headingClass,
  Panel,
  selectClass,
  Status,
  TextField,
} from "./shared";

type RunType = keyof CycleRollup["payments"];
type EditorProps = { stage: StageProps; close: () => void };

function PaymentEditor({
  stage,
  close,
  type,
  run,
}: EditorProps & { type: RunType; run: Payment }) {
  return (
    <ActionForm
      label="Save payment run"
      onSave={async (form) => {
        await stage.save(
          {
            action: "payment",
            type,
            value: {
              scheduledDate: formString(form, "scheduledDate"),
              paidDate: formString(form, "paidDate") || null,
              documentId: retainedFile(form, run.documentId),
            },
          },
          await fileAttachment(form),
        );
        close();
      }}
    >
      <TextField
        label="Scheduled payment date"
        name="scheduledDate"
        type="date"
        value={stage.details.cycle.config.schedule[type] ?? ""}
        required
      />
      <TextField
        label="Actual payment date"
        name="paidDate"
        type="date"
        max={malaysiaToday()}
        value={run.paidDate ?? ""}
      />
      <AttachmentField
        details={stage.details}
        id={run.documentId}
        label="Payment evidence (optional)"
      />
    </ActionForm>
  );
}

function PayslipChecklist({ details, editable, save }: StageProps) {
  const { contractNumber, state } = details.cycle;
  const { roster, payslips } = state;
  const [draft, setDraft] = useState<Map<string, boolean>>(new Map());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const rows = useMemo(
    () =>
      roster.map((member) => ({
        ...member,
        status: (payslips[member.staffId] ?? emptyPayslip).status,
      })),
    [roster, payslips],
  );
  const { filters, visibleRows, pagination } = useManpowerFilters(rows);
  const saved = (staffId: string) => isPayslipGenerated(payslips[staffId]);
  const checked = (staffId: string) => draft.get(staffId) ?? saved(staffId);
  const generated = roster.filter(({ staffId }) => checked(staffId)).length;
  const hasPreviousDetails = roster.some(
    ({ staffId }) =>
      payslips[staffId]?.documentId || payslips[staffId]?.issuedDate,
  );
  const entries = roster.flatMap(({ staffId }) =>
    checked(staffId) === saved(staffId)
      ? []
      : [{ staffId, generated: checked(staffId) }],
  );

  function toggle(staffIds: string[], value: boolean) {
    setDraft((previous) => {
      const next = new Map(previous);
      for (const staffId of staffIds) {
        if (value === saved(staffId)) next.delete(staffId);
        else next.set(staffId, value);
      }
      return next;
    });
  }

  async function saveChecklist() {
    setSaving(true);
    setError(null);
    try {
      await save({ action: "payslipChecklist", entries });
      setDraft(new Map());
    } catch (error) {
      setError(error);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-label="Payslip issuance" className="space-y-2 border-t pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Payslip issuance</h3>
        {roster.length > 0 && (
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {contractNumber} · {generated} of {roster.length} generated
          </p>
        )}
      </div>
      {roster.length > 0 && (
        <ManpowerFilters
          searchLabel="Search payslips"
          statuses={payslipStates}
          {...filters}
        />
      )}
      {visibleRows.length ? (
        <div className="overflow-auto">
          <table className="w-full text-sm">
            <thead className={headingClass}>
              <tr>
                <th scope="col" className={cellClass}>
                  Staff ID
                </th>
                <th scope="col" className={cellClass}>
                  Name / Position
                </th>
                <th scope="col" className={cellClass}>
                  Saved status
                </th>
                <th scope="col" className={cellClass}>
                  <div className="flex items-center gap-2">
                    {editable && (
                      <Checkbox
                        aria-label={`Toggle all generated payslips for contract ${contractNumber}`}
                        checked={
                          generated === roster.length ||
                          (generated > 0 ? "indeterminate" : false)
                        }
                        disabled={saving}
                        onCheckedChange={(value) =>
                          toggle(
                            roster.map(({ staffId }) => staffId),
                            value === true,
                          )
                        }
                      />
                    )}
                    Generated
                  </div>
                </th>
                {hasPreviousDetails && (
                  <th scope="col" className={cellClass}>
                    Previous issuance details
                  </th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y">
              {visibleRows.map(({ staffId, fullName, position, status }) => (
                <tr key={staffId}>
                  <td className={cellClass}>{staffId}</td>
                  <td className={cellClass}>
                    {fullName}
                    <span className="block text-xs text-muted-foreground">
                      {position}
                    </span>
                  </td>
                  <td className={cellClass}>
                    <Status value={status} />
                  </td>
                  <td className={cellClass}>
                    <Checkbox
                      aria-label={`Payslip generated for ${fullName} (${staffId})`}
                      checked={checked(staffId)}
                      disabled={!editable || saving}
                      onCheckedChange={(value) =>
                        toggle([staffId], value === true)
                      }
                    />
                  </td>
                  {hasPreviousDetails && (
                    <td className={cellClass}>
                      {payslips[staffId]?.issuedDate}
                      <DocumentLink
                        details={details}
                        id={payslips[staffId]?.documentId}
                      />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          {roster.length
            ? "No manpower matches your filters."
            : "No payslips are due for this roster."}
        </p>
      )}
      <ManpowerPagination {...pagination} />
      <ErrorText error={error} />
      {editable && roster.length > 0 && (
        <Button
          size="sm"
          disabled={saving || !entries.length}
          onClick={() => void saveChecklist()}
        >
          {saving ? "Saving…" : "Save payslip checklist"}
        </Button>
      )}
    </section>
  );
}

function IssueEditor({
  stage,
  close,
  id,
  issue,
}: EditorProps & { id?: string; issue?: Issue }) {
  const [status, setStatus] = useState<Issue["status"]>(
    issue?.status ?? "Open",
  );
  return (
    <ActionForm
      label="Save payroll issue"
      onSave={async (form) => {
        const assignedId = formId(form, "assignedId");
        if (!assignedId) throw new Error("Assign the issue to an account.");
        await stage.save(
          {
            action: "issue",
            id,
            value: {
              type: formString(form, "type") as Issue["type"],
              description: formString(form, "description"),
              assignedId,
              action: formString(form, "action"),
              status,
              resolvedDate: formString(form, "resolvedDate") || null,
              documentId: retainedFile(form, issue?.documentId),
            },
          },
          await fileAttachment(form),
        );
        close();
      }}
    >
      <EnumField
        name="type"
        label="Issue type"
        value={issue?.type ?? issueTypes[0]}
        choices={issueTypes}
      />
      <NotesField
        label="Description"
        name="description"
        value={issue?.description}
        required
      />
      <AccountSelect
        label="Assigned to"
        name="assignedId"
        current={issue?.assignedId}
        users={stage.details.users}
        required
      />
      <Field label="Issue status">
        <select
          className={selectClass}
          value={status}
          onChange={(event) => setStatus(event.target.value as Issue["status"])}
        >
          {issueStates.map((value) => (
            <option key={value}>{value}</option>
          ))}
        </select>
      </Field>
      <NotesField
        label="Action taken"
        name="action"
        value={issue?.action}
        required={status === "Resolved"}
      />
      {status === "Resolved" && (
        <TextField
          label="Resolution date"
          name="resolvedDate"
          type="date"
          max={malaysiaToday()}
          value={issue?.resolvedDate ?? ""}
          required
        />
      )}
      <AttachmentField
        details={stage.details}
        id={issue?.documentId}
        label="Supporting evidence"
      />
    </ActionForm>
  );
}

export function PostPayroll({
  summary,
  canWrite,
  ...stage
}: StageProps & { summary: CycleRollup; canWrite: boolean }) {
  const [editor, setEditor] = useState<Editor | null>(null);
  const { details, save, editable } = stage;
  const { cycle } = details;
  const { config, state } = cycle;
  const approved = state.workflow === "Approved" || state.workflow === "Closed";
  const close = () => setEditor(null);
  const postDone = {
    payments: config.runTypes.every(
      (type) => paymentStatus(state.payments[type]) === "Paid",
    ),
    payslips: summary.payslips.generated === summary.payslips.expected,
    issues: Object.values(state.issues).every(
      (issue) => issue.status === "Resolved",
    ),
    reconciliation: !!state.checks.reconciliation?.done,
  };
  return (
    <>
      <Panel title="Stage 3 · Post-payroll" id="post">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Status value={summary.post.label} />
          {state.closure && (
            <DecisionDetails value={state.closure} accounts={details.users} />
          )}
        </div>
        {!approved && (
          <p className="text-sm text-muted-foreground">
            Confirm payment as each run is approved. Payslips, issues and
            closure open after all required runs are approved.
          </p>
        )}
        {approved && !details.operator && (
          <p className="text-sm text-muted-foreground">
            Payroll HR manages payment dates, payslips and issues.
          </p>
        )}
        {details.operator && (approved || state.processingRuns) && (
          <>
            <h3 className="text-sm font-semibold">Payment confirmation</h3>
            <div className="grid gap-3 lg:grid-cols-2">
              {config.runTypes.map((type) => {
                const run = state.payments[type] ?? emptyPayment;
                const runApproved =
                  approved ||
                  state.processingRuns?.[type]?.workflow === "Approved";
                return (
                  <div
                    key={type}
                    className="space-y-2 rounded-md border p-3 text-sm"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="font-medium">{type}</h4>
                      <Status value={paymentStatus(run)} />
                    </div>
                    <dl className="grid grid-cols-2 gap-1 text-xs">
                      <dt className="text-muted-foreground">
                        Scheduled payment date
                      </dt>
                      <dd>{config.schedule[type] ?? "—"}</dd>
                      <dt className="text-muted-foreground">
                        Actual payment date
                      </dt>
                      <dd>{run.paidDate ?? "—"}</dd>
                    </dl>
                    <DocumentLink details={details} id={run.documentId} />
                    {canWrite && runApproved && state.workflow !== "Closed" && (
                      <div>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            setEditor({
                              title: `${type} payment run`,
                              form: (
                                <PaymentEditor
                                  stage={stage}
                                  close={close}
                                  type={type}
                                  run={run}
                                />
                              ),
                            })
                          }
                        >
                          Update payment
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
        {approved && details.operator && (
          <>
            <PayslipChecklist {...stage} />
            <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
              <h3 className="text-sm font-semibold">Payroll issue register</h3>
              {editable && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setEditor({
                      title: "Record payroll issue",
                      form: <IssueEditor stage={stage} close={close} />,
                    })
                  }
                >
                  <Plus className="size-4" /> Add issue
                </Button>
              )}
            </div>
            {Object.keys(state.issues).length ? (
              <ul className="divide-y">
                {Object.entries(state.issues).map(([id, issue]) => (
                  <li
                    key={id}
                    className="flex flex-wrap items-start justify-between gap-3 py-3 text-sm"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-medium">{issue.type}</p>
                        <Status value={issue.status} />
                      </div>
                      <p className="whitespace-pre-wrap">{issue.description}</p>
                      <p className="text-xs text-muted-foreground">
                        Assigned to{" "}
                        {details.users.find(({ id }) => id === issue.assignedId)
                          ?.label ?? `account #${issue.assignedId}`}
                        {issue.resolvedDate &&
                          ` · Resolved ${issue.resolvedDate}`}
                      </p>
                      {issue.action && (
                        <p className="whitespace-pre-wrap text-xs text-muted-foreground">
                          Action taken · {issue.action}
                        </p>
                      )}
                      <DocumentLink details={details} id={issue.documentId} />
                    </div>
                    {editable && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          setEditor({
                            title: "Update payroll issue",
                            form: (
                              <IssueEditor
                                stage={stage}
                                close={close}
                                id={id}
                                issue={issue}
                              />
                            ),
                          })
                        }
                      >
                        Edit issue
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">
                No payroll issues have been recorded.
              </p>
            )}
            <h3 className="border-t pt-4 text-sm font-semibold">
              Closure checklist
            </h3>
            <ul className="divide-y">
              {(
                Object.entries(postChecks) as [
                  keyof typeof postChecks,
                  string,
                ][]
              ).map(([key, label]) => {
                const exception = state.exceptions[key];
                return (
                  <li
                    key={key}
                    className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
                  >
                    <div className="space-y-1">
                      <p>{label}</p>
                      {key === "reconciliation" && (
                        <>
                          <p className="whitespace-pre-wrap text-xs text-muted-foreground">
                            {state.checks.reconciliation?.remarks}
                          </p>
                          <DocumentLink
                            details={details}
                            id={state.checks.reconciliation?.documentId}
                          />
                        </>
                      )}
                      {exception && (
                        <>
                          <p className="text-xs font-medium">
                            Authorised exception
                          </p>
                          <DecisionDetails
                            value={exception}
                            accounts={details.users}
                          />
                        </>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Status
                        value={
                          exception || postDone[key] ? "Complete" : "Pending"
                        }
                      />
                      {editable && key === "reconciliation" && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            setEditor({
                              title: label,
                              form: (
                                <ChecklistForm
                                  details={details}
                                  current={state.checks.reconciliation}
                                  onSave={async (value, file) => {
                                    await save(
                                      { action: "check", key, value },
                                      file,
                                    );
                                    close();
                                  }}
                                />
                              ),
                            })
                          }
                        >
                          Update
                        </Button>
                      )}
                      {exceptionControls(stage, key, label, setEditor)}
                    </div>
                  </li>
                );
              })}
            </ul>
            {editable && (
              <Button
                disabled={summary.post.percent !== 100}
                onClick={() =>
                  setEditor({
                    title: "Close payroll cycle",
                    description:
                      "Closure locks the payroll cycle and its post-payroll records.",
                    form: (
                      <ActionForm
                        label="Close payroll cycle"
                        onSave={async (form) => {
                          await save({
                            action: "close",
                            reason: formString(form, "remarks"),
                          });
                          close();
                        }}
                      >
                        <NotesField label="Closure remarks" />
                      </ActionForm>
                    ),
                  })
                }
              >
                Close payroll cycle
              </Button>
            )}
          </>
        )}
      </Panel>
      <EditDialog editor={editor} close={close} />
    </>
  );
}
