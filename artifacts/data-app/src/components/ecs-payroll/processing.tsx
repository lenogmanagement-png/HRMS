import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  emptyProcessingRun,
  isDraft,
  legacyProcessingEditKeys,
  manualRunConfirmations,
  processingChecks,
  processingEditKeys,
  runCheckStatus,
  runHasHold,
  runPreparationChecks,
  runProcessingProgress,
  summaryCheckKeys,
  timesheetStatuses,
  type CycleRollup,
  type Discrepancy,
  type ProcessingCheckKey,
  type RunCalculation,
  type RunType,
} from "@workspace/db/ecs-payroll";
import { fileAttachment } from "@/lib/ecs-payroll-api";
import { ManpowerPayrollInputs } from "./manpower-inputs";
import {
  ManpowerFilters,
  ManpowerPagination,
  useManpowerFilters,
  useTimesheetRoster,
} from "./manpower-filters";
import {
  ActionForm,
  cellClass,
  Field,
  formString,
  formatCost,
  headingClass,
  Panel,
  Status,
  TextField,
} from "./shared";
import {
  AttachmentField,
  ChecklistForm,
  DecisionDetails,
  DocumentLink,
  EditDialog,
  exceptionControls,
  NotesField,
  retainedFile,
  type Editor,
  type StageProps,
} from "./cycle-fields";

type ProcessingProps = StageProps & { summary: CycleRollup; canWrite: boolean };

function ProcessingRoster({
  cycle,
}: {
  cycle: StageProps["details"]["cycle"];
}) {
  const roster = useTimesheetRoster(cycle);
  const { filters, visibleRows, pagination } = useManpowerFilters(roster);
  if (!roster.length) return null;

  return (
    <section
      aria-label="Timesheet submissions"
      className="space-y-2 border-t pt-4"
    >
      <h3 className="text-sm font-semibold">Timesheet submissions</h3>
      <ManpowerFilters
        searchLabel="Search timesheet submissions"
        statuses={timesheetStatuses}
        {...filters}
      />
      {visibleRows.length > 0 ? (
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
                  Submission status
                </th>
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
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          No manpower matches your filters.
        </p>
      )}
      <ManpowerPagination {...pagination} />
    </section>
  );
}

export function Processing(props: ProcessingProps) {
  const { config, state } = props.details.cycle;
  if (!state.processingRuns) return <RunProcessing {...props} />;
  return (
    <Panel title="Stage 2 · Payroll processing and approval" id="processing">
      <Status value={props.summary.processing.label} />
      {config.runTypes.map((type, index) => (
        <RunProcessing
          key={type}
          {...props}
          type={type}
          showDocuments={index === 0}
        />
      ))}
      <ProcessingRoster cycle={props.details.cycle} />
    </Panel>
  );
}

