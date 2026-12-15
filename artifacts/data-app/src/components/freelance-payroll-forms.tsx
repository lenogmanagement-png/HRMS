import { malaysiaToday } from "@workspace/db/calendar";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  calculatePayroll,
  isProjectCategory,
  PAYROLL_MONTHS,
  payrollInputSchema,
  newPayrollInputSchema,
  formatPayPeriod,
  payrollGroupScopeSchema,
  type PayrollGroup,
  type PayrollGroupInput,
  type PayrollGroupScope,
  projectCodeKey,
  projectCodeSchema,
  uniqueProjectCodes,
} from "@workspace/db/freelance-payroll";
import type {
  CategoryInput,
  Manpower,
  ManpowerInput,
  PayrollCategory,
  PayrollInput,
  PayrollRecord,
} from "@/lib/freelance-payroll-api";
import { SearchSelect } from "@/components/search-select";
import { useAuth } from "@/components/auth-provider";
import {
  IcpGroupSrfLink,
  IcpSrfPicker,
  IcpSrfRepeatPanel,
  useOdosSrfs,
  type IcpSrfChoice,
} from "@/components/icp-srf";
import { PayrollSrfRepeatError } from "@/lib/freelance-payroll-api";
import {
  odosSrfLabel,
  odosSrfReference,
  type IcpSrfRepeatWarning,
  type OdosSrfOption,
} from "@workspace/db/icp-srf";

export const payrollSelectClass =
  "h-9 w-full rounded-md border border-input bg-background px-3 text-sm shadow-sm focus:outline-none focus:ring-1 focus:ring-ring";
export const payrollMoney = (n: number | string) =>
  new Intl.NumberFormat("en-MY", { style: "currency", currency: "MYR" }).format(
    Number(n),
  );
export function PayrollField({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1.5 text-xs font-medium">
      <span>{label}</span>
      {children}
    </label>
  );
}
function payrollForm(year: number, existing?: PayrollRecord): PayrollInput {
  const today = malaysiaToday();

  if (existing) {
    const { projectCode: _projectCode, ...editableDetails } = existing.details;
    return editableDetails;
  }
  return {
    manpowerId: 0,
    categoryId: 0,
    reference: "",
    pic: "",
    name: "",
    nric: "",
    bankName: "",
    bankAccount: "",
    position: "",
    mode: "hourly",
    rate: 0,
    hours1: 0,
    hours15: 0,
    hours2: 0,
    lumpSum: 0,
    adjustment: 0,
    adjustment2: 0,
    remark: "",
    year,
    month: Number(today.slice(5, 7)),
  };
}

function PayrollScopeFields({
  scope,
  categories,
  referenceLocked = false,
  onChange,
}: {
  scope: PayrollGroupScope;
  categories: PayrollCategory[];
  /** The reference comes from the SRF picked in Contract Management. */
  referenceLocked?: boolean;
  onChange: (scope: PayrollGroupScope) => void;
}) {
  return (
    <div className="grid sm:grid-cols-2 gap-3">
      <PayrollField label="Contract / Project *">
        <select
          required
          className={payrollSelectClass}
          value={scope.categoryId || ""}
          onChange={(e) =>
            onChange({ ...scope, categoryId: Number(e.target.value) })
          }
        >
          <option value="">Select category</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </PayrollField>
      <PayrollField label="SRF / Project Code / Ref No. *">
        <Input
          required
          maxLength={250}
          readOnly={referenceLocked}
          title={
            referenceLocked
              ? "Taken from the SRF picked in Contract Management"
              : undefined
          }
          className={referenceLocked ? "bg-muted" : undefined}
          value={scope.reference}
          onChange={(e) => onChange({ ...scope, reference: e.target.value })}
        />
      </PayrollField>
      <PayrollField label="Payroll year *">
        <Input
          required
          type="number"
          min={2000}
          max={2100}
          value={scope.year}
          onChange={(e) => onChange({ ...scope, year: Number(e.target.value) })}
        />
      </PayrollField>
      <PayrollField label="Payroll month *">
        <select
          className={payrollSelectClass}
          value={scope.month}
          onChange={(e) =>
            onChange({ ...scope, month: Number(e.target.value) })
          }
        >
          {PAYROLL_MONTHS.map((m, i) => (
            <option key={m} value={i + 1}>
              {m}
            </option>
          ))}
        </select>
      </PayrollField>
    </div>
  );
}

