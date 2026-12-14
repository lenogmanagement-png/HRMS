import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  BACKDATE_WARNING_DAYS,
  TERMINATION_REASONS,
  daysBetween,
  manpowerStatus,
  terminationReasonLabel,
  todayMyt,
  type TerminationReason,
} from "@workspace/db/external-manpower";
import {
  editTermination,
  fetchManpowerHistory,
  rehireManpower,
  terminateManpower,
  undoTermination,
  type ExternalManpower,
  type ManpowerEvent,
  type ProjectLocation,
} from "@/lib/external-manpower-api";
import {
  PayrollField as Field,
  payrollSelectClass as selectClass,
} from "@/components/freelance-payroll-forms";

/* Termination instead of delete (Jason, 2026-12-14). The rules live in
   lib/db/src/external-manpower.ts; ODOS keeps a terminated person on every
   contract for every month up to the last working day, and drops them from
   the month after. */

const MONTHS = [
  "January", "February", "March", "April", "May", "June", "July",
  "August", "September", "October", "November", "December",
];

/** "January 2027": the first month a person is off ODOS's contracts. */
export function firstMonthWithout(lastWorkingDay: string): string {
  const y = Number(lastWorkingDay.slice(0, 4));
  const m = Number(lastWorkingDay.slice(5, 7));
  return m === 12 ? `${MONTHS[0]} ${y + 1}` : `${MONTHS[m]} ${y}`;
}

/** "15 Dec 2026". */
export function shortDate(day: string | null | undefined): string {
  if (!day) return "";
  const [y, m, d] = day.slice(0, 10).split("-").map(Number);
  return `${d} ${MONTHS[m - 1].slice(0, 3)} ${y}`;
}

function DateNotes({ lastWorkingDay }: { lastWorkingDay: string }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(lastWorkingDay)) return null;
  const today = todayMyt();
  const ago = daysBetween(lastWorkingDay, today);
  return (
    <div className="space-y-1.5 text-xs">
      <p className="rounded-md border bg-muted/40 px-3 py-2">
        Stays on their ODOS contracts up to <strong>{shortDate(lastWorkingDay)}</strong>,
        including that month. Off every contract from{" "}
        <strong>{firstMonthWithout(lastWorkingDay)}</strong>.
      </p>
      {lastWorkingDay >= today && (
        <p className="rounded-md border border-sky-300 bg-sky-50 px-3 py-2 text-sky-900 dark:bg-sky-950/30 dark:text-sky-200">
          The last working day is ahead, so the status reads Leaving until then
          and turns Terminated by itself the day after.
        </p>
      )}
      {ago > BACKDATE_WARNING_DAYS && (
        <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
          This date is {ago} days ago. Payroll or PO/SRF already keyed in ODOS
          for months after it stays as it is; check those months with the
          contract team.
        </p>
      )}
    </div>
  );
}

function ReasonFields({
  value,
  onChange,
}: {
  value: { lastWorkingDay: string; reason: TerminationReason; note: string };
  onChange: (next: { lastWorkingDay: string; reason: TerminationReason; note: string }) => void;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Last working day *">
        <Input
          type="date"
          required
          value={value.lastWorkingDay}
          onChange={(e) => onChange({ ...value, lastWorkingDay: e.target.value })}
        />
      </Field>
      <Field label="Reason *">
        <select
          className={selectClass}
          value={value.reason}
          onChange={(e) =>
            onChange({ ...value, reason: e.target.value as TerminationReason })
          }
        >
          {TERMINATION_REASONS.map((r) => (
            <option key={r.code} value={r.code}>
              {r.label}
            </option>
          ))}
        </select>
      </Field>
      <div className="sm:col-span-2">
        <Field label={value.reason === "other" ? "Note *" : "Note"}>
          <Textarea
            rows={2}
            maxLength={500}
            value={value.note}
            onChange={(e) => onChange({ ...value, note: e.target.value })}
          />
        </Field>
      </div>
    </div>
  );
}

function errorText(e: unknown, fallback: string) {
  return e instanceof Error ? e.message : fallback;
}

/**
 * Terminate one person, or many at once (a project demobilisation): one
 * date, one reason, all or nothing.
 */
