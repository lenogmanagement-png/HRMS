/* Independent Contractor Payroll (ICP) to Contract Management SRF link.
   The picker HR uses on a payroll group, the "already has payroll" check,
   the category to contract mapping, the batch margin panel and the tool
   that links older groups. Rules: lib/db/src/icp-srf.ts. */
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SearchSelect } from "@/components/search-select";
import {
  fetchBatchSrfMargins,
  fetchOdosContracts,
  fetchOdosSrfs,
  fetchSrfMatchSuggestions,
  linkGroupSrf,
  PayrollSrfRepeatError,
  setCategoryOdosContract,
  type PayrollCategory,
} from "@/lib/freelance-payroll-api";
import {
  ICP_MARGIN_FLOOR,
  ICP_REVENUE_LABELS,
  odosSrfLabel,
  type GroupOdosSrf,
  type IcpSrfRepeatWarning,
  type OdosSrfOption,
} from "@workspace/db/icp-srf";
import { PAYROLL_MONTHS } from "@workspace/db/freelance-payroll";

const money = (n: number | string) =>
  new Intl.NumberFormat("en-MY", { style: "currency", currency: "MYR" }).format(
    Number(n),
  );
const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
const icpSoFar = (srf: OdosSrfOption) => {
  if (!srf.icp) return 0;
  return (
    Number(srf.icp.preparing) + Number(srf.icp.approved) + Number(srf.icp.paid)
  );
};

export const odosSrfsQueryKey = (categoryId: number) => [
  "freelance-payroll",
  "odos-srfs",
  categoryId,
];

/** The mapped contract's Daily Manpower SRFs for a category, or not mapped. */
export function useOdosSrfs(categoryId: number) {
  return useQuery({
    queryKey: odosSrfsQueryKey(categoryId),
    queryFn: () => fetchOdosSrfs(categoryId),
    enabled: categoryId > 0,
    staleTime: 30_000,
    retry: false,
  });
}

export type IcpSrfChoice = { mode: "srf"; srfId: number | null } | { mode: "none" };

/**
 * Choose an SRF from Contract Management, or No SRF and type a reference.
 * Only shown for categories HR has mapped to a CM contract.
 */
export function IcpSrfPicker({
  categoryId,
  choice,
  onChange,
  disabled,
}: {
  categoryId: number;
  choice: IcpSrfChoice;
  onChange: (choice: IcpSrfChoice, srf: OdosSrfOption | null) => void;
  disabled?: boolean;
}) {
  const query = useOdosSrfs(categoryId);
  const srfs = query.data?.srfs ?? [];
  const options = useMemo(
    () =>
      srfs.map((srf) => {
        const soFar = icpSoFar(srf);
        return {
          value: srf.id,
          label: odosSrfLabel(srf),
          detail: [
            srf.status,
            srf.description,
            soFar > 0 ? `ICP payroll so far ${money(soFar)}` : null,
          ]
            .filter(Boolean)
            .join(" · "),
        };
      }),
    [srfs],
  );
  if (!categoryId) return null;
  if (query.isLoading)
    return (
      <p className="text-xs text-muted-foreground">
        Checking Contract Management for SRFs…
      </p>
    );
  if (query.error)
    return (
      <p className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
        Contract Management could not be reached ({query.error.message}). You
        can still save this group with No SRF and link it later.
      </p>
    );
  if (!query.data?.mapped)
    return (
      <p className="text-xs text-muted-foreground">
        This category is not mapped to a Contract Management contract, so no
        SRF can be picked. Map it under Reference Lists to send its payroll
        cost to an SRF.
      </p>
    );
  const picked =
    choice.mode === "srf" && choice.srfId
      ? (srfs.find((s) => s.id === choice.srfId) ?? null)
      : null;
  return (
    <div className="space-y-2 rounded-lg border p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-xs font-medium">
          SRF in Contract Management (Daily Manpower)
        </p>
        <p className="text-xs text-muted-foreground">
          {query.data.contractLabel}
        </p>
      </div>
      <div className="flex flex-wrap gap-4 text-sm">
        <label className="flex items-center gap-2">
          <input
            type="radio"
            name={`icp-srf-mode-${categoryId}`}
            checked={choice.mode === "srf"}
            disabled={disabled}
            onChange={() => onChange({ mode: "srf", srfId: null }, null)}
          />
          Pick an SRF
        </label>
        <label className="flex items-center gap-2">
          <input
            type="radio"
            name={`icp-srf-mode-${categoryId}`}
            checked={choice.mode === "none"}
            disabled={disabled}
            onChange={() => onChange({ mode: "none" }, null)}
          />
          No SRF (type the reference)
        </label>
      </div>
      {choice.mode === "srf" && (
        <>
          <SearchSelect
            ariaLabel="SRF reference"
            options={options}
            value={choice.srfId}
            disabled={disabled}
            placeholder={
              srfs.length
                ? "Search and select the SRF reference"
                : "This contract has no Daily Manpower SRF yet"
            }
            searchPlaceholder="Search SRF reference or description…"
            emptyText="No SRF matches."
            onChange={(id) =>
              onChange(
                { mode: "srf", srfId: id },
                srfs.find((s) => s.id === id) ?? null,
              )
            }
          />
          {picked && icpSoFar(picked) > 0 && (
            <p className="text-xs text-amber-700 dark:text-amber-300">
              This SRF already has {money(icpSoFar(picked))} of contractor
              payroll. You will be asked to confirm this is an additional
              payment.
            </p>
          )}
        </>
      )}
    </div>
  );
}

