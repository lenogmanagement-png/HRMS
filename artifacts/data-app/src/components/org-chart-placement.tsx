import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { OrgNode } from "@workspace/db/org-chart";
import { NEEDS_PLACEMENT_ID } from "@workspace/db/org-chart";
import { useCanWrite } from "./module-scope";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { proposeOrgChange, reviewOrgChange } from "@/lib/org-chart-api";
import { managerChoices, placementOperations } from "@/lib/org-chart-placement";

const selectClass =
  "h-10 w-full min-w-0 rounded-lg border bg-background px-3 text-sm";
const describe = (n: OrgNode) =>
  [
    n.occupants.map((e) => e.fullName).join(", ") || "Vacant",
    n.title,
    n.occupants[0]?.gradeCode,
    n.departmentName,
  ]
    .filter(Boolean)
    .join(" · ");

/** HR Admin only: change a card's title and reporting line; saves at once. */
export function OrgPlacementEditor({
  node,
  all,
  version,
  onSaved,
}: {
  node: OrgNode;
  all: OrgNode[];
  version: number;
  onSaved: () => void;
}) {
  const queryClient = useQueryClient();
  const canWrite = useCanWrite();
  const tied = (node.coParentIds ?? [])
    .map((id) => all.find((n) => n.id === id))
    .filter((n): n is OrgNode => !!n);
  const [title, setTitle] = useState(node.title);
  const [parentId, setParentId] = useState(
    node.parentId === NEEDS_PLACEMENT_ID ? "" : (node.parentId ?? "top"),
  );
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const choices = useMemo(
    () =>
      managerChoices(all, node.id).sort(
        (a, b) =>
          (a.departmentName ?? "").localeCompare(b.departmentName ?? "") ||
          describe(a).localeCompare(describe(b)),
      ),
    [all, node.id],
  );
  // Auto placed managers above the chosen one are saved in the same change.
  const alsoSaved: OrgNode[] = [];
  for (
    let n = all.find((x) => x.id === parentId);
    n?.autoPlaced && n.id !== NEEDS_PLACEMENT_ID && alsoSaved.length < 50;
    n = all.find((x) => x.id === n!.parentId)
  )
    alsoSaved.push(n);
  if (!canWrite || node.id === NEEDS_PLACEMENT_ID) return null;
  const parent = all.find((n) => n.id === node.parentId);
  const unchanged =
    title.trim() === node.title &&
    (parentId === "top" ? null : parentId) === node.parentId &&
    !node.autoPlaced;
  async function save() {
    setBusy(true);
    setError("");
    try {
      if (!parentId) throw Error("Choose who this person reports to.");
      const operations = placementOperations(all, node.id, {
        title,
        parentId: parentId === "top" ? null : parentId,
      });
      const change = await proposeOrgChange(
        `Chart placement: ${node.occupants.map((e) => e.fullName).join(", ") || node.title}`,
        version,
        operations,
      );
      await reviewOrgChange(change.id, "approve");
      await queryClient.invalidateQueries({
        queryKey: ["hrms-organisation-chart"],
      });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="mt-4 space-y-3 rounded-xl border bg-muted/40 p-4"
      data-placement-editor
    >
      <div>
        <h3 className="text-sm font-semibold">Edit placement (HR Admin)</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          {node.autoPlaced
            ? node.parentId === NEEDS_PLACEMENT_ID
              ? "This person has no grade or department yet, so the chart could not work out a manager. Choose one."
              : `Reporting line set automatically from department and grade${parent ? `: ${describe(parent)}` : ""}. Check it and save.`
            : "Saved position. Changes apply at once."}
        </p>
        {tied.length > 0 && (
          <p
            role="note"
            className="mt-2 rounded-md bg-amber-100 px-3 py-2 text-xs text-amber-900"
          >
            {tied.length + 1} people at the next grade up tie as this person's
            manager:{" "}
            {[parent, ...tied]
              .filter(Boolean)
              .map((n) => describe(n!))
              .join("; ")}
            . Pick one below.
          </p>
        )}
      </div>
      <div>
        <Label htmlFor="placement-title" className="mb-1 block text-xs">
          Position title
        </Label>
        <Input
          id="placement-title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </div>
      <div>
        <Label htmlFor="placement-parent" className="mb-1 block text-xs">
          Reports to
        </Label>
        <select
          id="placement-parent"
          className={selectClass}
          value={parentId}
          onChange={(e) => setParentId(e.target.value)}
        >
          {!parentId && <option value="">Choose a manager</option>}
          {[parent, ...tied]
            .filter((n): n is OrgNode => !!n && n.id !== NEEDS_PLACEMENT_ID)
            .map((n) => (
              <option key={"tie:" + n.id} value={n.id}>
                {tied.length ? "Suggested: " : "Current: "}
                {describe(n)}
              </option>
            ))}
          <option value="top">Top of the chart (no manager)</option>
          {choices
            .filter(
              (n) => n.id !== parent?.id && !tied.some((t) => t.id === n.id),
            )
            .map((n) => (
              <option key={n.id} value={n.id}>
                {describe(n)}
              </option>
            ))}
        </select>
      </div>
      {alsoSaved.length > 0 && (
        <p className="text-xs text-muted-foreground" data-placement-chain>
          Saving also saves the reporting line of{" "}
          {alsoSaved
            .map((n) => n.occupants[0]?.fullName ?? n.title)
            .join(", then ")}{" "}
          as shown now. Check those first if you are not sure.
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button
        size="sm"
        disabled={busy || unchanged}
        onClick={() => void save()}
        data-placement-save
      >
        {busy ? "Saving…" : node.autoPlaced ? "Save placement" : "Save changes"}
      </Button>
    </section>
  );
}