function PayPeriodFields({
  form,
  required,
  onChange,
}: {
  form: PayrollInput;
  required: boolean;
  onChange: (form: PayrollInput) => void;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <PayrollField label="Pay Period Start Date">
        <Input
          type="date"
          required={required || Boolean(form.payPeriodEnd)}
          value={form.payPeriodStart ?? ""}
          onChange={(e) =>
            onChange({ ...form, payPeriodStart: e.target.value || undefined })
          }
        />
      </PayrollField>
      <PayrollField label="Pay Period End Date">
        <Input
          type="date"
          required={required || Boolean(form.payPeriodStart)}
          min={form.payPeriodStart}
          value={form.payPeriodEnd ?? ""}
          onChange={(e) =>
            onChange({ ...form, payPeriodEnd: e.target.value || undefined })
          }
        />
      </PayrollField>
    </div>
  );
}

function ManpowerPayFields({
  form,
  people,
  onChange,
}: {
  form: PayrollInput;
  people: Manpower[];
  onChange: (input: PayrollInput) => void;
}) {
  function set<K extends keyof PayrollInput>(key: K, value: PayrollInput[K]) {
    onChange({ ...form, [key]: value });
  }
  const numeric = (
    label: string,
    key:
      | "rate"
      | "hours1"
      | "hours15"
      | "hours2"
      | "lumpSum"
      | "adjustment"
      | "adjustment2",
  ) => (
    <PayrollField label={label}>
      <Input
        type="number"
        step="any"
        min={key.startsWith("adjustment") ? undefined : 0}
        required
        value={form[key]}
        onChange={(e) => set(key, Number(e.target.value))}
      />
    </PayrollField>
  );
  const text = (
    label: string,
    key: "pic" | "name" | "nric" | "bankName" | "bankAccount" | "position",
  ) => (
    <PayrollField label={label}>
      <Input
        required
        maxLength={250}
        value={form[key]}
        onChange={(e) => set(key, e.target.value)}
      />
    </PayrollField>
  );
  const amounts = calculatePayroll(form);
  return (
    <div className="space-y-4">
      <div className="grid sm:grid-cols-2 gap-3">
        <PayrollField label="Manpower *">
          <SearchSelect
            ariaLabel="Manpower"
            options={people.map((p) => ({
              value: p.id,
              label: p.name,
              detail: [p.nric, p.position].filter(Boolean).join(" · "),
            }))}
            value={form.manpowerId || null}
            onChange={(id) => {
              const p = people.find((p) => p.id === id);
              if (p)
                onChange({
                  ...form,
                  manpowerId: p.id,
                  name: p.name,
                  nric: p.nric,
                  bankName: p.bankName,
                  bankAccount: p.bankAccount,
                  position: p.position,
                });
            }}
            placeholder="Select manpower"
            searchPlaceholder="Search name, NRIC or position…"
            emptyText="No manpower matches."
          />
        </PayrollField>
        {text("PIC *", "pic")}
        <PayrollField label="Scheduled payment date">
          <Input
            aria-label="Scheduled payment date"
            type="date"
            value={form.scheduledPaymentDate ?? ""}
            onChange={(event) =>
              set("scheduledPaymentDate", event.target.value || null)
            }
          />
        </PayrollField>
      </div>
      <div className="rounded-lg border bg-muted/20 p-3 space-y-3">
        <p className="text-xs text-muted-foreground">
          These details are saved with this payroll entry. Later directory
          changes do not alter past payrolls.
        </p>
        <div className="grid sm:grid-cols-3 gap-3">
          {text("Name *", "name")}
          {text("NRIC *", "nric")}
          {text("Position *", "position")}
          {text("Bank Name *", "bankName")}
          {text("Bank Account No. *", "bankAccount")}
        </div>
      </div>
      <PayrollField label="Pay basis">
        <select
          className={payrollSelectClass}
          value={form.mode}
          onChange={(e) => set("mode", e.target.value as PayrollInput["mode"])}
        >
          <option value="hourly">Hourly</option>
          <option value="lump_sum">Lump sum</option>
        </select>
      </PayrollField>
      <div className="grid sm:grid-cols-4 gap-3">
        {form.mode === "hourly" ? (
          <>
            {numeric("Hourly rate (RM)", "rate")}
            {numeric("1.0× hours", "hours1")}
            {numeric("1.5× hours", "hours15")}
            {numeric("2.0× hours", "hours2")}
          </>
        ) : (
          numeric("Lump sum (RM)", "lumpSum")
        )}
      </div>
      <div className="grid sm:grid-cols-2 gap-3">
        <div className="space-y-3">
          {numeric("Adjustment 1 (RM)", "adjustment")}
          <PayrollField label="Adjustment 1 description">
            <Input
              maxLength={250}
              value={form.adjustmentDescription ?? ""}
              onChange={(e) => set("adjustmentDescription", e.target.value)}
            />
          </PayrollField>
        </div>
        <div className="space-y-3">
          {numeric("Adjustment 2 (RM)", "adjustment2")}
          <PayrollField label="Adjustment 2 description">
            <Input
              maxLength={250}
              value={form.adjustment2Description ?? ""}
              onChange={(e) => set("adjustment2Description", e.target.value)}
            />
          </PayrollField>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        Enter deductions as negative amounts and additions as positive amounts.
        Hourly subtotal = rate × (1.0× hours + 1.5 × 1.5× hours + 2 × 2.0×
        hours).
      </p>
      <div className="flex flex-wrap justify-between gap-3 rounded-lg bg-primary/5 border border-primary/15 p-4 text-sm">
        <span>
          Subtotal{" "}
          <strong className="ml-2">{payrollMoney(amounts.subtotal)}</strong>
        </span>
        <span>
          Grand total{" "}
          <strong className="ml-2 text-primary text-lg">
            {payrollMoney(amounts.grandTotal)}
          </strong>
        </span>
      </div>
      <PayrollField label="Remark">
        <Textarea
          maxLength={4000}
          value={form.remark}
          onChange={(e) => set("remark", e.target.value)}
        />
      </PayrollField>
    </div>
  );
}

