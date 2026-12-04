import { useState } from "react";
import { Pencil, Plus, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { malaysiaToday } from "@workspace/db/calendar";
import {
  emptyTimesheet,
  inputTypes,
  percent,
  preChecks,
  timesheetStatus,
  type CycleRollup,
  type PayrollInput,
  type RosterMember,
  type Timesheet,
} from "@workspace/db/ecs-payroll";
import { fileAttachment } from "@/lib/ecs-payroll-api";
import {
  ActionForm,
  cellClass,
  Field,
  headingClass,
  formString,
  Panel,
  selectClass,
  Status,
} from "./shared";
import {
  AttachmentField,
  ChecklistForm,
  DocumentLink,
  EditDialog,
  EnumField,
  exceptionControls,
  NotesField,
  retainedFile,
  type Editor,
  type StageProps,
} from "./cycle-fields";

function TimesheetEditor({
  current,
  toggleReceived,
  stage,
  member,
  close,
}: {
  current: Timesheet;
  toggleReceived: boolean;
  stage: StageProps;
  member: RosterMember;
  close: () => void;
}) {
  const today = malaysiaToday();
  const { deadline } = stage.details.cycle.config;
  const unsubmitted = timesheetStatus(undefined, deadline, today);
  const currentStatus = current.inProgress
    ? "Pending"
    : timesheetStatus(current, deadline, today);
  const [status, setStatus] = useState<string>(
    toggleReceived ? (current.received ? unsubmitted : "Received") : currentStatus,
  );
  const received = status === "Received";
  const [receiptDate, setReceiptDate] = useState(current.receivedDate ?? "");
  return (
    <ActionForm
      onSave={async (form) => {
        const file = received ? await fileAttachment(form) : undefined;
        await stage.save(
          {
            action: "timesheet",
            staffId: member.staffId,
            value: {
              received,
              ...(status === "Pending" ? { inProgress: true } : {}),
              receivedDate: received ? receiptDate || null : null,
              documentId: received ? current.documentId : null,
              remarks: formString(form, "remarks"),
            },
          },
          file,
        );
        close();
      }}
    >
      <Field label="Submission status">
        <select
          name="submissionStatus"
          value={status}
          onChange={(event) => setStatus(event.target.value)}
          className={selectClass}
        >
          <option>Received</option>
          <option>Pending</option>
          <option>{unsubmitted}</option>
        </select>
      </Field>
      {received && (
        <>
          <label className="block space-y-1.5 text-sm font-medium">
            Received date
            <input
              name="receivedDate"
              type="date"
              required
              max={today}
              className="mt-1 block h-9 rounded-md border border-input bg-background px-2"
              value={receiptDate}
              onChange={(event) => setReceiptDate(event.target.value)}
            />
          </label>
          <AttachmentField
            details={stage.details}
            id={current.documentId}
            label="Timesheet attachment (optional)"
            removable={false}
          />
        </>
      )}
      <NotesField value={current.remarks} label="Remarks / follow-up" />
      {status === "Pending" && (
        <p className="text-xs text-muted-foreground">
          Use Pending when submission is in progress. A remark is optional but
          recommended, for example “Awaiting supervisor verification.”
          {unsubmitted === "Overdue" &&
            " The deadline has passed, so the roster shows Overdue."}
        </p>
      )}
    </ActionForm>
  );
}

function InputEditor({
  stage,
  entry,
  id,
  close,
}: {
  stage: StageProps;
  entry?: PayrollInput;
  id?: string;
  close: () => void;
}) {
  return (
    <ActionForm
      label="Save payroll input"
      onSave={async (form) => {
        await stage.save(
          {
            action: "input",
            id,
            value: {
              type: formString(form, "type") as PayrollInput["type"],
              remarks: formString(form, "remarks"),
              documentId: retainedFile(form, entry?.documentId),
            },
          },
          await fileAttachment(form),
        );
        close();
      }}
    >
      <EnumField
        name="type"
        label="Input type"
        value={entry?.type ?? inputTypes[0]}
        choices={inputTypes}
      />
      <NotesField required value={entry?.remarks} />
      <AttachmentField details={stage.details} id={entry?.documentId} />
    </ActionForm>
  );
}

export function PrePayroll({
  summary,
  ...stage
}: StageProps & { summary: CycleRollup }) {
  const { details, editable, save } = stage;
  const { cycle } = details;
  const { state } = cycle;
  const count = summary.timesheets;
  const today = malaysiaToday();
  const [editor, setEditor] = useState<Editor | null>(null);
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const matchingRoster = query
    ? state.roster.filter(({ staffId, fullName, position }) =>
        [staffId, fullName, position].some((field) =>
          field.toLowerCase().includes(query),
        ),
      )
    : state.roster;
  function close() {
    setEditor(null);
  }
  function openTimesheet(
    current: Timesheet,
    member: RosterMember,
    toggleReceived = false,
  ) {
    setEditor({
      title: `Timesheet · ${member.fullName}`,
      form: (
        <TimesheetEditor
          current={current}
          member={member}
          stage={stage}
          toggleReceived={toggleReceived}
          close={close}
        />
      ),
    });
  }
  const confirmed = state.checks.roster?.done === true;
  return (
    <>
      <Panel title="Stage 1 · Pre-payroll" id="pre">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Status value={summary.pre.label} />
          {editable && (
            <Button
              variant="outline"
              size="sm"
              disabled={confirmed}
              onClick={() =>
                setEditor({
                  title: "Refresh roster",
                  description:
                    "Reload the current master-list assignments for this cycle’s cut-off period.",
                  form: (
                    <ActionForm
                      label="Refresh roster"
                      onSave={async () => {
                        await save({ action: "refreshRoster" });
                        close();
                      }}
                    >
                      <p className="text-sm text-muted-foreground">
                        Recorded timesheets stay with their roster members.
                      </p>
                    </ActionForm>
                  ),
                })
              }
            >
              <RefreshCw className="size-4" /> Refresh roster
            </Button>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2 rounded-md bg-muted/50 p-3 text-sm sm:grid-cols-4">
          {[
            ["Total Manpower", count.total],
            ["Received", `${count.received} · ${count.submissionRate}%`],
            [
              "Pending",
              `${count.pending} · ${percent(count.pending, count.total)}%`,
            ],
            [
              "Overdue",
              `${count.overdue} · ${percent(count.overdue, count.total)}%`,
            ],
          ].map(([label, value]) => (
            <div key={label} className="space-y-1">
              <p className="text-xs text-muted-foreground">{label}</p>
              <p className="font-semibold tabular-nums">{value}</p>
              {label === "Total Manpower" && count.awaiting > 0 && (
                <p className="text-xs text-muted-foreground">
                  {count.awaiting} awaiting submission
                </p>
              )}
            </div>
          ))}
        </div>
        <h3 className="text-sm font-semibold">Roster and timesheets</h3>
        {state.roster.length > 0 && (
          <Input
            type="search"
            aria-label="Search roster and timesheets"
            placeholder="Search staff ID, name or position"
            className="max-w-sm"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        )}
        {matchingRoster.length ? (
          <div className="overflow-auto">
            <table className="w-full text-sm">
              <thead className={headingClass}>
                <tr>
                  {[
                    "Staff ID",
                    "Name / Position",
                    "Received",
                    "Received date",
                    "Attachment",
                    "Status",
                    "Remarks",
                    ...(editable ? ["Actions"] : []),
                  ].map((label) => (
                    <th key={label} className={cellClass}>
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y">
                {matchingRoster.map((member) => {
                  const current =
                    state.timesheets[member.staffId] ?? emptyTimesheet;
                  return (
                    <tr key={member.staffId}>
                      <td className={cellClass}>{member.staffId}</td>
                      <td className={cellClass}>
                        {member.fullName}
                        <span className="block text-xs text-muted-foreground">
                          {member.position}
                        </span>
                      </td>
                      <td className={cellClass}>
                        <input
                          type="checkbox"
                          aria-label={`${member.fullName} received`}
                          checked={current.received}
                          disabled={!editable}
                          onChange={() => openTimesheet(current, member, true)}
                        />
                      </td>
                      <td className={cellClass}>
                        {current.receivedDate ?? "—"}
                      </td>
                      <td className={cellClass}>
                        <DocumentLink
                          details={details}
                          id={current.documentId}
                        />
                      </td>
                      <td className={cellClass}>
                        <Status
                          value={timesheetStatus(
                            current,
                            cycle.config.deadline,
                            today,
                          )}
                        />
                      </td>
                      <td className="min-w-32 whitespace-pre-wrap px-4 py-2">
                        {current.remarks || "—"}
                      </td>
                      {editable && (
                        <td className={cellClass}>
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={`Update timesheet for ${member.fullName}`}
                            onClick={() => openTimesheet(current, member)}
                          >
                            <Pencil className="size-4" /> Update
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
            {state.roster.length
              ? "No manpower matches your search."
              : "No manpower assignments overlap this cut-off period."}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
          <h3 className="text-sm font-semibold">Payroll inputs</h3>
          {editable && (
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                setEditor({
                  title: "Add payroll input",
                  form: <InputEditor stage={stage} close={close} />,
                })
              }
            >
              <Plus className="size-4" /> Add input
            </Button>
          )}
        </div>
        {Object.keys(state.inputs).length ? (
          <ul className="divide-y">
            {Object.entries(state.inputs).map(([id, entry]) => (
              <li
                key={id}
                className="flex flex-wrap items-start justify-between gap-3 py-2 text-sm"
              >
                <div>
                  <p className="font-medium">{entry.type}</p>
                  <p className="whitespace-pre-wrap text-muted-foreground">
                    {entry.remarks}
                  </p>
                  <DocumentLink details={details} id={entry.documentId} />
                  {!entry.documentId && (
                    <p className="text-xs text-muted-foreground">
                      No supporting document attached
                    </p>
                  )}
                </div>
                {editable && (
                  <div className="flex gap-2">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setEditor({
                          title: "Edit payroll input",
                          form: (
                            <InputEditor
                              stage={stage}
                              entry={entry}
                              id={id}
                              close={close}
                            />
                          ),
                        })
                      }
                    >
                      Edit
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setEditor({
                          title: "Remove payroll input",
                          description:
                            "The audit history retains the original entry.",
                          form: (
                            <ActionForm
                              label="Remove input"
                              onSave={async () => {
                                await save({ action: "removeInput", id });
                                close();
                              }}
                            >
                              <p className="text-sm">{entry.type}</p>
                            </ActionForm>
                          ),
                        })
                      }
                    >
                      Remove
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            No payroll inputs have been entered.
          </p>
        )}
        <h3 className="border-t pt-4 text-sm font-semibold">
          Pre-payroll checklist
        </h3>
        <ul className="divide-y">
          {(
            Object.entries(preChecks) as [keyof typeof preChecks, string][]
          ).map(([key, label]) => {
            const item = state.checks[key];
            const exception =
              key === "timesheets" ? state.exceptions.timesheets : undefined;
            const done =
              key === "timesheets"
                ? count.received === count.total || !!exception
                : item?.done;
            return (
              <li
                className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
                key={key}
              >
                <div>
                  <span>{label}</span>
                  {item?.remarks && (
                    <p className="whitespace-pre-wrap text-xs text-muted-foreground">
                      {item.remarks}
                    </p>
                  )}
                  {exception && (
                    <p className="text-xs text-muted-foreground">
                      Authorised exception · {exception.reason}
                    </p>
                  )}
                  <DocumentLink details={details} id={item?.documentId} />
                </div>
                <div className="flex items-center gap-2">
                  <Status value={done ? "Complete" : "Pending"} />
                  {editable && key !== "timesheets" && (
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Update ${label}`}
                      onClick={() =>
                        setEditor({
                          title: label,
                          form: (
                            <ChecklistForm
                              details={details}
                              current={item}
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
                  {key === "timesheets" &&
                    exceptionControls(stage, key, "Timesheet", setEditor)}
                </div>
              </li>
            );
          })}
        </ul>
      </Panel>
      <EditDialog editor={editor} close={close} />
    </>
  );
}
