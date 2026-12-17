import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  AuthApiError,
  adminFtePermissions,
  saveFtePermissions,
  type FtePermissions,
} from "@/lib/auth-api";
import { useToast } from "@/hooks/use-toast";

const roles = [
  [
    "initiator",
    "Payroll Initiator (HR / HROC)",
    "Prepare, import, submit and correct payroll summaries.",
  ],
  [
    "hod",
    "HOD Reviewer",
    "Review or return assigned summaries for assigned departments.",
  ],
  [
    "ceo",
    "CEO Approver",
    "Sign department PDFs and decide assigned monthly batches.",
  ],
] as const;

export function FtePermissionSettings({
  id,
  isSelf,
}: {
  id: number;
  isSelf: boolean;
}) {
  const client = useQueryClient();
  const { toast } = useToast();
  const key = ["admin-fte", id];
  const { data, isError, error, refetch } = useQuery({
    queryKey: key,
    queryFn: () => adminFtePermissions(id),
    retry: false,
    gcTime: 0,
  });
  const [draft, setDraft] = useState<FtePermissions | null>(null);
  const save = useMutation({
    mutationFn: (settings: FtePermissions) => saveFtePermissions(id, settings),
    onSuccess: ({ permissions }) => {
      client.setQueryData(key, { ...data, permissions });
      setDraft(null);
      toast({ title: "FTE & ICS permissions saved" });
    },
  });
  // An unavailable response is different from a confirmed empty grant.
  const settings = data && !isError ? (draft ?? data.permissions) : undefined;
  const enabled = settings?.mode === "edit" || settings?.mode === "view";
  const locked = !settings || isSelf || save.isPending;
  const update = (changes: Partial<FtePermissions>) => {
    if (settings && !locked) setDraft({ ...settings, ...changes });
  };
  const moduleRow = (
    <div className="grid grid-cols-[1fr_auto] gap-x-6 items-center">
      <label className="flex items-center gap-2 text-sm cursor-pointer">
        <Checkbox
          disabled={locked}
          className="data-[state=indeterminate]:bg-muted data-[state=indeterminate]:[&_svg]:hidden"
          checked={settings ? enabled : "indeterminate"}
          onCheckedChange={(checked) =>
            update(
              checked === true
                ? { mode: "edit" }
                : {
                    mode: "none",
                    initiator: false,
                    hod: false,
                    ceo: false,
                    departmentIds: [],
                  },
            )
          }
        />
        FTE &amp; ICS Administration
      </label>
      <div className="w-20 flex justify-center">
        <Checkbox
          aria-label="FTE & ICS Administration view only"
          disabled={locked || !enabled}
          className="data-[state=indeterminate]:bg-muted data-[state=indeterminate]:[&_svg]:hidden"
          checked={settings ? settings.mode === "view" : "indeterminate"}
          onCheckedChange={(v) =>
            update({ mode: v === true ? "view" : "edit" })
          }
        />
      </div>
    </div>
  );
  if (!settings || !data) {
    return (
      <>
        {moduleRow}
        {isError ? (
          <div role="alert" className="text-sm text-destructive">
            Unable to load FTE &amp; ICS permissions.
            {error instanceof AuthApiError && ` (HTTP ${error.status})`}
            <Button
              type="button"
              variant="link"
              size="sm"
              onClick={() => void refetch()}
            >
              Retry
            </Button>
          </div>
        ) : (
          <p role="status" className="text-xs text-muted-foreground">
            Loading FTE &amp; ICS permissions…
          </p>
        )}
      </>
    );
  }
  const valid =
    !settings.hod ||
    (settings.departmentIds.length > 0 &&
      settings.departmentIds.every((id) =>
        data.departments.some((d) => d.id === id),
      ));
  return (
    <>
      {moduleRow}
      <section className="space-y-3 border-t mt-3 pt-3">
        <h4 className="text-sm font-medium">
          FTE &amp; ICS Workflow Permissions
        </h4>
        <p className="text-xs text-muted-foreground">
          {!enabled
            ? "Enable FTE & ICS Administration to assign roles. Removing access clears all assignments."
            : settings.mode === "view"
              ? "View only limits these roles to reading assigned records."
              : "Only assigned roles can perform payroll actions. Users cannot approve their own submissions."}
        </p>
        {roles.map(([field, label, description]) => (
          <div key={field} className="space-y-2">
            <label className="flex items-start gap-2 text-sm">
              <Checkbox
                className="mt-0.5"
                disabled={locked || !enabled}
                checked={settings[field]}
                onCheckedChange={(v) =>
                  update({
                    [field]: v === true,
                    ...(field === "hod" && v !== true
                      ? { departmentIds: [] }
                      : {}),
                  })
                }
              />
              <span>
                {label}
                <span className="block text-xs text-muted-foreground">
                  {description}
                </span>
              </span>
            </label>
            {field === "hod" && (
              <div className="pl-6 space-y-1">
                <p className="text-xs font-medium">Department assignment · Multiple departments</p>
                {!settings.hod && <p className="text-xs text-muted-foreground">Enable HOD Reviewer to assign departments.</p>}
                <DepartmentPicker
                  departments={data.departments}
                  ids={settings.departmentIds}
                  disabled={locked || !settings.hod}
                  onChange={(departmentIds) => update({ departmentIds })}
                />
                {!valid && (
                  <p className="text-xs text-destructive">
                    Select at least one active department and remove any
                    inactive selections.
                  </p>
                )}
              </div>
            )}
          </div>
        ))}
        {isSelf ? (
          <p className="text-xs text-muted-foreground">
            Another administrator must manage your payroll access.
          </p>
        ) : (
          <Button
            size="sm"
            type="button"
            disabled={!draft || !valid || locked}
            onClick={() => save.mutate(settings)}
          >
            {save.isPending ? "Saving…" : "Save FTE & ICS permissions"}
          </Button>
        )}
        {save.error && (
          <p role="alert" className="text-sm text-destructive">
            {save.error.message}
          </p>
        )}
      </section>
    </>
  );
}

