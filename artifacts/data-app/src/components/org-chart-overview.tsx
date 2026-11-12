import { useMemo } from "react";
import { ArrowDown, ArrowRight, Building2, UserRound } from "lucide-react";
import type { OrgNode } from "@workspace/db/org-chart";
import {
  branchNodes,
  departmentHeads,
  positionTier,
} from "@/lib/org-chart-layout";
import { Button } from "./ui/button";

export function OrgChartOverview({
  nodes,
  onDepartment,
  onBranch,
  onPosition,
}: {
  nodes: OrgNode[];
  onDepartment: (id: string) => void;
  onBranch: (id: string) => void;
  onPosition: (node: OrgNode) => void;
}) {
  const roots = useMemo(() => nodes.filter((n) => !n.parentId), [nodes]);
  function occupants(n: OrgNode) {
    return (
      <div className="mt-3 space-y-2">
        {n.occupants.length ? (
          n.occupants.slice(0, 2).map((e) => (
            <div
              key={e.id}
              className="flex items-start gap-2 text-sm font-medium"
            >
              {e.photo ? (
                <img
                  src={e.photo}
                  alt=""
                  className="h-8 w-8 shrink-0 rounded-full object-cover"
                />
              ) : (
                <UserRound className="mt-0.5 h-4 w-4 shrink-0 opacity-60" />
              )}
              <span className="break-words">
                {e.fullName}
                {n.matchingPreview && (
                  <span className="mt-1 block text-[11px] font-normal">
                    {e.assignmentId.startsWith("proposed:")
                      ? "Proposed · HR review"
                      : "Approved assignment"}
                  </span>
                )}
              </span>
            </div>
          ))
        ) : (
          <p className="text-xs font-medium opacity-80">
            {n.requiresReview
              ? "Placement review required"
              : n.matchingPreview
                ? "No unique match · HR review"
                : n.id.startsWith("reference:")
                  ? "Unassigned · reference only"
                  : "Vacant · open position"}
          </p>
        )}
        {n.occupants.length > 2 && (
          <button className="text-xs underline" onClick={() => onPosition(n)}>
            View all {n.occupants.length} occupants
          </button>
        )}
      </div>
    );
  }
  return (
    <div
      data-org-overview
      className="rounded-2xl border bg-gradient-to-b from-emerald-50/70 to-card p-4 dark:from-emerald-950/30 sm:p-6"
    >
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-semibold">Company Overview</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Leadership, executive branches and departments. Choose a branch or
            department to explore.
          </p>
        </div>
        <span className="rounded-full border bg-card px-3 py-1 text-xs font-medium">
          {nodes.some(n=>n.matchingPreview) ? "Matching preview · not approved" : "Management overview"}
        </span>
      </div>
      {roots.map((root) => {
        const branches = nodes.filter((n) => n.parentId === root.id);
        return (
          <section key={root.id} className="space-y-0">
            <div
              className="mx-auto max-w-sm rounded-2xl bg-[#075e4c] p-5 text-white shadow-md"
              data-overview-position-id={root.id}
            >
              <p className="text-[11px] font-semibold uppercase tracking-widest text-emerald-100">
                Company leadership
              </p>
              <button
                className="mt-2 text-left text-xl font-semibold leading-snug focus-visible:underline"
                onClick={() => onPosition(root)}
              >
                {root.title}
              </button>
              {occupants(root)}
              <button
                className="mt-4 text-xs underline underline-offset-4"
                onClick={() => onPosition(root)}
              >
                View position details
              </button>
            </div>
            {!!branches.length && (
              <>
                <div className="mx-auto h-7 w-px bg-emerald-600/50" />
                <div className="relative grid gap-4 pt-6 sm:grid-cols-2 lg:grid-cols-5 lg:before:absolute lg:before:left-[10%] lg:before:right-[10%] lg:before:top-0 lg:before:h-px lg:before:bg-emerald-600/50">
                  {branches.map((branch) => {
                    const descendants = branchNodes(nodes, branch.id).filter(
                      (n) => n.id !== root.id,
                    );
                    const heads = departmentHeads(descendants);
                    return (
                      <div
                        key={branch.id}
                        className="relative flex min-w-0 flex-col lg:before:absolute lg:before:-top-6 lg:before:left-1/2 lg:before:h-6 lg:before:w-px lg:before:bg-emerald-600/50"
                        data-overview-position-id={branch.id}
                      >
                        <div className="flex min-h-[190px] flex-col rounded-2xl border border-emerald-200 bg-card p-4 shadow-sm dark:border-emerald-900">
                          <p className="text-[10px] font-semibold uppercase tracking-widest text-primary">
                            {positionTier(branch)}
                          </p>
                          <button
                            className="mt-2 break-words text-left text-base font-semibold leading-snug"
                            onClick={() => onPosition(branch)}
                          >
                            {branch.title}
                          </button>
                          {occupants(branch)}
                          <Button
                            variant="ghost"
                            size="sm"
                            className="mt-auto justify-start px-0 pt-4 text-primary"
                            onClick={() => onBranch(branch.id)}
                          >
                            Explore branch{" "}
                            <ArrowRight className="ml-1 h-3 w-3" />
                          </Button>
                        </div>
                        {!!heads.length && (
                          <>
                            <ArrowDown
                              aria-hidden
                              className="mx-auto my-2 h-4 w-4 text-emerald-700"
                            />
                            <div className="space-y-2 border-l-2 border-emerald-300 pl-3 dark:border-emerald-900">
                              {heads.map((head) => (
                                <button
                                  key={head.id}
                                  onClick={() =>
                                    onDepartment(String(head.departmentId))
                                  }
                                  className="block w-full rounded-xl border bg-card p-3 text-left transition-colors hover:border-primary focus-visible:outline-2 focus-visible:outline-primary"
                                  data-overview-position-id={head.id}
                                >
                                  <span className="flex items-start gap-2 text-sm font-semibold">
                                    <Building2
                                      aria-hidden
                                      className="mt-0.5 h-4 w-4 shrink-0 text-primary"
                                    />
                                    {head.departmentName}
                                  </span>
                                  <span className="mt-1 block break-words text-xs leading-relaxed text-muted-foreground">
                                    {head.title}
                                  </span>
                                  {head.parentId !== branch.id && (
                                    <span className="mt-1 block text-xs text-muted-foreground">
                                      Reports through{" "}
                                      {nodes.find((n) => n.id === head.parentId)
                                        ?.title ?? "the reporting chain"}
                                    </span>
                                  )}
                                  <span className="mt-2 block text-xs font-medium text-primary">
                                    Open department →
                                  </span>
                                </button>
                              ))}
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </section>
        );
      })}
    </div>
  );
}
