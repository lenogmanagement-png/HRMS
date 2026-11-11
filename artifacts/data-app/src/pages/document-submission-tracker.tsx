import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, FileCheck2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useCanWrite } from "@/components/module-scope";
import { useToast } from "@/hooks/use-toast";
import {
  SUBMISSION_STATUSES,
  submissionComplete,
  submissionContractKeys,
  type SubmissionStatus,
  defaultSubmissionMonths,
  submissionMonths,
  submissionApplicable,
  type SubmissionPerson,
} from "@workspace/db/external-manpower";
import {
  documentSubmissionQueryKey,
  fetchDocumentSubmissions,
  saveDocumentSubmission,
} from "@/lib/external-manpower-api";

const STATUS_COLORS: Record<SubmissionStatus, string> = {
  "Not Available":
    "border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200",
  Pending:
    "border-amber-300 bg-amber-100 text-amber-800 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200",
  Received:
    "border-sky-300 bg-sky-100 text-sky-800 dark:border-sky-700 dark:bg-sky-950 dark:text-sky-200",
  Returned:
    "border-rose-300 bg-rose-100 text-rose-800 dark:border-rose-700 dark:bg-rose-950 dark:text-rose-200",
  Approved:
    "border-emerald-300 bg-emerald-100 text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950 dark:text-emerald-200",
};
function monthLabel(month: string) {
  return new Date(`${month}-01T12:00:00`).toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
  });
}

