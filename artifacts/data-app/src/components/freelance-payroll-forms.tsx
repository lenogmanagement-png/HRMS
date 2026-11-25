import { useState, type ReactNode } from "react";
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
export function PayrollEntryDialog({
  record,
  people,
  categories,
  year,
  busy,
  onSave,
  onClose,
}: {
  record: PayrollRecord | "new";
  people: Manpower[];
  categories: PayrollCategory[];
  year: number;
  busy: boolean;
  onSave: (input: PayrollInput) => Promise<void>;
  onClose: () => void;
}) {
  const existing = record === "new" ? undefined : record;
  const today = new Date().toISOString().slice(0, 10);
  const [form, setForm] = useState<PayrollInput>(() => {
    if (existing) {
      const { projectCode: _projectCode, ...editableDetails } =
        existing.details;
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
  });
  const [error, setError] = useState("");
  function set<K extends keyof PayrollInput>(key: K, value: PayrollInput[K]) {
    setForm((f) => ({ ...f, [key]: value }));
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
    key:
      | "reference"
      | "pic"
      | "name"
      | "nric"
      | "bankName"
      | "bankAccount"
      | "position",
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
            Record manpower pay and payroll period. Payment is set when creating
            a batch report. Amounts are in RM.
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
            const parsed = payrollInputSchema.safeParse(form);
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
                      setForm((f) => ({
                        ...f,
                        manpowerId: p.id,
                        name: p.name,
                        nric: p.nric,
                        bankName: p.bankName,
                        bankAccount: p.bankAccount,
                        position: p.position,
                      }));
                  }}
                  placeholder="Select manpower"
                  searchPlaceholder="Search name, NRIC or position…"
                  emptyText="No manpower matches."
                />
              </PayrollField>
              <PayrollField label="Contract / Project *">
                <select
                  required
                  className={payrollSelectClass}
                  value={form.categoryId || ""}
                  onChange={(e) => set("categoryId", Number(e.target.value))}
                >
                  <option value="">Select category</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </PayrollField>
              {text("SRF / Project Code / Ref No. *", "reference")}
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
                onChange={(e) =>
                  set("mode", e.target.value as PayrollInput["mode"])
                }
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
              {numeric("Adjustment 1 (RM)", "adjustment")}
              {numeric("Adjustment 2 (RM)", "adjustment2")}
            </div>
            <p className="text-xs text-muted-foreground">
              Enter deductions as negative amounts and additions as positive
              amounts. Hourly subtotal = rate × (1.0× hours + 1.5 × 1.5× hours +
              2 × 2.0× hours).
            </p>
            <div className="flex flex-wrap justify-between gap-3 rounded-lg bg-primary/5 border border-primary/15 p-4 text-sm">
              <span>
                Subtotal{" "}
                <strong className="ml-2">
                  {payrollMoney(amounts.subtotal)}
                </strong>
              </span>
              <span>
                Grand total{" "}
                <strong className="ml-2 text-primary text-lg">
                  {payrollMoney(amounts.grandTotal)}
                </strong>
              </span>
            </div>
            <div className="grid sm:grid-cols-2 gap-3">
              <PayrollField label="Payroll year *">
                <Input
                  required
                  type="number"
                  min={2000}
                  max={2100}
                  value={form.year}
                  onChange={(e) => set("year", Number(e.target.value))}
                />
              </PayrollField>
              <PayrollField label="Payroll month *">
                <select
                  className={payrollSelectClass}
                  value={form.month}
                  onChange={(e) => set("month", Number(e.target.value))}
                >
                  {PAYROLL_MONTHS.map((m, i) => (
                    <option key={m} value={i + 1}>
                      {m}
                    </option>
                  ))}
                </select>
              </PayrollField>
            </div>
            <PayrollField label="Remark">
              <Textarea
                maxLength={4000}
                value={form.remark}
                onChange={(e) => set("remark", e.target.value)}
              />
            </PayrollField>
          </fieldset>
          {error && (
            <p
              role="alert"
              className="text-sm text-destructive whitespace-pre-wrap"
            >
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
            <Button disabled={busy}>{busy ? "Saving…" : "Save payroll"}</Button>
          </div>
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
