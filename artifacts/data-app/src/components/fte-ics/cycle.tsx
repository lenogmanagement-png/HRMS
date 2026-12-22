import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { ArrowLeft, Download, FileSpreadsheet, FileText, History, Trash2, Upload, UserCheck } from "lucide-react";
import {
  FTE_REMARK_MAX,
  fteDepartmentName,
  fteImportBlocked,
  ftePeriodLabel,
  type FteImportProblem,
  type FteSummary,
} from "@workspace/db/fte-ics";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import {
  deptReportUrl,
  fileUrl,
  fteKey,
  fteRequest,
  myt,
  readFteExcel,
  reportUrl,
  fteLink,
  type CycleDetail,
  type DeptSignoff,
  type DeptView,
  type UploadResult,
} from "@/lib/fte-ics-api";
import { cn } from "@/lib/utils";
import { isTutorialActive } from "@/tutorial/mode";
import { CycleBadge, DeptBadge, ErrorText, LinesTable, Section, TotalsStrip, num, rm, td, th } from "./shared";

const eventLabels: Record<string, string> = {
  opened: "Cycle opened",
  uploaded: "Excel uploaded",
  sent: "Sent to reviewer",
  not_applicable: "Marked not applicable",
  recalled: "Recalled by HR",
  recalled_from_ceo: "Recalled from the CEO by HR",
  file_removed: "Excel removed from the draft",
  reopened: "Reopened by HR",
  reviewed: "Review signed",
  returned: "Returned to HR by reviewer",
  sent_to_ceo: "Company report sent to the CEO",
  ceo_rejected: "Rejected by the CEO",
  approved: "Approved and signed by the CEO",
};

