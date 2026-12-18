import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { ClipboardCheck, Plus } from "lucide-react";
import {
  FTE_COMPANIES,
  FTE_DEPARTMENTS,
  ftePeriodLabel,
  type FteCompany,
} from "@workspace/db/fte-ics";
import { Button } from "@/components/ui/button";
import type { FteWorkflow } from "@/lib/auth-api";
import { cycleHref, fteKey, fteRequest, type CycleListItem } from "@/lib/fte-ics-api";
import { CycleBadge, DeptBadge, ErrorText, Section, td, th } from "./shared";
import { cn } from "@/lib/utils";

const thisMonth = () => {
  const d = new Date(Date.now() + 8 * 3600_000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};

export function CycleList({ workflow, canWrite }: { workflow: FteWorkflow; canWrite: boolean }) {
  const client = useQueryClient();
  const [, navigate] = useLocation();
  const list = useQuery({
    queryKey: [...fteKey, "cycles"],
    queryFn: () => fteRequest<{ cycles: CycleListItem[] }>("/cycles"),
  });
  const [company, setCompany] = useState<FteCompany>("LSB");
  const [period, setPeriod] = useState(thisMonth());
  const open = useMutation({
    mutationFn: () => fteRequest<{ id: number }>("/cycles", "POST", { company, period }),
    onSuccess: ({ id }) => {
      void client.invalidateQueries({ queryKey: fteKey });
      navigate(cycleHref(id));
    },
  });
  const cycles = list.data?.cycles ?? [];
  const todo = cycles.flatMap((c) => c.todo.map((t) => ({ cycle: c, text: t })));
  const missingReviewers = workflow.departments.filter((d) => !d.reviewer);
  const noRole = !workflow.initiator && !workflow.ceo && !workflow.reviewerDepartments.length;
  return (
    <div className="space-y-5">
      {noRole && (
        <Section>
          <p role="alert" className="text-sm text-muted-foreground">
            You have access to FTE &amp; ICS Administration but no payroll role yet. A super admin assigns
            HR, department reviewer or CEO in Admin → Users.
          </p>
        </Section>
      )}
      {(workflow.initiator || workflow.ceo) && (missingReviewers.length > 0 || workflow.ceos.length !== 1) && (
        <Section className="border-amber-300 dark:border-amber-800">
          <ul role="alert" className="list-disc space-y-1 pl-5 text-sm text-amber-800 dark:text-amber-300">
            {missingReviewers.length > 0 && (
              <li>No reviewer yet for: {missingReviewers.map((d) => d.name).join(", ")}. A super admin assigns one in Admin → Users.</li>
            )}
            {workflow.ceos.length === 0 && <li>No CEO is set. A super admin sets one in Admin → Users.</li>}
            {workflow.ceos.length > 1 && (
              <li>More than one CEO is set ({workflow.ceos.map((c) => c.name).join(", ")}). Keep only one in Admin → Users.</li>
            )}
          </ul>
        </Section>
      )}
      {todo.length > 0 && (
        <Section title="Waiting for you">
          <ul className="divide-y">
            {todo.map(({ cycle, text }) => (
              <li key={`${cycle.id}-${text}`} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <span>
                  <span className="font-medium">{text}</span>
                  <span className="text-muted-foreground">
                    {" "}
                    · {cycle.companyName} · {ftePeriodLabel(cycle.period)}
                  </span>
                </span>
                <Button asChild size="sm" variant="outline">
                  <Link href={cycleHref(cycle.id)}>Open</Link>
                </Button>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {workflow.initiator && canWrite && (
        <Section title="Open a payroll cycle">
          <p className="text-sm text-muted-foreground">
            One cycle per company and month. Each has the five payroll departments; upload each department's Infotech
            Monthly PayRoll Summary (Format 2) Excel inside the cycle.
          </p>
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              open.mutate();
            }}
          >
            <label className="space-y-1.5 text-sm font-medium">
              <span className="block">Company</span>
              <select
                className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                value={company}
                onChange={(e) => setCompany(e.target.value as FteCompany)}
              >
                {(Object.keys(FTE_COMPANIES) as FteCompany[]).map((k) => (
                  <option key={k} value={k}>
                    {FTE_COMPANIES[k]} ({k})
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1.5 text-sm font-medium">
              <span className="block">Payroll month</span>
              <input
                type="month"
                className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                value={period}
                onChange={(e) => setPeriod(e.target.value)}
                required
              />
            </label>
            <Button type="submit" disabled={open.isPending || !period}>
              <Plus className="size-4" /> {open.isPending ? "Opening…" : "Open cycle"}
            </Button>
          </form>
          <ErrorText error={open.error} />
        </Section>
      )}
      <Section title="Payroll cycles">
        {list.isLoading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : list.error ? (
          <ErrorText error={list.error} />
        ) : !cycles.length ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <ClipboardCheck className="size-4" /> No payroll cycles yet.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className={th}>Reference</th>
                  <th className={th}>Company</th>
                  <th className={th}>Month</th>
                  <th className={th}>Status</th>
                  {FTE_DEPARTMENTS.map((d) => (
                    <th key={d.key} className={th}>
                      {d.name.replace(" Department", "")}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {cycles.map((c) => (
                  <tr
                    key={c.id}
                    className="cursor-pointer border-t hover:bg-muted/30"
                    onClick={() => navigate(cycleHref(c.id))}
                  >
                    <td className={cn(td, "font-medium text-primary")}>
                      <Link href={cycleHref(c.id)}>{c.reference}</Link>
                    </td>
                    <td className={td}>{c.companyName}</td>
                    <td className={td}>{ftePeriodLabel(c.period)}</td>
                    <td className={td}>
                      <CycleBadge status={c.status} />
                    </td>
                    {FTE_DEPARTMENTS.map((d) => {
                      const s = c.departments.find((x) => x.key === d.key);
                      return (
                        <td key={d.key} className={td}>
                          {s ? <DeptBadge status={s.status} /> : <span className="text-muted-foreground">·</span>}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </div>
  );
}
