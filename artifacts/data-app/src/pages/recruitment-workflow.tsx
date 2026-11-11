import { useState, useId } from "react";
import { Link, useLocation } from "wouter";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { useCanWrite } from "@/components/module-scope";
import {
  recruitmentApi as api,
  recruitmentBase,
  uploadRecruitmentFile,
} from "@/lib/recruitment-workflow-api";
import { jsPDF } from "jspdf";
const pages = [
  ["dashboard", "Recruitment Dashboard"],
  ["candidates", "Candidate Database"],
  ["tasks", "My Pending Actions"],
  ["interviews", "Interview Management"],
  ["approvals", "Hiring Recommendations & CEO Approvals"],
  ["offers", "Offer Letter Management"],
  ["verification", "Pre-Employment Verification"],
  ["onboarding", "Onboarding Management"],
  ["reports", "Recruitment Reports"],
  ["settings", "Workflow Administration"],
];
const label = (s: string) =>
  s
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[-_]/g, " ")
    .replace(/^./, (c) => c.toUpperCase())
    .replace(/\b(hr|hod|ceo|kiv|paei|disc|pdf|rm)\b/gi, (word) =>
      word.toUpperCase(),
    );
function localDateTimeValue(iso: string) {
  const d = new Date(iso),
    pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
const fieldClass = "w-full rounded-md border bg-background px-3 py-2 text-sm";
function initial(schema: any): any {
  if (Array.isArray(schema.type) && schema.type.includes("null")) return null;
  if (schema.default !== undefined) return schema.default;
  if (schema.const !== undefined)
    return schema.const === true ? false : schema.const;
  const type = Array.isArray(schema.type)
    ? schema.type.find((x: string) => x !== "null")
    : schema.type;
  if (type === "object")
    return Object.fromEntries(
      Object.entries(schema.properties ?? {})
        .filter(([k]) => schema.required?.includes(k))
        .map(([k, v]) => [k, initial(v)]),
    );
  if (type === "array") return [];
  if (type === "boolean") return false;
  if (type === "number" || type === "integer") return undefined;
  return "";
}
function Field({
  schema,
  value,
  onChange,
  name,
  config,
  required = true,
}: {
  schema: any;
  value: any;
  onChange: (v: any) => void;
  name: string;
  config: any;
  required?: boolean;
}) {
  const fieldId = useId();
  const type = Array.isArray(schema.type)
    ? schema.type.find((x: string) => x !== "null")
    : schema.type;
  const nullable = Array.isArray(schema.type) && schema.type.includes("null");
  const choices =
    name === "rrfId"
      ? config.requests
      : name.toLowerCase().includes("companyid")
        ? config.companies
        : name.toLowerCase().includes("departmentid")
          ? config.departments
          : name === "templateId" || name === "checklistTemplateId"
            ? config.templates
            : [
                  "userId",
                  "assignedUserId",
                  "hodId",
                  "ceoId",
                  "signatoryId",
                ].includes(name)
              ? config.assignments
                  .filter((g: any) => g.active)
                  .map((g: any) => ({
                    id: g.userId,
                    name: `${g.name} — ${g.responsibility} / company ${g.companyId}${g.departmentId ? ` / dept ${g.departmentId}` : ""}`,
                  }))
              : null;
  if (type === "object" && !required)
    return (
      <div className="space-y-2">
        <label className="flex gap-2 text-sm">
          <input
            type="checkbox"
            checked={value !== undefined}
            onChange={(e) =>
              onChange(e.target.checked ? initial(schema) : undefined)
            }
          />
          Include {label(name)}
        </label>
        {value !== undefined && (
          <Field
            schema={schema}
            value={value}
            onChange={onChange}
            name={name}
            config={config}
            required
          />
        )}
      </div>
    );
  if (type === "object")
    return (
      <fieldset className="space-y-3 rounded border p-3">
        <legend className="px-1 text-sm font-medium">{label(name)}</legend>
        {Object.entries(schema.properties ?? {}).map(
          ([key, s]: [string, any]) => (
            <Field
              key={key}
              schema={s}
              value={value?.[key]}
              onChange={(v) => {
                const next = { ...value };
                if (v === undefined) delete next[key];
                else next[key] = v;
                onChange(next);
              }}
              name={key}
              config={config}
              required={schema.required?.includes(key) ?? false}
            />
          ),
        )}
      </fieldset>
    );
  if (type === "array")
    return (
      <fieldset className="space-y-2 rounded border p-3">
        <legend>{label(name)}</legend>
        {(value ?? []).map((v: any, i: number) => (
          <div className="flex gap-2 items-start" key={i}>
            <div className="flex-1">
              <Field
                schema={schema.items}
                value={v}
                name={name === "interviewerIds" ? "userId" : "Item"}
                onChange={(n) =>
                  onChange(value.map((x: any, j: number) => (j === i ? n : x)))
                }
                config={config}
              />
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                onChange(value.filter((_: any, j: number) => j !== i))
              }
            >
              Remove
            </Button>
          </div>
        ))}
        <Button
          type="button"
          variant="outline"
          onClick={() => onChange([...(value ?? []), initial(schema.items)])}
        >
          Add {label(name)}
        </Button>
      </fieldset>
    );
  return (
    <div className="space-y-1">
      <label className="text-sm font-medium" htmlFor={fieldId}>
        {label(name)}
        {required ? " *" : " (optional)"}
      </label>
      {type === "boolean" || typeof schema.const === "boolean" ? (
        <label className="flex gap-2 items-center">
          <input
            id={fieldId}
            name={name}
            type="checkbox"
            checked={value === true}
            onChange={(e) => onChange(e.target.checked)}
          />
          <span className="text-sm">
            {name === "confirmed"
              ? "I confirm the employee identity, classification, code and conversion/link action"
              : name === "reviewed"
                ? "I have reviewed the CV and Employment Application Form"
                : "Yes"}
          </span>
        </label>
      ) : schema.enum ? (
        <select
          id={fieldId}
          name={name}
          className={fieldClass}
          value={value ?? ""}
          onChange={(e) => onChange(e.target.value)}
          required={required}
        >
          <option value="">Select…</option>
          {schema.enum.map((v: string) => (
            <option key={v} value={v}>
              {label(v)}
            </option>
          ))}
        </select>
      ) : choices ? (
        <select
          id={fieldId}
          name={name}
          className={fieldClass}
          value={value ?? ""}
          required={required && !nullable}
          onChange={(e) =>
            onChange(
              e.target.value
                ? Number(e.target.value)
                : nullable
                  ? null
                  : undefined,
            )
          }
        >
          <option value="">
            {nullable ? "Unassigned / not linked" : "Select…"}
          </option>
          {choices.map((v: any, i: number) => (
            <option key={`${v.id}-${i}`} value={v.id}>
              {v.name ?? `${v.firstName} ${v.lastName}`} (#{v.id})
            </option>
          ))}
        </select>
      ) : type === "integer" || type === "number" ? (
        <Input
          id={fieldId}
          name={name}
          type="number"
          min={schema.minimum}
          max={schema.maximum}
          step={type === "integer" ? 1 : 0.01}
          required={required}
          value={value ?? ""}
          onChange={(e) =>
            onChange(e.target.value === "" ? undefined : Number(e.target.value))
          }
        />
      ) : schema.format === "date-time" ? (
        <Input
          id={fieldId}
          name={name}
          type="datetime-local"
          required={required}
          value={value ? localDateTimeValue(value) : ""}
          onChange={(e) =>
            onChange(
              e.target.value
                ? new Date(e.target.value).toISOString()
                : undefined,
            )
          }
        />
      ) : name.toLowerCase().includes("date") ||
        ["expiresOn", "joinedOn", "dueDate"].includes(name) ? (
        <Input
          id={fieldId}
          name={name}
          type="date"
          required={required}
          value={value ?? ""}
          onChange={(e) => onChange(e.target.value || undefined)}
        />
      ) : (
        <textarea
          id={fieldId}
          name={name}
          className={fieldClass}
          rows={
            /comment|remarks|reason|assessment|information|message|requirements|body/i.test(
              name,
            )
              ? 3
              : 1
          }
          required={required}
          value={value ?? ""}
          onChange={(e) => onChange(e.target.value || undefined)}
        />
      )}
    </div>
  );
}
function Form({
  schema,
  onSubmit,
  config,
  title,
  submitLabel = "Save",
  pending = false,
}: {
  schema: any;
  onSubmit: (v: any) => void;
  config: any;
  title: string;
  submitLabel?: string;
  pending?: boolean;
}) {
  const [value, setValue] = useState<any>(() => initial(schema));
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(value);
      }}
    >
      <h3 className="font-semibold">{title}</h3>
      <Field
        schema={schema}
        value={value}
        onChange={setValue}
        name="Details"
        config={config}
      />
      <Button disabled={pending} type="submit">
        {pending ? "Saving…" : submitLabel}
      </Button>
    </form>
  );
}
const obj = (properties: any, required = Object.keys(properties)) => ({
  type: "object",
  properties,
  required,
});
const str = { type: "string" },
  num = { type: "integer", minimum: 1 },
  bool = { type: "boolean" };