function PayrollSaveActions({
  busy,
  onClose,
}: {
  busy: boolean;
  onClose: () => void;
}) {
  return (
    <div className="flex justify-end gap-2">
      <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
        Cancel
      </Button>
      <Button disabled={busy}>{busy ? "Saving…" : "Save payroll"}</Button>
    </div>
  );
}

/**
 * What HR chose in the first step of + New payroll: the contract, reference
 * and month, and the SRF in Contract Management (Jason, 15 Dec 2026: the
 * SRF is assigned at New payroll, before choosing single or multiple).
 */
export interface NewPayrollStart {
  scope: PayrollGroupScope;
  srfChoice: IcpSrfChoice;
  /** The SRF picked in Contract Management; null for No SRF. */
  srf: OdosSrfOption | null;
  /** The category is mapped to a Contract Management contract. */
  mapped: boolean;
  multiple: boolean;
}

function PayrollStartSummary({
  start,
  categories,
  busy,
  onBack,
}: {
  start: NewPayrollStart;
  categories: PayrollCategory[];
  busy: boolean;
  onBack?: () => void;
}) {
  const { scope, srf } = start;
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg border p-3 text-sm">
      <div className="min-w-0 space-y-0.5">
        <p className="font-semibold">{scope.reference}</p>
        <p className="text-muted-foreground">
          {categories.find(({ id }) => id === scope.categoryId)?.name} ·{" "}
          {PAYROLL_MONTHS[scope.month - 1]} {scope.year}
        </p>
        {srf ? (
          <p className="text-xs text-muted-foreground">
            SRF in Contract Management: {odosSrfLabel(srf)}
          </p>
        ) : start.mapped ? (
          <p className="text-xs text-muted-foreground">
            No SRF. This payroll cost is not sent to Contract Management.
          </p>
        ) : null}
      </div>
      {onBack && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={onBack}
        >
          Change
        </Button>
      )}
    </div>
  );
}

/**
 * First step of + New payroll: contract, reference, month and SRF, then
 * single or multiple manpower.
 */
