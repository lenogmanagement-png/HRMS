import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import {
  AuthApiError,
  FTE_PAYROLL_DEPARTMENTS,
  adminFtePermissions,
  saveFtePermissions,
  type FtePermissions,
} from "@/lib/auth-api";
import { useToast } from "@/hooks/use-toast";

/* Admin → Users: FTE & ICS Administration access and payroll roles.
   HR prepares; each payroll department has exactly one reviewer; there is
   one CEO. Giving someone a seat that another person holds moves it. */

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
    onSuccess: () => {
      setDraft(null);
      void client.invalidateQueries({ queryKey: ["admin-fte"] });
      void client.invalidateQueries({ queryKey: ["fte-access"] });
      toast({ title: "FTE & ICS permissions saved" });
    },
  });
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
                : { mode: "none", initiator: false, ceo: false, reviewerDepartments: [] },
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
          onCheckedChange={(v) => update({ mode: v === true ? "view" : "edit" })}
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
            {error instanceof AuthApiError &&
              (error.status === 503 && error.message ? ` ${error.message}` : ` (HTTP ${error.status})`)}
            <Button type="button" variant="link" size="sm" onClick={() => void refetch()}>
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
  const otherCeos = data.ceos.filter((c) => c.id !== id);
  const conflict = settings.ceo && settings.reviewerDepartments.length > 0;
  const moves = [
    ...(settings.ceo && otherCeos.length
      ? [`The CEO role moves here from ${otherCeos.map((c) => c.name).join(", ")}.`]
      : []),
    ...settings.reviewerDepartments.flatMap((k) => {
      const seat = data.departments.find((d) => d.key === k);
      return seat?.reviewer && seat.reviewer.id !== id
        ? [`${seat.name} review moves here from ${seat.reviewer.name}.`]
        : [];
    }),
  ];
  const toggleDept = (k: string, on: boolean) =>
    update({
      reviewerDepartments: on
        ? [...settings.reviewerDepartments, k]
        : settings.reviewerDepartments.filter((x) => x !== k),
    });
  return (
    <>
      {moduleRow}
      <section className="space-y-3 border-t mt-3 pt-3">
        <h4 className="text-sm font-medium">FTE &amp; ICS Payroll Roles</h4>
        <p className="text-xs text-muted-foreground">
          {!enabled
            ? "Enable FTE & ICS Administration to assign roles. Removing access clears all roles."
            : settings.mode === "view"
              ? "View only: this person can read what their roles cover but can't act."
              : "Each payroll department has one reviewer, and there is one CEO. Nobody reviews or approves payroll they sent."}
        </p>
        <label className="flex items-start gap-2 text-sm">
          <Checkbox
            className="mt-0.5"
            disabled={locked || !enabled}
            checked={settings.initiator}
            onCheckedChange={(v) => update({ initiator: v === true })}
          />
          <span>
            HR · Payroll Initiator
            <span className="block text-xs text-muted-foreground">
              Opens monthly cycles, uploads each department's Infotech Excel and sends it for review.
            </span>
          </span>
        </label>
        <div className="space-y-1.5">
          <p className="text-sm">
            Department Reviewer
            <span className="block text-xs text-muted-foreground">
              Reviews and signs the department's payroll for both companies, or returns it to HR.
            </span>
          </p>
          <div className="grid gap-1 pl-6" role="group" aria-label="Reviewer departments">
            {FTE_PAYROLL_DEPARTMENTS.map((d) => {
              const seat = data.departments.find((x) => x.key === d.key);
              const holder = seat?.reviewer && seat.reviewer.id !== id ? seat.reviewer.name : null;
              return (
                <label key={d.key} className="flex items-center gap-2 text-sm">
                  <Checkbox
                    disabled={locked || !enabled}
                    checked={settings.reviewerDepartments.includes(d.key)}
                    onCheckedChange={(v) => toggleDept(d.key, v === true)}
                  />
                  {d.name}
                  <span className="text-xs text-muted-foreground">
                    {holder ? `· now ${holder}` : seat?.reviewer ? "" : "· no reviewer yet"}
                  </span>
                </label>
              );
            })}
          </div>
          {data.legacyDepartments.length > 0 && (
            <p className="pl-6 text-xs text-muted-foreground">
              Earlier HOD setting (HRMS departments, no longer used): {data.legacyDepartments.join(", ")}.
              Saving clears it.
            </p>
          )}
        </div>
        <label className="flex items-start gap-2 text-sm">
          <Checkbox
            className="mt-0.5"
            disabled={locked || !enabled}
            checked={settings.ceo}
            onCheckedChange={(v) => update({ ceo: v === true })}
          />
          <span>
            CEO Approver
            <span className="block text-xs text-muted-foreground">
              Signs each company's monthly payroll report, or rejects it naming the departments to correct.
              {otherCeos.length > 0 && ` Now: ${otherCeos.map((c) => c.name).join(", ")}.`}
            </span>
          </span>
        </label>
        {conflict && (
          <p role="alert" className="text-xs text-destructive">
            The CEO approves every report, so the CEO can't also review a department.
          </p>
        )}
        {draft && moves.length > 0 && !conflict && (
          <ul className="list-disc pl-5 text-xs text-amber-700 dark:text-amber-400">
            {moves.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        )}
        {isSelf ? (
          <p className="text-xs text-muted-foreground">Another administrator must manage your payroll access.</p>
        ) : (
          <Button
            size="sm"
            type="button"
            disabled={!draft || conflict || locked}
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
