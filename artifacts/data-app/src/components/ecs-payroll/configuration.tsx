import { useState } from "react";
import { Input } from "@/components/ui/input";
import { malaysiaToday } from "@workspace/db/calendar";
import {
  configSchema,
  contractDefaults,
  contractSchema,
  defaultCycleConfig,
  period,
  runTypes,
  type AccountOption,
  type ContractDefaults,
  type ContractRecord,
  type Cycle,
  type CycleConfig,
} from "@workspace/db/ecs-payroll";
import { ecsRequest } from "@/lib/ecs-payroll-api";
import {
  ActionForm,
  Field,
  formId,
  formString,
  selectClass,
  TextField,
} from "./shared";

export function AccountSelect({
  label,
  name,
  current,
  users,
  required,
}: {
  label: string;
  name: string;
  current?: number | null;
  users: AccountOption[];
  required?: boolean;
}) {
  return (
    <Field label={label}>
      <select
        name={name}
        className={selectClass}
        defaultValue={current ?? ""}
        required={required}
      >
        <option value="">Select an account</option>
        {current && !users.some(({ id }) => id === current) && (
          <option value={current}>Account #{current} (unavailable)</option>
        )}
        {users.map(({ id, label }) => (
          <option key={id} value={id}>
            {label}
          </option>
        ))}
      </select>
    </Field>
  );
}

function CommonConfig({
  initial,
  users,
}: {
  initial: ContractDefaults;
  users: AccountOption[];
}) {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <AccountSelect
          label="Reviewer"
          name="reviewerId"
          current={initial.reviewerId}
          users={users}
        />
        <AccountSelect
          label="Approver"
          name="approverId"
          current={initial.approverId}
          users={users}
        />
      </div>
      <Field label="Required documents (one name per line)">
        <textarea
          name="requiredDocs"
          rows={3}
          defaultValue={initial.requiredDocs.join("\n")}
          className="w-full rounded-md border border-input bg-background p-2 text-sm"
        />
      </Field>
    </>
  );
}
function fields(form: FormData) {
  return {
    runTypes: runTypes.filter((type) => form.has(type)),
    requiredDocs: formString(form, "requiredDocs")
      .split("\n")
      .map((label) => label.trim())
      .filter(Boolean),
    reviewerId: formId(form, "reviewerId"),
    approverId: formId(form, "approverId"),
  };
}

function RunFields({
  defaults,
  schedule,
}: {
  defaults: ContractDefaults;
  schedule?: CycleConfig["schedule"];
}) {
  const [selected, setSelected] = useState(defaults.runTypes);
  return (
    <fieldset className="space-y-2">
      <legend className="mb-2 text-sm font-medium">
        Required payment runs
      </legend>
      {runTypes.map((type) => (
        <div className="grid items-center gap-2 sm:grid-cols-2" key={type}>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              name={type}
              checked={selected.includes(type)}
              onChange={(e) =>
                setSelected(
                  e.target.checked
                    ? [...selected, type]
                    : selected.filter((value) => value !== type),
                )
              }
            />
            {type}
          </label>
          {schedule && selected.includes(type) && (
            <TextField
              label={`${type} scheduled date`}
              name={`date-${type}`}
              type="date"
              value={schedule[type] ?? ""}
              required
            />
          )}
        </div>
      ))}
    </fieldset>
  );
}

export function ContractForm({
  contract,
  users,
  onSaved,
}: {
  contract?: ContractRecord;
  users: AccountOption[];
  onSaved: () => void;
}) {
  const defaults = contract?.defaults ?? contractDefaults;
  return (
    <ActionForm
      label="Save contract"
      onSave={async (form) => {
        const value = contractSchema.parse({
          number: formString(form, "number"),
          name: formString(form, "name"),
          projectCode: formString(form, "projectCode"),
          active: form.has("active"),
          defaults: fields(form),
        });
        await ecsRequest("/contracts", "PUT", {
          contract: value,
          version: contract?.version ?? null,
        });
        onSaved();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField
          label="Contract number"
          name="number"
          value={contract?.number}
          readOnly={!!contract}
          required
        />
        <TextField
          label="Contract name"
          name="name"
          value={contract?.name}
          required
        />
        <TextField
          label="Project code"
          name="projectCode"
          value={contract?.projectCode}
        />
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            name="active"
            defaultChecked={contract?.active ?? true}
          />{" "}
          Active contract
        </label>
      </div>
      <RunFields defaults={defaults} />
      <CommonConfig initial={defaults} users={users} />
    </ActionForm>
  );
}

export function CycleConfigForm({
  contracts,
  cycle,
  users,
  onConfig,
  onCreated,
}: {
  contracts?: ContractRecord[];
  cycle?: Cycle;
  users: AccountOption[];
  onConfig?: (config: CycleConfig) => Promise<unknown>;
  onCreated?: (cycle: Cycle) => void;
}) {
  const [number, setNumber] = useState(contracts?.[0]?.number ?? "");
  const [month, setMonth] = useState(malaysiaToday().slice(0, 7));
  const contract = contracts?.find((item) => item.number === number);
  const defaultPeriod = period.safeParse(month).success
    ? month
    : malaysiaToday().slice(0, 7);
  const initial =
    cycle?.config ??
    defaultCycleConfig(defaultPeriod, contract?.defaults ?? contractDefaults);
  return (
    <ActionForm
      label={cycle ? "Save cycle settings" : "Create payroll cycle"}
      onSave={async (form) => {
        const config = configSchema.parse({
          ...fields(form),
          cutoffStart: formString(form, "cutoffStart"),
          cutoffEnd: formString(form, "cutoffEnd"),
          deadline: formString(form, "deadline"),
          schedule: Object.fromEntries(
            runTypes.flatMap((type) =>
              form.has(type) ? [[type, formString(form, `date-${type}`)]] : [],
            ),
          ),
        });
        if (onConfig) await onConfig(config);
        else {
          const created = await ecsRequest<Cycle>("/cycles", "POST", {
            contractNumber: number,
            period: month,
            config,
          });
          onCreated?.(created);
        }
      }}
    >
      {!cycle && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Contract">
            <select
              className={selectClass}
              required
              value={number}
              onChange={(e) => setNumber(e.target.value)}
            >
              <option value="">Choose a contract</option>
              {contracts?.map(({ number, name }) => (
                <option key={number} value={number}>
                  {number} · {name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Payroll period">
            <Input
              type="month"
              required
              value={month}
              onChange={(e) => setMonth(e.target.value)}
            />
          </Field>
        </div>
      )}
      <div
        key={`${cycle?.id ?? number}-${cycle?.version ?? defaultPeriod}`}
        className="space-y-4"
      >
        <div className="grid gap-3 sm:grid-cols-3">
          <TextField
            label="Cut-off start"
            name="cutoffStart"
            type="date"
            value={initial.cutoffStart}
            required
          />
          <TextField
            label="Cut-off end"
            name="cutoffEnd"
            type="date"
            value={initial.cutoffEnd}
            required
          />
          <TextField
            label="Timesheet deadline"
            name="deadline"
            type="date"
            value={initial.deadline}
            required
          />
        </div>
        <RunFields defaults={initial} schedule={initial.schedule} />
        <CommonConfig initial={initial} users={users} />
      </div>
    </ActionForm>
  );
}