export function TerminateDialog({
  people,
  everyone,
  locations,
  onDone,
  onClose,
}: {
  /** Preselected people; one for the row action, none for bulk. */
  people: ExternalManpower[];
  /** When set, the dialog offers a picker over these (bulk mode). */
  everyone?: ExternalManpower[];
  locations: ProjectLocation[];
  onDone: (count: number) => Promise<void> | void;
  onClose: () => void;
}) {
  const bulk = !!everyone;
  const [form, setForm] = useState({
    lastWorkingDay: todayMyt(),
    reason: (bulk ? "client_demobilisation" : "resignation") as TerminationReason,
    note: "",
  });
  const [chosen, setChosen] = useState<Set<number>>(
    () => new Set(people.map((p) => p.id)),
  );
  const [locationId, setLocationId] = useState<string>("");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const active = useMemo(
    () => (everyone ?? []).filter((p) => manpowerStatus(p) === "Active"),
    [everyone],
  );
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return active.filter(
      (p) =>
        (!locationId ||
          (locationId === "none"
            ? p.projectLocationId == null
            : String(p.projectLocationId) === locationId)) &&
        (!q ||
          p.name.toLowerCase().includes(q) ||
          p.icNumber.toLowerCase().includes(q) ||
          p.position.toLowerCase().includes(q)),
    );
  }, [active, locationId, search]);
  const selected = bulk
    ? active.filter((p) => chosen.has(p.id))
    : people;
  const allShownChosen = shown.length > 0 && shown.every((p) => chosen.has(p.id));

  async function submit() {
    setError("");
    if (!selected.length) {
      setError("Choose at least one person.");
      return;
    }
    if (form.reason === "other" && !form.note.trim()) {
      setError("Add a note when the reason is Other.");
      return;
    }
    setBusy(true);
    try {
      const result = await terminateManpower(selected, {
        ...form,
        note: form.note.trim(),
      });
      await onDone(result.manpower.length);
    } catch (e) {
      setError(errorText(e, "Could not terminate."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className={bulk ? "sm:max-w-3xl max-h-[90vh] overflow-y-auto" : "sm:max-w-lg"}>
        <DialogHeader>
          <DialogTitle>
            {bulk ? "Terminate several people" : `Terminate ${people[0]?.name}`}
          </DialogTitle>
          <DialogDescription>
            The record and its history are kept. ODOS marks their placements
            Inactive after the last working day; earlier months stay as they
            are. A mistake can be undone.
          </DialogDescription>
        </DialogHeader>
        <fieldset disabled={busy} className="space-y-4">
          {bulk && (
            <div className="space-y-2">
              <div className="grid gap-2 sm:grid-cols-2">
                <Field label="Attached To">
                  <select
                    className={selectClass}
                    value={locationId}
                    onChange={(e) => setLocationId(e.target.value)}
                  >
                    <option value="">Every location</option>
                    <option value="none">No location</option>
                    {locations.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Search">
                  <Input
                    value={search}
                    placeholder="Name, IC or position"
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </Field>
              </div>
              <div className="flex items-center justify-between text-xs">
                <label className="flex items-center gap-2">
                  <Checkbox
                    checked={allShownChosen}
                    onCheckedChange={(v) =>
                      setChosen((prev) => {
                        const next = new Set(prev);
                        for (const p of shown) v ? next.add(p.id) : next.delete(p.id);
                        return next;
                      })
                    }
                    aria-label="Select everyone shown"
                  />
                  Select everyone shown ({shown.length})
                </label>
                <span className="font-medium">{selected.length} selected</span>
              </div>
              <div className="max-h-56 overflow-y-auto rounded-md border">
                {shown.length === 0 ? (
                  <p className="p-3 text-xs text-muted-foreground">
                    Nobody Active matches.
                  </p>
                ) : (
                  shown.map((p) => (
                    <label
                      key={p.id}
                      className="flex items-center gap-2 border-b px-3 py-1.5 text-xs last:border-b-0 hover:bg-muted/40"
                    >
                      <Checkbox
                        checked={chosen.has(p.id)}
                        onCheckedChange={(v) =>
                          setChosen((prev) => {
                            const next = new Set(prev);
                            v ? next.add(p.id) : next.delete(p.id);
                            return next;
                          })
                        }
                        aria-label={`Select ${p.name}`}
                      />
                      <span className="font-medium">{p.name}</span>
                      <span className="text-muted-foreground">
                        {[p.position, p.icNumber].filter(Boolean).join(" · ")}
                      </span>
                    </label>
                  ))
                )}
              </div>
            </div>
          )}
          <ReasonFields value={form} onChange={setForm} />
          <DateNotes lastWorkingDay={form.lastWorkingDay} />
          {error && (
            <p className="whitespace-pre-line text-sm text-destructive">{error}</p>
          )}
        </fieldset>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={busy || !selected.length || !form.lastWorkingDay}
            onClick={() => void submit()}
          >
            {busy
              ? "Terminating…"
              : selected.length > 1
                ? `Terminate ${selected.length} people`
                : "Terminate"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Correct a recorded termination, or undo it. */
export function TerminationDialog({
  person,
  onDone,
  onClose,
}: {
  person: ExternalManpower;
  onDone: (message: string) => Promise<void> | void;
  onClose: () => void;
}) {
  const [form, setForm] = useState({
    lastWorkingDay: person.lastWorkingDay ?? todayMyt(),
    reason: (person.terminationReason ?? "resignation") as TerminationReason,
    note: person.terminationNote ?? "",
  });
  const [undoReason, setUndoReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function run(action: () => Promise<unknown>, message: string) {
    setError("");
    setBusy(true);
    try {
      await action();
      await onDone(message);
    } catch (e) {
      setError(errorText(e, "Could not save."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Termination of {person.name}</DialogTitle>
          <DialogDescription>
            {manpowerStatus(person) === "Leaving" ? "Leaving" : "Terminated"},
            last working day {shortDate(person.lastWorkingDay)},{" "}
            {terminationReasonLabel(person.terminationReason).toLowerCase()}.
          </DialogDescription>
        </DialogHeader>
        <fieldset disabled={busy} className="space-y-4">
          <ReasonFields value={form} onChange={setForm} />
          <DateNotes lastWorkingDay={form.lastWorkingDay} />
          <div className="flex justify-end">
            <Button
              onClick={() => {
                if (form.reason === "other" && !form.note.trim()) {
                  setError("Add a note when the reason is Other.");
                  return;
                }
                void run(
                  () => editTermination(person, { ...form, note: form.note.trim() }),
                  "Termination updated",
                );
              }}
            >
              Save changes
            </Button>
          </div>
          <div className="space-y-2 rounded-md border border-dashed p-3">
            <p className="text-sm font-medium">Terminated by mistake?</p>
            <p className="text-xs text-muted-foreground">
              Undo makes them Active again, here and on the ODOS contracts this
              termination ended. For someone coming back after leaving, use
              Rehire instead.
            </p>
            <Textarea
              rows={2}
              maxLength={500}
              placeholder="Why is the termination undone? (required)"
              value={undoReason}
              onChange={(e) => setUndoReason(e.target.value)}
            />
            <div className="flex justify-end">
              <Button
                variant="outline"
                disabled={!undoReason.trim()}
                onClick={() =>
                  void run(
                    () => undoTermination(person, undoReason.trim()),
                    "Termination undone",
                  )
                }
              >
                Undo termination
              </Button>
            </div>
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
        </fieldset>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Bring a terminated person back on a new engagement. */
export function RehireDialog({
  person,
  onDone,
  onClose,
}: {
  person: ExternalManpower;
  onDone: () => Promise<void> | void;
  onClose: () => void;
}) {
  const [startDate, setStartDate] = useState(todayMyt());
  const [contractEndDate, setContractEndDate] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const tooEarly =
    !!person.lastWorkingDay && !!startDate && startDate <= person.lastWorkingDay;
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Rehire {person.name}</DialogTitle>
          <DialogDescription>
            Same record, new engagement. Their earlier termination stays in the
            history. In ODOS the old placements stay Inactive; the contract
            team adds them to their new contract, which links by IC.
          </DialogDescription>
        </DialogHeader>
        <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
          <Field label="New start date *">
            <Input
              type="date"
              required
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
            />
          </Field>
          <Field label="Contract end date">
            <Input
              type="date"
              value={contractEndDate}
              onChange={(e) => setContractEndDate(e.target.value)}
            />
          </Field>
          <div className="sm:col-span-2">
            <Field label="Note">
              <Textarea
                rows={2}
                maxLength={500}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </Field>
          </div>
          {tooEarly && (
            <p className="text-xs text-amber-800 sm:col-span-2 dark:text-amber-200">
              The start date must be after the last working day (
              {shortDate(person.lastWorkingDay)}). To cancel the termination
              instead, use Undo.
            </p>
          )}
          {error && (
            <p className="text-sm text-destructive sm:col-span-2">{error}</p>
          )}
        </fieldset>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={busy || !startDate || tooEarly}
            onClick={async () => {
              setError("");
              setBusy(true);
              try {
                await rehireManpower(person, {
                  startDate,
                  contractEndDate: contractEndDate || null,
                  note: note.trim(),
                });
                await onDone();
              } catch (e) {
                setError(errorText(e, "Could not rehire."));
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? "Saving…" : "Rehire"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const ACTION_LABEL: Record<ManpowerEvent["action"], string> = {
  terminated: "Terminated",
  termination_edited: "Termination changed",
  termination_undone: "Termination undone",
  rehired: "Rehired",
  deleted: "Deleted",
};

/** Who changed what, newest first. */
export function HistoryDialog({
  person,
  onClose,
}: {
  person: ExternalManpower;
  onClose: () => void;
}) {
  const { data, isLoading, error } = useQuery({
    queryKey: ["external-manpower", "history", person.id],
    queryFn: () => fetchManpowerHistory(person.id),
  });
  const line = (e: ManpowerEvent) => {
    const after = (e.after ?? {}) as Record<string, string | null>;
    const before = (e.before ?? {}) as Record<string, string | null>;
    if (e.action === "terminated" || e.action === "termination_edited")
      return `Last working day ${shortDate(after.lastWorkingDay)}, ${terminationReasonLabel(after.terminationReason).toLowerCase()}${
        e.action === "termination_edited" && before.lastWorkingDay !== after.lastWorkingDay
          ? ` (was ${shortDate(before.lastWorkingDay)})`
          : ""
      }`;
    if (e.action === "termination_undone")
      return `Was last working day ${shortDate(before.lastWorkingDay)}`;
    if (e.action === "rehired")
      return `New engagement from ${shortDate(after.rehiredOn)}${after.contractEndDate ? ` to ${shortDate(after.contractEndDate)}` : ""}`;
    return "";
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>History of {person.name}</DialogTitle>
          <DialogDescription>
            Terminations, changes, undos and rehires. Kept permanently.
          </DialogDescription>
        </DialogHeader>
        {isLoading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : error ? (
          <p className="text-sm text-destructive">{(error as Error).message}</p>
        ) : !data?.length ? (
          <p className="text-sm text-muted-foreground">
            No termination history. The person has been Active since they were
            added.
          </p>
        ) : (
          <ol className="space-y-2">
            {data.map((e) => (
              <li key={e.id} className="rounded-md border px-3 py-2 text-sm">
                <div className="flex justify-between gap-2">
                  <span className="font-medium">{ACTION_LABEL[e.action]}</span>
                  <span className="text-xs text-muted-foreground">
                    {new Date(e.createdAt).toLocaleString("en-GB", {
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                      timeZone: "Asia/Kuala_Lumpur",
                    })}
                  </span>
                </div>
                <div className="text-xs">{line(e)}</div>
                {e.action === "termination_undone" && e.reason && (
                  <div className="text-xs text-muted-foreground">Why: {e.reason}</div>
                )}
                {e.note && (
                  <div className="text-xs text-muted-foreground">Note: {e.note}</div>
                )}
                <div className="text-xs text-muted-foreground">
                  By {e.actorName || "unknown"}
                </div>
              </li>
            ))}
          </ol>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Super admins only: remove a record created by mistake, with a reason. */
export function DeleteManpowerDialog({
  person,
  onConfirm,
  onClose,
}: {
  person: ExternalManpower;
  onConfirm: (reason: string) => Promise<void>;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Delete {person.name}?</DialogTitle>
          <DialogDescription>
            Only for a record created by mistake, such as a duplicate. Anyone
            who worked should be terminated instead, which keeps their history.
            Their ODOS placements will be marked Inactive. This cannot be
            undone.
          </DialogDescription>
        </DialogHeader>
        <Textarea
          rows={2}
          maxLength={500}
          placeholder="Why is this record deleted? (required)"
          value={reason}
          disabled={busy}
          onChange={(e) => setReason(e.target.value)}
        />
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={busy || !reason.trim()}
            onClick={async () => {
              setError("");
              setBusy(true);
              try {
                await onConfirm(reason.trim());
              } catch (e) {
                setError(errorText(e, "Could not delete."));
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? "Deleting…" : "Delete"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
