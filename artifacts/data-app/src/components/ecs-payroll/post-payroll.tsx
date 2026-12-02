import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { malaysiaToday } from "@workspace/db/calendar";
import {
  emptyPayment,
  emptyPayslip,
  issueStates,
  issueTypes,
  paymentStates,
  payslipStates,
  postChecks,
  type CycleRollup,
  type Issue,
  type Payment,
  type Payslip,
  type RosterMember,
} from "@workspace/db/ecs-payroll";
import { fileAttachment } from "@/lib/ecs-payroll-api";
import { AccountSelect } from "./configuration";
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
  const [status, setStatus] = useState(run.status);
  const needsProof = status !== "Not Paid";
  return (
    <ActionForm
      label="Save payment run"
      onSave={async (form) => {
        await stage.save(
          {
            action: "payment",
            type,
            value: {
              status,
              paidDate: formString(form, "paidDate") || null,
              reference: formString(form, "reference"),
              documentId: retainedFile(form, run.documentId),
            },
          },
          await fileAttachment(form),
        );
        close();
      }}
    >
      <Field label="Payment status">
        <select
          name="status"
          className={selectClass}
          value={status}
          onChange={(event) =>
            setStatus(event.target.value as Payment["status"])
          }
        >
          {paymentStates.map((value) => (
            <option key={value}>{value}</option>
          ))}
        </select>
      </Field>
      <TextField
        label="Payment date"
        name="paidDate"
        type="date"
        max={malaysiaToday()}
        value={run.paidDate ?? ""}
        required={needsProof}
      />
      <TextField
        label="Payment reference"
        name="reference"
        value={run.reference}
        required={needsProof}
      />
      <AttachmentField
        details={stage.details}
        id={run.documentId}
        label="Payment evidence"
        required={needsProof}
      />
    </ActionForm>
  );
}

function PayslipEditor({
  stage,
  close,
  member,
  payslip,
}: EditorProps & { member: RosterMember; payslip: Payslip }) {
  const [status, setStatus] = useState(payslip.status);
  const available = payslipStates.slice(
    0,
    payslipStates.indexOf(payslip.status) + 2,
  );
  return (
    <ActionForm
      label="Save payslip"
      onSave={async (form) => {
        await stage.save(
          {
            action: "payslip",
            staffId: member.staffId,
            value: {
              status,
              issuedDate: formString(form, "issuedDate") || null,
              documentId: retainedFile(form, payslip.documentId),
            },
          },
          await fileAttachment(form),
        );
        close();
      }}
    >
      <Field label="Payslip status">
        <select
          className={selectClass}
          value={status}
          onChange={(event) =>
            setStatus(event.target.value as Payslip["status"])
          }
        >
          {available.map((value) => (
            <option key={value}>{value}</option>
          ))}
        </select>
      </Field>
      {status === "Issued" && (
        <TextField
          label="Issued date"
          name="issuedDate"
          type="date"
          max={malaysiaToday()}
          value={payslip.issuedDate ?? ""}
          required
        />
      )}
      <AttachmentField
        details={stage.details}
        id={payslip.documentId}
        label="Payslip document"
        required={
          !!stage.details.cycle.state.processingRuns &&
          status !== "Not Generated"
        }
      />
    </ActionForm>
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
      (type) => state.payments[type]?.status === "Paid",
    ),
    payslips: state.roster.every(
      ({ staffId }) => state.payslips[staffId]?.status === "Issued",
    ),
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
            Payroll HR manages payment evidence, payslips and issues.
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
                      <Status
                        value={runApproved ? run.status : "Awaiting approval"}
                      />
                    </div>
                    <dl className="grid grid-cols-2 gap-1 text-xs">
                      <dt className="text-muted-foreground">Scheduled date</dt>
                      <dd>{config.schedule[type] ?? "—"}</dd>
                      <dt className="text-muted-foreground">Payment date</dt>
                      <dd>{run.paidDate ?? "—"}</dd>
                      <dt className="text-muted-foreground">
                        Payment reference
                      </dt>
                      <dd className="break-all">{run.reference || "—"}</dd>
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
            <h3 className="border-t pt-4 text-sm font-semibold">
              Payslip issuance
            </h3>
            {state.roster.length ? (
              <div className="overflow-auto">
                <table className="w-full text-sm">
                  <thead className={headingClass}>
                    <tr>
                      {[
                        "Staff ID",
                        "Name",
                        "Payslip status",
                        "Issuance date",
                        "Document",
                        ...(editable ? ["Actions"] : []),
                      ].map((label) => (
                        <th key={label} className={cellClass}>
                          {label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {state.roster.map((member) => {
                      const payslip =
                        state.payslips[member.staffId] ?? emptyPayslip;
                      return (
                        <tr key={member.staffId}>
                          <td className={cellClass}>{member.staffId}</td>
                          <td className={cellClass}>{member.fullName}</td>
                          <td className={cellClass}>
                            <Status value={payslip.status} />
                          </td>
                          <td className={cellClass}>
                            {payslip.issuedDate ?? "—"}
                          </td>
                          <td className={cellClass}>
                            <DocumentLink
                              details={details}
                              id={payslip.documentId}
                            />
                          </td>
                          {editable && (
                            <td className={cellClass}>
                              <Button
                                size="sm"
                                variant="ghost"
                                aria-label={`Update payslip for ${member.fullName}`}
                                onClick={() =>
                                  setEditor({
                                    title: `Payslip · ${member.fullName}`,
                                    form: (
                                      <PayslipEditor
                                        stage={stage}
                                        close={close}
                                        member={member}
                                        payslip={payslip}
                                      />
                                    ),
                                  })
                                }
                              >
                                Update
                              </Button>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                No payslips are due for this roster.
              </p>
            )}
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