/** "This SRF already has payroll": HR confirms it is another payment. */
export function IcpSrfRepeatPanel({
  warning,
  busy,
  onConfirm,
  onCancel,
}: {
  warning: IcpSrfRepeatWarning;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const [verified, setVerified] = useState(false);
  return (
    <div
      role="alert"
      className="space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-50"
    >
      <p className="font-semibold">
        {warning.srf.reference} already has contractor payroll of{" "}
        {money(warning.previousTotal)}.
      </p>
      <p>
        Check this is a second payment or a top up for the same SRF, not the
        same work keyed in twice. The new amount is added on top of what is
        already costed to the SRF.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left">
              <th className="py-1 pr-2">Reference</th>
              <th className="py-1 pr-2">Category</th>
              <th className="py-1 pr-2">Period</th>
              <th className="py-1 pr-2 text-right">Workers</th>
              <th className="py-1 pr-2 text-right">Total</th>
              <th className="py-1">Stage</th>
            </tr>
          </thead>
          <tbody>
            {warning.matches.map((m) => (
              <tr key={m.groupId} className="border-t border-amber-200 dark:border-amber-800">
                <td className="py-1 pr-2">{m.reference}</td>
                <td className="py-1 pr-2">{m.category}</td>
                <td className="py-1 pr-2">
                  {PAYROLL_MONTHS[m.month - 1]} {m.year}
                </td>
                <td className="py-1 pr-2 text-right">{m.workers}</td>
                <td className="py-1 pr-2 text-right tabular-nums">
                  {money(m.total)}
                </td>
                <td className="py-1 capitalize">{m.stage}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={verified}
          onChange={(e) => setVerified(e.target.checked)}
        />
        I have checked this is an additional payment for this SRF.
      </label>
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
          Go back
        </Button>
        <Button type="button" disabled={busy || !verified} onClick={onConfirm}>
          Confirm additional payment and save
        </Button>
      </div>
    </div>
  );
}

/** The SRF a group is linked to, as a short line with a CM link. */
export function IcpGroupSrfTag({
  srf,
  cmOrigin,
}: {
  srf: GroupOdosSrf;
  cmOrigin?: string | null;
}) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1 text-xs">
      <span className="rounded border border-sky-300 bg-sky-50 px-1.5 py-0.5 font-medium text-sky-900 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-100">
        SRF {srf.reference}
      </span>
      {srf.additional && (
        <span className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          Additional payment
        </span>
      )}
      {cmOrigin && (
        <a
          className="inline-flex items-center gap-0.5 text-sky-700 underline dark:text-sky-300"
          href={`${cmOrigin}/contracts/${srf.contractId}?srf=${srf.id}`}
          target="_blank"
          rel="noreferrer"
        >
          Open in CM <ExternalLink className="h-3 w-3" />
        </a>
      )}
    </span>
  );
}

/**
 * Link an existing group to an SRF, change it or clear it. The group's
 * reference text and payslips stay as they are.
 */
export function IcpGroupSrfLink({
  groupId,
  categoryId,
  current,
  canEdit,
}: {
  groupId: number;
  categoryId: number;
  current: GroupOdosSrf | null | undefined;
  canEdit: boolean;
}) {
  const qc = useQueryClient();
  const list = useOdosSrfs(categoryId);
  const [editing, setEditing] = useState(false);
  const [choice, setChoice] = useState<IcpSrfChoice>(
    current ? { mode: "srf", srfId: current.id } : { mode: "none" },
  );
  const [warning, setWarning] = useState<IcpSrfRepeatWarning | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save(token?: string) {
    const srfId = choice.mode === "srf" ? choice.srfId : null;
    if (choice.mode === "srf" && !srfId) {
      setError("Pick an SRF, or choose No SRF.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await linkGroupSrf(groupId, srfId, token);
      setWarning(null);
      setEditing(false);
      await qc.invalidateQueries({ queryKey: ["freelance-payroll"] });
    } catch (e) {
      if (e instanceof PayrollSrfRepeatError) setWarning(e.warning);
      else setError(e instanceof Error ? e.message : "Could not link the SRF.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-2 rounded-lg border p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-medium">SRF in Contract Management</p>
          {current ? (
            <IcpGroupSrfTag srf={current} cmOrigin={list.data?.cmOrigin} />
          ) : (
            <p className="text-xs text-muted-foreground">
              No SRF. This group's cost is not sent to Contract Management.
            </p>
          )}
        </div>
        {canEdit && !editing && list.data?.mapped && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setEditing(true)}
          >
            {current ? "Change SRF" : "Link SRF"}
          </Button>
        )}
      </div>
      {editing && (
        <>
          <IcpSrfPicker
            categoryId={categoryId}
            choice={choice}
            disabled={busy}
            onChange={(next) => {
              setChoice(next);
              setWarning(null);
            }}
          />
          {warning ? (
            <IcpSrfRepeatPanel
              warning={warning}
              busy={busy}
              onConfirm={() => save(warning.token)}
              onCancel={() => setWarning(null)}
            />
          ) : (
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setEditing(false);
                  setError("");
                }}
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={busy}
                onClick={() => save()}
              >
                Save SRF link
              </Button>
            </div>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

/** Map a payroll category to a Contract Management master contract. */
export function IcpCategoryContractDialog({
  category,
  onClose,
}: {
  category: PayrollCategory;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const contracts = useQuery({
    queryKey: ["freelance-payroll", "odos-contracts"],
    queryFn: fetchOdosContracts,
    retry: false,
  });
  const [contractId, setContractId] = useState<number | null>(
    category.odosContractId ?? null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const options = (contracts.data?.contracts ?? []).map((c) => ({
    value: c.id,
    label: c.label,
    detail: [
      c.client,
      `${c.dailyManpowerSrfs} Daily Manpower SRF${c.dailyManpowerSrfs === 1 ? "" : "s"}`,
    ]
      .filter(Boolean)
      .join(" · "),
  }));
  async function save() {
    setBusy(true);
    setError("");
    try {
      await setCategoryOdosContract(category.id, category.version, contractId);
      await qc.invalidateQueries({ queryKey: ["freelance-payroll"] });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the mapping.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Contract Management contract</DialogTitle>
          <DialogDescription>
            Payroll groups in {category.name} can then be linked to this
            contract's Daily Manpower SRFs, and their cost shows on the SRF.
          </DialogDescription>
        </DialogHeader>
        {contracts.isLoading ? (
          <p className="text-sm text-muted-foreground">Loading contracts…</p>
        ) : contracts.error ? (
          <p role="alert" className="text-sm text-destructive">
            Contract Management could not be reached ({contracts.error.message}).
          </p>
        ) : (
          <SearchSelect
            ariaLabel="Contract Management contract"
            options={options}
            value={contractId}
            onChange={setContractId}
            clearable
            disabled={busy}
            placeholder="Not mapped"
            searchPlaceholder="Search contract number, client or description…"
          />
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={busy || contracts.isLoading || Boolean(contracts.error)}
            onClick={save}
          >
            Save
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Margin per SRF on a batch, for Reviewer, Approver and HR. Shown on screen
 * only; never part of the printed report or the PDF.
 */
export function IcpBatchMarginPanel({ batchId }: { batchId: number }) {
  const query = useQuery({
    queryKey: ["payroll-batch-srf-margins", batchId],
    queryFn: () => fetchBatchSrfMargins(batchId),
    staleTime: 30_000,
    retry: false,
  });
  const data = query.data;
  if (!data?.allowed || !data.srfs.length) return null;
  return (
    <Card className="p-4 space-y-3" data-print-hidden="true">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold">SRF margin (Contract Management)</h2>
        <p className="text-xs text-muted-foreground">
          Payroll cost with Misc Cost on top, against the SRF claim. Flagged
          below {pct(ICP_MARGIN_FLOOR)}. Not printed.
        </p>
      </div>
      {data.odosError && (
        <p className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          Contract Management could not be reached ({data.odosError}). Payroll
          figures are from HRMS only; the claim and margin are not shown.
        </p>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr className="text-left">
              <th className="py-2 pr-3">SRF</th>
              <th className="py-2 pr-3 text-right">This batch</th>
              <th className="py-2 pr-3 text-right">Other approved or paid</th>
              <th className="py-2 pr-3 text-right">ICP cost (with Misc)</th>
              <th className="py-2 pr-3 text-right">SRF claim</th>
              <th className="py-2 pr-3 text-right">Margin</th>
            </tr>
          </thead>
          <tbody>
            {data.srfs.map((s) => (
              <tr key={s.srfId} className="border-t align-top">
                <td className="py-2 pr-3">
                  <p className="font-medium">
                    {s.reference}
                    {s.runningNumber ? ` (No. ${s.runningNumber})` : ""}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {[s.contractLabel, s.status].filter(Boolean).join(" · ")}
                  </p>
                  <div className="mt-1 flex flex-wrap gap-2 text-xs">
                    {s.additional && (
                      <span className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
                        Additional payment
                      </span>
                    )}
                    {s.cmUrl && (
                      <a
                        className="inline-flex items-center gap-0.5 text-sky-700 underline dark:text-sky-300"
                        href={s.cmUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Open in CM <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                </td>
                <td className="py-2 pr-3 text-right tabular-nums">
                  {money(s.thisBatch)}
                </td>
                <td className="py-2 pr-3 text-right tabular-nums">
                  {money(s.otherCounted)}
                </td>
                <td className="py-2 pr-3 text-right tabular-nums">
                  {money(s.totalCost)}
                  <p className="text-xs text-muted-foreground">
                    incl. {pct(s.miscRate)} Misc
                  </p>
                  {s.estimatedTotalCost != null && s.estimatedTotalCost > 0 && (
                    <p className="text-xs text-muted-foreground">
                      MCS estimate {money(s.estimatedTotalCost)}
                    </p>
                  )}
                </td>
                <td className="py-2 pr-3 text-right tabular-nums">
                  {s.revenue != null ? (
                    <>
                      {money(s.revenue)}
                      {s.revenueSource && (
                        <p className="text-xs text-muted-foreground">
                          {ICP_REVENUE_LABELS[s.revenueSource]}
                        </p>
                      )}
                    </>
                  ) : (
                    <span className="text-muted-foreground">
                      {data.odosError ? "Unavailable" : "Not yet prepared"}
                    </span>
                  )}
                </td>
                <td className="py-2 pr-3 text-right tabular-nums">
                  {s.margin != null ? (
                    <span
                      className={
                        s.belowFloor
                          ? "font-semibold text-red-700 dark:text-red-300"
                          : "font-semibold text-emerald-700 dark:text-emerald-300"
                      }
                    >
                      {pct(s.margin)}
                      {s.belowFloor && (
                        <span className="block text-xs font-normal">
                          Below {pct(ICP_MARGIN_FLOOR)}
                        </span>
                      )}
                      {s.profit != null && (
                        <span className="block text-xs font-normal text-muted-foreground">
                          {money(s.profit)}
                        </span>
                      )}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">Not yet prepared</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

/**
 * Older groups in mapped categories that carry no SRF yet, with the SRFs
 * whose reference matches. HR links each one; nothing is linked on its own.
 */
export function IcpSrfMatchDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ["freelance-payroll", "odos-match-suggestions"],
    queryFn: fetchSrfMatchSuggestions,
    retry: false,
  });
  const [picked, setPicked] = useState<Record<number, number>>({});
  const [busyId, setBusyId] = useState<number | null>(null);
  const [warning, setWarning] = useState<{
    groupId: number;
    srfId: number;
    warning: IcpSrfRepeatWarning;
  } | null>(null);
  const [error, setError] = useState("");
  async function link(groupId: number, srfId: number, token?: string) {
    setBusyId(groupId);
    setError("");
    try {
      await linkGroupSrf(groupId, srfId, token);
      setWarning(null);
      await qc.invalidateQueries({ queryKey: ["freelance-payroll"] });
    } catch (e) {
      if (e instanceof PayrollSrfRepeatError)
        setWarning({ groupId, srfId, warning: e.warning });
      else setError(e instanceof Error ? e.message : "Could not link the SRF.");
    } finally {
      setBusyId(null);
    }
  }
  const suggestions = query.data?.suggestions ?? [];
  return (
    <Dialog open onOpenChange={(open) => !open && busyId === null && onClose()}>
      <DialogContent className="sm:max-w-4xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Link older payroll groups to SRFs</DialogTitle>
          <DialogDescription>
            Groups in mapped categories with no SRF, whose reference matches an
            SRF reference in Contract Management. Check each one and link it.
            Nothing is linked until you choose.
          </DialogDescription>
        </DialogHeader>
        {query.isLoading ? (
          <p className="text-sm text-muted-foreground">Looking for matches…</p>
        ) : query.error ? (
          <p role="alert" className="text-sm text-destructive">
            {query.error.message}
          </p>
        ) : !suggestions.length ? (
          <p className="text-sm text-muted-foreground">
            No matches.{" "}
            {query.data?.unlinkedInMappedCategories
              ? `${query.data.unlinkedInMappedCategories} group(s) in mapped categories have no SRF; link them from the group itself.`
              : ""}
          </p>
        ) : (
          <div className="space-y-2">
            {suggestions.map((s) => {
              const chosen = picked[s.groupId] ?? s.candidates[0]!.id;
              return (
                <div key={s.groupId} className="rounded-lg border p-3 text-sm space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-medium">{s.reference}</p>
                      <p className="text-xs text-muted-foreground">
                        {s.category} · {PAYROLL_MONTHS[s.month - 1]} {s.year} ·{" "}
                        {s.workers} worker{s.workers === 1 ? "" : "s"} ·{" "}
                        {money(s.total)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {s.candidates.length > 1 ? (
                        <select
                          aria-label={`SRF for ${s.reference}`}
                          className="h-8 rounded-md border px-2 text-sm"
                          value={chosen}
                          onChange={(e) =>
                            setPicked({ ...picked, [s.groupId]: Number(e.target.value) })
                          }
                        >
                          {s.candidates.map((c) => (
                            <option key={c.id} value={c.id}>
                              {odosSrfLabel(c)} · {c.status}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="text-xs">
                          {odosSrfLabel(s.candidates[0]!)} · {s.candidates[0]!.status}
                        </span>
                      )}
                      <Button
                        size="sm"
                        disabled={busyId !== null}
                        onClick={() => link(s.groupId, chosen)}
                      >
                        Link
                      </Button>
                    </div>
                  </div>
                  {warning?.groupId === s.groupId && (
                    <IcpSrfRepeatPanel
                      warning={warning.warning}
                      busy={busyId !== null}
                      onConfirm={() =>
                        link(warning.groupId, warning.srfId, warning.warning.token)
                      }
                      onCancel={() => setWarning(null)}
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex justify-end">
          <Button variant="outline" disabled={busyId !== null} onClick={onClose}>
            Close
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
