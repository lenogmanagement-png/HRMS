import { malaysiaToday } from "@workspace/db/calendar";
import { Lock } from "lucide-react";
import RecruitmentAdminModeButton from "./recruitment-admin-mode-button";
import {
  useRecruitmentAdminMode,
  recruitmentAdminHeaders,
} from "@/lib/recruitment-admin-mode";
import { useEffect, useState, type ReactNode } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { Link } from "wouter";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { useAuth } from "@/components/auth-provider";
import { useCanWrite } from "@/components/module-scope";
import { useToast } from "@/hooks/use-toast";
import {
  recruitmentApi,
  recruitmentBase,
} from "@/lib/recruitment-workflow-api";
import { jsPDF } from "jspdf";
export const rrfApi = (path: string, body?: unknown) =>
  recruitmentApi("/rrf-workflow" + path, body);
export const RRF_STAGES = [
  "Create Recruitment Request",
  "C-Level Approval & HR Acknowledgement",
  "Candidates & Documents",
  "Interview Arrangements",
  "Interview Outcome & Signatures",
  "Onboarding Checklist",
  "Finalise & Staff Directory",
];
type Field = {
  name: string;
  label: string;
  type?: string;
  options?: Array<{ id: string | number; name: string }>;
  required?: boolean;
  value?: string;
};
const selectClass = "w-full rounded-md border bg-background p-2 text-sm";
export function RrfForm({
  fields,
  submit,
  onSubmit,
  disabled,
  initial = {},
}: {
  fields: Field[];
  submit: string;
  onSubmit: (p: any) => void;
  disabled?: boolean;
  initial?: Record<string, any>;
}) {
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        onSubmit(Object.fromEntries(fd));
      }}
      className="grid gap-4 sm:grid-cols-2"
    >
      {fields.map((f) => (
        <div
          key={f.name}
          className={f.type === "textarea" ? "sm:col-span-2" : ""}
        >
          <Label htmlFor={f.name}>{f.label}</Label>
          {f.name === "result" && f.options ? (
            <fieldset className="space-y-2 mt-2">
              <legend className="sr-only">
                Result of interview — select one
              </legend>
              {f.options.map((o) => (
                <label key={o.id} className="flex gap-2 text-sm items-center">
                  <input
                    type="radio"
                    name={f.name}
                    value={o.id}
                    required
                    defaultChecked={initial[f.name] === o.id}
                  />
                  {o.name}
                </label>
              ))}
            </fieldset>
          ) : f.options ? (
            <select
              id={f.name}
              name={f.name}
              className={selectClass}
              defaultValue={initial[f.name] ?? f.value ?? ""}
              required={f.required !== false}
            >
              <option value="">Select…</option>
              {f.options.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          ) : f.type === "textarea" ? (
            <textarea
              id={f.name}
              name={f.name}
              className={selectClass}
              defaultValue={initial[f.name] ?? f.value ?? ""}
              required={f.required !== false}
            />
          ) : (
            <Input
              id={f.name}
              name={f.name}
              type={f.type ?? "text"}
              step={f.type === "number" ? "0.01" : undefined}
              min={f.type === "number" ? 0 : undefined}
              defaultValue={initial[f.name] ?? f.value ?? ""}
              required={f.required !== false}
            />
          )}
        </div>
      ))}
      <div className="sm:col-span-2">
        <Button type="submit" disabled={disabled}>
          {submit}
        </Button>
      </div>
    </form>
  );
}
function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-lg border p-4 space-y-4">
      <h3 className="font-semibold">{title}</h3>
      {children}
    </section>
  );
}
export function downloadRrfReport(snapshot: any) {
  const pdf = new jsPDF();
  let y = 15;
  const line = (s: string) => {
    for (const l of pdf.splitTextToSize(s, 180)) {
      if (y > 280) {
        pdf.addPage();
        y = 15;
      }
      pdf.text(String(l), 15, y);
      y += 6;
    }
  };
  pdf.setFontSize(12);
  line("LENOG — Recruitment & Onboarding Completion Report");
  line(`RRF: ${snapshot.rrf.rrfNo} (record ${snapshot.rrf.id})`);
  line(`Candidate: ${snapshot.candidate.fullName}`);
  line(
    `Employee: ${snapshot.employee.empCode} / ${snapshot.employee.classification}`,
  );
  line(`Joined: ${snapshot.joinedOn}`);
  const p = snapshot.recommendation.data;
  for (const [k, v] of Object.entries(p)) line(`${k}: ${v}`);
  for (const s of snapshot.signatures) {
    line(
      `${s.slot}: ${s.snapshot.name}${s.snapshot.onBehalfOf ? ` on behalf of ${s.snapshot.onBehalfOf.name}` : ""} (${s.snapshot.position ?? ""}) / ${new Date(s.createdAt).toLocaleString()}`,
    );
    if (s.snapshot.adminReason)
      line(`Administrator reason: ${s.snapshot.adminReason}`);
    if (s.snapshot.image) {
      try {
        if (y > 245) {
          pdf.addPage();
          y = 15;
        }
        const properties = pdf.getImageProperties(s.snapshot.image),
          scale = Math.min(45 / properties.width, 18 / properties.height);
        pdf.addImage(
          s.snapshot.image,
          s.snapshot.image.startsWith("data:image/jpeg;") ? "JPEG" : "PNG",
          15,
          y,
          properties.width * scale,
          properties.height * scale,
        );
        y += properties.height * scale + 4;
      } catch {
        line("Authenticated signature record retained in HRMS.");
      }
    }
  }
  line("Onboarding checklist:");
  snapshot.checklist.forEach((t: any) =>
    line(
      `${t.category}: ${t.title} — ${t.status}${t.remarks ? " / " + t.remarks : ""}`,
    ),
  );
  line("Workflow history:");
  snapshot.history.forEach((e: any) =>
    line(`${e.at}: ${e.action} / user ${e.actorId}`),
  );
  line(`Finalised by user ${snapshot.finalisedBy} at ${snapshot.finalisedAt}`);
  pdf.save(`Recruitment-${snapshot.rrf.id}-${snapshot.employee.empCode}.pdf`);
}
function SavedRecruitmentSignature({ signature }: { signature: any }) {
  const snapshot = signature.snapshot;
  return (
    <div
      className="rounded border p-3 space-y-2 text-sm"
      data-recruitment-signature={signature.slot}
    >
      <p>
        {snapshot.name}
        {snapshot.onBehalfOf
          ? ` on behalf of ${snapshot.onBehalfOf.name}`
          : ""}{" "}
        · {new Date(signature.createdAt).toLocaleString()}
      </p>
      {snapshot.image ? (
        <div className="rounded border bg-white p-2 w-fit">
          <img
            src={snapshot.image}
            alt={`${snapshot.name} saved signature`}
            className="max-w-56 h-16 object-contain"
          />
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          {snapshot.automatic
            ? "Automatic approval — no signature image recorded."
            : "No signature image was recorded for this historical approval."}
        </p>
      )}
      {snapshot.adminReason && (
        <p className="text-xs">Administrator reason: {snapshot.adminReason}</p>
      )}
    </div>
  );
}
export default function RrfWorkflowDialog({
  open,
  onClose,
  requestId,
  onCreated,
  legacy,
  onLegacyEdit,
}: {
  open: boolean;
  onClose: () => void;
  requestId: number | null;
  onCreated: (id: number) => void;
  legacy?: any;
  onLegacyEdit?: () => void;
}) {
  const adminMode = useRecruitmentAdminMode();
  const { user } = useAuth(),
    canWrite = useCanWrite(),
    qc = useQueryClient(),
    { toast } = useToast();
  const [requestedStage, setStage] = useState(1),
    [selected, setSelected] = useState<number | null>(null),
    [company, setCompany] = useState(""),
    [department, setDepartment] = useState("");
  const config = useQuery({
    queryKey: ["rrf-config"],
    queryFn: () => rrfApi("/config"),
    enabled: open,
  });
  const detail = useQuery({
    queryKey: ["rrf-flow", requestId, adminMode?.userId ?? null],
    queryFn: () => rrfApi(`/requests/${requestId}`),
    enabled: open && !!requestId,
    retry: false,
  });
  const d = detail.data,
    cfg = config.data,
    candidates = d?.candidates ?? [],
    candidate = candidates.find((x: any) => x.id === selected) ?? candidates[0],
    permissions = d?.permissions ?? {},
    writable = canWrite && !permissions.viewOnly;
  // The RRF stores the highest stage reached by any candidate. Navigation must
  // instead follow the selected candidate, including second-interview returns.
  const unlockedStage = !d
    ? 1
    : !d.flow.hrAcknowledgedBy
      ? 2
      : Math.max(3, Math.min(7, candidate?.stage ?? 3));
  const stage = Math.min(requestedStage, unlockedStage);
  useEffect(() => {
    if (open) {
      setStage(requestId ? 2 : 1);
      setSelected(null);
    }
  }, [open, requestId]);
  useEffect(() => {
    if (open && d) setStage(unlockedStage);
  }, [open, d?.flow.id]);
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["rrf-flow", requestId] });
    qc.invalidateQueries({ queryKey: ["rrf-config"] });
    qc.invalidateQueries({ queryKey: ["hrms-rrf"] });
    qc.invalidateQueries({ queryKey: ["hrms-rrf-summary"] });
    qc.invalidateQueries({ queryKey: ["hrms-dashboard"] });
    qc.invalidateQueries({ queryKey: ["hrms-employees"] });
  };
  const operation = useMutation({
    mutationFn: async ({
      action,
      input,
      candidateId,
    }: {
      action: string;
      input: any;
      candidateId?: number;
    }) =>
      rrfApi(`/requests/${requestId}/actions/${action}`, {
        version: d.flow.version,
        requestKey: crypto.randomUUID(),
        candidateId: candidateId ?? null,
        input,
      }),
    onSuccess: () => {
      invalidate();
      toast({ title: "Workflow updated" });
    },
    onError: (e: Error) => {
      invalidate();
      toast({
        title: "Action blocked",
        description: e.message,
        variant: "destructive",
      });
    },
  });
  const create = useMutation({
    mutationFn: (p: any) =>
      rrfApi(requestId ? `/requests/${requestId}/start` : "/requests", p),
    onSuccess: (r: any) => {
      onCreated(r.rrfId);
      setStage(2);
      invalidate();
    },
    onError: (e: Error) =>
      toast({
        title: "Could not create workflow",
        description: e.message,
        variant: "destructive",
      }),
  });
  const act = (action: string, input: any = {}, useCandidate = true) =>
    operation.mutate({
      action,
      input,
      candidateId: useCandidate ? candidate?.id : undefined,
    });
  const btn = (
    label: string,
    action: string,
    input: any = {},
    show = true,
    useCandidate = true,
  ) =>
    show ? (
      <Button
        disabled={
          !writable ||
          operation.isPending ||
          ([
            "approve-request",
            "sign-interviewed",
            "sign-reviewed",
            "sign-approved",
          ].includes(action) &&
            !permissions.hasSigningSignature)
        }
        onClick={() => act(action, input, useCandidate)}
      >
        {label}
      </Button>
    ) : null;
  const latest = candidate?.recommendations?.[0],
    signatures = (d?.signatures ?? []).filter(
      (s: any) => s.recommendationId === latest?.id,
    ),
    sig = (slot: string) => signatures.find((s: any) => s.slot === slot),
    approved = d?.flow.status === "completed";
  const requestFields: Field[] = [
    { name: "rrfNo", label: "RRF number" },
    { name: "position", label: "Position" },
    { name: "workLocation", label: "Work location" },
    {
      name: "employmentType",
      label: "RRF employment type",
      options: [
        { id: "Contract", name: "Contract" },
        { id: "Permanent", name: "Permanent" },
      ],
    },
    { name: "headcount", label: "Headcount", type: "number", value: "1" },
    {
      name: "requestedDate",
      label: "Requested date",
      type: "date",
      value: malaysiaToday(),
    },
    { name: "deadline", label: "Required by", type: "date", required: false },
    {
      name: "gradeId",
      label: "Grade",
      options: (cfg?.grades ?? []).map((g: any) => ({
        id: g.id,
        name: g.code ?? g.name,
      })),
      required: false,
    },
    {
      name: "approverId",
      label: "C-Level Approver",
      options: (cfg?.users ?? []).map((u: any) => ({
        id: u.id,
        name: u.position ? `${u.name} — ${u.position}` : u.name,
      })),
    },
    {
      name: "remark",
      label: "Request justification / remarks",
      type: "textarea",
      required: false,
    },
  ];
  async function upload(kind: string, file: File) {
    try {
      const res = await fetch(
        `${recruitmentBase}/rrf-workflow/candidates/${candidate.id}/documents?kind=${kind}`,
        {
          method: "POST",
          credentials: "include",
          headers: {
            ...recruitmentAdminHeaders(),
            "Content-Type": file.type || "application/octet-stream",
            "X-File-Name": encodeURIComponent(file.name),
          },
          body: file,
        },
      );
      const result = await res.json();
      if (!res.ok) throw Error(result.error);
      invalidate();
      toast({ title: "Document uploaded" });
    } catch (e) {
      toast({
        title: "Upload failed",
        description: (e as Error).message,
        variant: "destructive",
      });
    }
  }
  async function downloadDocument(doc: any) {
    try {
      const response = await fetch(
        `${recruitmentBase}/rrf-workflow/documents/${doc.id}/download`,
        { credentials: "include", headers: recruitmentAdminHeaders() },
      );
      if (!response.ok) {
        const result = await response.json();
        throw Error(result.error ?? "Document download failed");
      }
      const url = URL.createObjectURL(await response.blob()),
        a = document.createElement("a");
      a.href = url;
      a.download = doc.fileName;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      toast({
        title: "Download blocked",
        description: (e as Error).message,
        variant: "destructive",
      });
    }
  }
  const creation = (
    <Panel
      title={
        requestId
          ? "Start the workflow for this historical RRF"
          : "Stage 1 — Create Recruitment Request"
      }
    >
      <p className="text-sm text-muted-foreground">
        The requester is recorded from your signed-in account. A specifically
        assigned department C-Level approves next; HR must then acknowledge.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label>Hiring company</Label>
          <select
            aria-label="Hiring company"
            className={selectClass}
            value={company}
            onChange={(e) => setCompany(e.target.value)}
          >
            <option value="">Select…</option>
            {cfg?.companies.map((c: any) => (
              <option key={c.id} value={c.id}>
                {c.code} — {c.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <Label>Department</Label>
          <select
            aria-label="Department"
            className={selectClass}
            value={department}
            onChange={(e) => setDepartment(e.target.value)}
          >
            <option value="">Select…</option>
            {cfg?.departments.map((c: any) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
      </div>
      <p className="text-sm text-muted-foreground">
        Select an approved user from User Management with HRMS edit access. They
        will approve this RRF and its hiring recommendations.
      </p>
      <RrfForm
        key={requestId ?? "new"}
        fields={
          requestId
            ? [
                ...requestFields,
                {
                  name: "requesterId",
                  label: "Original requester",
                  options: cfg?.users ?? [],
                },
              ]
            : requestFields
        }
        initial={legacy ?? {}}
        submit={
          requestId
            ? "Start workflow (preserve historical register)"
            : "Create RRF"
        }
        disabled={!canWrite || create.isPending || !company || !department}
        onSubmit={(p) =>
          create.mutate({
            ...p,
            companyId: Number(company),
            departmentId: Number(department),
            gradeId: p.gradeId ? Number(p.gradeId) : null,
            approverId: Number(p.approverId),
            headcount: Number(p.headcount),
            deadline: p.deadline || null,
            ...(requestId ? { requesterId: Number(p.requesterId) } : {}),
          })
        }
      />
    </Panel>
  );
  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-6xl w-[96vw] h-[90vh] flex flex-col overflow-hidden">
        <DialogHeader>
          <DialogTitle>
            {d
              ? `${d.request.rrfNo} — ${d.request.position}`
              : "Recruitment Request & Onboarding"}
          </DialogTitle>
          <div className="pr-8">
            <RecruitmentAdminModeButton />
          </div>
        </DialogHeader>
        <div className="flex min-h-0 flex-1 flex-col md:flex-row gap-5">
          <nav
            aria-label="Recruitment stages"
            className="md:w-60 shrink-0 overflow-auto space-y-1"
          >
            {RRF_STAGES.map((s, i) => {
              const locked = i + 1 > unlockedStage;
              return (
                <button
                  key={s}
                  className={`w-full rounded-lg p-3 text-left text-sm flex gap-3 disabled:cursor-not-allowed disabled:opacity-50 ${stage === i + 1 ? "bg-primary text-primary-foreground" : "bg-muted/50"}`}
                  disabled={locked}
                  aria-disabled={locked}
                  aria-current={stage === i + 1 ? "step" : undefined}
                  title={
                    locked ? "Locked — complete the previous stage first" : s
                  }
                  onClick={() => {
                    if (!locked) setStage(i + 1);
                  }}
                >
                  <span className="font-bold">{i + 1}</span>
                  <span className="flex-1">{s}</span>
                  {locked && (
                    <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
                  )}
                </button>
              );
            })}
          </nav>
          <main className="min-w-0 flex-1 overflow-y-auto space-y-5 pr-1">
            {adminMode && (
              <div
                role="status"
                className="rounded border border-amber-500 bg-amber-500/10 p-3 text-sm"
              >
                <strong>Admin edit mode — acting for {adminMode.name}</strong>
                <p>Signed by you on their behalf. Reason: {adminMode.reason}</p>
              </div>
            )}
            {config.isLoading || detail.isLoading ? (
              <p>Loading recruitment workflow…</p>
            ) : config.error ? (
              <p role="alert">{config.error.message}</p>
            ) : !d ? (
              <>
                {detail.error && (
                  <p className="text-sm text-muted-foreground">
                    {detail.error.message}
                  </p>
                )}
                {(!requestId ||
                  detail.error?.message.includes("no seven-stage workflow")) &&
                  creation}
                {onLegacyEdit &&
                  detail.error?.message.includes("no seven-stage workflow") && (
                    <Button variant="outline" onClick={onLegacyEdit}>
                      Edit historical register entry
                    </Button>
                  )}
              </>
            ) : (
              <>
                {writable &&
                  !permissions.hasSigningSignature &&
                  ((stage === 2 &&
                    permissions.cLevel &&
                    d.flow.status === "pending_approval") ||
                    (stage === 5 &&
                      latest &&
                      ((permissions.requester &&
                        candidate?.status === "recommendation_draft") ||
                        (latest.reviewerId ===
                          (permissions.actingUserId ?? user?.id) &&
                          candidate?.status === "pending_review") ||
                        (permissions.cLevel &&
                          candidate?.status === "pending_c_level")))) && (
                    <div
                      role="alert"
                      className="rounded border border-amber-500 bg-amber-500/10 p-3 text-sm"
                    >
                      A saved signature is required before signing. Ask a Super
                      Admin to upload your signature in User Management.
                      {user?.role === "super_admin" && (
                        <Link href="/admin/users" className="underline block">
                          Open User Management
                        </Link>
                      )}
                    </div>
                  )}
                <div className="flex gap-2 items-center flex-wrap">
                  <Badge>{d.flow.status.replaceAll("_", " ")}</Badge>
                  <span className="text-sm">
                    Headcount: {d.request.headcount} · Remaining:{" "}
                    {d.fulfilment?.remaining ?? d.request.headcount} ·
                    Requester:{" "}
                    {cfg.users.find((u: any) => u.id === d.flow.requesterId)
                      ?.name ?? d.flow.requesterId}{" "}
                    · C-Level:{" "}
                    {cfg.users.find((u: any) => u.id === d.flow.approverId)
                      ?.name ?? d.flow.approverId}
                  </span>
                </div>
                {stage === 1 && (
                  <Panel title="Request details">
                    <dl className="grid grid-cols-2 gap-3 text-sm">
                      {[
                        "rrfNo",
                        "position",
                        "workLocation",
                        "employmentType",
                        "headcount",
                        "requestedDate",
                        "deadline",
                        "remark",
                      ].map((k) => (
                        <div key={k}>
                          <dt className="text-muted-foreground">{k}</dt>
                          <dd>{d.request[k] ?? "—"}</dd>
                        </div>
                      ))}
                    </dl>
                  </Panel>
                )}
                {stage === 2 && (
                  <Panel title="C-Level approval and HR acknowledgement">
                    <p className="text-sm">
                      C-Level approval and HR acknowledgement are separate
                      steps. Self-approval applies only when the requester holds
                      the explicit C-Level assignment for this request.
                    </p>
                    {(d.signatures ?? [])
                      .filter((s: any) => s.slot === "rrf_approved")
                      .map((s: any) => (
                        <div key={s.id} className="space-y-2">
                          <p>
                            Approved by {s.snapshot.name}
                            {s.snapshot.onBehalfOf
                              ? ` on behalf of ${s.snapshot.onBehalfOf.name}`
                              : ""}{" "}
                            on {new Date(s.createdAt).toLocaleString()}
                            {s.snapshot.automatic
                              ? " (C-Level requester auto-approval)"
                              : ""}
                          </p>
                          <SavedRecruitmentSignature signature={s} />
                        </div>
                      ))}
                    {btn(
                      "Approve request",
                      "approve-request",
                      {},
                      permissions.cLevel &&
                        d.flow.status === "pending_approval",
                      false,
                    )}
                    {permissions.cLevel &&
                      d.flow.status === "pending_approval" && (
                        <RrfForm
                          fields={[
                            {
                              name: "remarks",
                              label: "Revision comments",
                              type: "textarea",
                            },
                          ]}
                          submit="Return request for revision"
                          disabled={!writable || operation.isPending}
                          onSubmit={(p) => act("return-request", p, false)}
                        />
                      )}{" "}
                    {permissions.requester &&
                      d.flow.status === "request_revision" && (
                        <RrfForm
                          initial={d.request}
                          fields={[
                            { name: "position", label: "Position" },
                            { name: "workLocation", label: "Work location" },
                            {
                              name: "headcount",
                              label: "Headcount",
                              type: "number",
                            },
                            {
                              name: "deadline",
                              label: "Required by",
                              type: "date",
                              required: false,
                            },
                            {
                              name: "remark",
                              label: "Revised justification",
                              type: "textarea",
                            },
                          ]}
                          submit="Resubmit revised request"
                          disabled={!writable || operation.isPending}
                          onSubmit={(p) =>
                            act(
                              "revise-request",
                              {
                                ...p,
                                headcount: Number(p.headcount),
                                deadline: p.deadline || null,
                              },
                              false,
                            )
                          }
                        />
                      )}{" "}
                    {btn(
                      "Acknowledge (HR)",
                      "acknowledge",
                      {},
                      permissions.hr &&
                        d.flow.status === "pending_hr_acknowledgement",
                      false,
                    )}
                    {d.flow.hrAcknowledgedBy && (
                      <p>HR acknowledged. Candidate submissions are open.</p>
                    )}
                  </Panel>
                )}
                {stage >= 3 && (
                  <>
                    <div>
                      <Label>Candidate</Label>
                      <select
                        aria-label="Candidate"
                        className={selectClass}
                        value={candidate?.id ?? ""}
                        onChange={(e) => {
                          const id = Number(e.target.value);
                          setSelected(id);
                          setStage(
                            candidates.find((c: any) => c.id === id)?.stage ??
                              3,
                          );
                        }}
                      >
                        <option value="">Select a candidate…</option>
                        {candidates.map((c: any) => (
                          <option key={c.id} value={c.id}>
                            {c.person.fullName} — Stage {c.stage} /{" "}
                            {c.status.replaceAll("_", " ")}
                          </option>
                        ))}
                      </select>
                    </div>
                    {stage === 3 &&
                      permissions.hr &&
                      d.flow.hrAcknowledgedBy &&
                      !approved && (
                        <Panel title="Add candidate to this RRF">
                          <RrfForm
                            fields={[
                              {
                                name: "fullName",
                                label: "Candidate full name",
                              },
                              { name: "email", label: "Email", type: "email" },
                              { name: "phone", label: "Phone" },
                              { name: "source", label: "Application source" },
                            ]}
                            submit="Add candidate"
                            disabled={!writable || operation.isPending}
                            onSubmit={(p) => act("add-candidate", p, false)}
                          />
                          {!!cfg.candidates?.length && (
                            <details>
                              <summary className="cursor-pointer text-sm">
                                Use an existing candidate for a new application
                              </summary>
                              <RrfForm
                                fields={[
                                  {
                                    name: "candidateId",
                                    label: "Existing candidate",
                                    options: cfg.candidates,
                                  },
                                  {
                                    name: "source",
                                    label: "Application source",
                                  },
                                ]}
                                submit="Add existing candidate"
                                disabled={!writable || operation.isPending}
                                onSubmit={(p) =>
                                  act(
                                    "add-existing-candidate",
                                    {
                                      candidateId: Number(p.candidateId),
                                      source: p.source,
                                    },
                                    false,
                                  )
                                }
                              />
                            </details>
                          )}
                        </Panel>
                      )}
                    {candidate && (
                      <div key={candidate.id} className="space-y-5">
                        <p className="text-sm">
                          {candidate.person.fullName} · {candidate.person.email}{" "}
                          · {candidate.person.phone}{" "}
                          <Badge>
                            Stage {candidate.stage}:{" "}
                            {candidate.status.replaceAll("_", " ")}
                          </Badge>
                        </p>
                        {stage === 3 && (
                          <Panel title="Candidate documents">
                            <p className="text-sm text-muted-foreground">
                              CV and completed Employment Application Form must
                              be uploaded and HR verified before interview
                              selection. Documents remain private.
                            </p>
                            {permissions.hr &&
                              writable &&
                              candidate.stage < 7 && (
                                <div className="grid gap-4 sm:grid-cols-2">
                                  {[
                                    "cv",
                                    "application_form",
                                    "paei",
                                    "disc",
                                    "academic",
                                    "signed_offer",
                                    "other",
                                    "evidence",
                                    ...((cfg.grants ?? []).some(
                                      (g: any) =>
                                        g.sensitive &&
                                        g.responsibility === "hr" &&
                                        g.companyId === d.request.companyId &&
                                        (g.departmentId === null ||
                                          g.departmentId ===
                                            d.request.departmentId),
                                    )
                                      ? ["identity", "medical"]
                                      : []),
                                  ].map((kind) => (
                                    <div key={kind}>
                                      <Label>{kind.replaceAll("_", " ")}</Label>
                                      <Input
                                        aria-label={`Upload ${kind}`}
                                        type="file"
                                        accept={
                                          kind === "signed_offer"
                                            ? ".pdf"
                                            : ".pdf,.doc,.docx,.png,.jpg,.jpeg"
                                        }
                                        onChange={(e) => {
                                          const file = e.target.files?.[0];
                                          if (file) void upload(kind, file);
                                          e.target.value = "";
                                        }}
                                      />
                                    </div>
                                  ))}
                                </div>
                              )}
                            <div className="space-y-3">
                              {candidate.documents.map((doc: any) => (
                                <div
                                  key={doc.id}
                                  className="border rounded p-3 flex gap-2 flex-wrap items-center"
                                >
                                  <a
                                    className="underline"
                                    href={`${recruitmentBase}/rrf-workflow/documents/${doc.id}/download`}
                                    onClick={(e) => {
                                      if (adminMode) {
                                        e.preventDefault();
                                        void downloadDocument(doc);
                                      }
                                    }}
                                  >
                                    {doc.kind}: {doc.fileName} (v{doc.version})
                                  </a>
                                  <Badge>
                                    {doc.verifiedBy
                                      ? "Verified"
                                      : "Awaiting HR verification"}
                                  </Badge>
                                  {btn(
                                    "Verify " + doc.kind,
                                    "verify-document",
                                    {
                                      documentId: doc.id,
                                      remarks:
                                        "HR checked the uploaded document",
                                    },
                                    permissions.hr &&
                                      !doc.verifiedBy &&
                                      candidate.stage < 7,
                                  )}
                                </div>
                              ))}
                            </div>
                            {btn(
                              "Proceed selected candidate to interview",
                              "select-interview",
                              {},
                              permissions.requester && candidate.stage === 3,
                            )}
                          </Panel>
                        )}
                        {stage === 4 && (
                          <Panel title="Interview arrangements">
                            {candidate.interviews.map((i: any) => (
                              <p key={i.id} className="text-sm">
                                {new Date(i.scheduledAt).toLocaleString()} (
                                {i.data.timeZone}) · {i.data.mode} ·{" "}
                                {i.data.venue} · {i.status}
                              </p>
                            ))}
                            {permissions.hr &&
                              candidate.stage === 4 &&
                              ["awaiting_schedule", "scheduled"].includes(
                                candidate.status,
                              ) && (
                                <RrfForm
                                  fields={[
                                    {
                                      name: "scheduledAt",
                                      label: "Interview date & time",
                                      type: "datetime-local",
                                    },
                                    {
                                      name: "durationMinutes",
                                      label: "Duration (minutes)",
                                      type: "number",
                                      value: "60",
                                    },
                                    {
                                      name: "mode",
                                      label: "Interview mode",
                                      options: [
                                        { id: "physical", name: "Physical" },
                                        { id: "online", name: "Online" },
                                      ],
                                    },
                                    {
                                      name: "venue",
                                      label: "Venue / meeting link",
                                    },
                                  ]}
                                  submit="Confirm interview & notify requester / C-Level"
                                  disabled={!writable || operation.isPending}
                                  onSubmit={(p) =>
                                    act("schedule", {
                                      ...p,
                                      scheduledAt: new Date(
                                        p.scheduledAt,
                                      ).toISOString(),
                                      durationMinutes: Number(
                                        p.durationMinutes,
                                      ),
                                      timeZone:
                                        Intl.DateTimeFormat().resolvedOptions()
                                          .timeZone,
                                    })
                                  }
                                />
                              )}
                            <p className="text-sm text-muted-foreground">
                              Notifications are recorded in HRMS. No invitation
                              email is sent by this action.
                            </p>
                            {permissions.hr &&
                              candidate.stage === 4 &&
                              candidate.status === "scheduled" && (
                                <RrfForm
                                  fields={[
                                    {
                                      name: "remarks",
                                      label:
                                        "Interview attendance / completion remarks",
                                      type: "textarea",
                                    },
                                  ]}
                                  submit="Mark Interviewed"
                                  disabled={
                                    !writable ||
                                    operation.isPending ||
                                    new Date(
                                      candidate.interviews[0]?.scheduledAt,
                                    ) > new Date()
                                  }
                                  onSubmit={(p) => act("interviewed", p)}
                                />
                              )}{" "}
                            {btn(
                              "Select candidate for offer recommendation",
                              "select-offer",
                              {},
                              permissions.requester &&
                                candidate.stage === 4 &&
                                candidate.status === "interviewed",
                            )}
                          </Panel>
                        )}
                        {stage === 5 && (
                          <Panel title="Interview outcome, recommendation and signatures">
                            {candidate.stage === 5 &&
                              permissions.requester &&
                              [
                                "recommendation_draft",
                                "revision_requested",
                              ].includes(candidate.status) && (
                                <RrfForm
                                  key={latest?.id ?? "new"}
                                  initial={latest?.data ?? {}}
                                  fields={[
                                    {
                                      name: "result",
                                      label: "Result of interview",
                                      options: [
                                        { id: "kiv", name: "KIV" },
                                        {
                                          id: "second_interview",
                                          name: "To call for 2nd interview",
                                        },
                                        {
                                          id: "to_be_employed",
                                          name: "To be employed",
                                        },
                                      ],
                                    },
                                    {
                                      name: "designation",
                                      label: "Designation",
                                    },
                                    {
                                      name: "outcome",
                                      label: "Interview outcome",
                                      type: "textarea",
                                    },
                                    {
                                      name: "recommendation",
                                      label: "Recommendation",
                                      type: "textarea",
                                    },
                                    {
                                      name: "startingSalary",
                                      label: "Starting salary (RM)",
                                      type: "number",
                                    },
                                    {
                                      name: "commencementDate",
                                      label: "Date of commencement",
                                      type: "date",
                                    },
                                    {
                                      name: "siteAllowance",
                                      label: "Site allowance (RM)",
                                      type: "number",
                                      value: "0",
                                    },
                                    {
                                      name: "transportAllowance",
                                      label: "Transport allowance (RM)",
                                      type: "number",
                                      value: "0",
                                    },
                                    {
                                      name: "relocationAllowance",
                                      label:
                                        "Residence relocation allowance (RM)",
                                      type: "number",
                                      value: "0",
                                    },
                                    {
                                      name: "otherTerms",
                                      label: "Other terms & conditions",
                                      type: "textarea",
                                      required: false,
                                    },
                                    {
                                      name: "reviewerId",
                                      label: "Reviewed By — assign reviewer",
                                      options: cfg.users.filter(
                                        (u: any) =>
                                          u.id !== d.flow.requesterId &&
                                          u.id !== d.flow.approverId,
                                      ),
                                    },
                                  ]}
                                  submit="Save recommendation version"
                                  disabled={!writable || operation.isPending}
                                  onSubmit={(p) =>
                                    act("recommend", {
                                      ...p,
                                      reviewerId: Number(p.reviewerId),
                                    })
                                  }
                                />
                              )}{" "}
                            {latest && (
                              <>
                                <dl className="grid grid-cols-2 text-sm gap-3">
                                  {Object.entries(latest.data).map(([k, v]) => (
                                    <div key={k}>
                                      <dt className="text-muted-foreground">
                                        {k}
                                      </dt>
                                      <dd>
                                        {k === "reviewerId"
                                          ? (cfg.users.find(
                                              (u: any) => u.id === v,
                                            )?.name ?? String(v))
                                          : String(v)}
                                      </dd>
                                    </div>
                                  ))}
                                </dl>
                                <p>Recommendation version {latest.version}</p>
                                {[
                                  "interviewed_by",
                                  "reviewed_by",
                                  "approved_by",
                                ].map((slot) => (
                                  <div key={slot} className="space-y-2">
                                    <p className="font-medium text-sm">
                                      {slot.replaceAll("_", " ")}
                                    </p>
                                    {sig(slot) ? (
                                      <SavedRecruitmentSignature
                                        signature={sig(slot)}
                                      />
                                    ) : (
                                      <p className="text-sm text-muted-foreground">
                                        Awaiting signature
                                      </p>
                                    )}
                                  </div>
                                ))}
                                <p className="text-sm text-muted-foreground">
                                  Signing records your authenticated identity,
                                  timestamp and your saved signature from User
                                  Management.
                                </p>
                                {btn(
                                  "Sign — Interviewed By",
                                  "sign-interviewed",
                                  { confirmed: true },
                                  permissions.requester &&
                                    candidate.stage === 5 &&
                                    candidate.status === "recommendation_draft",
                                )}
                                {btn(
                                  "Sign — Reviewed By",
                                  "sign-reviewed",
                                  { confirmed: true },
                                  latest.reviewerId ===
                                    (permissions.actingUserId ?? user?.id) &&
                                    candidate.stage === 5 &&
                                    candidate.status === "pending_review",
                                )}
                                {btn(
                                  "Sign — Approved By (C-Level)",
                                  "sign-approved",
                                  { confirmed: true },
                                  permissions.cLevel &&
                                    candidate.stage === 5 &&
                                    candidate.status === "pending_c_level",
                                )}
                                {candidate.stage === 5 &&
                                  [
                                    "pending_review",
                                    "pending_c_level",
                                  ].includes(candidate.status) &&
                                  (permissions.cLevel ||
                                    latest.reviewerId ===
                                      (permissions.actingUserId ??
                                        user?.id)) && (
                                    <RrfForm
                                      fields={[
                                        {
                                          name: "remarks",
                                          label: "Return / revision comments",
                                          type: "textarea",
                                        },
                                      ]}
                                      submit="Return recommendation for revision"
                                      disabled={
                                        !writable || operation.isPending
                                      }
                                      onSubmit={(p) =>
                                        act("return-recommendation", p)
                                      }
                                    />
                                  )}
                                <details>
                                  <summary className="cursor-pointer text-sm">
                                    Previous recommendation versions (
                                    {candidate.recommendations.length})
                                  </summary>
                                  {candidate.recommendations.map((rec: any) => (
                                    <div
                                      key={rec.id}
                                      className="text-sm border rounded p-3 my-2"
                                    >
                                      <p>
                                        Version {rec.version} · {rec.result} ·{" "}
                                        {rec.data.recommendation}
                                      </p>
                                      {d.signatures
                                        .filter(
                                          (s: any) =>
                                            s.recommendationId === rec.id,
                                        )
                                        .map((s: any) => (
                                          <div key={s.id} className="my-2">
                                            <p>{s.slot.replaceAll("_", " ")}</p>
                                            <SavedRecruitmentSignature
                                              signature={s}
                                            />
                                          </div>
                                        ))}
                                    </div>
                                  ))}
                                </details>
                              </>
                            )}
                            {candidate.status === "kiv" &&
                              (permissions.hr || permissions.requester) && (
                                <RrfForm
                                  fields={[
                                    {
                                      name: "remarks",
                                      label:
                                        "Reason to reactivate KIV candidate",
                                    },
                                  ]}
                                  submit="Reactivate for interview"
                                  disabled={!writable || operation.isPending}
                                  onSubmit={(p) => act("reactivate", p)}
                                />
                              )}
                          </Panel>
                        )}
                        {stage === 6 && (
                          <Panel title="HR onboarding checklist">
                            {permissions.hr &&
                              candidate.stage === 6 &&
                              candidate.status === "awaiting_checklist" && (
                                <>
                                  <p className="text-sm">
                                    HR must explicitly select FTE or ICS. RRF
                                    Contract / Permanent does not determine the
                                    Staff Directory classification. ICS requires
                                    a contract end date.
                                  </p>
                                  <RrfForm
                                    fields={[
                                      {
                                        name: "classification",
                                        label: "Staff classification",
                                        options: [
                                          {
                                            id: "FTE",
                                            name: "Full Time Staff (FTE)",
                                          },
                                          {
                                            id: "ICS",
                                            name: "Internal Contract Staff (ICS)",
                                          },
                                        ],
                                      },
                                      {
                                        name: "checklistId",
                                        label: "Onboarding checklist",
                                        options: cfg.checklists
                                          .filter(
                                            (t: any) =>
                                              t.active &&
                                              t.companyId ===
                                                d.request.companyId &&
                                              (t.departmentId === null ||
                                                t.departmentId ===
                                                  d.request.departmentId),
                                          )
                                          .map((t: any) => ({
                                            id: t.id,
                                            name: `${t.classification} — ${t.name}`,
                                          })),
                                      },
                                      {
                                        name: "empCode",
                                        label: "Confirmed staff code",
                                      },
                                      {
                                        name: "nric",
                                        label: "NRIC / identity number",
                                      },
                                      {
                                        name: "contractEndDate",
                                        label: "ICS contract end date",
                                        type: "date",
                                        required: false,
                                      },
                                      {
                                        name: "mode",
                                        label: "Staff Directory action",
                                        options: [
                                          {
                                            id: "create",
                                            name: "Create new employee (confirm no existing record)",
                                          },
                                          {
                                            id: "link",
                                            name: "Link existing employee",
                                          },
                                        ],
                                      },
                                      {
                                        name: "employeeId",
                                        label:
                                          "Existing employee ID (if linking)",
                                        type: "number",
                                        required: false,
                                      },
                                      {
                                        name: "mappingReason",
                                        label:
                                          "HR classification / employee mapping confirmation",
                                        type: "textarea",
                                      },
                                    ]}
                                    submit="Start onboarding checklist"
                                    disabled={!writable || operation.isPending}
                                    onSubmit={(p) =>
                                      act("initiate-onboarding", {
                                        ...p,
                                        checklistId: Number(p.checklistId),
                                        employeeId: p.employeeId
                                          ? Number(p.employeeId)
                                          : null,
                                        contractEndDate:
                                          p.contractEndDate || null,
                                      })
                                    }
                                  />
                                  <Link
                                    className="underline text-sm"
                                    href="/hrms/recruitment/checklists"
                                  >
                                    Configure FTE / ICS checklists
                                  </Link>
                                </>
                              )}
                            {candidate.tasks.length > 0 && (
                              <p>
                                {
                                  candidate.tasks.filter((t: any) =>
                                    ["completed", "not_applicable"].includes(
                                      t.status,
                                    ),
                                  ).length
                                }{" "}
                                / {candidate.tasks.length} checklist items
                                resolved
                              </p>
                            )}
                            {candidate.tasks.map((t: any) => (
                              <div
                                key={t.id}
                                className="border rounded p-3 space-y-2"
                              >
                                <p className="font-medium">
                                  {t.category} — {t.title}{" "}
                                  {t.required ? "(Required)" : "(Optional)"}
                                </p>
                                <p className="text-sm">
                                  {t.status.replaceAll("_", " ")} · Due:{" "}
                                  {t.dueDate ?? "—"}
                                  {t.dueDate &&
                                  t.dueDate <
                                    malaysiaToday() &&
                                  !["completed", "not_applicable"].includes(
                                    t.status,
                                  )
                                    ? " · Overdue"
                                    : ""}
                                </p>
                                {permissions.hr &&
                                  candidate.stage === 6 &&
                                  candidate.status === "onboarding" && (
                                    <RrfForm
                                      initial={{
                                        ...t,
                                        documentId: t.documentId ?? "",
                                      }}
                                      fields={[
                                        {
                                          name: "status",
                                          label: "Task status",
                                          options: [
                                            "not_started",
                                            "in_progress",
                                            "blocked",
                                            "completed",
                                            "not_applicable",
                                          ].map((s) => ({
                                            id: s,
                                            name: s.replaceAll("_", " "),
                                          })),
                                        },
                                        {
                                          name: "remarks",
                                          label:
                                            "Remarks / Not Applicable justification",
                                          required: false,
                                        },
                                        {
                                          name: "documentId",
                                          label: t.evidenceRequired
                                            ? "Required completion evidence"
                                            : "Evidence (optional)",
                                          required: false,
                                          options: candidate.documents.map(
                                            (doc: any) => ({
                                              id: doc.id,
                                              name: doc.fileName,
                                            }),
                                          ),
                                        },
                                      ]}
                                      submit="Update checklist item"
                                      disabled={
                                        !writable || operation.isPending
                                      }
                                      onSubmit={(p) =>
                                        act("update-task", {
                                          ...p,
                                          taskId: t.id,
                                          documentId: p.documentId
                                            ? Number(p.documentId)
                                            : null,
                                        })
                                      }
                                    />
                                  )}
                              </div>
                            ))}
                            {permissions.hr &&
                              candidate.stage === 6 &&
                              candidate.status === "onboarding" && (
                                <RrfForm
                                  fields={[
                                    {
                                      name: "joinedOn",
                                      label: "Confirmed actual joining date",
                                      type: "date",
                                    },
                                  ]}
                                  submit="Confirm joining & complete onboarding"
                                  disabled={!writable || operation.isPending}
                                  onSubmit={(p) =>
                                    act("complete-onboarding", {
                                      ...p,
                                      confirmed: true,
                                    })
                                  }
                                />
                              )}
                          </Panel>
                        )}
                        {stage === 7 && (
                          <Panel title="Finalise recruitment and onboarding">
                            <p className="text-sm">
                              Finalising creates or links the confirmed staff
                              record, preserves employment history and generates
                              a completion report. Each candidate counts against
                              this RRF’s headcount.
                            </p>
                            {candidate.staffData && (
                              <p className="text-sm">
                                Staff code: {candidate.staffData.empCode} ·
                                Classification:{" "}
                                {candidate.staffData.classification} ·{" "}
                                {candidate.staffData.mode === "create"
                                  ? "Create new employee"
                                  : "Link existing employee"}
                              </p>
                            )}
                            {permissions.hr &&
                              candidate.staffData &&
                              candidate.status === "ready_to_finalise" && (
                                <details>
                                  <summary className="cursor-pointer text-sm">
                                    Correct employee code / identity or link an
                                    existing employee
                                  </summary>
                                  <RrfForm
                                    initial={candidate.staffData}
                                    fields={[
                                      {
                                        name: "empCode",
                                        label: "Confirmed staff code",
                                      },
                                      {
                                        name: "nric",
                                        label: "NRIC / identity number",
                                      },
                                      {
                                        name: "mode",
                                        label: "Staff action",
                                        options: [
                                          {
                                            id: "create",
                                            name: "Create new employee",
                                          },
                                          {
                                            id: "link",
                                            name: "Link existing employee",
                                          },
                                        ],
                                      },
                                      {
                                        name: "employeeId",
                                        label:
                                          "Existing employee ID (if linking)",
                                        type: "number",
                                        required: false,
                                      },
                                      {
                                        name: "mappingReason",
                                        label:
                                          "HR correction and mapping reason",
                                        type: "textarea",
                                      },
                                    ]}
                                    submit="Save employee mapping correction"
                                    disabled={!writable || operation.isPending}
                                    onSubmit={(p) =>
                                      act("correct-staff", {
                                        ...p,
                                        employeeId: p.employeeId
                                          ? Number(p.employeeId)
                                          : null,
                                      })
                                    }
                                  />
                                </details>
                              )}
                            {candidate.stage === 7 &&
                              candidate.status === "ready_to_finalise" &&
                              permissions.hr && (
                                <Button
                                  disabled={!writable || operation.isPending}
                                  onClick={() => {
                                    if (
                                      window.confirm(
                                        "Confirm the employee classification, staff code and identity have been checked. Finalise recruitment and create/link this person in Staff Directory?",
                                      )
                                    )
                                      act("finalise", { confirmed: true });
                                  }}
                                >
                                  Finalise Recruitment & Onboarding
                                </Button>
                              )}
                            {candidate.report && (
                              <>
                                <p>
                                  Completed. Employee code:{" "}
                                  {candidate.report.snapshot.employee.empCode}
                                </p>
                                <Link
                                  className="underline"
                                  href="/hrms/employees"
                                >
                                  Open Staff Directory
                                </Link>
                                <Button
                                  variant="outline"
                                  onClick={() =>
                                    downloadRrfReport(candidate.report.snapshot)
                                  }
                                >
                                  Download completion report (PDF)
                                </Button>
                              </>
                            )}
                          </Panel>
                        )}
                      </div>
                    )}
                    {!candidate && (
                      <p>No candidates have been added to this RRF.</p>
                    )}
                  </>
                )}
                <details className="border-t pt-3">
                  <summary className="cursor-pointer text-sm">
                    Workflow history & revision remarks
                  </summary>
                  {d.events.map((e: any) => (
                    <div key={e.id} className="text-xs py-2 border-b">
                      <p>
                        {new Date(e.createdAt).toLocaleString()} ·{" "}
                        {e.action.replaceAll("-", " ")} ·{" "}
                        {cfg.users.find((u: any) => u.id === e.actorId)?.name ??
                          `User ${e.actorId}`}
                      </p>
                      {e.data.remarks && <p>{e.data.remarks}</p>}
                      {e.data.adminEdit && (
                        <p>
                          Admin edit: on behalf of user{" "}
                          {e.data.adminEdit.onBehalfOfUserId}. Reason:{" "}
                          {e.data.adminEdit.reason}
                        </p>
                      )}
                    </div>
                  ))}
                </details>
              </>
            )}
          </main>
        </div>
      </DialogContent>
    </Dialog>
  );
}
