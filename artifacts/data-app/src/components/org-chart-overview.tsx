import type { OrgNode } from "@workspace/db/org-chart";
import { departmentHeads } from "@/lib/org-chart-layout";
import { Button } from "./ui/button";

/** Navigation shortcuts accompany the same connected canvas used in other views. */
export function OrgChartOverview({
  nodes,
  onDepartment,
  onBranch,
}: {
  nodes: OrgNode[];
  onDepartment: (id: string) => void;
  onBranch: (id: string) => void;
}) {
  const roots = new Set(nodes.filter((n) => !n.parentId).map((n) => n.id));
  return (
    <details className="mt-4 rounded-xl border bg-card p-4">
      <summary className="cursor-pointer text-sm font-semibold">
        Explore departments and executive branches
      </summary>
      <p className="mt-2 text-xs text-muted-foreground">
        Choose a focused hierarchy with its reporting ancestors. Proposed
        matches still require HR approval.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {nodes
          .filter((n) => n.parentId && roots.has(n.parentId))
          .map((n) => (
            <Button
              key={n.id}
              variant="outline"
              size="sm"
              data-overview-position-id={n.id}
              onClick={() => onBranch(n.id)}
            >
              {n.title}
            </Button>
          ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {departmentHeads(nodes).map((n) => (
          <Button
            key={n.id}
            variant="outline"
            size="sm"
            data-overview-position-id={n.id}
            onClick={() => onDepartment(String(n.departmentId))}
          >
            {n.departmentName}
          </Button>
        ))}
      </div>
    </details>
  );
}
