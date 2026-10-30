import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MapPin, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useCanWrite } from "@/components/module-scope";
import { useToast } from "@/hooks/use-toast";
import {
  deleteProjectLocation,
  externalManpowerQueryKey,
  fetchExternalManpower,
  saveProjectLocation,
  type ProjectLocation,
} from "@/lib/external-manpower-api";
import {
  ConfirmDeleteDialog,
  ProjectLocationDialog,
} from "@/components/external-manpower-forms";

const th =
  "px-3 py-2.5 text-left text-[11px] font-semibold text-muted-foreground whitespace-nowrap";
const td = "px-3 py-2.5 text-xs align-top";

export default function ProjectLocationsPage() {
  const canWrite = useCanWrite();
  const { toast } = useToast();
  const qc = useQueryClient();
  // Same query as the manpower page, so a location added here shows up in the
  // Attached To list there straight away.
  const query = useQuery({
    queryKey: externalManpowerQueryKey,
    queryFn: fetchExternalManpower,
  });
  const locations = query.data?.locations ?? [];
  const headcount = useMemo(() => {
    const counts = new Map<number, number>();
    for (const p of query.data?.manpower ?? [])
      if (p.projectLocationId != null)
        counts.set(
          p.projectLocationId,
          (counts.get(p.projectLocationId) ?? 0) + 1,
        );
    return counts;
  }, [query.data]);
  const [editing, setEditing] = useState<ProjectLocation | "new" | null>(null);
  const [deleting, setDeleting] = useState<ProjectLocation | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <div className="mx-auto w-full max-w-5xl px-5 py-5 sm:px-6 space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs text-muted-foreground mb-1">
            HR Administration · External Administration
          </p>
          <h1 className="text-xl font-semibold flex items-center gap-2">
            <MapPin className="h-5 w-5 text-primary" />
            Project Locations
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Projects and locations external manpower can be attached to.
          </p>
        </div>
        <Button
          size="sm"
          disabled={!canWrite || !query.data}
          onClick={() => setEditing("new")}
        >
          <Plus className="w-4 h-4 mr-1.5" />
          Register location
        </Button>
      </header>

      <Card className="overflow-hidden">
        {query.isLoading ? (
          <p className="p-10 text-center text-sm text-muted-foreground">
            Loading…
          </p>
        ) : query.error ? (
          <p className="p-10 text-center text-sm text-destructive">
            {(query.error as Error).message}
          </p>
        ) : !locations.length ? (
          <p className="p-10 text-center text-sm text-muted-foreground">
            No project locations registered yet.
          </p>
        ) : (
          <table className="w-full">
            <thead className="bg-muted">
              <tr>
                <th className={th}>No.</th>
                <th className={th}>Project / Location</th>
                <th className={`${th} text-right`}>Manpower</th>
                <th className={th}>Remark</th>
                <th className={th}>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {locations.map((l, i) => (
                <tr key={l.id} className="hover:bg-muted/40">
                  <td className={td}>{i + 1}</td>
                  <td className={`${td} font-medium`}>{l.name}</td>
                  <td className={`${td} text-right tabular-nums`}>
                    {headcount.get(l.id) ?? 0}
                  </td>
                  <td className={`${td} text-muted-foreground`}>
                    {l.remark || "—"}
                  </td>
                  <td className={`${td} text-right`}>
                    <div className="flex justify-end gap-1">
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7"
                        disabled={!canWrite}
                        aria-label={`Edit ${l.name}`}
                        onClick={() => setEditing(l)}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7 text-destructive"
                        disabled={!canWrite || headcount.has(l.id)}
                        title={
                          headcount.has(l.id)
                            ? "Move the manpower attached here first"
                            : undefined
                        }
                        aria-label={`Delete ${l.name}`}
                        onClick={() => setDeleting(l)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      {editing && (
        <ProjectLocationDialog
          location={editing}
          busy={busy}
          onClose={() => setEditing(null)}
          onSave={async (input) => {
            setBusy(true);
            try {
              await saveProjectLocation(
                input,
                editing === "new" ? undefined : editing,
              );
              await qc.invalidateQueries({ queryKey: externalManpowerQueryKey });
              toast({
                title: editing === "new" ? "Location registered" : "Saved",
              });
              setEditing(null);
            } finally {
              setBusy(false);
            }
          }}
        />
      )}
      {deleting && (
        <ConfirmDeleteDialog
          title="Delete project location?"
          description={`${deleting.name} will be removed from the Attached To list.`}
          busy={busy}
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            setBusy(true);
            try {
              await deleteProjectLocation(deleting);
              toast({ title: "Location deleted" });
              setDeleting(null);
            } catch (e) {
              toast({
                title: "Could not delete",
                description: e instanceof Error ? e.message : undefined,
                variant: "destructive",
              });
            } finally {
              await qc.invalidateQueries({ queryKey: externalManpowerQueryKey });
              setBusy(false);
            }
          }}
        />
      )}
    </div>
  );
}