function RunProcessing({
  summary,
  canWrite,
  type,
  showDocuments = true,
  ...stage
}: ProcessingProps & { type?: RunType; showDocuments?: boolean }) {
  const [editor, setEditor] = useState<Editor | null>(null);
  const { details, editable, save } = stage;
  const { config, state } = details.cycle;
  const run = type
    ? (state.processingRuns?.[type] ?? emptyProcessingRun())
    : undefined;
  const workflow = run?.workflow ?? state.workflow;
  const approvedVersion = run
    ? run.approvedVersion
    : details.cycle.approvedVersion;
  const hold = !!run && runHasHold(run);
  const reviewer = details.users.find(
    ({ id }) => id === config.reviewerId,
  )?.label;
  const approver = details.users.find(
    ({ id }) => id === config.approverId,
  )?.label;
  const prepReady = summary.pre.label === "Ready";
  const canEdit =
    prepReady &&
    (run ? canWrite && details.operator && isDraft(workflow) : editable);
  const canConfirm =
    prepReady && canWrite && details.operator && run && workflow !== "Approved";
  const reviewerTurn =
    canWrite &&
    workflow === "Awaiting Reviewer" &&
    config.reviewerId === details.actorId;
  const approverTurn =
    canWrite &&
    workflow === "Awaiting Approver" &&
    config.approverId === details.actorId;
  const docsComplete =
    !!state.exceptions.documents ||
    config.requiredDocs.every((label) => Object.hasOwn(state.documents, label));
  const canSubmit =
    canEdit &&
    legacyProcessingEditKeys.every((key) => state.checks[key]?.done) &&
    docsComplete &&
    !!config.reviewerId &&
    !!config.approverId;
  const close = () => setEditor(null);
  const [exportError, setExportError] = useState<string>();
  const runProgress =
    run && type ? runProcessingProgress(type, run) : undefined;

  async function downloadSummary(
    runType: RunType,
    calculation: RunCalculation,
  ) {
    setExportError(undefined);
    try {
      const { utils, writeFile } = await import("xlsx");
      const { contractNumber, contractName, period } = details.cycle;
      const book = utils.book_new();
      const sheet = utils.aoa_to_sheet([
        ["Contract", contractNumber],
        ["Contract name", contractName],
        ["Payroll period", period],
        ["Payment run", runType],
        ["Payroll batch reference", calculation.reference],
        ["Workflow status", workflow],
        ["Approved version", approvedVersion ?? ""],
        ["Gross earnings (MYR)", calculation.earnings / 100],
        ["Deductions (MYR)", calculation.deductions / 100],
        [
          "Net payroll (MYR)",
          (calculation.earnings - calculation.deductions) / 100,
        ],
      ]);
      sheet["!cols"] = [{ wch: 26 }, { wch: 40 }];
      utils.book_append_sheet(book, sheet, "Payroll summary");
      writeFile(
        book,
        `ECS-${period}-${runType === "Basic Salary" ? "Basic-Salary" : "OT"}.xlsx`,
      );
    } catch {
      setExportError("The payroll summary could not be downloaded.");
    }
  }

  function decision(
    action: "submit" | "forward" | "return" | "approve" | "reject",
    title: string,
    required = false,
  ) {
    setEditor({
      title,
      description:
        action === "approve"
          ? type
            ? "Approval locks this run and opens its payment confirmation."
            : "Approval locks this payroll version and opens post-payroll."
          : undefined,
      form: (
        <ActionForm
          label={title}
          onSave={async (form) => {
            await save({ action, type, reason: formString(form, "remarks") });
            close();
          }}
        >
          <NotesField
            label={
              action === "reject"
                ? "Rejection reason"
                : action === "return"
                  ? "Correction remarks"
                  : "Remarks"
            }
            required={required || (!!type && action !== "submit")}
          />
        </ActionForm>
      ),
    });
  }

  function editCalculation(runType: RunType) {
    const current = run?.calculation;
    setEditor({
      title: `${runType} payroll calculation`,
      form: (
        <ActionForm
          onSave={async (form) => {
            await save(
              {
                action: "calculation",
                type: runType,
                value: {
                  reference: formString(form, "reference"),
                  earnings: Math.round(
                    Number(formString(form, "earnings")) * 100,
                  ),
                  deductions: Math.round(
                    Number(formString(form, "deductions")) * 100,
                  ),
                  documentId: retainedFile(form, current?.documentId) ?? "",
                },
              },
              await fileAttachment(form),
            );
            close();
          }}
        >
          <TextField
            label="Payroll batch reference"
            name="reference"
            value={current?.reference}
            required
          />
          <Field label="Gross earnings (MYR)">
            <Input
              name="earnings"
              type="number"
              min="0"
              max="999999999.99"
              step="0.01"
              required
              defaultValue={current && current.earnings / 100}
            />
          </Field>
          <Field label="Total deductions (MYR)">
            <Input
              name="deductions"
              type="number"
              min="0"
              max="999999999.99"
              step="0.01"
              required
              defaultValue={current ? current.deductions / 100 : 0}
            />
          </Field>
          <AttachmentField
            details={details}
            id={current?.documentId}
            label="Payroll calculation source"
            required
          />
        </ActionForm>
      ),
    });
  }

  function editDiscrepancy(
    runType: RunType,
    id?: string,
    current?: Discrepancy,
  ) {
    setEditor({
      title: id ? "Update discrepancy" : "Record discrepancy",
      description: "An unresolved discrepancy places this payment run on hold.",
      form: (
        <ActionForm
          onSave={async (form) => {
            await save(
              {
                action: "discrepancy",
                type: runType,
                id,
                value: {
                  description: formString(form, "description"),
                  resolution: formString(form, "remarks"),
                  documentId: retainedFile(form, current?.documentId),
                },
              },
              await fileAttachment(form),
            );
            close();
          }}
        >
          <NotesField
            name="description"
            label="Attendance or OT discrepancy"
            value={current?.description}
            required
          />
          <NotesField label="Resolution" value={current?.resolution} />
          <AttachmentField
            details={details}
            id={current?.documentId}
            label="Supporting evidence"
          />
        </ActionForm>
      ),
    });
  }

  function checklistRow(key: ProcessingCheckKey) {
    const label = processingChecks[key];
    const editKey = processingEditKeys.find((item) => item === key);
    const item = run
      ? editKey
        ? run.checks[editKey]
        : undefined
      : state.checks[key];
    const overtimeSummary = type === "Overtime (OT)" && key === "summaryReview";
    const calculation =
      key === "calculations" || overtimeSummary ? run?.calculation : undefined;
    const reviewed =
      key === "summaryReview" &&
      ["Awaiting Approver", "Approved", "Closed"].includes(workflow);
    const approved = key === "summaryApproval" && approvedVersion != null;
    const status =
      run && type
        ? runCheckStatus(run, key, type)
        : item?.done || reviewed || approved
          ? "Complete"
          : "Pending";

    const confirmation =
      type != null && manualRunConfirmations.some((item) => item === key);
    const canUpdate =
      editKey &&
      (confirmation ? canConfirm && !hold && status === "Pending" : canEdit);
    return (
      <li key={key} className="py-2 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p>{label}</p>
            {item?.remarks && (
              <p className="whitespace-pre-wrap text-xs text-muted-foreground">
                {item.remarks}
              </p>
            )}
            <DocumentLink details={details} id={item?.documentId} />
            {calculation && type && (
              <>
                <p className="text-xs text-muted-foreground">
                  {calculation.reference} · Net payroll{" "}
                  {formatCost(calculation.earnings - calculation.deductions)}
                </p>
                <DocumentLink details={details} id={calculation.documentId} />
                <Button
                  variant="link"
                  size="sm"
                  className="h-auto px-0"
                  onClick={() => void downloadSummary(type, calculation)}
                >
                  Download payroll summary
                </Button>
              </>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Status value={status} />
            {canEdit &&
              overtimeSummary &&
              run?.checks.attendance?.done &&
              run.checks.ot?.done &&
              !hold && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => editCalculation(type)}
                >
                  Update payroll totals
                </Button>
              )}
            {canUpdate && (
              <Button
                variant="ghost"
                size="sm"
                aria-label={`Update ${label}`}
                onClick={() => {
                  if (confirmation) {
                    setEditor({
                      title: label,
                      form: (
                        <ActionForm
                          label="Mark complete"
                          onSave={async () => {
                            await save({
                              action: "check",
                              key: editKey,
                              type,
                              value: {
                                done: true,
                                remarks: "",
                                documentId: null,
                              },
                            });
                            close();
                          }}
                        >
                          <p className="text-sm">
                            Confirm that this checklist item is complete.
                          </p>
                        </ActionForm>
                      ),
                    });
                    return;
                  }
                  setEditor({
                    title: label,
                    form: (
                      <ChecklistForm
                        details={details}
                        current={item}
                        onSave={async (value, file) => {
                          await save(
                            { action: "check", key: editKey, type, value },
                            file,
                          );
                          close();
                        }}
                      />
                    ),
                  });
                }}
              >
                Update
              </Button>
            )}
          </div>
        </div>
        {key === "payrollInputs" && (
          <ManpowerPayrollInputs
            data={run?.payrollInputs}
            roster={state.roster}
            editable={canEdit && !hold}
            save={save}
          />
        )}
      </li>
    );
  }

  return (
    <>
      <Panel
        title={type ?? "Stage 2 · Payroll processing and approval"}
        id={type ? undefined : "processing"}
      >
        <div className="flex flex-wrap items-center gap-2">
          {!type && <Status value={summary.processing.label} />}
          <Status value={hold ? "On Hold" : workflow} />
          {runProgress && (
            <span className="text-sm text-muted-foreground">
              {runProgress.done}/{runProgress.total} · {runProgress.percent}%
            </span>
          )}
          {approvedVersion && (
            <p className="text-sm text-muted-foreground">
              Approved version {approvedVersion} · Locked
            </p>
          )}
        </div>
        {!prepReady && (
          <p className="text-sm text-muted-foreground">
            Complete the pre-payroll checklist to begin processing.
          </p>
        )}
        <div className="grid gap-2 rounded-md bg-muted/50 p-3 text-sm sm:grid-cols-2">
          <div>
            <p className="text-xs text-muted-foreground">Assigned reviewer</p>
            <p className="font-medium">{reviewer ?? "Unassigned"}</p>
            <DecisionDetails
              value={run ? run.reviewer : state.reviewer}
              accounts={details.users}
            />
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Assigned approver</p>
            <p className="font-medium">{approver ?? "Unassigned"}</p>
            <DecisionDetails
              value={run ? run.approver : state.approver}
              accounts={details.users}
            />
          </div>
        </div>
        <ul className="divide-y">
          {[
            ...(type ? runPreparationChecks[type] : legacyProcessingEditKeys),
            ...summaryCheckKeys,
          ].map(checklistRow)}
        </ul>
        {exportError && (
          <p role="alert" className="text-sm text-destructive">
            {exportError}
          </p>
        )}
        {type && run && (
          <div className="space-y-2 border-t pt-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">
                Attendance and OT discrepancies
              </h3>
              {canEdit && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => editDiscrepancy(type)}
                >
                  Record discrepancy
                </Button>
              )}
            </div>
            {Object.entries(run.discrepancies).map(([id, entry]) => (
              <div
                key={id}
                className="flex flex-wrap items-center justify-between gap-2 border-t py-2 text-sm"
              >
                <div>
                  <p className="whitespace-pre-wrap">{entry.description}</p>
                  {entry.resolution && (
                    <p className="whitespace-pre-wrap text-xs text-muted-foreground">
                      {entry.resolution}
                    </p>
                  )}
                  <DocumentLink details={details} id={entry.documentId} />
                </div>
                <div className="flex items-center gap-2">
                  <Status value={entry.resolution ? "Resolved" : "On Hold"} />
                  {canEdit && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => editDiscrepancy(type, id, entry)}
                    >
                      Update discrepancy
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
        {showDocuments && config.requiredDocs.length > 0 && (
          <div className="space-y-2 border-t pt-4">
            <h3 className="text-sm font-semibold">Required documents</h3>
            <ul className="divide-y">
              {config.requiredDocs.map((label) => {
                const id = Object.hasOwn(state.documents, label)
                  ? state.documents[label]
                  : undefined;
                return (
                  <li
                    key={label}
                    className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
                  >
                    <div>
                      <p>{label}</p>
                      <DocumentLink details={details} id={id} />
                    </div>
                    {editable && prepReady && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          setEditor({
                            title: label,
                            form: (
                              <ActionForm
                                onSave={async (form) => {
                                  await save(
                                    {
                                      action: "document",
                                      label,
                                      documentId: retainedFile(form, id),
                                    },
                                    await fileAttachment(form),
                                  );
                                  close();
                                }}
                              >
                                <AttachmentField
                                  details={details}
                                  id={id}
                                  label={label}
                                  required
                                />
                              </ActionForm>
                            ),
                          })
                        }
                      >
                        {id ? "Manage attachment" : "Attach"}
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
            {state.exceptions.documents && (
              <DecisionDetails
                accounts={details.users}
                value={state.exceptions.documents}
              />
            )}
            {editable &&
              prepReady &&
              exceptionControls(
                stage,
                "documents",
                "Required document",
                setEditor,
              )}
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {!run && canEdit && (
            <Button
              disabled={!canSubmit}
              onClick={() => decision("submit", "Submit for review")}
            >
              Submit for review
            </Button>
          )}
          {reviewerTurn && (
            <>
              <Button
                onClick={() => decision("forward", "Forward to approver")}
              >
                Forward to approver
              </Button>
              <Button
                variant="outline"
                onClick={() =>
                  decision("return", "Return for correction", true)
                }
              >
                Return for correction
              </Button>
            </>
          )}
          {approverTurn && (
            <>
              <Button onClick={() => decision("approve", "Approve payroll")}>
                Approve payroll
              </Button>
              <Button
                variant="destructive"
                onClick={() => decision("reject", "Reject payroll", true)}
              >
                Reject payroll
              </Button>
            </>
          )}
        </div>
        {!type && <ProcessingRoster cycle={details.cycle} />}
      </Panel>
      <EditDialog editor={editor} close={close} />
    </>
  );
}
