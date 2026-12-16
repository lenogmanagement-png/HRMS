import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { ArrowLeft, Download, FileSpreadsheet, FileText, History } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { ecsPath } from "@workspace/db/ecs-payroll";
import {
  EMPLOYMENT_TYPE,
  figureKeys,
  figureLabels,
  formatRm,
  periodLabel,
  sopPhaseLabels,
} from "@workspace/db/ecs-sop";
import { cn } from "@/lib/utils";
import { cellClass, ErrorText, headingClass, selectClass } from "./shared";
import { Problems, SopStatusBadge, UploadDialog } from "./sop";
import {
  sopKey,
  sopPdfUrl,
  sopRequest,
  sopSourceUrl,
  type Signatories,
  type SopDetail,
} from "@/lib/ecs-sop-api";

/* One ECS payroll submission: summary, signatory panel, the actions the SOP
   allows this user now, worker lines, versions and audit trail. */

const eventLabels: Record<string, string> = {
  created: "Created",
  assigned: "Reviewer and Approver assigned",
  prepared_confirmed: "Prepared By confirmed",
  submitted: "Submitted for Review",
  resubmitted: "Resubmitted",
  forwarded: "Reviewed & Forwarded",
  returned: "Rejected & Returned",
  approved: "Approved",
  rejected: "Rejected (cycle closed)",
  file_replaced: "File replaced",
  discarded: "Draft discarded",
  linked_resubmission: "Linked resubmission created",
};

const myt = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", {
    timeZone: "Asia/Kuala_Lumpur",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

