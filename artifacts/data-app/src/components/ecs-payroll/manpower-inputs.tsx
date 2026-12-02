import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  payrollInputCategories,
  type ManpowerInput,
  type ManpowerInputs,
  type RosterMember,
} from "@workspace/db/ecs-payroll";
import {
  EditDialog,
  NotesField,
  type Editor,
  type SaveAction,
} from "./cycle-fields";
import { ActionForm, Field, formString, selectClass } from "./shared";

function ManpowerInputForm({
  available,
  current,
  onSave,
}: {
  available: RosterMember[];
  current?: ManpowerInput;
  onSave: (staffId: string, remarks: string) => Promise<void>;
}) {
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const results = available.filter(
    ({ staffId, fullName }) =>
      staffId.toLowerCase().includes(query) ||
      fullName.toLowerCase().includes(query),
  );
  return (
    <ActionForm
      onSave={(form) =>
        onSave(formString(form, "staffId"), formString(form, "remarks"))
      }
    >
      <Field label="Search by Staff ID or name">
        <Input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </Field>
      <Field label="Manpower">
        <select
          className={selectClass}
          name="staffId"
          defaultValue={current?.staffId ?? ""}
          required
        >
          <option value="">
            {results.length ? "Select manpower" : "No matching manpower"}
          </option>
          {results.map(({ staffId, fullName }) => (
            <option key={staffId} value={staffId}>
              {staffId} · {fullName}
            </option>
          ))}
        </select>
      </Field>
      <NotesField value={current?.remarks} />
    </ActionForm>
  );
}

export function ManpowerPayrollInputs({
  data,
  roster,
  editable,
  save,
}: {
  data?: ManpowerInputs;
  roster: RosterMember[];
  editable: boolean;
  save: SaveAction;
}) {
  const [editor, setEditor] = useState<Editor | null>(null);
  const close = () => setEditor(null);
  const entries = Object.entries(data?.entries ?? {});
  const names = new Map(
    roster.map(({ staffId, fullName }) => [staffId, fullName]),
  );

  function edit(
    category: ManpowerInput["category"],
    id?: string,
    current?: ManpowerInput,
  ) {
    const assigned = new Set(
      entries
        .filter(
          ([otherId, input]) => otherId !== id && input.category === category,
        )
        .map(([, input]) => input.staffId),
    );
    setEditor({
      title: `${id ? "Edit" : "Add"} manpower · ${category}`,
      form: (
        <ManpowerInputForm
          available={roster.filter(({ staffId }) => !assigned.has(staffId))}
          current={current}
          onSave={async (staffId, remarks) => {
            await save({
              action: "manpowerInput",
              id,
              value: { category, staffId, remarks },
            });
            close();
          }}
        />
      ),
    });
  }

  return (
    <div className="mt-2 space-y-3 border-l pl-3">
      {payrollInputCategories.map((category) => {
        const list = entries.filter(([, input]) => input.category === category);
        return (
          <div key={category} className="space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-medium">
                {category} ({list.length})
              </h3>
              {editable && (
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={`Add manpower for ${category}`}
                  disabled={list.length >= roster.length}
                  onClick={() => edit(category)}
                >
                  + Add Manpower
                </Button>
              )}
            </div>
            {list.length > 0 && (
              <ul className="divide-y">
                {list.map(([id, input]) => (
                  <li
                    key={id}
                    className="flex flex-wrap items-center justify-between gap-2 py-1.5"
                  >
                    <div>
                      <p>
                        {input.staffId} ·{" "}
                        {names.get(input.staffId) ?? "Unavailable"}
                      </p>
                      {input.remarks && (
                        <p className="whitespace-pre-wrap text-xs text-muted-foreground">
                          {input.remarks}
                        </p>
                      )}
                    </div>
                    {editable && (
                      <div className="flex gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`Edit ${input.staffId} for ${category}`}
                          onClick={() => edit(category, id, input)}
                        >
                          Edit
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`Remove ${input.staffId} from ${category}`}
                          onClick={() =>
                            setEditor({
                              title: `Remove manpower · ${category}`,
                              description: `${input.staffId} · ${names.get(input.staffId) ?? "Unavailable"}`,
                              form: (
                                <ActionForm
                                  label="Remove manpower"
                                  onSave={async () => {
                                    await save({
                                      action: "removeManpowerInput",
                                      id,
                                    });
                                    close();
                                  }}
                                >
                                  <p>
                                    Remove this manpower entry from the
                                    category?
                                  </p>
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
            )}
          </div>
        );
      })}
      {data?.noInputRequired && <p>No payroll inputs required.</p>}
      {editable && !entries.length && (
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            const confirmed = !data?.noInputRequired;
            const label = confirmed
              ? "Confirm no payroll inputs required"
              : "Clear no-input confirmation";
            setEditor({
              title: label,
              form: (
                <ActionForm
                  label={label}
                  onSave={async () => {
                    await save({ action: "noManpowerInputs", confirmed });
                    close();
                  }}
                >
                  <p>
                    {confirmed
                      ? "Confirm that no unpaid leave or advance salary deductions apply."
                      : "Clear the recorded no-input confirmation?"}
                  </p>
                </ActionForm>
              ),
            });
          }}
        >
          {data?.noInputRequired
            ? "Clear no-input confirmation"
            : "Confirm no payroll inputs required"}
        </Button>
      )}
      <EditDialog editor={editor} close={close} />
    </div>
  );
}
