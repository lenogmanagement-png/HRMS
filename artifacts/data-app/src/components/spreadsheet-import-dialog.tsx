import { useState } from "react";
import * as XLSX from "xlsx";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import {
  Upload,
  Download,
  FileSpreadsheet,
  CheckCircle2,
  XCircle,
  Loader2,
  AlertTriangle,
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";

/**
 * Spreadsheet import, shared by every module that has one.
 *
 * One dialog rather than one per module: the HSE record modules (UAUC,
 * Incident Register, Weekly Activity, Inspection Schedule, BOC) and the HRMS
 * modules (employees, employment periods, reference data, recruitment,
 * training, survey) all import the same way — download a template, fill it in,
 * upload it, create a row per line — and differ only in their columns. Each
 * module supplies a column spec and a create function.
 *
 * Rows are posted one at a time through the module's normal create endpoint,
 * the same approach the contract-side importers take. That is slower than a
 * bulk endpoint but means an import cannot bypass the validation a manual
 * entry goes through, and a bad row fails alone instead of taking the file
 * with it.
 *
 * Exported as `HseImportDialog` too, because that is what the HSE pages
 * already import it as.
 */

export type ImportColumn = {
  /** Field name on the object handed to `createRow`. */
  key: string;
  /** Header text in the template, with a trailing * when required. */
  label: string;
  example: string;
  required?: boolean;
  /** Converts the trimmed cell text into whatever the API expects. */
  parse?: (value: string) => unknown;
};

/** Accepts "yes"/"y"/"true"/"1" in any case; everything else is false. */
export const parseYesNo = (v: string): boolean =>
  ["yes", "y", "true", "1"].includes(v.trim().toLowerCase());

/**
 * Excel hands dates back as either a display string or a serial number,
 * depending on how the cell was typed. Both become YYYY-MM-DD.
 */
export const parseDate = (v: string): string => {
  const raw = v.trim();
  if (!raw) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  if (/^\d+(\.\d+)?$/.test(raw)) {
    const d = XLSX.SSF.parse_date_code(Number(raw));
    if (d) {
      return `${d.y}-${String(d.m).padStart(2, "0")}-${String(d.d).padStart(2, "0")}`;
    }
  }
  // `new Date("11/1/26")` is local midnight; toISOString() would turn that
  // into the previous day for anyone east of UTC (all of Malaysia). Read the
  // calendar date back from the same local fields it was parsed into.
  const d = new Date(raw);
  if (isNaN(d.getTime())) return raw;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

type ParsedRow = { _row: number; _error?: string } & Record<string, string>;

export function SpreadsheetImportDialog({
  title,
  description,
  fileName,
  columns,
  createRow,
  open,
  onOpenChange,
  onImported,
}: {
  title: string;
  description: string;
  /** Template filename, without extension. */
  fileName: string;
  columns: readonly ImportColumn[];
  createRow: (values: Record<string, unknown>) => Promise<unknown>;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onImported?: () => void;
}) {
  const { toast } = useToast();
  const [rows, setRows] = useState<ParsedRow[]>([]);
  const [uploadedName, setUploadedName] = useState("");
  const [importing, setImporting] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [results, setResults] = useState<{
    ok: number;
    failed: { row: number; ref: string; error: string }[];
  } | null>(null);

  function reset() {
    setRows([]);
    setUploadedName("");
    setResults(null);
  }

  function downloadTemplate() {
    const wb = XLSX.utils.book_new();
    const headers = columns.map((c) => c.label);
    const example = columns.map((c) => c.example);
    const ws = XLSX.utils.aoa_to_sheet([headers, example]);
    ws["!cols"] = headers.map(() => ({ wch: 24 }));
    XLSX.utils.book_append_sheet(wb, ws, "Import");
    XLSX.writeFile(wb, `${fileName}.xlsx`);
  }

  function processFile(file: File) {
    setUploadedName(file.name);
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const wb = XLSX.read(ev.target?.result, { type: "array" });
        const sheet = wb.Sheets[wb.SheetNames[0]];
        const raw: Record<string, unknown>[] = XLSX.utils.sheet_to_json(sheet, {
          defval: "",
          raw: false,
        });

        const parsed: ParsedRow[] = raw
          .map((r, i) => {
            const row = { _row: i + 2 } as ParsedRow;
            for (const col of columns) {
              // Tolerates the * being stripped, which people do when they
              // retype a header rather than use the template.
              const cell =
                r[col.label] ?? r[col.label.replace("*", "").trim()] ?? "";
              row[col.key] = String(cell ?? "").trim();
            }
            const missing = columns.find((c) => c.required && !row[c.key]);
            if (missing) {
              row._error = `${missing.label.replace("*", "")} is required`;
            }
            return row;
          })
          // Drop rows that are entirely blank — trailing empty lines are
          // normal in a spreadsheet and are not errors.
          .filter((r) => columns.some((c) => r[c.key]));

        setRows(parsed);
        setResults(null);
        if (parsed.length === 0) {
          toast({
            title: "No rows found",
            description: "The file was read but no data rows were detected.",
            variant: "destructive",
          });
        }
      } catch {
        toast({
          title: "Couldn't read that file",
          description: "Make sure it's a .xlsx file exported from the template.",
          variant: "destructive",
        });
      }
    };
    reader.readAsArrayBuffer(file);
  }

  function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    if (!/\.(xlsx|xls)$/i.test(file.name)) {
      toast({
        title: "Unsupported file type",
        description: "Drop a .xlsx or .xls file exported from the template.",
        variant: "destructive",
      });
      return;
    }
    processFile(file);
  }

  async function runImport() {
    const valid = rows.filter((r) => !r._error);
    if (valid.length === 0) return;
    setImporting(true);
    const failed: { row: number; ref: string; error: string }[] = [];
    let ok = 0;
    for (const row of valid) {
      const values: Record<string, unknown> = {};
      for (const col of columns) {
        const text = row[col.key] ?? "";
        const parsed = col.parse ? col.parse(text) : text;
        // An optional date left blank parses to "", which a Postgres date
        // column rejects outright — only null or a real date are accepted.
        // Compared strictly so parseYesNo's legitimate `false` survives.
        values[col.key] = parsed === "" || parsed === undefined ? null : parsed;
      }
      try {
        await createRow(values);
        ok++;
      } catch (err) {
        failed.push({
          // First column doubles as the row's label in the failure list — it
          // is the one people recognise their own data by.
          ref: row[columns[0].key] || `Row ${row._row}`,
          row: row._row,
          error: err instanceof Error ? err.message : "Failed to create",
        });
      }
    }
    setImporting(false);
    setResults({ ok, failed });
    if (ok > 0) onImported?.();
  }

  const invalid = rows.filter((r) => r._error).length;
  const valid = rows.length - invalid;

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        onOpenChange(v);
        if (!v) reset();
      }}
    >
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <Button
            variant="outline"
            size="sm"
            onClick={downloadTemplate}
            className="gap-2"
          >
            <Download className="w-3.5 h-3.5" /> Download Template
          </Button>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={handleDrop}
            className={`border border-dashed rounded-lg p-5 text-center transition-colors ${
              dragOver ? "border-primary bg-primary/5" : "border-border"
            }`}
          >
            <input
              id={`sheet-import-${fileName}`}
              type="file"
              accept=".xlsx,.xls"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) processFile(file);
              }}
            />
            <label
              htmlFor={`sheet-import-${fileName}`}
              className="cursor-pointer flex flex-col items-center gap-2"
            >
              <FileSpreadsheet className="w-8 h-8 text-muted-foreground/50" />
              <span className="text-sm font-medium">
                {uploadedName || "Drop your file here, or click to browse"}
              </span>
              <span className="text-xs text-muted-foreground">
                .xlsx or .xls, first sheet only
              </span>
            </label>
          </div>

          {rows.length > 0 && !results && (
            <div className="space-y-2">
              <div className="flex items-center gap-3 text-xs">
                <span className="flex items-center gap-1 text-emerald-600">
                  <CheckCircle2 className="w-3.5 h-3.5" /> {valid} ready
                </span>
                {invalid > 0 && (
                  <span className="flex items-center gap-1 text-destructive">
                    <AlertTriangle className="w-3.5 h-3.5" /> {invalid} skipped
                  </span>
                )}
              </div>
              <div className="border rounded-md max-h-[240px] overflow-auto">
                <table className="w-full text-[11px]">
                  <thead className="bg-muted/50 sticky top-0">
                    <tr>
                      <th className="text-left px-2 py-1.5 w-10">Row</th>
                      {columns.slice(0, 4).map((c) => (
                        <th key={c.key} className="text-left px-2 py-1.5">
                          {c.label.replace("*", "")}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {rows.map((r) => (
                      <tr
                        key={r._row}
                        className={r._error ? "bg-destructive/5" : ""}
                      >
                        <td className="px-2 py-1 text-muted-foreground">
                          {r._row}
                        </td>
                        {columns.slice(0, 4).map((c, i) => (
                          <td key={c.key} className="px-2 py-1 truncate max-w-0">
                            {i === 0 && r._error ? (
                              <span className="text-destructive">
                                {r._error}
                              </span>
                            ) : (
                              r[c.key]
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {results && (
            <div className="space-y-2">
              <p className="text-sm flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                {results.ok} record{results.ok === 1 ? "" : "s"} imported
              </p>
              {results.failed.length > 0 && (
                <div className="border rounded-md divide-y max-h-[200px] overflow-auto">
                  {results.failed.map((f) => (
                    <div key={f.row} className="px-2.5 py-1.5 text-[11px]">
                      <span className="flex items-center gap-1 text-destructive">
                        <XCircle className="w-3 h-3 shrink-0" />
                        Row {f.row} — {f.ref}
                      </span>
                      <span className="text-muted-foreground">{f.error}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {results ? "Close" : "Cancel"}
          </Button>
          {!results && (
            <Button
              onClick={runImport}
              disabled={valid === 0 || importing}
              className="gap-2"
            >
              {importing ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Upload className="w-4 h-4" />
              )}
              Import {valid > 0 ? `${valid} row${valid === 1 ? "" : "s"}` : ""}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The name the HSE pages and `hse-import-columns.ts` already use. Kept as an
 * alias rather than renamed across five call sites — the component is the
 * same one, and churning those imports would touch files this change has no
 * other business in.
 */
export const HseImportDialog = SpreadsheetImportDialog;