export function SopSubmission({ id, canWrite }: { id: string; canWrite: boolean }) {
  const client = useQueryClient();
  const [, navigate] = useLocation();
  const detail = useQuery({
    queryKey: [...sopKey, "submission", id],
    queryFn: () => sopRequest<SopDetail>(`/submissions/${id}`),
  });
  const d = detail.data;
  const isInitiator = d?.you.includes("initiator") ?? false;
  const lists = useQuery({
    queryKey: [...sopKey, "signatories"],
    queryFn: () => sopRequest<Signatories>("/signatories"),
    enabled: isInitiator && !!d?.actions.includes("assign"),
  });
  const [comment, setComment] = useState("");
  const [reviewerId, setReviewerId] = useState<string>("");
  const [approverId, setApproverId] = useState<string>("");
  const [replacing, setReplacing] = useState(false);
  const [showLines, setShowLines] = useState(true);
  const act = useMutation({
    mutationFn: (action: string) =>
      sopRequest<{ id: number | null }>(`/submissions/${id}/actions`, "POST", {
        action,
        lockVersion: d!.submission.lockVersion,
        comment,
        ...(action === "assign"
          ? {
              reviewerId: Number(reviewerId || d!.parties.reviewer?.id),
              approverId: Number(approverId || d!.parties.approver?.id),
            }
          : {}),
      }),
    onSuccess: (result, action) => {
      setComment("");
      void client.invalidateQueries({ queryKey: sopKey });
      if (action === "discard") navigate(`${ecsPath}/approvals`);
      if (action === "resubmit_linked" && result.id) navigate(`${ecsPath}/submission/${result.id}`);
    },
  });
  if (detail.error)
    return (
      <Card className="space-y-2 p-5">
        <ErrorText error={detail.error} />
        <Link href={`${ecsPath}/approvals`} className="text-sm text-primary hover:underline">
          Back to {`Payroll Review & Approval`}
        </Link>
      </Card>
    );
  if (!d) return <p className="text-sm text-muted-foreground">Loading submission…</p>;
  const s = d.submission;
  const can = (a: string) => canWrite && d.actions.includes(a);
  const needsComment = ["return", "reject"];
  const confirmAct = (action: string, question?: string) => {
    if (needsComment.includes(action) && comment.trim().length < 3) {
      act.reset();
      return;
    }
    if (question && !window.confirm(question)) return;
    act.mutate(action);
  };
  return (
    <div className="space-y-4">
      <Link href={`${ecsPath}/approvals`} className="inline-flex items-center gap-1 text-sm text-primary hover:underline">
        <ArrowLeft className="size-4" /> Payroll Review &amp; Approval
      </Link>
      <Card className="space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs text-muted-foreground">
              {s.reference} · Version {s.currentVersion}
              {d.unsubmitted ? " (not yet submitted)" : ""}
            </p>
            <h2 className="text-lg font-semibold">
              {s.contractCode} · {sopPhaseLabels[s.phase]} · {periodLabel(s.period)}
            </h2>
            <p className="text-sm text-muted-foreground">{s.contractName}</p>
          </div>
          <SopStatusBadge status={s.status} />
        </div>
        <div className="grid gap-2 text-sm sm:grid-cols-3 lg:grid-cols-6">
          {[
            ["Payroll Month", periodLabel(s.period)],
            ["Contract Code / Number", s.contractCode],
            ["Type of Employment", EMPLOYMENT_TYPE],
            ["Payroll Phase", sopPhaseLabels[s.phase]],
            ["Total Pax", String(d.current.totalPax)],
            ["Total Nett Wages (RM)", formatRm(d.current.totalNettSen)],
          ].map(([k, v]) => (
            <div key={k} className="rounded-md border bg-muted/30 px-3 py-2">
              <p className="text-xs text-muted-foreground">{k}</p>
              <p className="font-semibold">{v}</p>
            </div>
          ))}
        </div>
        {(s.linkedFrom || s.linkedTo.length > 0) && (
          <p className="text-sm">
            {s.linkedFrom && (
              <>
                Resubmission of{" "}
                <Link href={`${ecsPath}/submission/${s.linkedFrom.id}`} className="text-primary hover:underline">
                  {s.linkedFrom.reference}
                </Link>
                .{" "}
              </>
            )}
            {s.linkedTo.map((l) => (
              <span key={l.id}>
                Resubmitted as{" "}
                <Link href={`${ecsPath}/submission/${l.id}`} className="text-primary hover:underline">
                  {l.reference}
                </Link>
                .{" "}
              </span>
            ))}
          </p>
        )}
        <div className="flex flex-wrap gap-2 text-sm">
          <a className="inline-flex items-center gap-1 rounded-md border px-3 py-1.5 hover:bg-muted" href={sopPdfUrl(s.id)} target="_blank" rel="noreferrer">
            <FileText className="size-4" /> {s.status === "approved" ? "View Final PDF" : "Preview PDF"}
          </a>
          <a className="inline-flex items-center gap-1 rounded-md border px-3 py-1.5 hover:bg-muted" href={sopPdfUrl(s.id, true)}>
            <Download className="size-4" /> Download PDF
          </a>
          <a className="inline-flex items-center gap-1 rounded-md border px-3 py-1.5 hover:bg-muted" href={sopSourceUrl(s.id)}>
            <FileSpreadsheet className="size-4" /> View Source ({d.current.fileName})
          </a>
        </div>
      </Card>

      <Card className="space-y-3 p-4 sm:p-5">
        <h3 className="font-semibold">Signatory panel</h3>
        <div className="grid gap-3 sm:grid-cols-3">
          {d.signers.map((sig) => (
            <div key={sig.role} className="rounded-md border">
              <p className="rounded-t-md bg-[#0f766e] px-3 py-1.5 text-center text-xs font-semibold text-white">{sig.role}</p>
              <div className="space-y-0.5 p-3 text-center text-sm">
                {sig.at ? (
                  <>
                    <p className="font-semibold">{sig.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {sig.signed ? "Stored signature applied" : "Confirmed electronically"} · {myt(sig.at)} MYT
                    </p>
                  </>
                ) : (
                  <p className="text-muted-foreground">{sig.name ? `Pending: ${sig.name}` : "Not assigned"}</p>
                )}
              </div>
            </div>
          ))}
        </div>
      </Card>

      {canWrite && d.actions.length > 0 && (
        <Card className="space-y-3 border-primary/40 p-4 sm:p-5">
          <h3 className="font-semibold">Your action</h3>
          {can("assign") && (
            <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
              <label className="space-y-1 text-sm font-medium">
                <span>Reviewer</span>
                <select className={selectClass} value={reviewerId || String(d.parties.reviewer?.id ?? "")} onChange={(e) => setReviewerId(e.target.value)}>
                  <option value="">Select a Reviewer</option>
                  {(lists.data?.reviewers ?? []).filter((u) => u.active).map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1 text-sm font-medium">
                <span>Approver</span>
                <select className={selectClass} value={approverId || String(d.parties.approver?.id ?? "")} onChange={(e) => setApproverId(e.target.value)}>
                  <option value="">Select an Approver</option>
                  {(lists.data?.approvers ?? []).filter((u) => u.active).map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </select>
              </label>
              <Button variant="outline" disabled={act.isPending} onClick={() => act.mutate("assign")}>
                Save signatories
              </Button>
            </div>
          )}
          {(can("forward") || can("return") || can("approve") || can("reject") || can("submit") || can("resubmit")) && (
            <label className="block space-y-1 text-sm font-medium">
              <span>
                {can("return") ? "Comments (mandatory to Reject & Return)" : can("reject") ? "Reason / comments (mandatory to Reject)" : "Comments (optional)"}
              </span>
              <Textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={3} maxLength={2000} />
            </label>
          )}
          <div className="flex flex-wrap gap-2">
            {can("replace") && (
              <Button variant="outline" onClick={() => setReplacing(true)}>
                {s.status === "returned" ? "Edit Returned Submission (replace file)" : "Replace File"}
              </Button>
            )}
            {can("confirm_prepared") && (
              <Button variant="outline" disabled={act.isPending} onClick={() => act.mutate("confirm_prepared")}>
                Confirm Prepared By
              </Button>
            )}
            {can("submit") && (
              <Button disabled={act.isPending} onClick={() => confirmAct("submit", "Submit for Review? This version will be frozen.")}>
                Submit for Review
              </Button>
            )}
            {can("resubmit") && (
              <Button disabled={act.isPending} onClick={() => confirmAct("resubmit", "Resubmit to the Reviewer?")}>
                Resubmit
              </Button>
            )}
            {can("forward") && (
              <Button disabled={act.isPending} onClick={() => confirmAct("forward", "Record Reviewed By and forward to the Approver? Contract Management will receive these workers once both phases are in.")}>
                Reviewed &amp; Forward
              </Button>
            )}
            {can("return") && (
              <Button variant="destructive" disabled={act.isPending || comment.trim().length < 3} onClick={() => confirmAct("return", "Return to the Initiator for correction?")}>
                Reject &amp; Return
              </Button>
            )}
            {can("approve") && (
              <Button disabled={act.isPending} onClick={() => confirmAct("approve", "Approve? The signed PDF will be locked and archived.")}>
                Approve
              </Button>
            )}
            {can("reject") && (
              <Button variant="destructive" disabled={act.isPending || comment.trim().length < 3} onClick={() => confirmAct("reject", "Reject? This approval cycle closes and cannot be reopened.")}>
                Reject
              </Button>
            )}
            {can("resubmit_linked") && (
              <Button disabled={act.isPending} onClick={() => confirmAct("resubmit_linked", "Create a new linked submission from this one?")}>
                Create linked resubmission
              </Button>
            )}
            {can("discard") && (
              <Button variant="ghost" className="text-destructive" disabled={act.isPending} onClick={() => confirmAct("discard", "Discard this draft? Nothing was submitted yet.")}>
                Discard draft
              </Button>
            )}
          </div>
          {d.actions.includes("submit") === false && isInitiator && (s.status === "draft" || s.status === "returned") && (
            <p className="text-xs text-muted-foreground">
              To submit: assign a Reviewer and an Approver{d.unsubmitted ? ", then Confirm Prepared By" : ""}.
            </p>
          )}
          <ErrorText error={act.error} />
        </Card>
      )}

      {d.current.warnings.length > 0 && <Problems problems={d.current.warnings} />}

      <Card className="space-y-2 p-4 sm:p-5">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold">Workers in this version ({d.current.lines.length})</h3>
          <Button variant="ghost" size="sm" onClick={() => setShowLines(!showLines)}>
            {showLines ? "Hide" : "Show"}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Shown to the Initiator, Reviewer and Approver only. Not printed on the summary PDF.
        </p>
        {showLines && (
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-xs">
              <thead className={headingClass}>
                <tr>
                  <th className={cellClass}>Code</th>
                  <th className={cellClass}>Name</th>
                  {figureKeys.map((k) => (
                    <th key={k} className={cn(cellClass, "text-right")}>
                      {figureLabels[k]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {d.current.lines.map((l) => (
                  <tr key={l.code} className="border-t">
                    <td className={cn(cellClass, "font-mono")}>{l.code}</td>
                    <td className={cellClass}>{l.name}</td>
                    {figureKeys.map((k) => (
                      <td key={k} className={cn(cellClass, "text-right tabular-nums")}>
                        {formatRm(l.figures[k])}
                      </td>
                    ))}
                  </tr>
                ))}
                <tr className="border-t bg-muted/40 font-semibold">
                  <td className={cellClass} colSpan={2}>
                    Total
                  </td>
                  {figureKeys.map((k) => (
                    <td key={k} className={cn(cellClass, "text-right tabular-nums")}>
                      {formatRm(d.current.totals[k])}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="space-y-2 p-4 sm:p-5">
          <h3 className="font-semibold">Versions</h3>
          <ul className="space-y-1.5 text-sm">
            {d.versions.map((v) => (
              <li key={v.version} className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2">
                <span>
                  Version {v.version} · {v.totalPax} pax · RM {formatRm(v.totalNettSen)}
                  <span className="block text-xs text-muted-foreground">
                    {v.submittedAt ? `Submitted ${myt(v.submittedAt)}` : "Not submitted"}
                    {v.preparedBy ? ` · Prepared By ${v.preparedBy.name}` : ""}
                  </span>
                </span>
                <a href={sopSourceUrl(s.id, v.version)} className="text-xs text-primary hover:underline">
                  {v.fileName}
                </a>
              </li>
            ))}
          </ul>
        </Card>
        <Card className="space-y-2 p-4 sm:p-5">
          <h3 className="flex items-center gap-1.5 font-semibold">
            <History className="size-4" /> Audit trail
          </h3>
          <ol className="space-y-1.5 text-sm">
            {d.events.map((e) => (
              <li key={e.id} className="rounded-md border px-3 py-2">
                <span className="font-medium">{eventLabels[e.action] ?? e.action}</span> · {e.actorName} · v{e.version}
                <span className="block text-xs text-muted-foreground">{myt(e.at)} MYT</span>
                {e.comment && <span className="mt-1 block whitespace-pre-wrap">{e.comment}</span>}
              </li>
            ))}
          </ol>
        </Card>
      </div>
      {replacing && (
        <UploadDialog
          onClose={() => setReplacing(false)}
          replace={{ id: s.id, phase: s.phase, contractCode: s.contractCode, lockVersion: s.lockVersion }}
        />
      )}
    </div>
  );
}
