import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Contact, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { useCanWrite } from "@/components/module-scope";
import { useToast } from "@/hooks/use-toast";
import {
  CONTRACT_TERMS,
  MANPOWER_LEVELS,
  manpowerAge,
} from "@workspace/db/external-manpower";
import {
  deleteExternalManpower,
  externalManpowerQueryKey,
  fetchExternalManpower,
  saveExternalManpower,
  type ExternalManpower,
} from "@/lib/external-manpower-api";
import {
  ConfirmDeleteDialog,
  ExternalManpowerDialog,
} from "@/components/external-manpower-forms";
import { PayrollTableScroll } from "@/components/payroll-table-scroll";
import { OdosSyncStatus } from "@/components/odos-sync-status";
import {
  payrollMoney as money,
  payrollSelectClass as selectClass,
} from "@/components/freelance-payroll-forms";

const th =
  "px-3 py-2.5 text-left text-[11px] font-semibold text-muted-foreground whitespace-nowrap";
const td = "px-3 py-2.5 text-xs align-top whitespace-nowrap";
const tdMoney = `${td} text-right tabular-nums`;
const HEADERS = [
  "No.",
  "Name",
  "Attached To",
  "Contract PIC",
  "Contract Term",
  "IC Number",
  "Age",
  "Phone Number",
  "Position",
  "Level",
  "Current Basic Salary",
  "Basic EPF (Employer)",
  "Basic SOCSO (Employer)",
  "Basic EIS (Employer)",
  "Other Allowances",
  "Contract Start Date",
  "Contract End Date",
  "Remark",
] as const;
const MONEY_HEADERS = new Set<string>([
  "Current Basic Salary",
  "Basic EPF (Employer)",
  "Basic SOCSO (Employer)",
  "Basic EIS (Employer)",
  "Other Allowances",
]);

function formatDate(d: string | null) {
  if (!d) return "—";
  const [y, m, day] = d.split("-");
  return `${day}/${m}/${y}`;
}

