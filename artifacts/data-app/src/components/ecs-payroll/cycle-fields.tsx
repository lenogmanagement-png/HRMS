import type { ReactNode } from "react";
import { FileDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type {
  Command,
  CycleDetails,
  PayrollCheck,
} from "@workspace/db/ecs-payroll";
import { ecsApi, fileAttachment, type Attachment } from "@/lib/ecs-payroll-api";
import { ActionForm, Field, formString, selectClass } from "./shared";

export type SaveAction = (
  command: Command,
  attachment?: Attachment,
) => Promise<unknown>;
export type StageProps = {
  details: CycleDetails;
  save: SaveAction;
  editable: boolean;
};
export type Editor = { title: string; description?: string; form: ReactNode };

export function EditDialog({
  editor,
  close,
}: {
  editor: Editor | null;
  close: () => void;
}) {
  return (
    <Dialog
      open={editor !== null}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="ecs-payroll-theme max-h-[90vh] overflow-auto text-foreground sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{editor?.title}</DialogTitle>
          {editor?.description && (
            <DialogDescription>{editor.description}</DialogDescription>
          )}
        </DialogHeader>
        {editor?.form}
      </DialogContent>
    </Dialog>
  );
}

export function EnumField({
  name,
  label,
  value,
  choices,
}: {
  name: string;
  label: string;
  value: string;
  choices: readonly string[];
}) {
  return (
    <Field label={label}>
      <select name={name} defaultValue={value} className={selectClass} required>
        {choices.map((choice) => (
          <option key={choice}>{choice}</option>
        ))}
      </select>
    </Field>
  );
}

export function NotesField({
  value,
  label = "Remarks",
  name = "remarks",
  required,
}: {
  value?: string;
  label?: string;
  name?: string;
  required?: boolean;
}) {
  return (
    <Field label={label}>
      <textarea
        name={name}
        className="w-full rounded-md border border-input bg-background p-2 text-sm"
        defaultValue={value}
        rows={3}
        maxLength={3000}
        required={required}
      />
    </Field>
  );
}

export function CheckField({
  name,
  label,
  value = false,
  disabled,
  onChange,
}: {
  name: string;
  label: string;
  value?: boolean;
  disabled?: boolean;
  onChange?: (value: boolean) => void;
}) {
  return (
    <label className="flex items-center gap-2 text-sm font-medium">
      <input
        type="checkbox"
        name={name}
        defaultChecked={onChange ? undefined : value}
        checked={onChange ? value : undefined}
        disabled={disabled}
        onChange={onChange ? (e) => onChange(e.target.checked) : undefined}
      />
      {label}
    </label>
  );
}

export function DocumentLink({
  details,
  id,
}: {
  details: CycleDetails;
  id?: string | null;
}) {
  if (!id) return null;
  const name =
    details.documents.find((file) => file.id === id)?.name ??
    "Download attachment";
  return (
    <a
      href={`${ecsApi}/cycles/${details.cycle.id}/documents/${id}`}
      className="inline-flex max-w-64 items-center gap-1 text-sm font-medium text-primary hover:underline"
    >
      <FileDown className="size-3.5 shrink-0" />
      <span className="truncate" title={name}>
        {name}
      </span>
    </a>
  );
}

export function AttachmentField({
  details,
  id,
  label = "Supporting attachment",
  removable = true,
  required = false,
}: {
  details: CycleDetails;
  id?: string | null;
  label?: string;
  removable?: boolean;
  required?: boolean;
}) {
  return (
    <div className="space-y-2">
      <Field label={label}>
        <Input type="file" name="attachment" required={required && !id} />
      </Field>
      {id && <DocumentLink details={details} id={id} />}
      {!!id && removable && (
        <CheckField name="clearAttachment" label="Remove current attachment" />
      )}
      <p className="text-xs text-muted-foreground">Maximum 10 MB.</p>
    </div>
  );
}
export function retainedFile(form: FormData, id?: string | null) {
  return form.has("clearAttachment") ? null : (id ?? null);
}

export function ChecklistForm({
  details,
  current,
  onSave,
}: {
  details: CycleDetails;
  current?: PayrollCheck;
  onSave: (value: PayrollCheck, file: Attachment) => Promise<unknown>;
}) {
  return (
    <ActionForm
      onSave={async (form) => {
        const attachment = await fileAttachment(form);
        await onSave(
          {
            done: form.has("done"),
            remarks: formString(form, "remarks"),
            documentId: retainedFile(form, current?.documentId),
          },
          attachment,
        );
      }}
    >
      <CheckField name="done" label="Complete" value={current?.done} />
      <NotesField value={current?.remarks} />
      <AttachmentField details={details} id={current?.documentId} />
    </ActionForm>
  );
}

export function DecisionDetails({
  value,
  accounts,
}: {
  value?: import("@workspace/db/ecs-payroll").Decision;
  accounts: CycleDetails["users"];
}) {
  if (!value) return null;
  return (
    <div className="space-y-0.5 text-xs text-muted-foreground">
      <p>
        {value.outcome ? `${value.outcome} · ` : ""}
        {accounts.find(({ id }) => id === value.userId)?.label ??
          `Account #${value.userId}`}{" "}
        ·{" "}
        {new Date(value.at).toLocaleString("en-MY", {
          timeZone: "Asia/Kuala_Lumpur",
        })}{" "}
        MYT
      </p>
      {value.reason && <p className="whitespace-pre-wrap">{value.reason}</p>}
    </div>
  );
}

export function ExceptionEditor({
  stage,
  exception,
  exceptionKey,
  close,
}: {
  stage: StageProps;
  exception?: import("@workspace/db/ecs-payroll").Decision;
  exceptionKey: Extract<Command, { action: "exception" }>["key"];
  close: () => void;
}) {
  return (
    <ActionForm
      label={exception ? "Update exception" : "Authorise exception"}
      onSave={async (form) => {
        await stage.save({
          action: "exception",
          key: exceptionKey,
          reason: formString(form, "remarks"),
        });
        close();
      }}
    >
      <NotesField label="Reason" required value={exception?.reason} />
    </ActionForm>
  );
}

export function exceptionControls(
  stage: StageProps,
  key: Extract<Command, { action: "exception" }>["key"],
  label: string,
  open: (editor: Editor | null) => void,
) {
  if (!stage.editable || !stage.details.canAuthorizeExceptions) return null;
  const exception = stage.details.cycle.state.exceptions[key];
  const close = () => open(null);
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        variant="outline"
        size="sm"
        onClick={() =>
          open({
            title: `${label} exception`,
            form: (
              <ExceptionEditor
                stage={stage}
                exception={exception}
                exceptionKey={key}
                close={close}
              />
            ),
          })
        }
      >
        {exception ? "Update exception" : "Authorise exception"}
      </Button>
      {exception && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() =>
            open({
              title: `Revoke ${label.toLowerCase()} exception`,
              form: (
                <ActionForm
                  label="Revoke exception"
                  onSave={async () => {
                    await stage.save({
                      action: "exception",
                      key,
                      reason: null,
                    });
                    close();
                  }}
                >
                  <p className="text-sm">{exception.reason}</p>
                </ActionForm>
              ),
            })
          }
        >
          Revoke exception
        </Button>
      )}
    </div>
  );
}