export function NewPayrollDialog({
  categories,
  year,
  initial,
  onContinue,
  onClose,
}: {
  categories: PayrollCategory[];
  year: number;
  initial?: NewPayrollStart;
  onContinue: (start: NewPayrollStart) => void;
  onClose: () => void;
}) {
  const [scope, setScope] = useState<PayrollGroupScope>(
    () =>
      initial?.scope ?? {
        categoryId: 0,
        reference: "",
        year,
        month: Number(malaysiaToday().slice(5, 7)),
      },
  );
  const [srfChoice, setSrfChoice] = useState<IcpSrfChoice>(
    () => initial?.srfChoice ?? { mode: "srf", srfId: null },
  );
  const [srf, setSrf] = useState<OdosSrfOption | null>(initial?.srf ?? null);
  const [error, setError] = useState("");
  const srfList = useOdosSrfs(scope.categoryId);
  const mapped = Boolean(srfList.data?.mapped);
  const pickedSrf = mapped && srfChoice.mode === "srf" ? srf : null;
  function next(multiple: boolean) {
    setError("");
    if (scope.categoryId && srfList.isLoading) {
      setError("Still checking Contract Management for SRFs. Try again in a moment.");
      return;
    }
    if (mapped && srfChoice.mode === "srf" && !pickedSrf) {
      setError("Pick the SRF reference, or choose No SRF and type the reference.");
      return;
    }
    const parsed = payrollGroupScopeSchema.safeParse(scope);
    if (!parsed.success) {
      setError(
        "Select a contract or project and enter a valid reference and payroll month.",
      );
      return;
    }
    onContinue({
      scope: parsed.data,
      srfChoice,
      srf: pickedSrf,
      mapped,
      multiple,
    });
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="sm:max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>New payroll</DialogTitle>
          <DialogDescription>
            Choose the contract, payroll month and SRF first, then how many
            manpower to enter.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <PayrollScopeFields
            scope={scope}
            categories={categories}
            referenceLocked={Boolean(pickedSrf)}
            onChange={(next) => {
              setError("");
              if (next.categoryId !== scope.categoryId) {
                setSrfChoice({ mode: "srf", srfId: null });
                setSrf(null);
                if (pickedSrf) next = { ...next, reference: "" };
              }
              setScope(next);
            }}
          />
          <IcpSrfPicker
            categoryId={scope.categoryId}
            choice={srfChoice}
            onChange={(choice, picked) => {
              setError("");
              setSrfChoice(choice);
              setSrf(picked);
              if (picked)
                setScope((s) => ({ ...s, reference: odosSrfReference(picked) }));
              else if (pickedSrf) setScope((s) => ({ ...s, reference: "" }));
            }}
          />
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="button" variant="outline" onClick={() => next(true)}>
              Multiple manpower
            </Button>
            <Button type="button" onClick={() => next(false)}>
              Single manpower
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function PayrollEntryDialog({
  record,
  people,
  categories,
  year,
  busy,
  start,
  onBack,
  onSave,
  onClose,
}: {
  record: PayrollRecord | "new";
  people: Manpower[];
  categories: PayrollCategory[];
  year: number;
  busy: boolean;
  /** Chosen in the first step of + New payroll (new entries only). */
  start?: NewPayrollStart;
  onBack?: () => void;
  onSave: (input: PayrollInput) => Promise<void>;
  onClose: () => void;
}) {
  const existing = record === "new" ? undefined : record;
  const fixedStart = existing ? undefined : start;
  const [form, setForm] = useState(() => ({
    ...payrollForm(year, existing),
    ...fixedStart?.scope,
  }));
  const [error, setError] = useState("");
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
            {existing ? "Edit payroll entry" : "New payroll entry"}
          </DialogTitle>
          <DialogDescription>
            Choose the payroll month for reporting and enter the working dates
            covered by the timesheet. Amounts are in RM.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-5"
          onSubmit={async (e) => {
            e.preventDefault();
            setError("");
            if (!form.manpowerId) {
              setError("Select the manpower this payroll is for.");
              return;
            }
            const schema =
              !existing || existing.details.payPeriodStart
                ? newPayrollInputSchema
                : payrollInputSchema;
            const parsed = schema.safeParse(form);
            if (!parsed.success) {
              setError(
                parsed.error.issues
                  .map((i) => `${i.path.join(".")}: ${i.message}`)
                  .join(" "),
              );
              return;
            }
            try {
              await onSave(parsed.data);
            } catch (e) {
              setError(
                e instanceof Error ? e.message : "Could not save payroll.",
              );
            }
          }}
        >
          <fieldset disabled={busy} className="space-y-5 disabled:opacity-60">
            {fixedStart ? (
              <PayrollStartSummary
                start={fixedStart}
                categories={categories}
                busy={busy}
                onBack={onBack}
              />
            ) : (
              <PayrollScopeFields
                scope={form}
                categories={categories}
                onChange={(scope) => setForm((form) => ({ ...form, ...scope }))}
              />
            )}
            <PayPeriodFields
              form={form}
              required={!existing || Boolean(existing.details.payPeriodStart)}
              onChange={setForm}
            />
            <ManpowerPayFields form={form} people={people} onChange={setForm} />
          </fieldset>
          {error && (
            <p
              role="alert"
              className="text-sm text-destructive whitespace-pre-wrap"
            >
              {error}
            </p>
          )}
          <PayrollSaveActions busy={busy} onClose={onClose} />
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function PayrollGroupDialog({
  group,
  groups,
  records,
  people,
  categories,
  year,
  busy,
  start,
  onBack,
  onOpenGroup,
  onSave,
  onClose,
}: {
  group?: PayrollGroup;
  groups: PayrollGroup[];
  records: PayrollRecord[];
  people: Manpower[];
  categories: PayrollCategory[];
  year: number;
  busy: boolean;
  /**
   * Chosen in the first step of + New payroll (new groups only). A single
   * manpower with an SRF is saved as a group of one, since the SRF link
   * sits on the group.
   */
  start?: NewPayrollStart;
  onBack?: () => void;
  onOpenGroup: (group: PayrollGroup) => void;
  onSave: (payload: PayrollGroupInput) => Promise<void>;
  onClose: () => void;
}) {
  const fixedStart = group ? undefined : start;
  const single = Boolean(fixedStart && !fixedStart.multiple);
  const [scope, setScope] = useState<PayrollGroupScope>(
    () =>
      fixedStart?.scope ?? {
        categoryId: group?.categoryId ?? 0,
        reference: group?.reference ?? "",
        year: group?.year ?? year,
        month: group?.month ?? new Date().getMonth() + 1,
      },
  );
  const [original] = useState(records);
  const [rows, setRows] = useState(() =>
    records.length
      ? records.map((record, index) => ({
          key: index,
          record: record as PayrollRecord | undefined,
          form: payrollForm(year, record),
          expanded: false,
          removed: false,
        }))
      : [
          {
            key: 0,
            record: undefined,
            form: payrollForm(year),
            expanded: true,
            removed: false,
          },
        ],
  );
  const nextKey = useRef(rows.length);
  const [error, setError] = useState("");
  const { user } = useAuth();
  // SRF in Contract Management, for new groups in a mapped category.
  // Picking one is optional: No SRF keeps the typed reference (Jason,
  // 15 Dec 2026).
  const [srfChoice, setSrfChoice] = useState<IcpSrfChoice>(
    () => fixedStart?.srfChoice ?? { mode: "srf", srfId: null },
  );
  const [srfWarning, setSrfWarning] = useState<{
    warning: IcpSrfRepeatWarning;
    payload: PayrollGroupInput;
  } | null>(null);
  const srfList = useOdosSrfs(group || fixedStart ? 0 : scope.categoryId);
  const srfOffered = !group && !fixedStart && Boolean(srfList.data?.mapped);
  const pickedSrfId = fixedStart
    ? (fixedStart.srf?.id ?? null)
    : srfOffered && srfChoice.mode === "srf"
      ? srfChoice.srfId
      : null;
  const matchingGroup =
    !group &&
    groups.find(
      (candidate) =>
        candidate.categoryId === scope.categoryId &&
        candidate.year === scope.year &&
        candidate.month === scope.month &&
        projectCodeKey(candidate.reference) === projectCodeKey(scope.reference),
    );
  const removedCount = rows.filter((row) => row.record && row.removed).length;
  const activeRows = rows.filter((row) => !row.removed);
  function updateRow(key: number, change: Partial<(typeof rows)[number]>) {
    setRows((rows) =>
      rows.map((row) => (row.key === key ? { ...row, ...change } : row)),
    );
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    if (srfOffered && srfChoice.mode === "srf" && !srfChoice.srfId) {
      setError("Pick the SRF reference, or choose No SRF and type the reference.");
      return;
    }
    const shared = payrollGroupScopeSchema.safeParse(scope);
    if (!shared.success) {
      setError(
        "Select a contract or project and enter a valid reference and payroll month.",
      );
      return;
    }
    const entries: PayrollGroupInput["entries"] = [];
    for (const [index, row] of activeRows.entries()) {
      const schema =
        !row.record || row.record.details.payPeriodStart
          ? newPayrollInputSchema
          : payrollInputSchema;
      const parsed = schema.safeParse({
        ...row.form,
        ...shared.data,
      });
      if (!parsed.success) {
        updateRow(row.key, { expanded: true });
        setError(
          `Manpower ${index + 1}${row.form.name ? ` (${row.form.name})` : ""}. Check the required details and amounts. ${parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join(" ")}`,
        );
        return;
      }
      entries.push({ id: row.record?.id, input: parsed.data });
    }
    await save({
      scope: shared.data,
      entries,
      ...(group
        ? { base: original.map(({ id, version }) => ({ id, version })) }
        : {}),
      ...(pickedSrfId ? { srf: { id: pickedSrfId } } : {}),
    });
  }
  async function save(payload: PayrollGroupInput) {
    try {
      await onSave(payload);
      setSrfWarning(null);
    } catch (error) {
      if (error instanceof PayrollSrfRepeatError) {
        setSrfWarning({ warning: error.warning, payload });
        return;
      }
      setSrfWarning(null);
      setError(
        error instanceof Error
          ? error.message
          : "Could not save the payroll group.",
      );
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent className="sm:max-w-4xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {group
              ? "Edit payroll group"
              : single
                ? "New payroll entry"
                : "New payroll group"}
          </DialogTitle>
          <DialogDescription>
            {single
              ? "Saved as a payroll group of one, so its cost reaches the SRF in Contract Management. Amounts are in RM."
              : "Save individual payroll entries for manpower who share a contract, reference and period."}
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-4" noValidate onSubmit={submit}>
          {group ? (
            <>
              <div className="rounded-lg border p-3 text-sm">
                <p className="font-semibold">{scope.reference}</p>
                <p className="text-muted-foreground">
                  {categories.find(({ id }) => id === scope.categoryId)?.name} ·{" "}
                  {PAYROLL_MONTHS[scope.month - 1]} {scope.year}
                </p>
              </div>
              <IcpGroupSrfLink
                groupId={group.id}
                categoryId={group.categoryId}
                current={group.odosSrf}
                canEdit={Boolean(user?.isPayrollHr) && !busy}
              />
            </>
          ) : fixedStart ? (
            <PayrollStartSummary
              start={fixedStart}
              categories={categories}
              busy={busy}
              onBack={onBack}
            />
          ) : (
            <fieldset disabled={busy} className="space-y-3">
              <PayrollScopeFields
                scope={scope}
                categories={categories}
                referenceLocked={Boolean(pickedSrfId)}
                onChange={(next) => {
                  if (next.categoryId !== scope.categoryId) {
                    setSrfChoice({ mode: "srf", srfId: null });
                    setSrfWarning(null);
                    if (pickedSrfId) next = { ...next, reference: "" };
                  }
                  setScope(next);
                }}
              />
              <IcpSrfPicker
                categoryId={scope.categoryId}
                choice={srfChoice}
                disabled={busy}
                onChange={(choice, srf) => {
                  setSrfChoice(choice);
                  setSrfWarning(null);
                  if (srf)
                    setScope((s) => ({ ...s, reference: odosSrfReference(srf) }));
                  else if (pickedSrfId)
                    setScope((s) => ({ ...s, reference: "" }));
                }}
              />
            </fieldset>
          )}
          {matchingGroup ? (
            <div className="flex flex-wrap items-center gap-3 rounded-lg border p-3 text-sm">
              <p>
                A payroll group already exists for this contract, reference and
                period.
              </p>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenGroup(matchingGroup)}
              >
                Open existing group
              </Button>
            </div>
          ) : (
            <fieldset className="space-y-3" disabled={busy}>
              {rows.map((row, index) => {
                const { record, form } = row;
                const paid = record?.workbookPayment?.status === "DONE";
                const locked =
                  paid || Boolean(record?.batchId && !record.recoverable);
                // A single entry keeps its one row; Cancel discards it.
                const removable = !paid && !record?.batchId && !single;
                const label = form.name || `Manpower ${index + 1}`;
                return (
                  <section key={row.key} className="rounded-lg border">
                    <div className="flex items-center gap-2 p-2">
                      <Button
                        type="button"
                        variant="ghost"
                        disabled={row.removed}
                        aria-expanded={row.expanded && !row.removed}
                        onClick={() =>
                          updateRow(row.key, { expanded: !row.expanded })
                        }
                        className="min-w-0 flex-1 justify-start"
                      >
                        <ChevronDown
                          className={row.expanded ? "" : "-rotate-90"}
                        />
                        <span className="truncate">{label}</span>
                      </Button>
                      {!row.removed && form.scheduledPaymentDate && (
                        <span className="text-xs text-muted-foreground">
                          {form.scheduledPaymentDate}
                        </span>
                      )}
                      {row.removed ? (
                        <span className="text-sm text-destructive">
                          Pending removal
                        </span>
                      ) : (
                        <span className="text-sm tabular-nums">
                          {payrollMoney(calculatePayroll(form).grandTotal)}
                        </span>
                      )}
                      {removable && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          aria-label={`${row.removed ? "Undo removal of" : "Remove"} ${label}`}
                          onClick={() => {
                            if (record)
                              updateRow(row.key, { removed: !row.removed });
                            else
                              setRows((rows) =>
                                rows.filter(({ key }) => key !== row.key),
                              );
                          }}
                        >
                          {row.removed ? "Undo" : "Remove"}
                        </Button>
                      )}
                    </div>
                    {!row.removed && (locked || record?.recoverable) && (
                      <p className="px-3 pb-2 text-xs text-muted-foreground">
                        {locked
                          ? "Locked by a payment batch or recorded payment."
                          : "The rejected report keeps its snapshot. Resubmit it through the existing correction workflow after editing."}
                      </p>
                    )}
                    {!row.removed && !row.expanded && (
                      <p className="px-3 pb-2 text-xs text-muted-foreground">
                        Pay Period {formatPayPeriod(form)}
                      </p>
                    )}
                    {!row.removed && row.expanded && (
                      <fieldset
                        disabled={locked}
                        className="space-y-4 border-t p-3"
                      >
                        <PayPeriodFields
                          form={form}
                          required={
                            !record || Boolean(record.details.payPeriodStart)
                          }
                          onChange={(form) => updateRow(row.key, { form })}
                        />
                        <ManpowerPayFields
                          form={form}
                          people={people}
                          onChange={(form) => updateRow(row.key, { form })}
                        />
                      </fieldset>
                    )}
                  </section>
                );
              })}
              {!single && (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  const key = nextKey.current++;
                  setRows((rows) => [
                    ...rows.map((row) => ({ ...row, expanded: false })),
                    {
                      key,
                      record: undefined,
                      form: payrollForm(year),
                      expanded: true,
                      removed: false,
                    },
                  ]);
                }}
              >
                Add manpower
              </Button>
              )}
            </fieldset>
          )}
          {removedCount > 0 && (
            <p className="text-sm text-destructive">
              Saving will delete {removedCount}{" "}
              {removedCount === 1 ? "entry" : "entries"} from the Payroll
              Register.
              {!activeRows.length && " This will also remove the group."}
            </p>
          )}
          {error && (
            <p
              role="alert"
              className="text-sm text-destructive whitespace-pre-wrap"
            >
              {error}
            </p>
          )}
          {srfWarning && (
            <IcpSrfRepeatPanel
              warning={srfWarning.warning}
              busy={busy}
              onCancel={() => setSrfWarning(null)}
              onConfirm={() =>
                save({
                  ...srfWarning.payload,
                  srfRepeatConfirmation: srfWarning.warning.token,
                })
              }
            />
          )}
          {srfWarning ? null : !matchingGroup && (group || activeRows.length > 0) ? (
            <PayrollSaveActions busy={busy} onClose={onClose} />
          ) : (
            <div className="flex justify-end">
              <Button type="button" variant="outline" onClick={onClose}>
                Cancel
              </Button>
            </div>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ManpowerDialog({
  person,
  busy,
  onSave,
  onClose,
}: {
  person: Manpower | "new";
  busy: boolean;
  onSave: (p: ManpowerInput) => Promise<void>;
  onClose: () => void;
}) {
  const [form, setForm] = useState<ManpowerInput>(
    person === "new"
      ? {
          name: "",
          nric: "",
          bankName: "",
          bankAccount: "",
          position: "",
          remark: "",
        }
      : person,
  );
  const [error, setError] = useState("");
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {person === "new" ? "Add manpower" : "Edit manpower"}
          </DialogTitle>
          <DialogDescription>
            Store contractor and bank details for quick payroll entry. Account
            numbers are kept as text to preserve leading zeros.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setError("");
            try {
              const { name, nric, bankName, bankAccount, position, remark } =
                form;
              await onSave({
                name,
                nric,
                bankName,
                bankAccount,
                position,
                remark,
              });
            } catch (e) {
              setError(
                e instanceof Error ? e.message : "Could not save manpower.",
              );
            }
          }}
        >
          <fieldset disabled={busy} className="grid sm:grid-cols-2 gap-3">
            {(
              [
                ["Name *", "name"],
                ["NRIC", "nric"],
                ["Bank Name", "bankName"],
                ["Bank Account No.", "bankAccount"],
                ["Position", "position"],
              ] as const
            ).map(([label, key]) => (
              <PayrollField key={key} label={label}>
                <Input
                  required={key === "name"}
                  maxLength={250}
                  value={form[key]}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, [key]: e.target.value }))
                  }
                />
              </PayrollField>
            ))}
            <PayrollField label="Remark">
              <Textarea
                maxLength={4000}
                value={form.remark}
                onChange={(e) =>
                  setForm((f) => ({ ...f, remark: e.target.value }))
                }
              />
            </PayrollField>
          </fieldset>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={onClose}
            >
              Cancel
            </Button>
            <Button disabled={busy}>
              {busy ? "Saving…" : "Save manpower"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function CategoryDialog({
  category,
  detectedCodes,
  busy,
  onSave,
  onClose,
}: {
  category: PayrollCategory | "new";
  detectedCodes: string[];
  busy: boolean;
  onSave: (p: CategoryInput) => Promise<void>;
  onClose: () => void;
}) {
  const [form, setForm] = useState<CategoryInput>(
    category === "new" ? { name: "", department: "" } : category,
  );
  const [error, setError] = useState("");
  const [codeText, setCodeText] = useState("");
  const isProject = isProjectCategory(form);
  const selectedCodes = form.projectCodes ?? [];
  const selectedKeys = new Set(selectedCodes.map(projectCodeKey));

  function collectProjectCodes() {
    const entries = uniqueProjectCodes(codeText.split(/[,\n]/));
    for (const entry of entries) projectCodeSchema.parse(entry);
    return uniqueProjectCodes([...selectedCodes, ...entries]);
  }

  function addProjectCodes() {
    try {
      setForm({ ...form, projectCodes: collectProjectCodes() });
      setCodeText("");
      setError("");
    } catch {
      setError(
        "Each Project Code must be 250 characters or fewer and cannot be a placeholder.",
      );
    }
  }

  function toggleProjectCode(code: string, checked: boolean) {
    setForm((f) => ({
      ...f,
      projectCodes: checked
        ? uniqueProjectCodes([...(f.projectCodes ?? []), code])
        : f.projectCodes?.filter(
            (value) => projectCodeKey(value) !== projectCodeKey(code),
          ),
    }));
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {category === "new"
              ? "Add contract / project category"
              : "Edit category"}
          </DialogTitle>
          <DialogDescription>
            Maintain the dropdown options used by payroll. Past payroll entries
            retain the category name used when saved.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setError("");
            let projectCodes: string[] | undefined;
            if (isProject) {
              try {
                projectCodes = collectProjectCodes();
              } catch {
                setError(
                  "Each Project Code must be 250 characters or fewer and cannot be a placeholder.",
                );
                return;
              }
            }
            try {
              await onSave({
                name: form.name,
                department: form.department,
                ...(isProject ? { isProject: true, projectCodes } : {}),
              });
            } catch (e) {
              setError(
                e instanceof Error ? e.message : "Could not save category.",
              );
            }
          }}
        >
          <PayrollField label="Category name *">
            <Input
              required
              maxLength={250}
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            />
          </PayrollField>
          <PayrollField label="Department in charge *">
            <Input
              required
              maxLength={250}
              value={form.department}
              onChange={(e) =>
                setForm((f) => ({ ...f, department: e.target.value }))
              }
            />
          </PayrollField>
          {category === "new" && (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={isProject}
                disabled={["project", "miscellaneous"].includes(
                  form.name.trim().toLowerCase(),
                )}
                onChange={(e) =>
                  setForm((f) => ({ ...f, isProject: e.target.checked }))
                }
              />
              Project category
            </label>
          )}
          {isProject && (
            <fieldset className="min-w-0 space-y-2">
              <legend className="mb-1 text-xs font-medium">
                Project Codes
              </legend>
              <Textarea
                aria-label="Add Project Codes"
                aria-describedby="project-code-entry-hint"
                value={codeText}
                onChange={(e) => setCodeText(e.target.value)}
                rows={3}
                placeholder="Enter or paste Project Codes"
                disabled={busy}
              />
              <p
                id="project-code-entry-hint"
                className="text-xs text-muted-foreground"
              >
                Separate codes with a comma or put each code on its own line.
              </p>
              <Button
                type="button"
                variant="outline"
                disabled={busy || !codeText.trim()}
                onClick={addProjectCodes}
              >
                Add codes
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    className="ml-2"
                    aria-label="Choose detected Project Codes"
                    disabled={busy}
                  >
                    Choose detected codes
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="start"
                  className="max-h-64 min-w-52 overflow-y-auto"
                >
                  {!detectedCodes.length && (
                    <p className="px-2 py-1.5 text-xs text-muted-foreground">
                      No codes detected from imports yet.
                    </p>
                  )}
                  {detectedCodes.map((code) => (
                    <DropdownMenuCheckboxItem
                      key={code}
                      checked={selectedKeys.has(projectCodeKey(code))}
                      onSelect={(e) => e.preventDefault()}
                      onCheckedChange={(checked) =>
                        toggleProjectCode(code, checked)
                      }
                    >
                      {code}
                    </DropdownMenuCheckboxItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              {selectedCodes.length > 0 && (
                <ul
                  aria-label="Assigned Project Codes"
                  className="flex max-h-36 flex-wrap gap-2 overflow-y-auto"
                >
                  {selectedCodes.map((code) => (
                    <li
                      key={projectCodeKey(code)}
                      className="inline-flex max-w-full items-center gap-2 rounded border px-2 text-xs"
                    >
                      <span className="break-all">{code}</span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 shrink-0 px-1"
                        aria-label={`Remove ${code}`}
                        disabled={busy}
                        onClick={() => toggleProjectCode(code, false)}
                      >
                        ×
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </fieldset>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={onClose}
            >
              Cancel
            </Button>
            <Button disabled={busy}>
              {busy ? "Saving…" : "Save category"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