export default function ExternalManpowerPage() {
  const canWrite = useCanWrite();
  const { toast } = useToast();
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: externalManpowerQueryKey,
    queryFn: fetchExternalManpower,
  });
  const people = query.data?.manpower ?? [];
  const locations = query.data?.locations ?? [];
  const locationName = useMemo(
    () => new Map(locations.map((l) => [l.id, l.name])),
    [locations],
  );

  const [search, setSearch] = useState("");
  const [location, setLocation] = useState("all");
  const [term, setTerm] = useState("all");
  const [level, setLevel] = useState("all");
  const [editing, setEditing] = useState<ExternalManpower | "new" | null>(
    null,
  );
  const [deleting, setDeleting] = useState<ExternalManpower | null>(null);
  const [busy, setBusy] = useState(false);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return people.filter(
      (p) =>
        (location === "all" ||
          (location === "none"
            ? p.projectLocationId == null
            : p.projectLocationId === Number(location))) &&
        (term === "all" || p.contractTerm === term) &&
        (level === "all" || p.level === level) &&
        (!q ||
          [p.name, p.icNumber, p.phone, p.position, p.contractPic].some((v) =>
            v.toLowerCase().includes(q),
          )),
    );
  }, [people, search, location, term, level]);

  const today = new Date();
  return (
    <div className="mx-auto w-full max-w-[1720px] px-5 py-5 sm:px-6 space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs text-muted-foreground mb-1">
            HR Administration · External Administration
          </p>
          <h1 className="text-xl font-semibold flex items-center gap-2">
            <Contact className="h-5 w-5 text-primary" />
            External Manpower Database
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            The master list of external manpower. Changes here are sent to
            ODOS automatically.
          </p>
        </div>
        <Button
          size="sm"
          disabled={!canWrite || !query.data}
          onClick={() => setEditing("new")}
        >
          <Plus className="w-4 h-4 mr-1.5" />
          Add manpower
        </Button>
      </header>

      <OdosSyncStatus />

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-72">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            aria-label="Search manpower"
            placeholder="Search name, IC, phone, position…"
            className="pl-8"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <select
          aria-label="Filter by attached to"
          className={`${selectClass} sm:w-56`}
          value={location}
          onChange={(e) => setLocation(e.target.value)}
        >
          <option value="all">All locations</option>
          <option value="none">Not attached</option>
          {locations.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by contract term"
          className={`${selectClass} sm:w-40`}
          value={term}
          onChange={(e) => setTerm(e.target.value)}
        >
          <option value="all">All contract terms</option>
          {CONTRACT_TERMS.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        <select
          aria-label="Filter by level"
          className={`${selectClass} sm:w-40`}
          value={level}
          onChange={(e) => setLevel(e.target.value)}
        >
          <option value="all">All levels</option>
          {MANPOWER_LEVELS.map((l) => (
            <option key={l}>{l}</option>
          ))}
        </select>
        <span className="text-xs text-muted-foreground ml-auto">
          {rows.length} of {people.length} people
        </span>
      </div>

      <Card className="overflow-hidden">
        {query.isLoading ? (
          <p className="p-10 text-center text-sm text-muted-foreground">
            Loading…
          </p>
        ) : query.error ? (
          <p className="p-10 text-center text-sm text-destructive">
            {(query.error as Error).message}
          </p>
        ) : !rows.length ? (
          <p className="p-10 text-center text-sm text-muted-foreground">
            {people.length
              ? "No one matches these filters."
              : "No external manpower yet. Add the first person to start the database."}
          </p>
        ) : (
          <PayrollTableScroll label="External manpower table">
            <table className="w-full">
              <thead className="sticky top-0 z-10 bg-muted">
                <tr>
                  {HEADERS.map((h) => (
                    <th
                      key={h}
                      className={MONEY_HEADERS.has(h) ? `${th} text-right` : th}
                    >
                      {h}
                    </th>
                  ))}
                  <th className={th}>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((p, i) => (
                  <tr key={p.id} className="hover:bg-muted/40">
                    <td className={td}>{i + 1}</td>
                    <td className={`${td} font-medium`}>{p.name}</td>
                    <td className={td}>
                      {p.projectLocationId == null
                        ? "—"
                        : locationName.get(p.projectLocationId)}
                    </td>
                    <td className={td}>{p.contractPic || "—"}</td>
                    <td className={td}>{p.contractTerm}</td>
                    <td className={`${td} tabular-nums`}>
                      {p.icNumber || "—"}
                    </td>
                    <td className={`${td} tabular-nums`}>
                      {manpowerAge(p, today) ?? "—"}
                    </td>
                    <td className={`${td} tabular-nums`}>{p.phone || "—"}</td>
                    <td className={td}>{p.position || "—"}</td>
                    <td className={td}>{p.level}</td>
                    <td className={tdMoney}>{money(p.basicSalary)}</td>
                    <td className={tdMoney}>{money(p.basicEpf)}</td>
                    <td className={tdMoney}>{money(p.basicSocso)}</td>
                    <td className={tdMoney}>{money(p.basicEis)}</td>
                    <td className={tdMoney}>{money(p.otherAllowances)}</td>
                    <td className={td}>{formatDate(p.contractStartDate)}</td>
                    <td className={td}>{formatDate(p.contractEndDate)}</td>
                    <td
                      className={`${td} max-w-64 truncate`}
                      title={p.remark}
                    >
                      {p.remark || "—"}
                    </td>
                    <td className={`${td} text-right`}>
                      <div className="flex justify-end gap-1">
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7"
                          disabled={!canWrite}
                          aria-label={`Edit ${p.name}`}
                          onClick={() => setEditing(p)}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7 text-destructive"
                          disabled={!canWrite}
                          aria-label={`Delete ${p.name}`}
                          onClick={() => setDeleting(p)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </PayrollTableScroll>
        )}
      </Card>

      {editing && (
        <ExternalManpowerDialog
          person={editing}
          locations={locations}
          busy={busy}
          onClose={() => setEditing(null)}
          onSave={async (input) => {
            setBusy(true);
            try {
              await saveExternalManpower(
                input,
                editing === "new" ? undefined : editing,
              );
              await qc.invalidateQueries({ queryKey: externalManpowerQueryKey });
              toast({ title: editing === "new" ? "Manpower added" : "Saved" });
              setEditing(null);
            } finally {
              setBusy(false);
            }
          }}
        />
      )}
      {deleting && (
        <ConfirmDeleteDialog
          title="Delete manpower?"
          description={`${deleting.name} will be removed from the database. This cannot be undone.`}
          busy={busy}
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            setBusy(true);
            try {
              await deleteExternalManpower(deleting);
              toast({ title: "Manpower deleted" });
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