export function DepartmentPicker({
  departments,
  ids,
  disabled,
  onChange,
}: {
  departments: { id: number; name: string }[];
  ids: number[];
  disabled: boolean;
  onChange: (ids: number[]) => void;
}) {
  const [search, setSearch] = useState("");
  const matches = departments.filter((d) =>
    d.name.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const remove = (id: number) => onChange(ids.filter((value) => value !== id));
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1">
        {ids.map((id) => {
          const name =
            departments.find((d) => d.id === id)?.name ??
            `Inactive department #${id}`;
          return (
            <button
              type="button"
              className="rounded-full bg-secondary px-2 py-1 text-xs text-secondary-foreground hover:bg-muted"
              key={id}
              aria-label={`Remove ${name}`}
              disabled={disabled}
              onClick={() => remove(id)}
            >
              {name} ×
            </button>
          );
        })}
      </div>
      <details
        className="rounded-md border text-sm"
        onToggle={(e) => {
          if (!e.currentTarget.open) setSearch("");
        }}
      >
        <summary className="cursor-pointer px-3 py-2">
          Select departments ({ids.length})
        </summary>
        <div className="space-y-2 border-t p-2">
          <Input
            aria-label="Search departments"
            placeholder="Search departments…"
            value={search}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.preventDefault();
            }}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div
            className="max-h-44 overflow-y-auto"
            role="group"
            aria-label="Department assignment"
          >
            {matches.map((d) => (
              <label
                className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 hover:bg-muted"
                key={d.id}
              >
                <Checkbox
                  checked={ids.includes(d.id)}
                  disabled={disabled}
                  onCheckedChange={(v) =>
                    v === true
                      ? onChange([...ids, d.id].sort((a, b) => a - b))
                      : remove(d.id)
                  }
                />
                {d.name}
              </label>
            ))}
            {!matches.length && (
              <p className="p-2 text-muted-foreground">
                No matching departments
              </p>
            )}
          </div>
        </div>
      </details>
    </div>
  );
}
