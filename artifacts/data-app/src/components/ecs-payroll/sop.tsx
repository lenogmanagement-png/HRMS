import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  Inbox as InboxIcon,
  Link2,
  Send,
  Upload,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ecsPath } from "@workspace/db/ecs-payroll";
import { malaysiaToday } from "@workspace/db/calendar";
import {
  cmStatusLabels,
  formatRm,
  periodLabel,
  sopPhaseLabels,
  sopPhases,
  sopStatusLabels,
  type CmStatus,
  type SopPhase,
  type SopProblem,
  type SopStatus,
} from "@workspace/db/ecs-sop";
import { cn } from "@/lib/utils";
import { cellClass, ErrorText, headingClass, selectClass } from "./shared";
import {
  readInfotechFile,
  sopKey,
  sopRequest,
  type ContractLinks,
  type ContractPickSource,
  type MonthRow,
  type OdosContractChoice,
  type Signatories,
  type SopAccess,
  type SopInbox,
  type SopListItem,
  type UploadPayload,
  type UploadPreview,
} from "@/lib/ecs-sop-api";

/* ECS Payroll Review & Approval (SOP): the Infotech upload, the inboxes,
   the month's per worker progress, and HR's signatory lists. */

export const sopTitle = "Payroll Review & Approval";

const statusTheme: Record<SopStatus, string> = {
  draft: "bg-muted text-muted-foreground",
  pending_review: "bg-amber-100 text-amber-900",
  returned: "bg-red-100 text-red-900",
  pending_approval: "bg-blue-100 text-blue-900",
  approved: "bg-emerald-100 text-emerald-900",
  rejected: "bg-zinc-800 text-white",
};

export function SopStatusBadge({ status }: { status: SopStatus }) {
  return (
    <span
      className={cn(
        "inline-block whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium",
        statusTheme[status],
      )}
    >
      {sopStatusLabels[status].toUpperCase()}
    </span>
  );
}

const cmTheme: Record<CmStatus, string> = {
  reviewed: "bg-blue-100 text-blue-900",
  approved: "bg-emerald-100 text-emerald-900",
  rejected: "bg-red-100 text-red-900",
};
export function CmBadge({ status }: { status: CmStatus }) {
  return (
    <span className={cn("inline-block rounded-full px-2.5 py-1 text-xs font-medium", cmTheme[status])}>
      {cmStatusLabels[status]}
    </span>
  );
}

