import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { FileSpreadsheet, Pencil, Plus, Trash2 } from "lucide-react";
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
import { malaysiaToday } from "@workspace/db/calendar";
import {
  ecsPath,
  masterFieldKeys,
  masterFields,
  manpowerSchema,
  requiredMasterFields,
  type ImportKind,
  type ImportPreview,
  type MasterField,
  type MasterRecord,
} from "@workspace/db/ecs-payroll";
import {
  ActionForm,
  cellClass,
  ErrorText,
  headingClass,
  selectClass,
  TextField,
} from "./shared";
import { ecsKey, ecsRequest } from "@/lib/ecs-payroll-api";

const dateFields = new Set<MasterField>(["joined", "left"]);
const statusAliases: Record<string, string> = {
  active: "Active",
  employed: "Active",
  current: "Active",
  inactive: "Inactive",
  resigned: "Inactive",
  terminated: "Inactive",
  left: "Inactive",
};
const aliases: Partial<Record<MasterField, string[]>> = {
  staffId: ["Staff ID", "Manpower ID", "Employee ID", "Employee No"],
  fullName: ["Name", "Employee Name", "Manpower Name"],
  identity: ["NRIC", "Passport", "IC Number", "NRIC No"],
  contractNumber: ["Contract No", "Contract", "Contract #"],
  employmentStatus: ["Status"],
  joined: ["Join Date", "Joining Date"],
  left: ["Resignation Date", "End Date"],
};
const normalizeHeader = (value: string) =>
  value.toLowerCase().replace(/[^a-z0-9]/g, "");
const projectHeaders = new Set(["project", "projectcode"]);
const importLabels: Record<ImportKind, string> = {
  new: "New",
  updated: "Updated",
  unchanged: "Unchanged",
  duplicate: "Potential duplicate",
  invalid: "Missing or invalid",
};
function importDate(value: string) {
  const local = value.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})$/);
  if (local)
    return `${local[3]}-${local[2].padStart(2, "0")}-${local[1].padStart(2, "0")}`;
  return value;
}

