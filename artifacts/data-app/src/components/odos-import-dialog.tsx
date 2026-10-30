import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import {
  CONTRACT_TERMS,
  MANPOWER_LEVELS,
} from "@workspace/db/external-manpower";
import {
  externalManpowerQueryKey,
  importOdosFile,
  ProblemsError,
  type ExternalManpowerInput,
} from "@/lib/external-manpower-api";
import {
  PayrollField as Field,
  payrollSelectClass as selectClass,
} from "@/components/freelance-payroll-forms";

/**
 * The one-time copy of ODOS's existing manpower: a super admin uploads the
 * .json file ODOS exported. Checked in full on the server; one bad record
 * imports nothing, and people already copied are skipped.
 */
export function OdosImportDialog({ onClose }: { onClose: () => void }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [records, setRecords] = useState<unknown[] | null>(null);
  const [fileName, setFileName] = useState("");
  const [contractTerm, setContractTerm] =
    useState<ExternalManpowerInput["contractTerm"]>("CTR");
  const [level, setLevel] =
    useState<ExternalManpowerInput["level"]>("Non Executive");
  const [error, setError] = useState("");
  const [problems, setProblems] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  async function readFile(file: File) {
    setError("");
    setProblems([]);
    setRecords(null);
    setFileName(file.name);
    try {
      const data = JSON.parse(await file.text());
      if (!Array.isArray(data?.records) || !data.records.length)
        throw new Error("This file has no records list.");
      setRecords(data.records);
    } catch (e) {
      setError(
        e instanceof SyntaxError
          ? "This isn't a valid ODOS export (.json) file."
          : (e as Error).message,
      );
    }
  }

  async function runImport() {
    if (!records) return;
    setBusy(true);
    setError("");
    setProblems([]);
    try {
      const r = await importOdosFile({ contractTerm, level }, records);
      await qc.invalidateQueries({ queryKey: externalManpowerQueryKey });
      toast({
        title: `${r.created} ${r.created === 1 ? "person" : "people"} imported from ODOS`,
        description: [
          r.skipped && `${r.skipped} already in HRMS, skipped.`,
          r.locationsCreated &&
            `${r.locationsCreated} project location${r.locationsCreated === 1 ? "" : "s"} added.`,
        ]
          .filter(Boolean)
          .join(" "),
      });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Import failed.");
      if (e instanceof ProblemsError) setProblems(e.problems);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Import manpower from ODOS</DialogTitle>
          <DialogDescription>
            Upload the file ODOS exported. Everyone in it is added here and
            linked to their ODOS placements. Anyone already imported is skipped,
            so uploading the same file again is safe.
          </DialogDescription>
        </DialogHeader>
        <fieldset disabled={busy} className="grid gap-3">
          <Field label="ODOS export file (.json)">
            <Input
              type="file"
              accept=".json,application/json"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void readFile(file);
              }}
            />
          </Field>
          {records && (
            <p className="text-sm">
              <span className="font-medium">{records.length}</span>{" "}
              {records.length === 1 ? "person" : "people"} in {fileName}.
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            ODOS has no contract term or level. Everyone imported gets these,
            for HR to correct afterwards:
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Contract Term">
              <select
                className={selectClass}
                value={contractTerm}
                onChange={(e) =>
                  setContractTerm(
                    e.target.value as ExternalManpowerInput["contractTerm"],
                  )
                }
              >
                {CONTRACT_TERMS.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </Field>
            <Field label="Level">
              <select
                className={selectClass}
                value={level}
                onChange={(e) =>
                  setLevel(e.target.value as ExternalManpowerInput["level"])
                }
              >
                {MANPOWER_LEVELS.map((l) => (
                  <option key={l}>{l}</option>
                ))}
              </select>
            </Field>
          </div>
        </fieldset>
        {error && (
          <div role="alert" className="space-y-1 text-sm text-destructive">
            <p>{error}</p>
            {problems.length > 0 && (
              <ul className="max-h-40 list-disc overflow-y-auto pl-5 text-xs">
                {problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy || !records} onClick={runImport}>
            {busy
              ? "Importing…"
              : records
                ? `Import ${records.length}`
                : "Import"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