export function CycleView({ id }: { id: string }) {
  const key = [...fteKey, "cycle", id];
  const detail = useQuery({ queryKey: key, queryFn: () => fteRequest<CycleDetail>(`/cycles/${id}`) });
  const [tab, setTab] = useState<string | null>(null);
  const d = detail.data;
  if (detail.error)
    return (
      <Section>
        <ErrorText error={detail.error} />
        <Link href={fteLink()} className="text-sm text-primary hover:underline">
          Back to payroll cycles
        </Link>
      </Section>
    );
  if (!d) return <p className="text-sm text-muted-foreground">Loading payroll…</p>;
  const c = d.cycle;
  const current = d.departments.find((x) => x.key === tab) ?? d.departments[0];
  const seesCompany = d.you.initiator || d.you.ceo;
  return (
    <div className="space-y-5">
      <Link href={fteLink()} className="inline-flex items-center gap-1 text-sm text-primary hover:underline">
        <ArrowLeft className="size-4" /> Payroll cycles
      </Link>
      <Section>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs text-muted-foreground">
              {c.reference}
              {c.round > 0 && ` · Company report ${c.round}`}
            </p>
            <h2 className="text-lg font-semibold">
              {c.companyName} · {ftePeriodLabel(c.period)}
            </h2>
            <p className="text-sm text-muted-foreground">
              {c.status === "approved" && c.approvedAt
                ? `Approved by the CEO on ${myt(c.approvedAt)}.`
                : c.status === "with_ceo"
                  ? `Every department is reviewed. Waiting for ${d.ceo.name ?? "the CEO"}.`
                  : "Departments are being prepared and reviewed. The company report goes to the CEO once every department is reviewed."}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <CycleBadge status={c.status} />
            {seesCompany && c.round > 0 && (
              <Button asChild size="sm" variant="outline">
                <a href={reportUrl(c.id)} target="_blank" rel="noopener noreferrer">
                  <FileText className="size-4" /> Company report PDF
                </a>
              </Button>
            )}
          </div>
        </div>
        {d.ceo.problem && seesCompany && (
          <p role="alert" className="text-sm text-amber-700 dark:text-amber-400">
            {d.ceo.problem}
          </p>
        )}
        {d.notIncluded != null && d.notIncluded > 0 && (
          <p className="flex flex-wrap items-center gap-2 text-sm text-amber-700 dark:text-amber-400">
            <UserCheck className="size-4" />
            {d.notIncluded} active {d.notIncluded === 1 ? "person" : "people"} in the Employee Directory {d.notIncluded === 1 ? "is" : "are"} not in
            any FTE &amp; ICS payroll file for {ftePeriodLabel(c.period)} yet (both companies).
            <Link href={fteLink(`/tracker?period=${c.period}`)} className="text-primary underline">
              Open the staff tracker
            </Link>
          </p>
        )}
      </Section>

      {seesCompany && <CompanyReport d={d} queryKey={key} />}

      <Section title="Departments">
        <div role="tablist" className="flex flex-wrap gap-1.5 border-b pb-2">
          {d.departments.map((x) => (
            <button
              key={x.key}
              role="tab"
              aria-selected={x.key === current.key}
              className={cn(
                "flex items-center gap-2 rounded-md px-3 py-1.5 text-sm",
                x.key === current.key ? "bg-primary text-primary-foreground" : "hover:bg-muted",
              )}
              onClick={() => setTab(x.key)}
            >
              {x.name.replace(" Department", "")}
              <DeptBadge status={x.status} />
            </button>
          ))}
        </div>
        <DepartmentPanel key={current.key} d={d} dept={current} queryKey={key} />
      </Section>

      <Section title={<span className="flex items-center gap-2"><History className="size-4" /> Activity</span>}>
        <ul className="space-y-1.5 text-sm">
          {[...d.events].reverse().map((e) => (
            <li key={e.id} className="flex flex-wrap gap-x-2">
              <span className="text-muted-foreground">{myt(e.at)}</span>
              <span className="font-medium">{eventLabels[e.action] ?? e.action}</span>
              {e.department && <span>· {fteDepartmentName(e.department)}</span>}
              <span className="text-muted-foreground">· {e.actorName}</span>
              {e.comment && <span className="w-full pl-4 text-muted-foreground">{e.comment}</span>}
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}

/* ─── The company report: one sheet with each department and the grand total ─── */

function CompanyReport({ d, queryKey }: { d: CycleDetail; queryKey: unknown[] }) {
  const client = useQueryClient();
  const round = d.rounds[d.rounds.length - 1];
  const [comment, setComment] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const [recallReason, setRecallReason] = useState("");
  const recall = useMutation({
    mutationFn: () =>
      fteRequest(`/cycles/${d.cycle.id}/recall`, "POST", { lockVersion: d.cycle.lockVersion, comment: recallReason }),
    onSuccess: () => {
      setRecallReason("");
      void client.invalidateQueries({ queryKey: fteKey });
      void client.invalidateQueries({ queryKey });
    },
  });
  const act = useMutation({
    mutationFn: (action: "approve" | "reject") =>
      fteRequest(`/cycles/${d.cycle.id}/actions`, "POST", {
        action,
        lockVersion: d.cycle.lockVersion,
        comment,
        departments: chosen,
      }),
    onSuccess: () => {
      setComment("");
      setChosen([]);
      void client.invalidateQueries({ queryKey: fteKey });
      void client.invalidateQueries({ queryKey });
    },
  });
  if (!round) return null;
  const live = d.cycle.status !== "preparing";
  const rejected = d.rounds.filter((r) => r.decision === "rejected");
  const recalled = d.rounds.filter((r) => r.decision === "recalled");
  const canRecall = (d.hrActions ?? []).includes("recall");
  return (
    <Section
      title={`Company report ${round.round}${live ? "" : round.decision === "recalled" ? " (previous, recalled by HR)" : " (previous, rejected)"}`}
      actions={
        <Button asChild size="sm" variant="ghost">
          <a href={reportUrl(d.cycle.id, round.round, true)}>
            <Download className="size-4" /> Download PDF
          </a>
        </Button>
      }
    >
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th className={th}>Department</th>
              <th className={cn(th, "text-right")}>Employees</th>
              <th className={cn(th, "text-right")}>Tot Sal</th>
              <th className={cn(th, "text-right")}>Nett Wages</th>
              <th className={cn(th, "text-right")}>HRDF</th>
              <th className={cn(th, "text-right")}>Total Cost</th>
              <th className={cn(th, "text-right")}>Total Cost + HRDF</th>
              <th className={th}>Reviewed by</th>
            </tr>
          </thead>
          <tbody>
            {round.rows.map((r) => (
              <tr key={r.department} className="border-t">
                <td className={cn(td, "font-medium")}>{fteDepartmentName(r.department)}</td>
                {r.parts.applicable ? (
                  <>
                    <SummaryCells s={r.totals} />
                    <td className={cn(td, "text-xs")}>
                      {r.reviewerName}
                      {r.reviewedAt && <span className="block text-muted-foreground">{myt(r.reviewedAt)}</span>}
                    </td>
                  </>
                ) : (
                  <td className={cn(td, "italic text-muted-foreground")} colSpan={7}>
                    Not applicable this month: {r.parts.reason}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
          <tfoot className="bg-muted font-semibold">
            <tr className="border-t-2">
              <td className={td}>Grand total</td>
              <SummaryCells s={round.totals} />
              <td className={td} />
            </tr>
          </tfoot>
        </table>
      </div>
      {round.rows.some((r) => r.parts.applicable && r.parts.remark) && (
        <RemarkBlock
          items={round.rows.flatMap((r) =>
            r.parts.applicable && r.parts.remark ? [{ title: fteDepartmentName(r.department), text: r.parts.remark }] : [],
          )}
        />
      )}
      {rejected.length > 0 && (
        <ul className="space-y-1 text-sm">
          {rejected.map((r) => (
            <li key={r.round} className="text-amber-800 dark:text-amber-300">
              Report {r.round} was rejected by {r.decidedBy} on {r.decidedAt ? myt(r.decidedAt) : ""}:{" "}
              {(r.returnedDepartments ?? []).map(fteDepartmentName).join(", ")}. Reason: {r.reason}
            </li>
          ))}
        </ul>
      )}
      {recalled.length > 0 && (
        <ul className="space-y-1 text-sm">
          {recalled.map((r) => (
            <li key={r.round} className="text-amber-800 dark:text-amber-300">
              Report {r.round} was recalled from the CEO by {r.decidedBy} on {r.decidedAt ? myt(r.decidedAt) : ""}. Reason:{" "}
              {r.reason}
            </li>
          ))}
        </ul>
      )}
      {canRecall && (
        <div className="space-y-2 rounded-md border bg-background p-3">
          <p className="text-sm font-medium">Recall from the CEO</p>
          <p className="text-xs text-muted-foreground">
            Until the CEO decides, you can pull this report back. Every department goes back to HR with its lines kept, the
            signed reviews no longer count, and each department is sent and reviewed again. The CEO and the reviewers are
            emailed with your reason.
          </p>
          <Textarea
            placeholder="Reason for recalling (required)"
            value={recallReason}
            maxLength={2000}
            onChange={(e) => setRecallReason(e.target.value)}
          />
          <Button
            variant="outline"
            disabled={recall.isPending || recallReason.trim().length < 3}
            onClick={() => {
              if (window.confirm(`Recall the ${d.cycle.companyName} payroll for ${ftePeriodLabel(d.cycle.period)} from the CEO and start over?`))
                recall.mutate();
            }}
          >
            Recall and start over
          </Button>
          <ErrorText error={recall.error} />
        </div>
      )}
      {d.ceoActions.length > 0 && (
        <div className="space-y-3 rounded-md border bg-background p-3">
          <p className="text-sm font-medium">Your decision</p>
          {d.ceoBlocked ? (
            <p role="alert" className="text-sm text-destructive">
              {d.ceoBlocked}
            </p>
          ) : (
            <>
              <Textarea
                placeholder="Note (required to reject: the reason HR will see)"
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                maxLength={2000}
              />
              <div className="space-y-1">
                <p className="text-xs text-muted-foreground">To reject, choose the departments HR must correct:</p>
                <div className="flex flex-wrap gap-3">
                  {round.rows
                    .filter((r) => r.status === "reviewed")
                    .map((r) => (
                      <label key={r.department} className="flex items-center gap-1.5 text-sm">
                        <Checkbox
                          checked={chosen.includes(r.department)}
                          onCheckedChange={(v) =>
                            setChosen(v === true ? [...chosen, r.department] : chosen.filter((x) => x !== r.department))
                          }
                        />
                        {fteDepartmentName(r.department)}
                      </label>
                    ))}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  disabled={act.isPending}
                  onClick={() => {
                    if (window.confirm(`Approve and sign the ${d.cycle.companyName} payroll for ${ftePeriodLabel(d.cycle.period)}?`))
                      act.mutate("approve");
                  }}
                >
                  Approve and sign
                </Button>
                <Button
                  variant="outline"
                  disabled={act.isPending || !chosen.length || comment.trim().length < 3}
                  onClick={() => act.mutate("reject")}
                >
                  Reject and return the chosen departments
                </Button>
              </div>
              <ErrorText error={act.error} />
            </>
          )}
        </div>
      )}
    </Section>
  );
}

/** HR's remarks, in red like the printed report, keeping their own line breaks. */
function RemarkBlock({ items }: { items: { title: string | null; text: string }[] }) {
  return (
    <div className="space-y-1 text-sm text-red-700 dark:text-red-400" aria-label="Remark">
      <p className="font-bold">*REMARK:</p>
      {items.map((r, i) => (
        <div key={i} className="pl-3">
          {r.title && <p className="font-semibold">{r.title}</p>}
          <p className="whitespace-pre-wrap">{r.text}</p>
        </div>
      ))}
    </div>
  );
}

function SummaryCells({ s }: { s: FteSummary }) {
  return (
    <>
      <td className={cn(td, num)}>{s.pax}</td>
      <td className={cn(td, num)}>{rm(s.figures.totSal)}</td>
      <td className={cn(td, num, "font-semibold")}>{rm(s.figures.nett)}</td>
      <td className={cn(td, num)}>{rm(s.figures.hrdf)}</td>
      <td className={cn(td, num)}>{rm(s.figures.totalCost)}</td>
      <td className={cn(td, num)}>{rm(s.costWithHrdf)}</td>
    </>
  );
}

/* ─── One department ─── */

function Problems({ problems }: { problems: FteImportProblem[] }) {
  if (!problems.length) return <p className="text-sm text-emerald-700 dark:text-emerald-400">The file was read with no problems.</p>;
  return (
    <ul className="space-y-1 text-sm">
      {problems.map((p, i) => (
        <li
          key={i}
          className={p.level === "error" ? "text-destructive" : "text-amber-700 dark:text-amber-400"}
        >
          {p.level === "error" ? "Error: " : "Warning: "}
          {p.message}
        </li>
      ))}
    </ul>
  );
}

function DepartmentPanel({ d, dept, queryKey }: { d: CycleDetail; dept: DeptView; queryKey: unknown[] }) {
  const client = useQueryClient();
  const fileInput = useRef<HTMLInputElement>(null);
  const [comment, setComment] = useState("");
  const refresh = () => {
    void client.invalidateQueries({ queryKey: fteKey });
    void client.invalidateQueries({ queryKey });
  };
  const upload = useMutation({
    // null: a tutorial lesson, where no file is read from the learner's
    // computer and the tutorial's demo Infotech file is used instead.
    mutationFn: async (file: File | null) => {
      const payload = file
        ? await readFteExcel(file)
        : { fileName: "DEMO Infotech payroll.xlsx", fileBase64: "", cells: [] };
      return fteRequest<UploadResult>(`/cycles/${d.cycle.id}/departments/${dept.key}/upload`, "POST", {
        ...payload,
        lockVersion: dept.lockVersion,
      });
    },
    onSettled: () => {
      if (fileInput.current) fileInput.current.value = "";
      refresh();
    },
  });
  const save = useMutation({
    mutationFn: (changes: {
      applicable?: boolean;
      reason?: string;
      warningsAccepted?: boolean;
      removeFile?: boolean;
      remark?: string;
    }) =>
      fteRequest(`/cycles/${d.cycle.id}/departments/${dept.key}`, "PUT", {
        lockVersion: dept.lockVersion,
        applicable: dept.draft!.applicable,
        reason: dept.draft!.reason,
        warningsAccepted: dept.draft!.warningsAccepted,
        ...changes,
      }),
    onSettled: refresh,
  });
  const act = useMutation({
    mutationFn: (action: string) =>
      fteRequest(`/cycles/${d.cycle.id}/departments/${dept.key}/actions`, "POST", {
        action,
        lockVersion: dept.lockVersion,
        comment,
        // The remark as it stands on screen goes with the send, so an unsaved edit is never lost.
        ...(action === "send" && dept.draft?.applicable ? { remark } : {}),
      }),
    onSuccess: () => setComment(""),
    onSettled: refresh,
  });
  const [reason, setReason] = useState(dept.draft?.reason ?? "");
  const [remark, setRemark] = useState(dept.draft?.remark ?? "");
  const remarkChanged = remark !== (dept.draft?.remark ?? "");
  const can = (a: string) => dept.actions.includes(a);
  const editing = can("save");
  const draft = dept.draft;
  const imp = draft?.import ?? null;
  const notes = d.staffNotes[dept.key] ?? {};
  const busy = upload.isPending || save.isPending || act.isPending;
  return (
    <div className="space-y-4 pt-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <p>
          <span className="text-muted-foreground">Reviewer: </span>
          {dept.reviewer ? (
            <span className="font-medium">{dept.reviewer.name}</span>
          ) : (
            <span className="text-amber-700 dark:text-amber-400">not assigned (Admin → Users)</span>
          )}
        </p>
        {dept.sent && dept.sent.parts.applicable && (
          <div className="flex flex-wrap gap-2">
            <Button asChild size="sm" variant="outline">
              <a href={deptReportUrl(d.cycle.id, dept.key)} target="_blank" rel="noopener noreferrer">
                <FileText className="size-4" /> Department report PDF
              </a>
            </Button>
            <Button asChild size="sm" variant="ghost">
              <a href={fileUrl(dept.sent.parts.import.fileId)}>
                <FileSpreadsheet className="size-4" /> Original Excel
              </a>
            </Button>
          </div>
        )}
      </div>

      {dept.status === "returned" && dept.returnReason && (
        <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
          Returned by the {dept.returnedBy === "ceo" ? "CEO" : "reviewer"}: {dept.returnReason}
        </p>
      )}

      {editing && draft && (
        <div className="space-y-3 rounded-md border bg-background p-3">
          <p className="text-sm font-medium">Prepare {dept.name}</p>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={!draft.applicable}
              disabled={busy}
              onCheckedChange={(v) => save.mutate({ applicable: v !== true })}
            />
            No staff in this department for {d.cycle.companyName} this month (not applicable)
          </label>
          {!draft.applicable ? (
            <div className="space-y-2">
              <Textarea
                placeholder="Reason (shown on the company report)"
                value={reason}
                maxLength={500}
                onChange={(e) => setReason(e.target.value)}
                onBlur={() => reason !== draft.reason && save.mutate({ reason })}
              />
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileInput}
                  type="file"
                  accept=".xlsx,.xls"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) upload.mutate(f);
                  }}
                />
                <Button size="sm" variant={imp ? "outline" : "default"} disabled={busy} onClick={() => (isTutorialActive() ? upload.mutate(null) : fileInput.current?.click())}>
                  <Upload className="size-4" /> {upload.isPending ? "Reading…" : imp ? "Replace Excel" : "Upload Infotech Excel"}
                </Button>
                {imp && (
                  <span className="text-sm text-muted-foreground">
                    {imp.fileName} · {imp.lines.length} {imp.lines.length === 1 ? "employee" : "employees"} ·{" "}
                    <a className="text-primary underline" href={fileUrl(imp.fileId)}>
                      download
                    </a>
                  </span>
                )}
                {imp && can("remove_file") && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm(`Remove ${imp.fileName} and its ${imp.lines.length} lines from this draft?`))
                        save.mutate({ removeFile: true });
                    }}
                  >
                    <Trash2 className="size-4" /> Remove Excel
                  </Button>
                )}
              </div>
              <ErrorText error={upload.error} />
              {imp && (
                <>
                  <Problems problems={imp.problems} />
                  {!fteImportBlocked(imp) && imp.problems.some((p) => p.level === "warning") && (
                    <label className="flex items-center gap-2 text-sm">
                      <Checkbox
                        checked={draft.warningsAccepted}
                        disabled={busy}
                        onCheckedChange={(v) => save.mutate({ warningsAccepted: v === true })}
                      />
                      I checked the warnings and the file is right.
                    </label>
                  )}
                </>
              )}
              <div className="space-y-1">
                <label htmlFor={`remark-${dept.key}`} className="text-sm font-medium">
                  Remark <span className="font-normal text-muted-foreground">(optional, printed in red under the summary)</span>
                </label>
                <Textarea
                  id={`remark-${dept.key}`}
                  placeholder={"For example:\n1. Prorated basic salary for … based on starting date on …"}
                  value={remark}
                  maxLength={FTE_REMARK_MAX}
                  rows={3}
                  onChange={(e) => setRemark(e.target.value)}
                />
                {remarkChanged && (
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => save.mutate({ remark })}>
                      Save remark
                    </Button>
                    Not saved yet. Sending also saves it.
                  </div>
                )}
              </div>
            </>
          )}
          <ErrorText error={save.error} />
          {dept.sendProblems.length > 0 && (
            <ul className="list-disc pl-5 text-xs text-muted-foreground">
              {dept.sendProblems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
          <Button
            disabled={busy || dept.sendProblems.length > 0}
            onClick={() => act.mutate("send")}
          >
            {draft.applicable ? `Send to ${dept.reviewer?.name ?? "the reviewer"}` : "Confirm not applicable"}
          </Button>
        </div>
      )}

      {editing && imp && draft?.applicable && (
        <LinesTable lines={imp.lines} totals={dept.draftTotals} notes={notes} />
      )}

      {!editing && dept.sent && (
        <>
          <p className="text-sm text-muted-foreground">
            Version {dept.sent.version} sent by {dept.sent.submittedBy} on {myt(dept.sent.submittedAt)}
            {dept.sent.reviewedAt && ` · review signed by ${dept.sent.reviewer} on ${myt(dept.sent.reviewedAt)}`}
            {dept.sent.reviewNote && ` · note: ${dept.sent.reviewNote}`}
          </p>
          {dept.sent.parts.applicable ? (
            <>
              <TotalsStrip totals={dept.sent.totals} label={`${dept.name} totals`} />
              {dept.sent.parts.import.problems.length > 0 && (
                <details className="text-sm">
                  <summary className="cursor-pointer text-amber-700 dark:text-amber-400">
                    {dept.sent.parts.import.problems.length} file warnings HR confirmed
                  </summary>
                  <Problems problems={dept.sent.parts.import.problems} />
                </details>
              )}
              <LinesTable lines={dept.sent.parts.import.lines} totals={dept.sent.totals} notes={notes} />
              {dept.sent.parts.remark && <RemarkBlock items={[{ title: null, text: dept.sent.parts.remark }]} />}
            </>
          ) : (
            <p className="text-sm italic text-muted-foreground">Not applicable this month: {dept.sent.parts.reason}</p>
          )}
          <SignoffBoxes d={d} dept={dept} />
        </>
      )}

      {!editing && !dept.sent && (
        <p className="text-sm text-muted-foreground">HR has not sent this department yet.</p>
      )}

      {(can("sign") || can("return") || can("recall") || can("reopen")) && (
        <div className="space-y-2 rounded-md border bg-background p-3">
          {can("recall") && !(can("sign") || can("return")) && (
            <>
              <p className="text-sm font-medium">Recall to correct</p>
              <p className="text-xs text-muted-foreground">
                {dept.status === "reviewed"
                  ? "The review is signed, but the CEO has not decided yet. Recalling voids the signature: the department comes back to you with its lines kept, and the reviewer signs again after you resend it."
                  : "The department comes back to you with its lines kept. The reviewer is told there is nothing to review until you resend it."}
              </p>
              <Textarea
                placeholder="Reason for recalling (required; the reviewer sees it)"
                value={comment}
                maxLength={2000}
                onChange={(e) => setComment(e.target.value)}
              />
            </>
          )}
          {(can("sign") || can("return")) && (
            <>
              <p className="text-sm font-medium">Your review</p>
              {dept.signBlocked && (
                <p role="alert" className="text-sm text-destructive">
                  {dept.signBlocked}
                </p>
              )}
              <Textarea
                placeholder="Note (required to return: the reason HR will see)"
                value={comment}
                maxLength={2000}
                onChange={(e) => setComment(e.target.value)}
              />
            </>
          )}
          <div className="flex flex-wrap gap-2">
            {can("sign") && !dept.signBlocked && (
              <Button
                disabled={busy}
                onClick={() => {
                  if (window.confirm(`Sign the review of ${dept.name} for ${d.cycle.companyName}, ${ftePeriodLabel(d.cycle.period)}?`))
                    act.mutate("sign");
                }}
              >
                Sign review
              </Button>
            )}
            {can("return") && (
              <Button variant="outline" disabled={busy || comment.trim().length < 3} onClick={() => act.mutate("return")}>
                Return to HR
              </Button>
            )}
            {can("recall") && (
              <Button
                variant="outline"
                disabled={busy || comment.trim().length < 3}
                onClick={() => {
                  if (window.confirm(`Recall ${dept.name} from the reviewer${dept.status === "reviewed" ? " and void the signed review" : ""}?`))
                    act.mutate("recall");
                }}
              >
                {dept.status === "reviewed" ? "Recall and void the review" : "Recall from the reviewer"}
              </Button>
            )}
            {can("reopen") && (
              <Button variant="outline" disabled={busy} onClick={() => act.mutate("reopen")}>
                Reopen for HR
              </Button>
            )}
          </div>
        </div>
      )}
      <ErrorText error={act.error} />

      {dept.history.length > 1 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">Earlier versions</summary>
          <ul className="mt-1 space-y-1">
            {dept.history.map((h) => (
              <li key={h.version}>
                Version {h.version} · sent by {h.submittedBy} on {myt(h.submittedAt)}
                {h.reviewedAt && ` · reviewed by ${h.reviewer}`}
                {h.fileId && (
                  <>
                    {" · "}
                    <a className="text-primary underline" href={fileUrl(h.fileId)}>
                      {h.fileName}
                    </a>
                  </>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/* ─── Prepared by and Reviewed by, as on the department report PDF ─── */

function SignoffBoxes({ d, dept }: { d: CycleDetail; dept: DeptView }) {
  const sent = dept.sent!;
  // Signatures are large, so they come on their own request. A tutorial lesson
  // shows the boxes without images: no request leaves the browser for them.
  const images = useQuery({
    queryKey: [...fteKey, "signoff", d.cycle.id, dept.key, sent.version, sent.reviewedAt],
    queryFn: () => fteRequest<DeptSignoff>(`/cycles/${d.cycle.id}/departments/${dept.key}/signoff`),
    enabled: !isTutorialActive(),
    staleTime: 5 * 60_000,
  });
  const img = images.data?.version === sent.version ? images.data : null;
  return (
    <div className="flex flex-wrap justify-end gap-3" aria-label="Sign-off">
      <SignoffBox
        heading="Prepared by"
        title="HR · Payroll Initiator"
        name={sent.submittedBy}
        position={img?.preparedPosition ?? null}
        at={sent.submittedAt}
        signature={img?.preparedSignature ?? null}
        chop={img?.chop ?? null}
      />
      <SignoffBox
        heading="Reviewed by"
        title={dept.name}
        name={sent.reviewedAt ? sent.reviewer : (dept.reviewer?.name ?? null)}
        position={img?.reviewedPosition ?? null}
        at={sent.reviewedAt}
        signature={img?.reviewedSignature ?? null}
        chop={img?.chop ?? null}
      />
    </div>
  );
}

function SignoffBox({
  heading,
  title,
  name,
  position,
  at,
  signature,
  chop,
}: {
  heading: string;
  title: string;
  name: string | null;
  position: string | null;
  at: string | null;
  signature: string | null;
  chop: string | null;
}) {
  return (
    // White like the printed report in both themes: signatures and chops are ink on paper.
    <div className="w-60 overflow-hidden rounded-md border border-gray-300 bg-white text-center text-gray-900">
      <div className="bg-[#0f766e] py-1.5 text-xs font-bold uppercase tracking-wide text-white">{heading}</div>
      <div className="px-3 pb-3 pt-1.5">
        <div className="truncate text-xs text-gray-500">{title}</div>
        {/* The chop is stamped over the signature, a little to the right, as on paper. */}
        <div className="relative mt-1 flex h-16 items-center justify-center border-b border-gray-300">
          {at && signature && (
            <img src={signature} alt={`Signature of ${name ?? ""}`} className="max-h-12 max-w-full object-contain" />
          )}
          {at && chop && (
            <img
              src={chop}
              alt="Company chop"
              className="pointer-events-none absolute left-1/2 top-1/2 h-16 w-16 -translate-y-1/2 translate-x-[-25%] object-contain opacity-85 mix-blend-multiply"
            />
          )}
        </div>
        {at ? (
          <>
            <div className="mt-1.5 truncate text-sm font-semibold">{name}</div>
            {position && <div className="truncate text-xs text-gray-600">{position}</div>}
            {!signature && <div className="text-xs text-gray-600">Confirmed electronically in HRMS</div>}
            <div className="text-xs text-gray-600">{myt(at)}</div>
          </>
        ) : (
          <>
            <div className="mt-2 truncate text-xs italic text-gray-500">{name ? `Pending: ${name}` : "Pending"}</div>
            {position && <div className="truncate text-xs text-gray-500">{position}</div>}
          </>
        )}
      </div>
    </div>
  );
}
