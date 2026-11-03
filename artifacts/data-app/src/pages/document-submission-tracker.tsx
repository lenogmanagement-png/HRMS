import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, FileCheck2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { useCanWrite } from "@/components/module-scope";
import { useToast } from "@/hooks/use-toast";
import {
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

function monthLabel(month: string) {
  return new Date(`${month}-01T12:00:00`).toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
  });
}
const contractKey = (person: SubmissionPerson) =>
  person.projectLocationId == null
    ? "unassigned"
    : String(person.projectLocationId);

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
    query.data?.locations.map((l) => [String(l.id), l.name]) ?? [],
  );
  const contractName = (key: string) => names.get(key) ?? "Unassigned";
  const missing = people.filter(
    (p) =>
      submissionApplicable(p, defaults.from) &&
      !receipts.get(`${p.id}:${defaults.from}`)?.received,
  );
  const contracts = [
    ...(query.data?.locations.map((l) => String(l.id)) ?? []),
    ...(people.some((p) => p.projectLocationId == null) ? ["unassigned"] : []),
  ];
  const filtered = (
    outstanding ? missing : people.filter((p) => contractKey(p) === selected)
  ).filter((p) =>
    `${p.name} ${contractName(contractKey(p))}`
      .toLowerCase()
      .includes(search.toLowerCase()),
  );

  async function toggle(
    person: SubmissionPerson,
    month: string,
    received: boolean,
  ) {
    const key = `${person.id}:${month}`;
    if (pending.has(key)) return;
    setPending((before) => new Set(before).add(key));
    try {
      await saveDocumentSubmission(
        person.id,
        month,
        received,
        receipts.get(key)?.version ?? 0,
      );
      await qc.invalidateQueries({ queryKey: documentSubmissionQueryKey });
      toast({
        title: received ? "Document marked as received" : "Receipt cleared",
        description: `${person.name} · ${monthLabel(month)}`,
      });
    } catch (error) {
      toast({
        title: "Could not save receipt",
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
          their Attached To contract.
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
                      manpower yet to submit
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
                  Names and attachments follow the Manpower Database
                  automatically.
                </p>
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {contracts.map((key) => {
                    const count = people.filter(
                      (p) => contractKey(p) === key,
                    ).length;
                    const due = missing.filter(
                      (p) => contractKey(p) === key,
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
                    No contracts yet. Add project locations and manpower in the
                    Manpower Database to begin.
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
                    ? `${missing.length} manpower have not submitted last month's documents. Select a contract to record receipt.`
                    : "Tick a month when HR receives the documents. Changes save automatically."}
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
                  access can record receipt.
                </p>
              )}
              <div className="overflow-x-auto rounded-lg border bg-card">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50">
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
                          <th scope="col" className="px-4 py-3 text-left">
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
                              <button
                                className="text-left text-primary hover:underline"
                                onClick={() => {
                                  setSelected(contractKey(p));
                                  setOutstanding(false);
                                  setRange(defaults);
                                  setDraft(defaults);
                                  setSearch("");
                                }}
                              >
                                {contractName(contractKey(p))}
                              </button>
                            </td>
                            <td className="px-4 py-3 text-amber-700 dark:text-amber-400">
                              Not received
                            </td>
                          </>
                        ) : (
                          months.map((month) => {
                            const key = `${p.id}:${month}`;
                            const receipt = receipts.get(key);
                            return (
                              <td key={month} className="px-4 py-3 text-center">
                                {submissionApplicable(p, month) ? (
                                  <Checkbox
                                    aria-label={`Documents received from ${p.name} for ${monthLabel(month)}`}
                                    checked={receipt?.received ?? false}
                                    disabled={
                                      !canWrite ||
                                      pending.has(key) ||
                                      query.isFetching
                                    }
                                    onCheckedChange={(value) =>
                                      toggle(p, month, value === true)
                                    }
                                    title={
                                      pending.has(key)
                                        ? "Saving…"
                                        : receipt?.received
                                          ? `Received · updated ${new Date(receipt.updatedAt).toLocaleString()}`
                                          : "Not received"
                                    }
                                  />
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
                              ? "All documents for last month have been received."
                              : "No manpower attached to this contract."}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              {!outstanding && (
                <p className="text-xs text-muted-foreground">
                  Checked = received · Unchecked = not received · N/A = outside
                  contract dates. People with no contract dates are included for
                  all months.
                </p>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
