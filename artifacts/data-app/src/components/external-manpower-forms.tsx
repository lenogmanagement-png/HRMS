import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  CONTRACT_TERMS,
  MANPOWER_LEVELS,
  ageOn,
  birthDateFromNric,
  externalManpowerInputSchema,
} from "@workspace/db/external-manpower";
import type {
  ExternalManpower,
  ExternalManpowerInput,
  ProjectLocation,
  ProjectLocationInput,
} from "@/lib/external-manpower-api";
import {
  PayrollField as Field,
  payrollSelectClass as selectClass,
} from "@/components/freelance-payroll-forms";

const MONEY_FIELDS = [
  ["Current Basic Salary (RM)", "basicSalary"],
  ["Basic EPF, Employer (RM)", "basicEpf"],
  ["Basic SOCSO, Employer (RM)", "basicSocso"],
  ["Basic EIS, Employer (RM)", "basicEis"],
  ["Other Allowances (RM)", "otherAllowances"],
] as const;

function emptyManpower(): ExternalManpowerInput {
  return {
    name: "",
    projectLocationId: null,
    contractPic: "",
    contractTerm: "CTR",
    icNumber: "",
    age: null,
    phone: "",
    position: "",
    level: "Non Executive",
    basicSalary: 0,
    basicEpf: 0,
    basicSocso: 0,
    basicEis: 0,
    otherAllowances: 0,
    contractStartDate: null,
    contractEndDate: null,
    remark: "",
  };
}

function toInput(p: ExternalManpower): ExternalManpowerInput {
  return {
    name: p.name,
    projectLocationId: p.projectLocationId,
    contractPic: p.contractPic,
    contractTerm: p.contractTerm,
    icNumber: p.icNumber,
    age: p.age,
    phone: p.phone,
    position: p.position,
    level: p.level,
    basicSalary: Number(p.basicSalary),
    basicEpf: Number(p.basicEpf),
    basicSocso: Number(p.basicSocso),
    basicEis: Number(p.basicEis),
    otherAllowances: Number(p.otherAllowances),
    contractStartDate: p.contractStartDate,
    contractEndDate: p.contractEndDate,
    remark: p.remark,
  };
}

