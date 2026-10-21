import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Download, FileSpreadsheet, Loader2 } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { canImportHrms } from "@/lib/hrms-import-columns";
import { downloadSurveyTemplate, readSurveyExcel } from "@/lib/survey-excel";
import {
  cancelSurveyImportPreview,
  confirmSurveyImport,
  previewSurveyImport,
  type SurveyImportPreview,
} from "@/lib/hrms-api";
import { useSurveyRound } from "@/hooks/use-survey-round";

export function SatisfactionExcelUpload() {
  const { user } = useAuth();
  const { current } = useSurveyRound();
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [preview, setPreview] = useState<SurveyImportPreview | null>(null);
  const [fileName, setFileName] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  useEffect(() => {
    generation.current++;
    setPreview(null);
    setError("");
    setSuccess("");
  }, [current?.id]);
  useEffect(() => {
    const token = preview?.token;
    return () => {
      if (token) void cancelSurveyImportPreview(token).catch(() => {});
    };
  }, [preview?.token]);
  if (!canImportHrms(user?.role)) return null;
  const canUpload = current?.status === "open";
  const activePreview = preview?.roundId === current?.id ? preview : null;
  async function process(files: FileList | null) {
    if (busyRef.current || !files?.length) return;
    setError("");
    setSuccess("");
    setPreview(null);
    if (files.length !== 1) {
      setError("Upload one Excel file at a time.");
      return;
    }
    const file = files[0];
    if (!canUpload || !current) {
      setError("Select an open survey round before uploading.");
      return;
    }
    if (!/\.(xlsx|xls)$/i.test(file.name)) {
      setError("Choose an Excel .xlsx or .xls file.");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError("File exceeds 5 MB. Split it into smaller files.");
      return;
    }
    const attempt = ++generation.current;
    busyRef.current = true;
    setBusy(true);
    setFileName(file.name);
    try {
      const rows = readSurveyExcel(await file.arrayBuffer());
      const result = await previewSurveyImport(current.id, rows);
      if (attempt === generation.current) setPreview(result);
      else void cancelSurveyImportPreview(result.token).catch(() => {});
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Unable to validate this workbook.",
      );
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  async function confirm() {
    if (!activePreview || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await confirmSurveyImport(activePreview.token);
      setPreview(null);
      setSuccess(
        `${result.imported} records successfully imported. ${result.duplicates} duplicates and ${result.invalid} invalid rows skipped.`,
      );
      await Promise.all(
        [
          "hrms-survey-rounds",
          "hrms-survey-sections",
          "hrms-survey-dept",
          "hrms-survey-outstanding",
          "hrms-dashboard",
        ].map((key) => qc.invalidateQueries({ queryKey: [key] })),
      );
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Import failed. Please try again.",
      );
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  return (
    <section
      aria-label="Excel survey import"
      className="relative rounded-lg border bg-card p-4 space-y-3 print:hidden"
      data-pdf-exclude
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">Import satisfaction results</h3>
          <p className="text-xs text-muted-foreground">
            Drop Excel → Validate → Preview → Confirm → Dashboard updates
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={downloadSurveyTemplate}>
          <Download className="mr-2 h-4 w-4" />
          Download Excel Template
        </Button>
      </div>
      <p className="text-xs">
        Import into:{" "}
        <strong>
          {current
            ? `${current.periodLabel} — ${current.name}`
            : "Select a survey round"}
        </strong>
      </p>
      {!canUpload && (
        <p className="text-xs text-muted-foreground">
          Select an open survey round to upload responses. Historical and closed
          rounds remain preserved.
        </p>
      )}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!busy && canUpload) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          void process(e.dataTransfer.files);
        }}
        className={`rounded-lg border-2 border-dashed p-5 text-center ${dragging ? "border-primary bg-primary/5" : "border-border"}`}
      >
        <FileSpreadsheet
          className="mx-auto mb-2 h-7 w-7 text-muted-foreground"
          aria-hidden="true"
        />
        <p className="text-sm">
          Drop your Excel file here, or{" "}
          <button
            type="button"
            className="underline disabled:opacity-50"
            disabled={busy || !canUpload}
            onClick={() => input.current?.click()}
          >
            browse files
          </button>
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          .xlsx / .xls · Up to 5 MB and 200 responses · Response worksheet
        </p>
        <input
          ref={input}
          aria-label="Upload satisfaction Excel file"
          type="file"
          accept=".xlsx,.xls"
          className="sr-only"
          disabled={busy || !canUpload}
          onChange={(e) => {
            void process(e.target.files);
            e.target.value = "";
          }}
        />
      </div>
      <p className="text-xs text-muted-foreground">
        Use Department and a stable anonymous Response ID for duplicate
        detection. Original exports and organized workbooks are supported.
        Preview shows aggregates only. Uploaded workbooks are not stored.
      </p>
      {busy && (
        <p role="status" className="flex gap-2 text-sm">
          <Loader2 className="h-4 w-4 animate-spin" />
          Processing {fileName}…
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {success && (
        <p role="status" className="text-sm text-emerald-600">
          {success}
        </p>
      )}
      {activePreview && (
        <div className="space-y-3 rounded-md border p-3">
          <h4 className="text-sm font-semibold">Preview: {fileName}</h4>
          <p className="text-xs">
            {activePreview.total} rows · {activePreview.valid} ready ·{" "}
            {activePreview.duplicates} duplicates · {activePreview.invalid}{" "}
            invalid
          </p>
          <p className="text-xs">
            Valid new responses only: Traditional eNPS{" "}
            <strong>{activePreview.nps ?? "—"}</strong> · Overall ESI{" "}
            <strong>
              {activePreview.esiPercentage != null
                ? `${activePreview.esiPercentage}%`
                : activePreview.esi != null
                  ? `${activePreview.esi}/5`
                  : "—"}
            </strong>
            . Section percentages below are separate from eNPS.
          </p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {activePreview.sections.map((s) => (
              <p key={s.id} className="text-xs">
                <span className="text-muted-foreground">
                  {s.category} · {s.title}
                </span>
                :{" "}
                <strong>
                  {s.percentage === null ? "No data" : `${s.percentage}%`}
                </strong>
              </p>
            ))}
          </div>
          {activePreview.issues.length > 0 && (
            <details>
              <summary className="cursor-pointer text-xs">
                Review skipped rows ({activePreview.issues.length})
              </summary>
              <ul className="max-h-48 overflow-auto text-xs space-y-1 mt-2">
                {activePreview.issues.map((issue, i) => (
                  <li key={i}>
                    Row {issue.row}: {issue.status} — {issue.message}
                  </li>
                ))}
              </ul>
            </details>
          )}
          <p className="text-xs text-muted-foreground">
            No survey responses are imported until you confirm. Preview expires
            after 15 minutes. Existing responses will be kept.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              disabled={busy || !canUpload || !activePreview.valid}
              onClick={() => void confirm()}
            >
              Confirm import ({activePreview.valid})
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => {
                generation.current++;
                setPreview(null);
                setFileName("");
                setError("");
              }}
            >
              Cancel preview
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