function ImportForm({ onSaved }: { onSaved: () => void }) {
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<string[][]>([]);
  const [mapping, setMapping] = useState<Partial<Record<MasterField, number>>>(
    {},
  );
  const [effectiveFrom, setEffective] = useState(malaysiaToday());
  const [preview, setPreview] = useState<ImportPreview>();
  const [committed, setCommitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function read(file: File) {
    setBusy(true);
    setError("");
    setHeaders([]);
    setRows([]);
    setPreview(undefined);
    setCommitted(false);
    try {
      if (!/\.(xlsx|xls|csv)$/i.test(file.name) || file.size > 10 * 1024 * 1024)
        throw new Error("Choose an XLSX, XLS or CSV file up to 10 MB.");
      const XLSX = await import("xlsx");
      const book = XLSX.read(await file.arrayBuffer(), {
        cellDates: false,
        cellNF: true,
        raw: true,
        dateNF: "yyyy-mm-dd",
        sheetRows: 5002,
      });
      const sheet = book.Sheets[book.SheetNames[0]];
      if (!sheet) throw new Error("The workbook is empty.");
      const [header, ...data] = XLSX.utils.sheet_to_json<string[]>(sheet, {
        header: 1,
        defval: "",
        blankrows: true,
        raw: false,
        dateNF: "yyyy-mm-dd",
        range: 0,
      });
      if (
        !header ||
        !data.some((row) => row.some((value) => String(value).trim()))
      )
        throw new Error(
          "Use a worksheet with headers and at least one manpower row.",
        );
      if (data.length > 5000)
        throw new Error("Use a worksheet with up to 5,000 manpower rows.");
      const labels = header.map((value) => String(value).trim());
      const lookup = labels.map(normalizeHeader);
      const guessed: typeof mapping = {};
      for (const field of masterFieldKeys) {
        const names = [
          masterFields[field],
          field,
          ...(aliases[field] ?? []),
        ].map(normalizeHeader);
        const column = lookup.findIndex((value) => names.includes(value));
        if (column >= 0) guessed[field] = column;
      }
      setHeaders(labels);
      const date1904 = book.Workbook?.WBProps?.date1904 === true;
      const normalized = data.map((row, index) =>
        row.map((value, column) => {
          const cell =
            sheet[XLSX.utils.encode_cell({ r: index + 1, c: column })];
          if (cell?.t !== "n" || !cell.z || !XLSX.SSF.is_date(cell.z))
            return value;
          const parsed = XLSX.SSF.parse_date_code(cell.v, { date1904 });
          return parsed
            ? `${parsed.y}-${String(parsed.m).padStart(2, "0")}-${String(parsed.d).padStart(2, "0")}`
            : value;
        }),
      );
      setRows(normalized);
      setMapping(guessed);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function run(confirm: boolean) {
    setError("");
    setBusy(true);
    try {
      const columns = Object.values(mapping);
      if (
        requiredMasterFields.some((field) => mapping[field] === undefined) ||
        new Set(columns).size !== columns.length
      ) {
        throw new Error(
          "Map each mandatory field to a different spreadsheet column.",
        );
      }
      const payload = rows.flatMap((row, index) => {
        if (!columns.some((column) => String(row[column] ?? "").trim()))
          return [];
        const values = Object.fromEntries(
          masterFieldKeys.flatMap((field) => {
            const column = mapping[field];
            if (column === undefined) return [];
            const value = String(row[column] ?? "").trim();
            if (dateFields.has(field))
              return [[field, value ? importDate(value) : null]];
            if (field === "employmentStatus")
              return value
                ? [[field, statusAliases[value.toLowerCase()] ?? value]]
                : [];
            return [[field, value]];
          }),
        );
        return [{ row: index + 2, values }];
      });
      if (!payload.length)
        throw new Error("No manpower rows contain data in the mapped columns.");
      const result = await ecsRequest<ImportPreview>(
        `/import/${confirm ? "confirm" : "preview"}`,
        "POST",
        {
          rows: payload,
          effectiveFrom,
          ...(confirm ? { token: preview?.token } : {}),
        },
      );
      setPreview(result);
      if (confirm) {
        setCommitted(true);
        onSaved();
      }
    } catch (e) {
      setError((e as Error).message);
      if (confirm) setPreview(undefined);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <Input
        aria-label="Manpower spreadsheet"
        type="file"
        accept=".xlsx,.xls,.csv"
        disabled={busy}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void read(file);
        }}
      />
      {headers.length > 0 && (
        <fieldset
          disabled={busy || committed}
          className="grid gap-3 sm:grid-cols-2"
        >
          <label className="space-y-1 text-sm sm:col-span-2">
            Effective date
            <Input
              type="date"
              value={effectiveFrom}
              onChange={(e) => {
                setEffective(e.target.value);
                setPreview(undefined);
              }}
            />
          </label>
          {masterFieldKeys.map((field) => (
            <label key={field} className="space-y-1 text-sm">
              {masterFields[field]}
              {requiredMasterFields.includes(field) ? " *" : ""}
              <select
                className={selectClass}
                value={mapping[field] ?? ""}
                onChange={(e) => {
                  const next = { ...mapping };
                  if (e.target.value === "") delete next[field];
                  else next[field] = Number(e.target.value);
                  setMapping(next);
                  setPreview(undefined);
                }}
              >
                <option value="">Unmapped</option>
                {headers.map((label, index) =>
                  projectHeaders.has(normalizeHeader(label)) ? null : (
                    <option key={index} value={index}>
                      {index + 1}. {label || "Unnamed column"}
                    </option>
                  ),
                )}
              </select>
            </label>
          ))}
        </fieldset>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {preview && (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-3 text-sm" aria-live="polite">
            {committed && <strong>Import saved.</strong>}
            {(Object.keys(importLabels) as ImportKind[]).map((kind) => (
              <span key={kind}>
                {importLabels[kind]} {preview.counts[kind]}
              </span>
            ))}
          </div>
          <div className="max-h-64 overflow-auto rounded border">
            <table className="w-full text-sm">
              <thead className={headingClass}>
                <tr>
                  {[
                    "Row",
                    "Staff ID",
                    "Full name",
                    "Contract Number",
                    "Result",
                  ].map((label) => (
                    <th key={label} className={cellClass}>
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y">
                {preview.rows.map(
                  ({
                    row,
                    staffId,
                    fullName,
                    contractNumber,
                    kind,
                    detail,
                  }) => (
                    <tr key={row}>
                      <td className={cellClass}>{row}</td>
                      <td className={cellClass}>{staffId}</td>
                      <td className={cellClass}>{fullName}</td>
                      <td className={cellClass}>{contractNumber || "—"}</td>
                      <td className="min-w-48 px-4 py-2">
                        <span>{importLabels[kind]}</span>
                        {detail && (
                          <p className="text-xs text-muted-foreground">
                            {detail}
                          </p>
                        )}
                      </td>
                    </tr>
                  ),
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {headers.length > 0 && !committed && (
        <div className="flex gap-2">
          <Button
            type="button"
            variant={preview ? "outline" : "default"}
            disabled={busy || !effectiveFrom}
            onClick={() => void run(false)}
          >
            Preview import
          </Button>
          {preview && (
            <Button
              type="button"
              disabled={
                busy ||
                !(
                  preview.counts.new +
                  preview.counts.updated +
                  preview.counts.unchanged
                )
              }
              onClick={() => void run(true)}
            >
              Confirm import
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function ManualForm({
  record,
  onSaved,
  onChangeDate,
}: {
  record?: MasterRecord;
  onSaved: (staffId: string) => void;
  onChangeDate?: () => void;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const today = malaysiaToday();
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError("");
    try {
      const profile = manpowerSchema.parse(
        Object.fromEntries(
          masterFieldKeys.map((field) => [
            field,
            dateFields.has(field)
              ? form.get(field) || null
              : field === "staffId" && record
                ? record.profile.staffId
                : form.get(field),
          ]),
        ),
      );
      await ecsRequest(
        `/manpower/${encodeURIComponent(profile.staffId)}`,
        "PUT",
        {
          profile,
          effectiveFrom: form.get("effectiveFrom"),
          version: record?.version ?? null,
        },
      );
      onSaved(profile.staffId);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="space-y-4">
      <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
        {masterFieldKeys.map((field) => (
          <label key={field} className="space-y-1 text-sm">
            {masterFields[field]}
            {requiredMasterFields.includes(field) ? " *" : ""}
            {field === "employmentStatus" ? (
              <select
                name={field}
                className={selectClass}
                defaultValue={record?.profile[field] ?? "Active"}
              >
                <option>Active</option>
                <option>Inactive</option>
              </select>
            ) : (
              <Input
                name={field}
                type={dateFields.has(field) ? "date" : "text"}
                maxLength={200}
                required={requiredMasterFields.includes(field)}
                readOnly={field === "staffId" && !!record}
                defaultValue={record?.profile[field] ?? ""}
              />
            )}
          </label>
        ))}
        <label className="space-y-1 text-sm">
          {record ? "Effective date for profile changes" : "Effective date"}
          <Input
            name="effectiveFrom"
            type="date"
            required
            defaultValue={
              record && record.effectiveFrom > today
                ? record.effectiveFrom
                : today
            }
            min={record?.effectiveFrom}
          />
        </label>
      </fieldset>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>
          Save manpower
        </Button>
        {onChangeDate && (
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={onChangeDate}
          >
            Change effective date
          </Button>
        )}
      </div>
    </form>
  );
}

function EffectiveDateForm({
  records,
  onSaved,
}: {
  records: MasterRecord[];
  onSaved: (updated: number) => void;
}) {
  return (
    <ActionForm
      label="Save effective date"
      onSave={async (form) => {
        const { updated } = await ecsRequest<{ updated: number }>(
          "/manpower/effective-date",
          "POST",
          {
            effectiveFrom: form.get("effectiveFrom"),
            records: records.map(({ profile, version }) => ({
              staffId: profile.staffId,
              version,
            })),
          },
        );
        onSaved(updated);
      }}
    >
      <TextField
        label="New effective date"
        name="effectiveFrom"
        type="date"
        value={records.length === 1 ? records[0].effectiveFrom : ""}
        required
      />
      <div className="max-h-64 overflow-auto rounded border">
        <table className="w-full text-sm">
          <thead className={headingClass}>
            <tr>
              {[
                "Staff ID",
                "Full name",
                "Contract Number",
                "Current effective date",
              ].map((label) => (
                <th key={label} className={cellClass}>
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {records.map(({ profile, effectiveFrom }) => (
              <tr key={profile.staffId}>
                {[
                  profile.staffId,
                  profile.fullName,
                  profile.contractNumber,
                  effectiveFrom,
                ].map((value, index) => (
                  <td key={index} className={cellClass}>
                    {value}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </ActionForm>
  );
}

export function EcsMaster({ canWrite }: { canWrite: boolean }) {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: [...ecsKey, "manpower"],
    queryFn: () => ecsRequest<MasterRecord[]>("/manpower"),
  });
  const [editing, setEditing] = useState<
    MasterRecord | { dateRecords: MasterRecord[] } | "new" | "import" | null
  >(null);
  const [removing, setRemoving] = useState<MasterRecord | null>(null);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState(new Set<string>());
  const [notice, setNotice] = useState("");
  const removal = useMutation({
    mutationFn: ({ profile, version }: MasterRecord) =>
      ecsRequest(`/manpower/${encodeURIComponent(profile.staffId)}`, "DELETE", {
        version,
      }),
    onSuccess: (_, record) => {
      selectRecords([record], false);
      refresh();
      setNotice(`${record.profile.staffId} was removed from the Master List.`);
      setRemoving(null);
    },
  });
  const editRecord = editing && typeof editing === "object" ? editing : null;
  const dateRecords =
    editRecord && "dateRecords" in editRecord ? editRecord.dateRecords : null;
  const manualRecord =
    editRecord && "profile" in editRecord ? editRecord : undefined;
  const rows = query.data?.filter(({ profile }) =>
    `${profile.staffId} ${profile.fullName} ${profile.contractNumber}`
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  const selectedRecords =
    query.data?.filter(({ profile }) => selected.has(profile.staffId)) ?? [];
  function selectRecords(records: MasterRecord[], checked: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      for (const { profile } of records) {
        if (checked) next.add(profile.staffId);
        else next.delete(profile.staffId);
      }
      return next;
    });
  }
  function refresh() {
    void qc.invalidateQueries({ queryKey: ecsKey });
  }
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">ECS Manpower Master List</h2>
          <p className="text-sm text-muted-foreground">
            Manage staff details and effective-dated contract assignments.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" asChild>
            <Link href={`${ecsPath}/audit`}>Audit history</Link>
          </Button>
          {canWrite && (
            <>
              <Button variant="outline" onClick={() => setEditing("import")}>
                <FileSpreadsheet className="size-4" /> Import master list
              </Button>
              <Button onClick={() => setEditing("new")}>
                <Plus className="size-4" /> Add manpower
              </Button>
            </>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Input
          className="max-w-sm"
          aria-label="Search manpower"
          placeholder="Search name, Staff ID or contract"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {canWrite && selectedRecords.length > 0 && (
          <>
            <Button
              variant="outline"
              onClick={() => setEditing({ dateRecords: selectedRecords })}
            >
              Change effective date ({selectedRecords.length})
            </Button>
            <Button variant="ghost" onClick={() => setSelected(new Set())}>
              Clear selection
            </Button>
          </>
        )}
      </div>
      {notice && (
        <p role="status" className="text-sm">
          {notice}
        </p>
      )}
      <Card className="overflow-auto">
        {query.isPending ? (
          <p className="p-6 text-sm">Loading manpower…</p>
        ) : query.error ? (
          <p role="alert" className="p-6 text-sm text-destructive">
            {query.error.message}
          </p>
        ) : !query.data?.length ? (
          <p className="p-6 text-sm text-muted-foreground">
            {canWrite
              ? "The Master List is empty. Use Add manpower to enter your first staff record."
              : "The Master List is empty."}
          </p>
        ) : !rows?.length ? (
          <p className="p-6 text-sm text-muted-foreground">
            No matching manpower records.
          </p>
        ) : (
          <table className="w-full text-sm">
            <thead className={headingClass}>
              <tr>
                {canWrite && (
                  <th className={cellClass}>
                    <input
                      type="checkbox"
                      aria-label="Select all matching manpower"
                      checked={rows.every(({ profile }) =>
                        selected.has(profile.staffId),
                      )}
                      onChange={(e) => selectRecords(rows, e.target.checked)}
                    />
                  </th>
                )}
                {[
                  "Staff ID",
                  "Full name",
                  "Contract Number",
                  "Position",
                  "Employment status",
                  "Effective from",
                  ...(canWrite ? ["Actions"] : []),
                ].map((label) => (
                  <th key={label} className={cellClass}>
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((row) => {
                const p = row.profile;
                return (
                  <tr key={p.staffId}>
                    {canWrite && (
                      <td className={cellClass}>
                        <input
                          type="checkbox"
                          aria-label={`Select ${p.staffId}`}
                          checked={selected.has(p.staffId)}
                          onChange={(e) =>
                            selectRecords([row], e.target.checked)
                          }
                        />
                      </td>
                    )}
                    {[
                      p.staffId,
                      p.fullName,
                      p.contractNumber,
                      p.position,
                      p.employmentStatus,
                    ].map((value, index) => (
                      <td key={index} className={cellClass}>
                        {value || "—"}
                      </td>
                    ))}
                    <td className={cellClass}>
                      {canWrite ? (
                        <Button
                          type="button"
                          variant="link"
                          className="h-auto p-0"
                          aria-label={`Change effective date for ${p.staffId}, currently ${row.effectiveFrom}`}
                          onClick={() => setEditing({ dateRecords: [row] })}
                        >
                          {row.effectiveFrom}
                        </Button>
                      ) : (
                        row.effectiveFrom
                      )}
                    </td>
                    {canWrite && (
                      <td className={cellClass}>
                        <div className="flex gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setEditing(row)}
                          >
                            <Pencil className="size-4" /> Edit
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-destructive"
                            aria-label={`Delete ${p.staffId}`}
                            onClick={() => {
                              removal.reset();
                              setRemoving(row);
                            }}
                          >
                            <Trash2 className="size-4" /> Delete
                          </Button>
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Card>
      <Dialog
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
      >
        <DialogContent className="ecs-payroll-theme max-h-[90vh] overflow-auto text-foreground sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>
              {dateRecords
                ? "Change effective date"
                : editing === "import"
                  ? "Import ECS manpower"
                  : editing === "new"
                    ? "Add ECS manpower"
                    : "Edit ECS manpower"}
            </DialogTitle>
            <DialogDescription>
              {dateRecords
                ? "Choose a past or future start date for the selected assignments. When the new date overlaps earlier assignments, it takes precedence on new rosters. Prior assignment versions and saved payroll rosters are preserved."
                : editing === "import"
                  ? "Map columns from the first worksheet, then preview and confirm. Use the assignment start or change date for the payroll cut-off. Text dates can use YYYY-MM-DD or DD/MM/YYYY. Staff absent from the workbook and unmapped optional fields retain their existing values."
                  : editing === "new"
                    ? "Enter a Staff ID, full name, Contract Number, and effective date. Saving registers a new Contract Number if needed."
                    : "The effective date applies to the assignment and profile used for future roster snapshots."}
            </DialogDescription>
          </DialogHeader>
          {dateRecords ? (
            <EffectiveDateForm
              records={dateRecords}
              onSaved={(updated) => {
                setNotice(
                  updated === 0
                    ? "The selected effective dates are already set."
                    : `Effective date updated for ${updated} staff ${updated === 1 ? "member" : "members"}.`,
                );
                selectRecords(dateRecords, false);
                refresh();
                setEditing(null);
              }}
            />
          ) : editing === "import" ? (
            <ImportForm onSaved={refresh} />
          ) : (
            editing && (
              <ManualForm
                record={manualRecord}
                onChangeDate={
                  manualRecord
                    ? () => setEditing({ dateRecords: [manualRecord] })
                    : undefined
                }
                onSaved={(staffId) => {
                  if (editing === "new")
                    setNotice(`${staffId} was added to the Master List.`);
                  refresh();
                  setEditing(null);
                }}
              />
            )
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open && !removal.isPending) setRemoving(null);
        }}
      >
        <DialogContent className="ecs-payroll-theme text-foreground">
          <DialogHeader>
            <DialogTitle>Delete manpower record</DialogTitle>
            <DialogDescription>
              Remove {removing?.profile.fullName} ({removing?.profile.staffId})
              from the Master List and end their current assignment today.
              Existing payroll cycles keep their saved rosters.
            </DialogDescription>
          </DialogHeader>
          <ErrorText error={removal.error} />
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              variant="outline"
              disabled={removal.isPending}
              onClick={() => setRemoving(null)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={removal.isPending}
              onClick={() => {
                if (removing) removal.mutate(removing);
              }}
            >
              {removal.isPending ? "Deleting…" : "Delete manpower"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
