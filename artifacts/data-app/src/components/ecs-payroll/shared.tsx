import { useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { Progress } from "@workspace/db/ecs-payroll";

export const selectClass =
  "h-9 w-full rounded-md border border-input bg-background px-2 text-sm";
export const cellClass = "whitespace-nowrap px-4 py-2.5 text-left";
export const headingClass =
  "bg-muted/60 text-xs font-semibold text-muted-foreground";
const myr = new Intl.NumberFormat("en-MY", {
  style: "currency",
  currency: "MYR",
});
export const formatCost = (cents: number) => myr.format(cents / 100);

export function Field({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={cn("block space-y-1.5 text-sm font-medium", className)}>
      <span>{label}</span>
      {children}
    </label>
  );
}

export function Panel({
  title,
  children,
  id,
}: {
  title: string;
  children: ReactNode;
  id?: string;
}) {
  return (
    <Card id={id} className="scroll-mt-4 space-y-4 p-4 sm:p-5">
      <h2 className="font-semibold">{title}</h2>
      {children}
    </Card>
  );
}

export function Status({ value }: { value: string }) {
  const theme =
    /^(Closed|Approved|Ready|Ready to close|Received|Paid|Issued|Resolved|Complete)$/.test(
      value,
    )
      ? "bg-emerald-100 text-emerald-900"
      : /^(Attention Required|Overdue|On Hold|Rejected|Returned)$/.test(value)
        ? "bg-red-100 text-red-900"
        : /^(Pending|Partially Paid|Not Paid|Open)$/.test(value)
          ? "bg-amber-100 text-amber-900"
          : /^(In Progress|In Review|Awaiting .+|Reviewed|Generated)$/.test(
                value,
              )
            ? "bg-blue-100 text-blue-900"
            : "bg-muted text-muted-foreground";
  return (
    <span
      className={cn(
        "inline-block whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium",
        theme,
      )}
    >
      {value}
    </span>
  );
}

export function ProgressBar({
  label,
  value,
  color = "bg-emerald-600",
}: {
  label: string;
  value: Progress;
  color?: string;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="font-medium">{label}</span>
        <span className="tabular-nums text-muted-foreground">
          {value.done}/{value.total} · {value.percent}%
        </span>
      </div>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuenow={value.percent}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-2 overflow-hidden rounded-full bg-muted"
      >
        <div
          className={cn("h-full rounded-full", color)}
          style={{ width: `${value.percent}%` }}
        />
      </div>
    </div>
  );
}

export function ErrorText({ error }: { error: unknown }) {
  return error ? (
    <p role="alert" className="text-sm text-destructive">
      {error instanceof Error ? error.message : String(error)}
    </p>
  ) : null;
}

export const formString = (form: FormData, name: string) =>
  String(form.get(name) ?? "").trim();
export const formId = (form: FormData, name: string) =>
  Number(formString(form, name)) || null;

export function ActionForm({
  children,
  onSave,
  label = "Save",
  onCancel,
}: {
  children: ReactNode;
  onSave: (form: FormData) => Promise<unknown>;
  label?: string;
  onCancel?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError(null);
    try {
      await onSave(form);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="space-y-4">
      <fieldset disabled={busy} className="space-y-4">
        {children}
      </fieldset>
      <ErrorText error={error} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>
          {busy ? "Saving…" : label}
        </Button>
        {onCancel && (
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={onCancel}
          >
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}

export function TextField({
  label,
  name,
  value = "",
  required = false,
  type = "text",
  readOnly = false,
  max,
}: {
  label: string;
  name: string;
  value?: string;
  required?: boolean;
  type?: string;
  readOnly?: boolean;
  max?: string;
}) {
  return (
    <Field label={label}>
      <Input
        name={name}
        type={type}
        defaultValue={value}
        required={required}
        readOnly={readOnly}
        max={max}
        maxLength={200}
      />
    </Field>
  );
}