function Value({ value }: { value: any }): React.JSX.Element {
  if (value === null) return <span>—</span>;
  if (Array.isArray(value))
    return (
      <ul className="space-y-2">
        {value.map((v, i) => (
          <li key={i} className="rounded border p-2">
            <Value value={v} />
          </li>
        ))}
      </ul>
    );
  if (typeof value === "object")
    return (
      <dl className="space-y-2">
        {Object.entries(value).map(([k, v]) => (
          <div key={k}>
            <dt className="font-medium">{label(k)}</dt>
            <dd className="text-muted-foreground">
              <Value value={v} />
            </dd>
          </div>
        ))}
      </dl>
    );
  return (
    <span>
      {typeof value === "boolean" ? (value ? "Yes" : "No") : String(value)}
    </span>
  );
}
function Records({ title, rows }: { title: string; rows: any[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
      </CardHeader>
      <CardContent>
        {rows.length ? (
          <div className="space-y-3">
            {rows.map((r: any, i: number) => (
              <div className="rounded border p-3 text-sm" key={r.id ?? i}>
                <dl className="grid grid-cols-[minmax(100px,1fr)_3fr] gap-2">
                  {Object.entries(r)
                    .filter(
                      ([k, v]) => v !== null && !["requestKey"].includes(k),
                    )
                    .map(([k, v]) => (
                      <div key={k} className="contents">
                        <dt className="text-muted-foreground">{label(k)}</dt>
                        <dd className="break-words whitespace-pre-wrap">
                          {k === "applicationId" ? (
                            <Link
                              className="text-primary underline"
                              href={`/hrms/recruitment/candidates/${v}`}
                            >
                              Application #{String(v)}
                            </Link>
                          ) : (
                            <Value value={v} />
                          )}
                        </dd>
                      </div>
                    ))}
                </dl>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No records yet.</p>
        )}
      </CardContent>
    </Card>
  );
}
export default function RecruitmentWorkflow() {
  const [location, navigate] = useLocation(),
    client = useQueryClient(),
    canWrite = useCanWrite();
  const section = location.split("/")[3] ?? "dashboard",
    profileId = section === "candidates" ? Number(location.split("/")[4]) : 0;
  const [q, setQ] = useState(""),
    [company, setCompany] = useState(""),
    [department, setDepartment] = useState(""),
    [stage, setStage] = useState(""),
    [status, setStatus] = useState(""),
    [from, setFrom] = useState(""),
    [to, setTo] = useState(""),
    [rrf, setRrf] = useState("");
  const [action, setAction] = useState(""),
    [kind, setKind] = useState("cv"),
    [message, setMessage] = useState("");
  const configQuery = useQuery({
    queryKey: ["recruitment-workflow", "config"],
    queryFn: () => api("/workflow/config"),
  });
  const list = useQuery({
    queryKey: [
      "recruitment-workflow",
      "applications",
      q,
      company,
      department,
      stage,
      status,
      from,
      to,
      rrf,
    ],
    queryFn: () =>
      api(
        `/applications?${new URLSearchParams({ q, companyId: company, departmentId: department, stage, status, from, to, rrfId: rrf })}`,
      ),
    enabled: !profileId,
  });
  const detail = useQuery({
    queryKey: ["recruitment-workflow", "profile", profileId],
    queryFn: () => api(`/applications/${profileId}`),
    enabled: !!profileId,
  });
  const overview = useQuery({
    queryKey: ["recruitment-workflow", "overview"],
    queryFn: () => api("/workflow/overview"),
    enabled: ["dashboard", "reports", "tasks", "onboarding"].includes(section),
  });
  const mutate = useMutation({
    mutationFn: async ({ path, body }: { path: string; body?: any }) =>
      api(path, body ?? {}),
    onSuccess: () => {
      setMessage("Saved.");
      void client.invalidateQueries({ queryKey: ["recruitment-workflow"] });
    },
    onError: (e: Error) => setMessage(e.message),
  });
  const perform = (path: string, body?: any) => {
    setMessage("");
    mutate.mutate({ path, body });
  };
  const config = configQuery.data,
    d = detail.data;
  const [showCreate, setShowCreate] = useState(false);
  if (configQuery.isPending)
    return <div className="p-6">Loading recruitment…</div>;
  if (configQuery.error)
    return (
      <div className="p-6 text-destructive">{configQuery.error.message}</div>
    );
  const rows = (list.data ?? []).filter((a: any) =>
    section === "tasks"
      ? a.pendingForMe
      : section === "interviews"
        ? [3, 4, 5, 6].includes(a.stage) && !a.outcome
        : section === "approvals"
          ? a.stage === 7 && !a.outcome
          : section === "offers"
            ? [8, 9].includes(a.stage) && !a.outcome
            : section === "verification"
              ? a.stage === 9 && !a.outcome
              : section === "onboarding"
                ? [10, 11].includes(a.stage)
                : true,
  );
  const currentAction = d?.actions.find((a: any) => a.action === action);
  async function upload(file: File) {
    setMessage("");
    try {
      await uploadRecruitmentFile(profileId, kind, file);
      setMessage("File uploaded. Verify the document before advancing.");
      await client.invalidateQueries({ queryKey: ["recruitment-workflow"] });
    } catch (e) {
      setMessage((e as Error).message);
    }
  }
  async function offerPdf() {
    const r = d.recommendations.at(-1),
      t = config.templates.find(
        (x: any) =>
          x.kind === "offer" &&
          x.companyId === d.application.companyId &&
          x.employmentType === r?.data.employmentType,
      );
    if (!r || !t) {
      setMessage("Configure a matching offer template first.");
      return;
    }
    const pdf = new jsPDF();
    const companyName =
      config.companies.find((c: any) => c.id === d.application.companyId)
        ?.name ?? "";
    const content = [
      companyName,
      "Employment offer",
      d.candidate.fullName,
      t.data.body,
      `Position: ${r.data.position}`,
      `Basic salary: RM ${r.data.basicSalary.toFixed(2)}`,
      ...r.data.allowances.map(
        (a: any) => `${a.name}: RM ${a.amount.toFixed(2)}`,
      ),
      `Employment type: ${r.data.employmentType}`,
      `Joining date: ${r.data.joiningDate}`,
      `Work location: ${r.data.workLocation}`,
      `Additional information: ${r.data.additionalInformation}`,
      "Candidate acceptance signature: ____________________",
    ].join("\n\n");
    const lines = pdf.splitTextToSize(content, 175);
    let y = 20;
    for (const line of lines) {
      if (y > 275) {
        pdf.addPage();
        y = 20;
      }
      pdf.text(line, 18, y);
      y += 6;
    }
    try {
      await uploadRecruitmentFile(
        profileId,
        "offer_pdf",
        new File([pdf.output("blob")], `offer-${profileId}.pdf`, {
          type: "application/pdf",
        }),
      );
      setMessage(
        "Offer PDF prepared and stored. Download, review and verify it, then prepare the offer for signatory approval.",
      );
      await client.invalidateQueries({ queryKey: ["recruitment-workflow"] });
    } catch (e) {
      setMessage((e as Error).message);
    }
  }
  return (
    <div className="p-4 md:p-6 space-y-5 max-w-7xl mx-auto">
      <div>
        <h1 className="text-xl font-semibold">Recruitment & Onboarding</h1>
        <p className="text-sm text-muted-foreground">
          {pages.find(([p]) => p === section)?.[1] ?? "Candidate Profile"} ·{" "}
          {config.smtpConfigured
            ? "SMTP configured; submissions are tracked"
            : "Email not configured — manual actions available"}
        </p>
      </div>
      <nav className="flex flex-wrap gap-2">
        <Link
          href="/hrms/recruitment"
          className="rounded border px-3 py-2 text-xs"
        >
          Recruitment Requests
        </Link>
        {pages.map(([p, title]) => (
          <Link
            key={p}
            href={`/hrms/recruitment/${p}`}
            className={`rounded border px-3 py-2 text-xs ${section === p ? "bg-primary text-primary-foreground" : ""}`}
          >
            {title}
          </Link>
        ))}
      </nav>
      {message && (
        <div
          role="status"
          className="rounded border p-3 text-sm whitespace-pre-wrap"
        >
          {message}
        </div>
      )}
      {(list.error || detail.error || overview.error) && (
        <p role="alert" className="text-destructive">
          {(list.error ?? detail.error ?? overview.error)?.message}
        </p>
      )}
      {profileId ? (
        detail.isPending ? (
          <p>Loading candidate…</p>
        ) : (
          d && (
            <>
              <div className="flex flex-wrap justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold">
                    {d.candidate.fullName} · APP-
                    {String(profileId).padStart(6, "0")}
                  </h2>
                  <p>
                    {d.application.position} · {d.candidate.email} ·{" "}
                    {d.candidate.phone}
                  </p>
                  <p className="text-sm">
                    Company #{d.application.companyId} · Department #
                    {d.application.departmentId} · RRF{" "}
                    {d.application.rrfId ?? "Authorised unlinked"} · Owner #
                    {d.application.assignedUserId}
                  </p>
                  <Badge>{label(d.application.status)}</Badge>{" "}
                  <Badge variant="outline">
                    {label(d.application.approvalStatus)}
                  </Badge>
                </div>
                {d.application.employeeId && (
                  <Link
                    className="text-primary underline"
                    href={`/hrms/employees?employeeId=${d.application.employeeId}`}
                  >
                    Employee Directory ·{" "}
                    {d.employee?.empCode ?? `#${d.application.employeeId}`}
                  </Link>
                )}
              </div>
              <ol className="grid gap-2 sm:grid-cols-3 lg:grid-cols-4">
                {config.stages.map((s: string, i: number) => {
                  const event = d.history.find(
                    (e: any) =>
                      e.fromStage === i + 1 &&
                      (e.toStage > i + 1 ||
                        (i === 10 && e.action === "convert-employee")),
                  );
                  return (
                    <li
                      key={s}
                      className={`rounded border p-3 text-sm ${i + 1 === d.application.stage ? "border-primary bg-primary/5" : ""}`}
                    >
                      <strong>
                        {String(i + 1).padStart(2, "0")} · {s}
                      </strong>
                      <p className="text-xs text-muted-foreground">
                        {event
                          ? `Completed ${new Date(event.createdAt).toLocaleString()} by #${event.actorId}`
                          : i + 1 === d.application.stage
                            ? label(d.application.status)
                            : "Pending"}
                      </p>
                      {i + 1 === d.application.stage && (
                        <p className="text-xs">
                          Assigned user #{d.application.assignedUserId}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ol>
              {d.actions.length > 0 && (
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">Workflow action</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <select
                      className={fieldClass}
                      aria-label="Workflow action"
                      value={action}
                      onChange={(e) => setAction(e.target.value)}
                    >
                      <option value="">Choose action…</option>
                      {d.actions.map((a: any) => (
                        <option key={a.action} value={a.action}>
                          {label(a.action)}
                        </option>
                      ))}
                    </select>
                    {currentAction && (
                      <Form
                        key={`${action}-${d.application.version}`}
                        title={label(action)}
                        config={config}
                        schema={
                          action === "submit-hod-review"
                            ? {
                                ...currentAction.schema,
                                properties: Object.fromEntries(
                                  Object.entries(
                                    currentAction.schema.properties,
                                  ).filter(([key]) => key !== "timeZone"),
                                ),
                              }
                            : currentAction.schema
                        }
                        pending={mutate.isPending}
                        submitLabel="Confirm and submit"
                        onSubmit={(input) =>
                          perform(
                            `/applications/${profileId}/actions/${action}`,
                            {
                              version: d.application.version,
                              requestKey: crypto.randomUUID(),
                              input:
                                action === "submit-hod-review"
                                  ? {
                                      ...input,
                                      timeZone:
                                        Intl.DateTimeFormat().resolvedOptions()
                                          .timeZone,
                                    }
                                  : input,
                            },
                          )
                        }
                      />
                    )}
                  </CardContent>
                </Card>
              )}
              {d.canUpload && canWrite && (
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">
                      Upload supporting document
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <p className="text-sm">
                      Maximum 5 MB. PDF, DOC, DOCX, PNG or JPEG. Offers require
                      PDF. Sensitive documents require a separate grant.
                    </p>
                    <select
                      className={fieldClass}
                      aria-label="Document kind"
                      value={kind}
                      onChange={(e) => setKind(e.target.value)}
                    >
                      {config.documentKinds
                        .filter(
                          (k: string) =>
                            !["identity", "medical"].includes(k) ||
                            d.canUploadSensitive,
                        )
                        .map((k: string) => (
                          <option key={k}>{k}</option>
                        ))}
                    </select>
                    <Input
                      aria-label="Upload document"
                      type="file"
                      accept=".pdf,.doc,.docx,.png,.jpg,.jpeg"
                      onChange={(e) => {
                        if (e.target.files?.[0]) void upload(e.target.files[0]);
                        e.target.value = "";
                      }}
                    />
                    {d.application.stage === 8 && (
                      <Button variant="outline" onClick={() => void offerPdf()}>
                        Prepare offer PDF from approved package
                      </Button>
                    )}
                  </CardContent>
                </Card>
              )}
              {d.canUploadEvidence && canWrite && (
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">Task evidence</CardTitle>
                  </CardHeader>
                  <CardContent>
                    {d.tasks.map((t: any) => (
                      <label
                        className="block space-y-2 py-2 text-sm"
                        key={t.id}
                      >
                        #{t.id} · {t.title}
                        <Input
                          type="file"
                          accept=".pdf,.doc,.docx,.png,.jpg,.jpeg"
                          onChange={async (e) => {
                            const file = e.target.files?.[0];
                            if (!file) return;
                            try {
                              await uploadRecruitmentFile(
                                profileId,
                                "evidence",
                                file,
                                t.id,
                              );
                              setMessage("Task evidence uploaded.");
                              void client.invalidateQueries({
                                queryKey: ["recruitment-workflow"],
                              });
                            } catch (error) {
                              setMessage((error as Error).message);
                            }
                          }}
                        />
                      </label>
                    ))}
                  </CardContent>
                </Card>
              )}
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Private documents</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  {d.documents.map((doc: any) => (
                    <div
                      className="flex flex-wrap items-center gap-3 rounded border p-2 text-sm"
                      key={doc.id}
                    >
                      <a
                        className="text-primary underline"
                        href={`${recruitmentBase}/documents/${doc.id}/download`}
                      >
                        {doc.fileName} · {doc.kind} v{doc.version} · #{doc.id}
                      </a>
                      <span>
                        {doc.verifiedAt
                          ? `Verified by #${doc.verifiedBy} on ${new Date(doc.verifiedAt).toLocaleString()}`
                          : "Unverified"}
                      </span>
                      {d.canUpload &&
                        canWrite &&
                        !doc.verifiedAt &&
                        !["identity", "academic", "medical", "other"].includes(
                          doc.kind,
                        ) && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              const remark = window.prompt(
                                "Verification remarks (required)",
                              );
                              if (remark)
                                perform(
                                  `/applications/${profileId}/documents/${doc.id}/verify`,
                                  { remarks: remark },
                                );
                            }}
                          >
                            Verify
                          </Button>
                        )}
                    </div>
                  ))}
                </CardContent>
              </Card>
              {d.application.stage >= 4 &&
                d.application.stage <= 6 &&
                d.interviews.at(-1) && (
                  <Card>
                    <CardContent className="pt-5">
                      <a
                        className="text-primary underline"
                        target="_blank"
                        rel="noreferrer"
                        href={`https://wa.me/${d.candidate.phone.replace(/\D/g, "")}?text=${encodeURIComponent(`Interview reminder: ${new Date(d.interviews.at(-1).scheduledAt).toLocaleString(undefined, { timeZone: d.interviews.at(-1).data.timeZone ?? "UTC" })} (${d.interviews.at(-1).data.timeZone ?? "UTC"}) — ${d.interviews.at(-1).data.venue ?? "Please contact HR for venue details"}`)}`}
                      >
                        Open WhatsApp reminder
                      </a>
                      <p className="text-xs text-muted-foreground">
                        Opening WhatsApp does not send a message. Record manual
                        evidence after sending.
                      </p>
                    </CardContent>
                  </Card>
                )}
              <div className="grid lg:grid-cols-2 gap-4">
                <Records title="HR screening" rows={d.screenings} />
                <Records title="HOD reviews" rows={d.hodReviews} />
                <Records title="Interview schedules" rows={d.interviews} />
                <Records title="Interview evaluations" rows={d.evaluations} />
                {d.recommendations.length > 0 && (
                  <Records
                    title="Hiring packages · version history"
                    rows={d.recommendations}
                  />
                )}
                <Records
                  title="CEO and signatory approval history"
                  rows={d.approvals}
                />
                {d.offers.length > 0 && (
                  <Records
                    title="Offer versions (download approved PDF from private documents)"
                    rows={d.offers}
                  />
                )}
                <Records
                  title="Pre-employment requirements"
                  rows={d.requirements}
                />
                <Records title="Onboarding tasks" rows={d.tasks} />
              </div>
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">
                    Notifications & communications
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  {d.communications.map((c: any) => (
                    <div className="rounded border p-3 text-sm" key={c.id}>
                      <p>
                        #{c.id} · {label(c.kind)} · {label(c.status)} ·{" "}
                        {c.acknowledgedAt ? "Acknowledged" : "Pending"}
                      </p>
                      {canWrite &&
                        ["interview_invitation", "offer_issuance"].includes(
                          c.kind,
                        ) &&
                        ["pending", "failed"].includes(c.status) &&
                        d.canUpload && (
                          <Button
                            size="sm"
                            onClick={() =>
                              perform(`/communications/${c.id}/send`)
                            }
                            disabled={
                              mutate.isPending || !config.smtpConfigured
                            }
                          >
                            Submit to SMTP
                          </Button>
                        )}
                      {canWrite &&
                        d.canUpload &&
                        ["pending", "sending", "failed"].includes(c.status) &&
                        ["interview_invitation", "offer_issuance"].includes(
                          c.kind,
                        ) && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              const evidence = window.prompt(
                                "Evidence of manual completion (or type FAILED: followed by the reason if submission failed)",
                              );
                              if (evidence)
                                perform(`/communications/${c.id}/reconcile`, {
                                  status: evidence.startsWith("FAILED:")
                                    ? "failed"
                                    : "manually_confirmed",
                                  evidence,
                                });
                            }}
                          >
                            Record manual outcome
                          </Button>
                        )}
                      {canWrite && !c.acknowledgedAt && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            perform(`/communications/${c.id}/acknowledge`)
                          }
                        >
                          Acknowledge task
                        </Button>
                      )}
                    </div>
                  ))}
                  <p className="text-xs text-muted-foreground">
                    Submitted to SMTP means the server accepted the message. It
                    does not confirm candidate delivery.
                  </p>
                </CardContent>
              </Card>
              <Records title="Immutable workflow history" rows={d.history} />
            </>
          )
        )
      ) : section === "settings" ? (
        <Settings
          config={config}
          canWrite={canWrite}
          pending={mutate.isPending}
          perform={perform}
        />
      ) : (
        <>
          {["dashboard", "reports"].includes(section) && (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                {Object.entries(overview.data?.metrics ?? {}).map(([k, v]) => (
                  <Card key={k}>
                    <CardContent className="pt-4">
                      <p className="text-xs text-muted-foreground">
                        {label(k)}
                      </p>
                      <strong className="text-2xl">{String(v)}</strong>
                    </CardContent>
                  </Card>
                ))}
              </div>
              {section === "reports" && (
                <div className="grid md:grid-cols-2 gap-4">
                  <Records
                    title="Application funnel (current stage)"
                    rows={overview.data?.funnel ?? []}
                  />
                  <Records
                    title="Application outcome distribution"
                    rows={overview.data?.outcomes ?? []}
                  />
                  <Records
                    title="RRF open headcount (separate register metric)"
                    rows={overview.data?.headcount ?? []}
                  />
                  <Records
                    title="Turnaround in calendar days"
                    rows={overview.data?.turnaround ?? []}
                  />
                </div>
              )}
            </>
          )}
          {["onboarding", "tasks"].includes(section) &&
            canWrite &&
            config.grants.some((g: any) => g.responsibility === "hr") && (
              <Button
                variant="outline"
                disabled={mutate.isPending}
                onClick={() => perform("/workflow/overdue-notifications")}
              >
                Check overdue task notifications
              </Button>
            )}
          {["onboarding", "tasks"].includes(section) && (
            <Records
              title={
                section === "tasks"
                  ? "Assigned and overdue onboarding tasks"
                  : "Onboarding progress and joining dates"
              }
              rows={
                section === "tasks"
                  ? (overview.data?.myTasks ?? [])
                  : (overview.data?.onboarding ?? [])
              }
            />
          )}
          <Card>
            <CardHeader>
              <div className="flex justify-between gap-3">
                <CardTitle className="text-base">
                  {pages.find(([p]) => p === section)?.[1] ?? "Applications"}
                </CardTitle>
                {section === "candidates" &&
                  canWrite &&
                  config.grants.some((g: any) => g.responsibility === "hr") && (
                    <Button onClick={() => setShowCreate(!showCreate)}>
                      {showCreate ? "Close form" : "Register application"}
                    </Button>
                  )}
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {showCreate && (
                <Form
                  title="New draft application"
                  config={config}
                  pending={mutate.isPending}
                  schema={obj(
                    {
                      candidateId: {
                        ...num,
                        description:
                          "Reuse a visible candidate ID for repeat applications",
                      },
                      candidate: obj({
                        fullName: str,
                        email: { type: "string", format: "email" },
                        phone: str,
                      }),
                      rrfId: { type: ["integer", "null"] },
                      unlinkedReason: str,
                      companyId: num,
                      departmentId: num,
                      position: str,
                      source: str,
                      assignedUserId: num,
                    },
                    [
                      "rrfId",
                      "companyId",
                      "departmentId",
                      "position",
                      "source",
                      "assignedUserId",
                    ],
                  )}
                  onSubmit={async (value) => {
                    try {
                      const created = await api("/applications", value);
                      setShowCreate(false);
                      navigate(`/hrms/recruitment/candidates/${created.id}`);
                      void client.invalidateQueries({
                        queryKey: ["recruitment-workflow"],
                      });
                    } catch (e) {
                      setMessage((e as Error).message);
                    }
                  }}
                />
              )}
              <div className="grid sm:grid-cols-3 lg:grid-cols-4 gap-2">
                <Input
                  placeholder="Candidate, position or application ID"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                />
                <select
                  className={fieldClass}
                  value={company}
                  onChange={(e) => setCompany(e.target.value)}
                >
                  <option value="">All authorised companies</option>
                  {config.companies.map((c: any) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <select
                  className={fieldClass}
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                >
                  <option value="">All departments</option>
                  {config.departments.map((c: any) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <select
                  className={fieldClass}
                  value={stage}
                  onChange={(e) => setStage(e.target.value)}
                >
                  <option value="">All stages</option>
                  {config.stages.map((s: string, i: number) => (
                    <option key={s} value={i + 1}>
                      {i + 1}. {s}
                    </option>
                  ))}
                </select>
                <Input
                  placeholder="Workflow status (e.g. kiv)"
                  value={status}
                  onChange={(e) => setStatus(e.target.value)}
                />
                <Input
                  type="number"
                  placeholder="RRF primary key ID"
                  value={rrf}
                  onChange={(e) => setRrf(e.target.value)}
                />
                <label className="text-xs">
                  Created from
                  <Input
                    type="date"
                    value={from}
                    onChange={(e) => setFrom(e.target.value)}
                  />
                </label>
                <label className="text-xs">
                  Created to
                  <Input
                    type="date"
                    value={to}
                    onChange={(e) => setTo(e.target.value)}
                  />
                </label>
              </div>
              {list.isPending ? (
                <p>Loading applications…</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left">
                        {[
                          "Application / candidate",
                          "Position",
                          "Company / department",
                          "RRF ID",
                          "Stage",
                          "Status",
                          "Owner",
                        ].map((h) => (
                          <th className="p-2" key={h}>
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((a: any) => (
                        <tr className="border-b" key={a.id}>
                          <td className="p-2">
                            <Link
                              className="text-primary underline"
                              href={`/hrms/recruitment/candidates/${a.id}`}
                            >
                              {a.applicationNo} · {a.candidate.fullName}
                            </Link>
                            <p className="text-xs text-muted-foreground">
                              Candidate #{a.candidateId}
                            </p>
                          </td>
                          <td className="p-2">{a.position}</td>
                          <td className="p-2">
                            {
                              config.companies.find(
                                (c: any) => c.id === a.companyId,
                              )?.name
                            }{" "}
                            /{" "}
                            {
                              config.departments.find(
                                (c: any) => c.id === a.departmentId,
                              )?.name
                            }
                          </td>
                          <td className="p-2">{a.rrfId ?? "Unlinked"}</td>
                          <td className="p-2">
                            {a.stage} · {config.stages[a.stage - 1]}
                          </td>
                          <td className="p-2">{label(a.status)}</td>
                          <td className="p-2">#{a.assignedUserId}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!rows.length && (
                    <p className="py-6 text-muted-foreground">
                      No applications match your authorised scope and filters.
                    </p>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
function Settings({
  config,
  canWrite,
  pending,
  perform,
}: {
  config: any;
  canWrite: boolean;
  pending: boolean;
  perform: (path: string, body?: any) => void;
}) {
  const [templateKind, setTemplateKind] = useState("offer");
  const templateData =
    templateKind === "offer"
      ? obj({ body: str })
      : templateKind === "preemployment"
        ? obj({
            requirements: {
              type: "array",
              items: obj({
                kind: { enum: ["identity", "academic", "medical", "other"] },
                required: bool,
                remarks: str,
              }),
            },
          })
        : obj({
            categories: {
              type: "array",
              items: {
                enum: ["IT", "Administration", "HR", "PPE", "Plant/Site"],
              },
            },
            tasks: {
              type: "array",
              items: obj({
                category: {
                  enum: ["IT", "Administration", "HR", "PPE", "Plant/Site"],
                },
                title: str,
                departmentId: num,
                required: bool,
                evidenceRequired: bool,
              }),
            },
          });
  const usersConfig = {
    ...config,
    assignments: config.users.map((u: any) => ({
      userId: u.id,
      name: `${u.firstName} ${u.lastName}`,
      responsibility: "approved account",
      companyId: "",
      active: true,
    })),
  };
  return (
    <div className="space-y-5">
      <p className="text-sm">
        Assignments are scoped by company and optionally department. A CEO or
        signatory needs an explicit assignment and must be designated on the
        individual request. Sensitive access grants identity and medical
        verification to HR and CEO users. Templates are versioned by creating
        new entries.
      </p>
      {config.canAdminister && canWrite && (
        <div className="grid lg:grid-cols-2 gap-4">
          <Card>
            <CardContent className="pt-5">
              <Form
                title="Grant responsibility"
                config={usersConfig}
                pending={pending}
                schema={obj({
                  userId: num,
                  companyId: num,
                  departmentId: { type: ["integer", "null"] },
                  responsibility: { enum: config.responsibilities },
                  sensitive: bool,
                  active: { type: "boolean", default: true },
                })}
                onSubmit={(v) => perform("/workflow/assignments", v)}
              />
            </CardContent>
          </Card>
          <Card>
            <CardContent className="space-y-3 pt-5">
              <select
                className={fieldClass}
                value={templateKind}
                onChange={(e) => setTemplateKind(e.target.value)}
              >
                {["offer", "preemployment", "onboarding"].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
              <Form
                key={templateKind}
                title="Create company template"
                config={config}
                pending={pending}
                schema={obj({
                  companyId: num,
                  employmentType: { enum: ["Contract", "Permanent"] },
                  name: str,
                  data: templateData,
                })}
                onSubmit={(v) =>
                  perform("/workflow/templates", { ...v, kind: templateKind })
                }
              />
            </CardContent>
          </Card>
        </div>
      )}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            Responsibility assignments
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {config.assignments.map((g: any) => (
            <div
              key={g.id}
              className="rounded border p-2 text-sm flex flex-wrap justify-between gap-3"
            >
              <span>
                #{g.id} · {g.name} · {g.responsibility} · company #{g.companyId}{" "}
                ·{" "}
                {g.departmentId
                  ? `department #${g.departmentId}`
                  : "all departments"}{" "}
                · {g.active ? "Active" : "Revoked"}{" "}
                {g.sensitive ? "· Sensitive access" : ""}
              </span>
              {canWrite && config.canAdminister && g.active && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    perform(`/workflow/assignments/${g.id}/revoke`)
                  }
                >
                  Revoke
                </Button>
              )}
            </div>
          ))}
        </CardContent>
      </Card>
      <Records
        title="Company templates (use exact required task names when initiating onboarding)"
        rows={config.templates}
      />
    </div>
  );
}