export function ExternalManpowerDialog({
  person,
  locations,
  busy,
  onSave,
  onClose,
}: {
  person: ExternalManpower | "new";
  locations: ProjectLocation[];
  busy: boolean;
  onSave: (input: ExternalManpowerInput) => Promise<void>;
  onClose: () => void;
}) {
  const [form, setForm] = useState<ExternalManpowerInput>(() =>
    person === "new" ? emptyManpower() : toInput(person),
  );
  const [error, setError] = useState("");
  function set<K extends keyof ExternalManpowerInput>(
    key: K,
    value: ExternalManpowerInput[K],
  ) {
    setForm((f) => ({ ...f, [key]: value }));
  }
  const birth = birthDateFromNric(form.icNumber);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent className="sm:max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {person === "new" ? "Add manpower" : "Edit manpower"}
          </DialogTitle>
          <DialogDescription>
            Age is worked out from a Malaysian IC number. Enter it yourself
            only for a passport or other ID.
          </DialogDescription>
          {/* Agreed with ODOS: its claims and payroll match workers by name
              and use the IC and salary live, so these three never overwrite
              ODOS's contract records. Everything else here does. */}
          <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
            Changes to name, IC number and basic salary are sent to ODOS but do
            not change ODOS's contract records (claims and payroll). ODOS shows
            them beside its own values for review. Position, location,
            contract PIC, contract dates, phone and remark do update ODOS.
          </p>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setError("");
            // A valid NRIC carries the age, so don't keep a stale typed one.
            const input = { ...form, age: birth ? null : form.age };
            const parsed = externalManpowerInputSchema.safeParse(input);
            if (!parsed.success) {
              setError(parsed.error.issues[0]?.message ?? "Check the form.");
              return;
            }
            try {
              await onSave(parsed.data);
            } catch (e) {
              setError(
                e instanceof Error ? e.message : "Could not save manpower.",
              );
            }
          }}
        >
          <fieldset
            disabled={busy}
            className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
          >
            <Field label="Name *">
              <Input
                required
                value={form.name}
                onChange={(e) => set("name", e.target.value)}
              />
            </Field>
            <Field label="Attached To">
              <select
                className={selectClass}
                value={form.projectLocationId ?? ""}
                onChange={(e) =>
                  set(
                    "projectLocationId",
                    e.target.value ? Number(e.target.value) : null,
                  )
                }
              >
                <option value="">— Not attached —</option>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Contract PIC">
              <Input
                value={form.contractPic}
                onChange={(e) => set("contractPic", e.target.value)}
              />
            </Field>
            <Field label="Contract Term *">
              <select
                className={selectClass}
                value={form.contractTerm}
                onChange={(e) =>
                  set(
                    "contractTerm",
                    e.target.value as ExternalManpowerInput["contractTerm"],
                  )
                }
              >
                {CONTRACT_TERMS.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </Field>
            <Field label="IC Number">
              <Input
                value={form.icNumber}
                placeholder="e.g. 900101-10-1234"
                onChange={(e) => set("icNumber", e.target.value)}
              />
            </Field>
            <Field label="Age">
              {birth ? (
                <Input readOnly disabled value={ageOn(birth)} />
              ) : (
                <Input
                  type="number"
                  min={0}
                  max={120}
                  value={form.age ?? ""}
                  onChange={(e) =>
                    set(
                      "age",
                      e.target.value === "" ? null : Number(e.target.value),
                    )
                  }
                />
              )}
            </Field>
            <Field label="Phone Number">
              <Input
                type="tel"
                value={form.phone}
                onChange={(e) => set("phone", e.target.value)}
              />
            </Field>
            <Field label="Position">
              <Input
                value={form.position}
                onChange={(e) => set("position", e.target.value)}
              />
            </Field>
            <Field label="Level *">
              <select
                className={selectClass}
                value={form.level}
                onChange={(e) =>
                  set("level", e.target.value as ExternalManpowerInput["level"])
                }
              >
                {MANPOWER_LEVELS.map((l) => (
                  <option key={l}>{l}</option>
                ))}
              </select>
            </Field>
            {MONEY_FIELDS.map(([label, key]) => (
              <Field key={key} label={label}>
                <Input
                  type="number"
                  step="0.01"
                  min={0}
                  required
                  value={form[key]}
                  onChange={(e) => set(key, Number(e.target.value))}
                />
              </Field>
            ))}
            <Field label="Contract Start Date">
              <Input
                type="date"
                value={form.contractStartDate ?? ""}
                onChange={(e) =>
                  set("contractStartDate", e.target.value || null)
                }
              />
            </Field>
            <Field label="Contract End Date">
              <Input
                type="date"
                value={form.contractEndDate ?? ""}
                min={form.contractStartDate ?? undefined}
                onChange={(e) => set("contractEndDate", e.target.value || null)}
              />
            </Field>
            <div className="sm:col-span-2 lg:col-span-3">
              <Field label="Remark">
                <Textarea
                  rows={2}
                  value={form.remark}
                  onChange={(e) => set("remark", e.target.value)}
                />
              </Field>
            </div>
          </fieldset>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={onClose}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ProjectLocationDialog({
  location,
  busy,
  onSave,
  onClose,
}: {
  location: ProjectLocation | "new";
  busy: boolean;
  onSave: (input: ProjectLocationInput) => Promise<void>;
  onClose: () => void;
}) {
  const [form, setForm] = useState<ProjectLocationInput>(() =>
    location === "new"
      ? { name: "", remark: "" }
      : { name: location.name, remark: location.remark },
  );
  const [error, setError] = useState("");
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {location === "new"
              ? "Register project location"
              : "Edit project location"}
          </DialogTitle>
          <DialogDescription>
            Locations appear in the Attached To list of the manpower database.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setError("");
            try {
              await onSave(form);
            } catch (e) {
              setError(
                e instanceof Error ? e.message : "Could not save location.",
              );
            }
          }}
        >
          <fieldset disabled={busy} className="grid gap-3">
            <Field label="Project / Location Name *">
              <Input
                required
                value={form.name}
                onChange={(e) =>
                  setForm((f) => ({ ...f, name: e.target.value }))
                }
              />
            </Field>
            <Field label="Remark">
              <Textarea
                rows={2}
                value={form.remark}
                onChange={(e) =>
                  setForm((f) => ({ ...f, remark: e.target.value }))
                }
              />
            </Field>
          </fieldset>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={onClose}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ConfirmDeleteDialog({
  title,
  description,
  busy,
  onConfirm,
  onClose,
}: {
  title: string;
  description: string;
  busy: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="destructive" disabled={busy} onClick={onConfirm}>
            {busy ? "Deleting…" : "Delete"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