export default function DocumentSubmissionTracker() {
  const defaults = defaultSubmissionMonths();
  const [range, setRange] = useState(defaults);
  const [draft, setDraft] = useState(defaults);
  const [selected, setSelected] = useState<string | null>(null);
  const [outstanding, setOutstanding] = useState(false);
  const [search, setSearch] = useState("");
  const [pending, setPending] = useState<Set<string>>(new Set());
  const canWrite = useCanWrite();
  const { toast } = useToast();
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: [...documentSubmissionQueryKey, range.from, range.to],
    queryFn: () => fetchDocumentSubmissions(range.from, range.to),
  });
  const months = submissionMonths(range.from, range.to);
  const receipts = useMemo(
    () =>
      new Map(
        query.data?.submissions.map((r) => [`${r.manpowerId}:${r.month}`, r]) ??
          [],
      ),
    [query.data],
  );
  const people = query.data?.manpower ?? [];
  const names = new Map(
    query.data?.contracts?.map((contract) => [
      String(contract.id),
      contract.name,
    ]) ?? [],
  );
  const contractName = (key: string) =>
    names.get(key) ?? "No contract assigned";
  const missing = people.filter(
    (p) =>
      submissionApplicable(p, defaults.from) &&
      !submissionComplete(receipts.get(`${p.id}:${defaults.from}`)),
  );
  const contracts = [
    ...(query.data?.contracts?.map((contract) => String(contract.id)) ?? []),
    ...(people.some((p) => !p.contractIds?.length) ? ["unassigned"] : []),
  ];
  const filtered = (
    outstanding
      ? missing
      : people.filter((p) => submissionContractKeys(p).includes(selected!))
  ).filter((p) =>
    `${p.name} ${submissionContractKeys(p).map(contractName).join(" ")}`
      .toLowerCase()
      .includes(search.toLowerCase()),
  );

  async function changeStatus(
    person: SubmissionPerson,
    month: string,
    status: SubmissionStatus,
  ) {
    const key = `${person.id}:${month}`;
    if (pending.has(key)) return;
    setPending((before) => new Set(before).add(key));
    try {
      await saveDocumentSubmission(
        person.id,
        month,
        status,
        receipts.get(key)?.version ?? 0,
      );
      await qc.invalidateQueries({ queryKey: documentSubmissionQueryKey });
      toast({
        title: `Submission status: ${status}`,
        description: `${person.name} · ${monthLabel(month)}`,
      });
    } catch (error) {
      toast({
        title: "Could not save submission status",
        description: error instanceof Error ? error.message : "Try again.",
        variant: "destructive",
      });
      await qc.invalidateQueries({ queryKey: documentSubmissionQueryKey });
    } finally {
      setPending((before) => {
        const next = new Set(before);
        next.delete(key);
        return next;
      });
    }
  }

  const detail = selected !== null || outstanding;
  return (
    <div className="w-full space-y-5 px-4 py-5 sm:px-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
          <FileCheck2 className="h-5 w-5" />
          Document Submission Tracker
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Track monthly documents received from external manpower, grouped by
          their ODOS contract name.
        </p>
      </div>
      {query.isLoading && (
        <p role="status" className="p-6 text-sm text-muted-foreground">
          Loading document submissions…
        </p>
      )}
      {query.error && (
        <div
          role="alert"
          className="space-y-3 rounded-lg border border-destructive/40 p-4"
        >
          <p>{query.error.message}</p>
          <Button variant="outline" onClick={() => query.refetch()}>
            Try again
          </Button>
        </div>
      )}
      {query.data && (
        <>
          {!detail ? (
            <>
              <button
                type="button"
                onClick={() => {
                  setOutstanding(true);
                  setSearch("");
                }}
                className="flex w-full items-center justify-between gap-4 rounded-lg border border-amber-300 bg-amber-50 p-5 text-left dark:border-amber-800 dark:bg-amber-950/30"
              >
                <div>
                  <p className="text-sm font-medium">
                    Documents outstanding · {monthLabel(defaults.from)}
                  </p>
                  <p className="mt-2 text-3xl font-semibold tabular-nums">
                    {missing.length}
                    <span className="ml-2 text-sm font-normal text-muted-foreground">
                      manpower awaiting approval
                    </span>
                  </p>
                  <p className="mt-2 text-xs text-muted-foreground">
                    View names and their attached contracts
                  </p>
                </div>
                <ArrowRight className="h-5 w-5 shrink-0" />
              </button>
              <div className="space-y-3">
                <h2 className="text-lg font-semibold">Select a contract</h2>
                <p className="text-sm text-muted-foreground">
                  Names follow the Manpower Database. Contract names and
                  assignments come from the ODOS contract export.
                </p>
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {contracts.map((key) => {
                    const count = people.filter((p) =>
                      submissionContractKeys(p).includes(key),
                    ).length;
                    const due = missing.filter((p) =>
                      submissionContractKeys(p).includes(key),
                    ).length;
                    return (
                      <button
                        type="button"
                        key={key}
                        onClick={() => {
                          setSelected(key);
                          setSearch("");
                        }}
                        className="flex items-center justify-between gap-3 rounded-lg border bg-card p-5 text-left transition-colors hover:bg-muted/50"
                      >
                        <div>
                          <h3 className="font-semibold">{contractName(key)}</h3>
                          <p className="mt-2 text-sm text-muted-foreground">
                            {count} manpower
                          </p>
                          <p
                            className={`mt-1 text-xs ${due ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground"}`}
                          >
                            {due} outstanding · {monthLabel(defaults.from)}
                          </p>
                        </div>
                        <ArrowRight className="h-4 w-4 shrink-0" />
                      </button>
                    );
                  })}
                </div>
                {!contracts.length && (
                  <p className="rounded-lg border p-6 text-sm text-muted-foreground">
                    No contracts imported yet. Import the ODOS
                    contract-to-manpower export to begin.
                  </p>
                )}
              </div>
            </>
          ) : (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setSelected(null);
                  setOutstanding(false);
                  setSearch("");
                }}
              >
                <ArrowLeft className="mr-2 h-4 w-4" />
                All contracts
              </Button>
              <div className="space-y-1">
                <h2 className="text-lg font-semibold">
                  {outstanding
                    ? `Outstanding documents · ${monthLabel(defaults.from)}`
                    : contractName(selected!)}
                </h2>
                <p className="text-sm text-muted-foreground">
                  {outstanding
                    ? `${missing.length} manpower have incomplete submissions for last month. Only Approved counts as complete. Select a contract to update a status.`
                    : "Select the monthly submission status. Changes save automatically; only Approved counts as complete."}
                </p>
              </div>
              {!outstanding && (
                <form
                  className="flex flex-wrap items-end gap-3 rounded-lg border bg-card p-4"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (!submissionMonths(draft.from, draft.to).length) {
                      toast({
                        title: "Check the month range",
                        description:
                          "Choose From month before or equal to To month, up to 60 months.",
                        variant: "destructive",
                      });
                      return;
                    }
                    setRange({ ...draft });
                  }}
                >
                  <label className="space-y-1 text-sm">
                    From month
                    <Input
                      type="month"
                      required
                      value={draft.from}
                      onChange={(e) =>
                        setDraft({ ...draft, from: e.target.value })
                      }
                    />
                  </label>
                  <label className="space-y-1 text-sm">
                    To month
                    <Input
                      type="month"
                      required
                      value={draft.to}
                      onChange={(e) =>
                        setDraft({ ...draft, to: e.target.value })
                      }
                    />
                  </label>
                  <Button type="submit" size="sm">
                    Show range
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setRange(defaults);
                      setDraft(defaults);
                    }}
                  >
                    Previous & current month
                  </Button>
                </form>
              )}
              <div className="relative max-w-sm">
                <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                <Input
                  className="pl-9"
                  aria-label="Search manpower or contract"
                  placeholder="Search manpower or contract…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              {!canWrite && !outstanding && (
                <p className="text-sm text-muted-foreground">
                  You have view-only access. An HR administrator with edit
                  access can update submission status.
                </p>
              )}
              <div
                role="region"
                aria-label="Document submissions table"
                tabIndex={0}
                className="max-h-[60vh] overflow-auto overscroll-contain rounded-lg border bg-card"
              >
                <table className="w-full text-sm">
                  <thead className="sticky top-0 z-10 bg-muted">
                    <tr>
                      <th
                        scope="col"
                        className="min-w-[240px] px-4 py-3 text-left"
                      >
                        Name
                      </th>
                      {outstanding ? (
                        <>
                          <th scope="col" className="px-4 py-3 text-left">
                            Attached contract
                          </th>
                          <th scope="col" className="px-4 py-3 text-center">
                            Status
                          </th>
                        </>
                      ) : (
                        months.map((month) => (
                          <th
                            scope="col"
                            key={month}
                            className="min-w-[160px] px-4 py-3 text-center"
                          >
                            {monthLabel(month)}
                          </th>
                        ))
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((p) => (
                      <tr key={p.id} className="border-t">
                        <td className="px-4 py-3 font-medium">{p.name}</td>
                        {outstanding ? (
                          <>
                            <td className="px-4 py-3">
                              <div className="flex flex-col items-start gap-2">
                                {submissionContractKeys(p).map((key) => (
                                  <button
                                    key={key}
                                    className="text-left text-primary hover:underline"
                                    onClick={() => {
                                      setSelected(key);
                                      setOutstanding(false);
                                      setRange(defaults);
                                      setDraft(defaults);
                                      setSearch("");
                                    }}
                                  >
                                    {contractName(key)}
                                  </button>
                                ))}
                              </div>
                            </td>
                            <td className="px-4 py-3 text-center align-middle">
                              <span
                                className={`inline-flex rounded-full border px-3 py-1 text-xs font-medium ${STATUS_COLORS[receipts.get(`${p.id}:${defaults.from}`)?.status ?? "Not Available"]}`}
                              >
                                {receipts.get(`${p.id}:${defaults.from}`)
                                  ?.status ?? "Not Available"}
                              </span>
                            </td>
                          </>
                        ) : (
                          months.map((month) => {
                            const key = `${p.id}:${month}`;
                            const receipt = receipts.get(key);
                            return (
                              <td
                                key={month}
                                className="px-4 py-3 text-center align-middle"
                              >
                                {submissionApplicable(p, month) ? (
                                  <div className="flex items-center justify-center">
                                    <select
                                      aria-label={`Submission status for ${p.name} for ${monthLabel(month)}`}
                                      value={receipt?.status ?? "Not Available"}
                                      disabled={
                                        !canWrite ||
                                        pending.has(key) ||
                                        query.isFetching
                                      }
                                      onChange={(event) =>
                                        changeStatus(
                                          p,
                                          month,
                                          event.target
                                            .value as SubmissionStatus,
                                        )
                                      }
                                      title={
                                        pending.has(key)
                                          ? "Saving…"
                                          : receipt
                                            ? `${receipt.status} · updated ${new Date(receipt.updatedAt).toLocaleString()}`
                                            : "Not Available"
                                      }
                                      className={`h-9 w-[150px] rounded-full border px-2 text-center text-xs font-semibold [text-align-last:center] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-70 ${STATUS_COLORS[receipt?.status ?? "Not Available"]}`}
                                    >
                                      {SUBMISSION_STATUSES.map((status) => (
                                        <option
                                          key={status}
                                          value={status}
                                          className={STATUS_COLORS[status]}
                                        >
                                          {status}
                                        </option>
                                      ))}
                                    </select>
                                  </div>
                                ) : (
                                  <span
                                    className="text-xs text-muted-foreground"
                                    title="Outside contract dates"
                                  >
                                    N/A
                                  </span>
                                )}
                              </td>
                            );
                          })
                        )}
                      </tr>
                    ))}
                    {!filtered.length && (
                      <tr>
                        <td
                          colSpan={outstanding ? 3 : months.length + 1}
                          className="p-8 text-center text-muted-foreground"
                        >
                          {search
                            ? "No matching manpower."
                            : outstanding
                              ? "All submissions for last month are approved."
                              : "No manpower attached to this contract."}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              {!outstanding && (
                <div className="space-y-2 text-xs text-muted-foreground">
                  <div
                    className="flex flex-wrap items-center gap-2"
                    aria-label="Submission status colours"
                  >
                    {SUBMISSION_STATUSES.map((status) => (
                      <span
                        key={status}
                        className={`rounded-full border px-3 py-1 font-medium ${STATUS_COLORS[status]}`}
                      >
                        {status}
                      </span>
                    ))}
                  </div>
                  <p>
                    Only Approved counts as complete. All other statuses remain
                    outstanding. N/A = outside contract dates. People with no
                    contract dates are included for all months.
                  </p>
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