export function Problems({ problems }: { problems: SopProblem[] }) {
  if (!problems.length) return null;
  const errors = problems.filter((p) => p.level === "error");
  const warnings = problems.filter((p) => p.level === "warning");
  return (
    <div className="space-y-2">
      {errors.length > 0 && (
        <div role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-900">
          <p className="font-semibold">
            {errors.length} error{errors.length > 1 ? "s" : ""} to fix before the submissions can be created
          </p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {errors.slice(0, 30).map((p, i) => (
              <li key={i}>{p.message}</li>
            ))}
          </ul>
        </div>
      )}
      {warnings.length > 0 && (
        <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-semibold">
            {warnings.length} warning{warnings.length > 1 ? "s" : ""}: check against the source report
          </p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {warnings.slice(0, 30).map((p, i) => (
              <li key={i}>{p.message}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export function useSopAccess(enabled = true) {
  return useQuery({
    queryKey: [...sopKey, "access"],
    queryFn: () => sopRequest<SopAccess>("/access"),
    enabled,
    retry: false,
  });
}

export function useSopInbox(enabled = true) {
  return useQuery({
    queryKey: [...sopKey, "inbox"],
    queryFn: () => sopRequest<SopInbox>("/inbox"),
    enabled,
    retry: false,
    refetchInterval: 60_000,
  });
}

const thisMonth = () => malaysiaToday().slice(0, 7);
const previousMonth = () => {
  const [y, m] = thisMonth().split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 2, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};

export function SopHome({ canWrite }: { canWrite: boolean }) {
  const access = useSopAccess();
  const inbox = useSopInbox();
  const [tab, setTab] = useState<"work" | "month" | "signatories" | "links">("work");
  const [period, setPeriod] = useState(previousMonth());
  const [uploading, setUploading] = useState(false);
  const operator = access.data?.operator ?? false;
  if (access.error) return <ErrorText error={access.error} />;
  if (!access.data) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const counts = inbox.data;
  return (
    <div className="space-y-4">
      <Card className="space-y-3 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">{sopTitle}</h2>
            <p className="text-sm text-muted-foreground">
              Infotech payroll summaries for External Contract Staff, one per contract and phase: Prepared By, Reviewed By, Approved By.
              A worker's month reaches Contract Management once both Basic Salary and OT have passed the Reviewer.
            </p>
          </div>
          {operator && canWrite && (
            <Button onClick={() => setUploading(true)}>
              <Upload className="mr-1 size-4" /> Import Payroll File
            </Button>
          )}
        </div>
        {counts && (
          <div className="grid gap-2 sm:grid-cols-4">
            {[
              ["To review", counts.toReview],
              ["To approve", counts.toApprove],
              ["Returned to me", counts.returned],
              ["My drafts", counts.drafts],
            ].map(([label, n]) => (
              <div key={label as string} className="rounded-lg border bg-muted/30 p-3">
                <p className="text-xs text-muted-foreground">{label}</p>
                <p className={cn("text-2xl font-semibold", Number(n) > 0 && "text-primary")}>{n}</p>
              </div>
            ))}
          </div>
        )}
        <div className="flex flex-wrap gap-2 border-b pb-2 text-sm">
          <TabButton active={tab === "work"} onClick={() => setTab("work")}>
            <InboxIcon className="size-4" /> Submissions
          </TabButton>
          {operator && (
            <TabButton active={tab === "month"} onClick={() => setTab("month")}>
              <FileSpreadsheet className="size-4" /> Monthly progress by worker
            </TabButton>
          )}
          {operator && (
            <TabButton active={tab === "signatories"} onClick={() => setTab("signatories")}>
              <Users className="size-4" /> Reviewers and Approvers
            </TabButton>
          )}
          {operator && (
            <TabButton active={tab === "links"} onClick={() => setTab("links")}>
              <Link2 className="size-4" /> Contract links
            </TabButton>
          )}
          {tab !== "signatories" && tab !== "links" && (
            <label className="ml-auto flex items-center gap-2 text-sm">
              Payroll month
              <Input
                type="month"
                value={period}
                onChange={(e) => e.target.value && setPeriod(e.target.value)}
                className="h-8 w-40"
              />
            </label>
          )}
        </div>
        {tab === "work" && <SubmissionList period={period} operator={operator} />}
        {tab === "month" && operator && <MonthGrid period={period} />}
        {tab === "signatories" && operator && <SignatoryLists canWrite={canWrite} />}
        {tab === "links" && operator && <ContractLinkList />}
      </Card>
      {uploading && <UploadDialog onClose={() => setUploading(false)} />}
    </div>
  );
}

function TabButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium",
        active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted",
      )}
    >
      {children}
    </button>
  );
}

function SubmissionList({ period, operator }: { period: string; operator: boolean }) {
  const [scope, setScope] = useState<"mine" | "all">("mine");
  const list = useQuery({
    queryKey: [...sopKey, "list", period, scope],
    queryFn: () =>
      sopRequest<{ submissions: SopListItem[] }>(
        `/submissions?period=${period}&scope=${scope}`,
      ),
  });
  const rows = list.data?.submissions ?? [];
  return (
    <div className="space-y-2">
      {operator && (
        <div className="flex gap-3 text-sm">
          {(["mine", "all"] as const).map((s) => (
            <label key={s} className="flex items-center gap-1.5">
              <input type="radio" checked={scope === s} onChange={() => setScope(s)} />
              {s === "mine" ? "Assigned to me" : "All ECS submissions this month"}
            </label>
          ))}
        </div>
      )}
      <ErrorText error={list.error} />
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full text-sm">
          <thead className={headingClass}>
            <tr>
              {["Reference", "Contract", "Phase", "Pax", "Total Nett (RM)", "Status", "Prepared / Reviewer / Approver", "Your part", ""].map((h) => (
                <th key={h} className={cellClass}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-t">
                <td className={cn(cellClass, "font-medium")}>{r.reference}</td>
                <td className={cellClass}>
                  <span className="font-medium">{r.contractCode}</span>
                  <span className="block max-w-[280px] truncate text-xs text-muted-foreground">{r.contractName}</span>
                </td>
                <td className={cellClass}>{sopPhaseLabels[r.phase]}</td>
                <td className={cellClass}>{r.pax}</td>
                <td className={cellClass}>{r.nettSen == null ? "Restricted" : formatRm(r.nettSen)}</td>
                <td className={cellClass}>
                  <SopStatusBadge status={r.status} />
                </td>
                <td className={cn(cellClass, "text-xs")}>
                  {[r.initiator, r.reviewer ?? "Not assigned", r.approver ?? "Not assigned"].join(" / ")}
                </td>
                <td className={cn(cellClass, "capitalize")}>{r.you.join(", ") || "None"}</td>
                <td className={cellClass}>
                  {r.canOpen ? (
                    <Link href={`${ecsPath}/submission/${r.id}`} className="text-primary hover:underline">
                      Open
                    </Link>
                  ) : (
                    <span className="text-xs text-muted-foreground">Assigned users only</span>
                  )}
                </td>
              </tr>
            ))}
            {!rows.length && !list.isPending && (
              <tr>
                <td colSpan={9} className="px-4 py-6 text-center text-muted-foreground">
                  No ECS payroll submissions for {periodLabel(period)}
                  {scope === "mine" ? " assigned to you" : ""}.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function PartCell({ part, phase }: { part: MonthRow["basic"]; phase: SopPhase }) {
  if (!part)
    return (
      <span className="text-xs text-muted-foreground">
        {phase === "ot" ? "Not fed: OT not yet paid or checked" : "Not fed"}
      </span>
    );
  return (
    <Link href={`${ecsPath}/submission/${part.id}`} className="inline-flex items-center gap-1.5 hover:underline">
      <SopStatusBadge status={part.status} />
      <span className="text-xs text-muted-foreground">{part.reference}</span>
    </Link>
  );
}

function MonthGrid({ period }: { period: string }) {
  const grid = useQuery({
    queryKey: [...sopKey, "months", period],
    queryFn: () => sopRequest<{ rows: MonthRow[] }>(`/months?period=${period}`),
  });
  const rows = grid.data?.rows ?? [];
  const fed = rows.filter((r) => r.basic || r.ot);
  const sent = rows.filter((r) => r.cm);
  return (
    <div className="space-y-2">
      <p className="text-sm text-muted-foreground">
        Every ECS worker known from Infotech files. {fed.length} of {rows.length} have payroll for {periodLabel(period)}; {sent.length} have reached Contract Management.
        Amounts are not shown here.
      </p>
      <ErrorText error={grid.error} />
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full text-sm">
          <thead className={headingClass}>
            <tr>
              {["Code", "Name", "Contract", "Basic Salary", "Overtime (OT)", "Contract Management"].map((h) => (
                <th key={h} className={cellClass}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.code} className="border-t">
                <td className={cn(cellClass, "font-mono text-xs")}>{r.code}</td>
                <td className={cellClass}>{r.name}</td>
                <td className={cellClass}>{r.contractCode ?? "Unassigned"}</td>
                <td className={cellClass}>
                  <PartCell part={r.basic} phase="basic" />
                </td>
                <td className={cellClass}>
                  <PartCell part={r.ot} phase="ot" />
                </td>
                <td className={cellClass}>
                  {r.cm ? (
                    <span className="inline-flex items-center gap-1.5">
                      <CmBadge status={r.cm.status} />
                      <span className="text-xs text-muted-foreground">
                        {r.cm.delivered ? "Sent" : r.cm.error ? `Retrying: ${r.cm.error}` : "Queued"}
                      </span>
                    </span>
                  ) : (
                    <span className="text-xs text-muted-foreground">
                      {r.basic && r.ot ? "Waiting for the Reviewer" : "Needs Basic and OT"}
                    </span>
                  )}
                </td>
              </tr>
            ))}
            {!rows.length && !grid.isPending && (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-muted-foreground">
                  No ECS workers yet. They are registered from the first Infotech file you import.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function SignatoryLists({ canWrite }: { canWrite: boolean }) {
  const client = useQueryClient();
  const lists = useQuery({
    queryKey: [...sopKey, "signatories"],
    queryFn: () => sopRequest<Signatories>("/signatories"),
  });
  const [draft, setDraft] = useState<{ reviewers: Set<number>; approvers: Set<number> } | null>(null);
  const current = draft ?? {
    reviewers: new Set(lists.data?.reviewers.map((u) => u.id) ?? []),
    approvers: new Set(lists.data?.approvers.map((u) => u.id) ?? []),
  };
  const save = useMutation({
    mutationFn: () =>
      sopRequest("/signatories", "PUT", {
        reviewers: [...current.reviewers],
        approvers: [...current.approvers],
      }),
    onSuccess: () => {
      setDraft(null);
      void client.invalidateQueries({ queryKey: sopKey });
    },
  });
  const toggle = (role: "reviewers" | "approvers", id: number) => {
    const next = { reviewers: new Set(current.reviewers), approvers: new Set(current.approvers) };
    if (next[role].has(id)) next[role].delete(id);
    else next[role].add(id);
    setDraft(next);
  };
  const people = lists.data?.candidates ?? [];
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Initiators pick the Reviewer and Approver of each submission from these lists. Only people with edit access to HR Administration can be listed.
        The Initiator can never review or approve their own submission, and the Reviewer and Approver must be different people.
      </p>
      <ErrorText error={lists.error ?? save.error} />
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full text-sm">
          <thead className={headingClass}>
            <tr>
              <th className={cellClass}>Person</th>
              <th className={cellClass}>Email</th>
              <th className={cellClass}>Reviewer</th>
              <th className={cellClass}>Approver</th>
            </tr>
          </thead>
          <tbody>
            {people.map((u) => (
              <tr key={u.id} className="border-t">
                <td className={cellClass}>{u.name}</td>
                <td className={cn(cellClass, "text-xs text-muted-foreground")}>{u.email}</td>
                {(["reviewers", "approvers"] as const).map((role) => (
                  <td key={role} className={cellClass}>
                    <input
                      type="checkbox"
                      aria-label={`${u.name} ${role === "reviewers" ? "Reviewer" : "Approver"}`}
                      disabled={!canWrite}
                      checked={current[role].has(u.id)}
                      onChange={() => toggle(role, u.id)}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canWrite && (
        <Button disabled={!draft || save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? "Saving…" : "Save lists"}
        </Button>
      )}
    </div>
  );
}

/* ─── Contract Management contract picker ─────────────────────────────── */

/** One or more ODOS contracts for an ECS contract code, main one first. */
function ContractPicker({
  code,
  options,
  value,
  onChange,
  disabled,
}: {
  code: string;
  options: OdosContractChoice[];
  value: number[];
  onChange: (ids: number[]) => void;
  disabled?: boolean;
}) {
  const labelOf = (id: number) => options.find((o) => o.id === id)?.label ?? `Contract ${id}`;
  const left = options.filter((o) => !value.includes(o.id));
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {value.map((id, i) => (
        <span
          key={id}
          className="inline-flex items-center gap-1 rounded-full border bg-background px-2.5 py-0.5 text-xs"
        >
          {labelOf(id)}
          {i === 0 && value.length > 1 && (
            <span className="rounded bg-muted px-1 text-[10px] uppercase text-muted-foreground">Main</span>
          )}
          {value.length > 1 && (
            <button
              type="button"
              aria-label={`Remove ${labelOf(id)} from ${code}`}
              className="ml-0.5 text-muted-foreground hover:text-foreground disabled:opacity-50"
              disabled={disabled}
              onClick={() => onChange(value.filter((v) => v !== id))}
            >
              ×
            </button>
          )}
        </span>
      ))}
      {left.length > 0 && (
        <select
          aria-label={value.length ? `Add another Contract Management contract to ${code}` : `Contract Management contract for ${code}`}
          className={cn(selectClass, value.length ? "w-auto min-w-[200px] max-w-full" : "min-w-[320px] max-w-full")}
          value=""
          disabled={disabled}
          onChange={(e) => e.target.value && onChange([...value, Number(e.target.value)])}
        >
          <option value="">{value.length ? "Add another contract…" : "Choose the ODOS contract…"}</option>
          {left.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

const pickSourceLabels: Record<ContractPickSource, string> = {
  only: "",
  chosen: "Chosen",
  otherPhase: "Same as the other phase",
  lastMonth: "Same as last month",
};

/* ─── Contract links ──────────────────────────────────────────────────── */

/** Which ODOS contract each ECS contract code (C26-015) belongs to. Set in the
    upload preview the first time; changed here. */
function ContractLinkList() {
  const client = useQueryClient();
  const links = useQuery({
    queryKey: [...sopKey, "contract-links"],
    queryFn: () => sopRequest<ContractLinks>("/contract-links"),
  });
  const save = useMutation({
    mutationFn: (v: { contractCode: string; odosContractIds: number[] }) => sopRequest("/contract-links", "PUT", v),
    onSuccess: () => void client.invalidateQueries({ queryKey: sopKey }),
  });
  const options = links.data?.odosContracts;
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        The Infotech file names each contract by its ECS code (for example C26-015). Contract Management numbers contracts by the client&apos;s reference,
        so each code is linked to its ODOS contract once. A code can have more than one: each worker is then given one of them at import (one worker, one contract).
        Removing a contract moves its workers&apos; months already sent to the main (first) contract.
      </p>
      <ErrorText error={links.error ?? save.error} />
      <Problems problems={links.data?.problems ?? []} />
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full text-sm">
          <thead className={headingClass}>
            <tr>
              <th className={cellClass}>ECS contract</th>
              <th className={cellClass}>Contract Management contract</th>
            </tr>
          </thead>
          <tbody>
            {(links.data?.contracts ?? []).map((r) => (
              <tr key={r.contractCode} className="border-t">
                <td className={cellClass}>
                  <span className="font-semibold">{r.contractCode}</span>
                  {r.name !== r.contractCode && <span className="block text-xs text-muted-foreground">{r.name}</span>}
                </td>
                <td className={cellClass}>
                  {options ? (
                    <ContractPicker
                      code={r.contractCode}
                      options={options}
                      value={r.linked.map((c) => c.odosContractId)}
                      disabled={save.isPending}
                      onChange={(ids) => ids.length && save.mutate({ contractCode: r.contractCode, odosContractIds: ids })}
                    />
                  ) : r.linked.length ? (
                    r.linked.map((c) => c.odosLabel).join(", ")
                  ) : (
                    "Not linked yet"
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ─── Import Payroll File ─────────────────────────────────────────────── */

export function UploadDialog({
  onClose,
  replace,
}: {
  onClose: () => void;
  /** Replace the file of one submission instead of creating new ones. */
  replace?: { id: number; phase: SopPhase; contractCode: string; lockVersion: number };
}) {
  const client = useQueryClient();
  const [, navigate] = useLocation();
  const [phase, setPhase] = useState<SopPhase>(replace?.phase ?? "basic");
  const [payload, setPayload] = useState<UploadPayload | null>(null);
  const [matches, setMatches] = useState<Record<string, number | "new">>({});
  const [odosLinks, setOdosLinks] = useState<Record<string, number[]>>({});
  /** Only the worker picks made here; prefilled ones come back in the preview. */
  const [workerContracts, setWorkerContracts] = useState<Record<string, number>>({});
  const [readError, setReadError] = useState<unknown>(null);
  const preview = useMutation({
    mutationFn: (p: UploadPayload) =>
      sopRequest<UploadPreview>("/uploads/preview", "POST", replace ? { ...p, replaceId: replace.id } : p),
    onSuccess: (data) => {
      const initial: Record<string, number | "new"> = {};
      for (const c of data.contracts)
        for (const p of c.people) if (p.kind !== "known") initial[p.code] = p.manpowerId ?? "new";
      setMatches(initial);
      const links: Record<string, number[]> = {};
      for (const c of data.contracts)
        if (c.odosLink) links[c.contractCode] = c.odosLink.contracts.map((l) => l.odosContractId);
      setOdosLinks((prev) => ({ ...links, ...prev }));
    },
  });
  /** Picking Contract Management contracts checks the file again with them. */
  const chooseOdos = (contractCode: string, ids: number[]) => {
    const next = { ...odosLinks, [contractCode]: ids };
    setOdosLinks(next);
    if (payload) preview.mutate({ ...payload, matches, odosLinks: next, workerContracts });
  };
  const chooseWorkers = (picks: Record<string, number>) => {
    const next = { ...workerContracts, ...picks };
    setWorkerContracts(next);
    if (payload) preview.mutate({ ...payload, matches, odosLinks, workerContracts: next });
  };
  const confirm = useMutation({
    mutationFn: () =>
      replace
        ? sopRequest(`/submissions/${replace.id}/replace`, "POST", {
            ...payload!,
            matches,
            odosLinks,
            workerContracts,
            lockVersion: replace.lockVersion,
          })
        : sopRequest<{ submissions: { id: number; reference: string }[] }>("/uploads/confirm", "POST", {
            ...payload!,
            matches,
            odosLinks,
            workerContracts,
          }),
    onSuccess: (data) => {
      void client.invalidateQueries({ queryKey: sopKey });
      onClose();
      const created = (data as { submissions?: { id: number }[] } | undefined)?.submissions;
      if (created?.length === 1) navigate(`${ecsPath}/submission/${created[0].id}`);
    },
  });
  const choose = async (file: File | undefined) => {
    setReadError(null);
    preview.reset();
    if (!file) return;
    try {
      const p = await readInfotechFile(file, phase);
      setPayload(p);
      setOdosLinks({});
      setWorkerContracts({});
      preview.mutate(p);
    } catch (err) {
      setReadError(err);
    }
  };
  const data = preview.data;
  const contracts = useMemo(
    () => (replace ? (data?.contracts ?? []).filter((c) => c.contractCode === replace.contractCode) : (data?.contracts ?? [])),
    [data, replace],
  );
  const relevantProblems = (data?.problems ?? []).filter(
    (p) => !replace || !p.contractCode || p.contractCode === replace.contractCode,
  );
  const blocked = relevantProblems.some((p) => p.level === "error") || !contracts.length;
  const multi = (c: UploadPreview["contracts"][number]) => (c.odosLink?.contracts.length ?? 0) > 1;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-5xl grid-cols-[minmax(0,1fr)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{replace ? "Replace payroll file" : "Import Payroll File"}</DialogTitle>
          <DialogDescription>
            The Infotech Monthly PayRoll Summary Detailed Report (By Extra Classification). Each Extra Classification starts with its ECS contract code (such as C26-015), linked once to its Contract Management contract or contracts;
            every contract code in the file becomes its own submission, and with more than one Contract Management contract each worker is given one. The file is checked, not recalculated.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <fieldset className="flex flex-wrap gap-4 text-sm" disabled={!!replace}>
            <legend className="mb-1 font-medium">Payroll phase</legend>
            {sopPhases.map((p) => (
              <label key={p} className="flex items-center gap-1.5">
                <input
                  type="radio"
                  name="phase"
                  checked={phase === p}
                  onChange={() => {
                    setPhase(p);
                    setPayload(null);
                    preview.reset();
                  }}
                />
                {sopPhaseLabels[p]}
                <span className="text-xs text-muted-foreground">
                  {p === "basic" ? "(no OT amounts)" : "(no basic; workers without OT at RM 0)"}
                </span>
              </label>
            ))}
          </fieldset>
          <label className="block space-y-1.5 text-sm font-medium">
            <span>Infotech Excel file</span>
            <Input
              type="file"
              accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
              onChange={(e) => void choose(e.target.files?.[0])}
            />
          </label>
          <ErrorText error={readError ?? preview.error} />
          {preview.isPending && <p className="text-sm text-muted-foreground">Checking the file…</p>}
          {data && (
            <div className="space-y-3">
              <div className="grid gap-2 text-sm sm:grid-cols-4">
                <Fact label="Payroll month" value={data.period ? periodLabel(data.period) : "Not found"} />
                <Fact label="Phase" value={sopPhaseLabels[data.phase]} />
                <Fact label="Report date" value={data.reportDate ?? "Not found"} />
                <Fact label="Company" value={data.company ?? "Not found"} />
              </div>
              <Problems problems={relevantProblems} />
              {contracts.map((c) => (
                <div key={c.contractCode} className="min-w-0 rounded-md border">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/40 px-3 py-2 text-sm">
                    <span>
                      <span className="font-semibold">{c.contractCode}</span> · {c.contractName}
                    </span>
                    <span>
                      {c.pax} pax · Total Nett RM {formatRm(c.nettSen)}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2 text-sm">
                    <span className="font-medium">Contract Management contract</span>
                    {data.odosContracts ? (
                      <ContractPicker
                        code={c.contractCode}
                        options={data.odosContracts}
                        value={odosLinks[c.contractCode] ?? []}
                        disabled={preview.isPending}
                        onChange={(ids) => ids.length && chooseOdos(c.contractCode, ids)}
                      />
                    ) : (
                      <span>
                        {c.odosLink?.contracts.map((l) => l.odosLabel).join(", ") ?? "Contract Management could not be reached"}
                      </span>
                    )}
                    {c.odosLink?.saved ? (
                      <span className="text-xs text-muted-foreground">Saved for {c.contractCode}</span>
                    ) : c.odosLink ? (
                      <span className="text-xs text-amber-800">Saved for {c.contractCode} when you create the submissions</span>
                    ) : null}
                  </div>
                  {c.odosLink && c.odosLink.contracts.length > 1 && (
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-3 py-2 text-sm">
                      <span className="text-muted-foreground">
                        Each worker goes to one of these contracts. The submission stays one combined payroll.
                      </span>
                      <span className="flex flex-wrap gap-1.5">
                        {c.odosLink.contracts.map((l) => (
                          <span key={l.odosContractId} className="rounded bg-muted px-2 py-0.5 text-xs">
                            {l.odosCtrNumber || l.odosLabel}: {c.people.filter((p) => p.odosContractId === l.odosContractId).length} pax
                          </span>
                        ))}
                        {c.people.some((p) => !p.odosContractId) && (
                          <span className="rounded bg-red-100 px-2 py-0.5 text-xs text-red-900">
                            Not chosen: {c.people.filter((p) => !p.odosContractId).length} pax
                          </span>
                        )}
                      </span>
                      <label className="ml-auto flex items-center gap-1.5 whitespace-nowrap">
                        <span>Set all to</span>
                        <select
                          aria-label={`Set every worker of ${c.contractCode} to`}
                          className={cn(selectClass, "w-auto min-w-[200px] max-w-[360px]")}
                          value=""
                          disabled={preview.isPending}
                          onChange={(e) =>
                            e.target.value &&
                            chooseWorkers(Object.fromEntries(c.people.map((p) => [p.code, Number(e.target.value)])))
                          }
                        >
                          <option value="">Choose…</option>
                          {c.odosLink.contracts.map((l) => (
                            <option key={l.odosContractId} value={l.odosContractId}>
                              {l.odosLabel}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                  )}
                  <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className={headingClass}>
                      <tr>
                        <th className={cellClass}>Code</th>
                        <th className={cellClass}>Name in file</th>
                        <th className={cellClass}>Nett (RM)</th>
                        <th className={cellClass}>HRMS person</th>
                        <th className={cellClass}>Contract</th>
                        {multi(c) && <th className={cellClass}>CM contract</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {c.people.map((p) => (
                        <tr key={p.code} className="border-t">
                          <td className={cn(cellClass, "font-mono text-xs")}>{p.code}</td>
                          <td className={cellClass}>{p.name}</td>
                          <td className={cellClass}>{formatRm(p.nettSen)}</td>
                          <td className={cellClass}>
                            {p.kind === "known" ? (
                              <span className="inline-flex items-center gap-1 text-emerald-800">
                                <CheckCircle2 className="size-4" /> {p.manpowerName}
                              </span>
                            ) : (
                              <select
                                aria-label={`HRMS person for ${p.code}`}
                                className={cn(selectClass, "min-w-[220px]")}
                                value={String(matches[p.code] ?? "new")}
                                onChange={(e) =>
                                  setMatches({
                                    ...matches,
                                    [p.code]: e.target.value === "new" ? "new" : Number(e.target.value),
                                  })
                                }
                              >
                                <option value="new">Register as a new ECS person</option>
                                {p.candidates.map((cand) => (
                                  <option key={cand.id} value={cand.id}>
                                    Link to {cand.name}
                                  </option>
                                ))}
                              </select>
                            )}
                          </td>
                          <td className={cn(cellClass, "text-xs")}>
                            {p.previousContract && p.previousCode !== c.contractCode ? (
                              <span className="inline-flex items-center gap-1 text-amber-800">
                                <AlertTriangle className="size-3.5" /> Moves from {p.previousContract}
                              </span>
                            ) : p.previousContract ? (
                              "No change"
                            ) : (
                              "Assigned from this file"
                            )}
                          </td>
                          {multi(c) && (
                            <td className={cellClass}>
                              <select
                                aria-label={`Contract Management contract for ${p.code}`}
                                className={cn(selectClass, "w-auto min-w-[220px]", !p.odosContractId && "border-red-400")}
                                value={p.odosContractId ? String(p.odosContractId) : ""}
                                disabled={preview.isPending}
                                onChange={(e) => e.target.value && chooseWorkers({ [p.code]: Number(e.target.value) })}
                              >
                                <option value="">Choose…</option>
                                {c.odosLink!.contracts.map((l) => (
                                  <option key={l.odosContractId} value={l.odosContractId}>
                                    {l.odosCtrNumber || l.odosLabel}
                                  </option>
                                ))}
                              </select>
                              {p.contractFrom && pickSourceLabels[p.contractFrom] && (
                                <span className="block text-xs text-muted-foreground">{pickSourceLabels[p.contractFrom]}</span>
                              )}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  </div>
                </div>
              ))}
              <div className="flex flex-wrap justify-end gap-2">
                <Button variant="outline" onClick={onClose}>
                  Cancel
                </Button>
                <Button disabled={blocked || confirm.isPending} onClick={() => confirm.mutate()}>
                  <Send className="mr-1 size-4" />
                  {confirm.isPending
                    ? "Saving…"
                    : replace
                      ? "Replace file (new version)"
                      : `Create ${contracts.length} draft submission${contracts.length === 1 ? "" : "s"}`}
                </Button>
              </div>
              <ErrorText error={confirm.error} />
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border bg-muted/30 px-3 py-2">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="font-medium">{value}</p>
    </div>
  );
}
