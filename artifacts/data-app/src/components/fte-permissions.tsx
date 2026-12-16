import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
    "Review or return assigned summaries for one department.",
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
                    departmentId: null,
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
    data.departments.some((d) => d.id === settings.departmentId);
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
                      ? { departmentId: null }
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
            {field === "hod" && settings.hod && (
              <div className="pl-6 space-y-1">
                <p className="text-xs font-medium">Department assignment</p>
                <Select
                  disabled={locked}
                  value={valid ? String(settings.departmentId) : ""}
                  onValueChange={(v) => {
                    if (v) update({ departmentId: Number(v) });
                  }}
                >
                  <SelectTrigger aria-label="Department assignment">
                    <SelectValue placeholder="Select a department" />
                  </SelectTrigger>
                  <SelectContent>
                    {data.departments.map((d) => (
                      <SelectItem key={d.id} value={String(d.id)}>
                        {d.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {!valid && (
                  <p className="text-xs text-destructive">
                    An active department is required.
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
