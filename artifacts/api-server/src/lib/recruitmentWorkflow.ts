import { z } from "zod/v4";
export class RecruitmentValidationError extends Error {
  readonly status = 400;
}
export const STAGES = [
  "CV submission & documents",
  "HR screening",
  "HOD review",
  "Interview invitation",
  "Pre-interview preparation",
  "Interview & decision",
  "Hiring recommendation & CEO approval",
  "Offer & signatory approval",
  "Acceptance & pre-employment",
  "Onboarding",
  "Recruitment closure",
];
export const RESPONSIBILITIES = [
  "requester", "c_level",
  "hr",
  "hod",
  "interviewer",
  "ceo",
  "signatory",
  "onboarding",
  "administrator",
] as const;
export const DOCUMENT_KINDS = [
  "cv",
  "application_form",
  "paei",
  "disc",
  "offer_pdf",
  "signed_offer",
  "identity",
  "academic",
  "medical",
  "other",
  "evidence",
] as const;
export const sensitiveDocument = (kind: string) =>
  ["identity", "medical"].includes(kind);
const text = z.string().trim().min(1).max(10000);
const id = z.number().int().positive();
export const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((v) => {
    const d = new Date(v + "T00:00:00Z");
    return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, "Invalid date");
const money = z.number().finite().min(0).max(10000000).multipleOf(0.01);
const task = z
  .object({
    category: z.enum(["IT", "Administration", "PPE", "Plant/Site", "HR"]),
    title: text,
    departmentId: id,
    assignedUserId: id,
    dueDate: date,
    required: z.boolean(),
    evidenceRequired: z.boolean(),
  })
  .strict();
export const packageSchema = z
  .object({
    position: text,
    basicSalary: money,
    allowances: z
      .array(z.object({ name: text, amount: money }).strict())
      .max(30),
    employmentType: z.enum(["Contract", "Permanent"]),
    joiningDate: date,
    workLocation: text,
    plantRequired: z.boolean(),
    plantRequirements: text,
    ppeRequired: z.boolean(),
    ppeRequirements: text,
    additionalInformation: text,
  })
  .strict();
export const checklistSchema = z
  .array(
    z
      .object({
        kind: z.enum(["identity", "academic", "medical", "other"]),
        required: z.boolean(),
        remarks: text,
      })
      .strict(),
  )
  .min(2)
  .max(4)
  .refine(
    (v) =>
      new Set(v.map((x) => x.kind)).size === v.length &&
      v.some((x) => x.kind === "identity" && x.required) &&
      v.some((x) => x.kind === "academic" && x.required),
    "Identity and academic requirements are mandatory; kinds must be distinct",
  );
export function interviewDay(instant: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);
  const part = (key: string) => parts.find((p) => p.type === key)!.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}
const schemas = {
  "submit-application": z.object({}).strict(),
  "complete-screening": z
    .object({
      screeningDate: date,
      qualificationAssessment: text,
      experienceAssessment: text,
      comments: text,
      decision: z.enum(["shortlisted", "not_shortlisted"]),
      hodId: id.optional(),
    })
    .strict(),
  "submit-hod-review": z
    .object({
      reviewed: z.literal(true),
      decision: z.enum(["proceed", "do_not_proceed"]),
      remarks: text,
      scheduledAt: z.string().datetime({ offset: true }).optional(),
      timeZone: z
        .string()
        .max(100)
        .refine((value) => {
          try {
            new Intl.DateTimeFormat("en", { timeZone: value });
            return true;
          } catch {
            return false;
          }
        }, "Invalid interview timezone")
        .optional(),
      duration: z.number().int().min(15).max(480).default(60),
      interviewerIds: z.array(id).min(1).max(20).optional(),
      mode: z.enum(["physical", "online"]).optional(),
      venue: text.optional(),
    })
    .strict(),
  "request-reschedule": z.object({ remarks: text }).strict(),
  "acknowledge-interview": z.object({ venue: text }).strict(),
  "send-invitation": z.object({ subject: text, message: text }).strict(),
  "confirm-invitation": z.object({ manualEvidence: text.optional() }).strict(),
  "record-assessments": z.object({ remarks: text }).strict(),
  "record-reminder": z.object({ manualEvidence: text }).strict(),
  "submit-evaluation": z
    .object({
      attendance: z.enum(["attended", "absent"]),
      technicalAssessment: text,
      experienceAssessment: text,
      communicationAssessment: text,
      jobSuitability: text,
      comments: text,
      recommendation: z.enum(["hire", "kiv", "unsuccessful"]),
    })
    .strict(),
  "decide-interview": z
    .object({
      decision: z.enum(["hired", "kiv", "unsuccessful"]),
      remarks: text,
    })
    .strict(),
  reactivate: z.object({ reason: text }).strict(),
  "submit-recommendation": z
    .object({ package: packageSchema, ceoId: id })
    .strict(),
  "check-recommendation": z.object({ remarks: text }).strict(),
  "approve-recommendation": z
    .object({ decision: z.enum(["approved", "returned"]), remarks: text })
    .strict(),
  "prepare-offer": z
    .object({
      templateId: id,
      documentId: id,
      signatoryId: id,
      expiresOn: date.optional(),
    })
    .strict(),
  "revise-offer": z.object({ remarks: text }).strict(),
  "submit-offer": z.object({ remarks: text }).strict(),
  "approve-offer": z
    .object({ decision: z.enum(["approved", "returned"]), remarks: text })
    .strict(),
  "issue-offer": z
    .object({
      method: z.enum(["smtp", "manual"]),
      subject: text,
      message: text,
      manualEvidence: text.optional(),
    })
    .strict(),
  "record-acceptance": z
    .object({
      decision: z.enum([
        "accepted",
        "declined",
        "withdrawn",
        "awaiting_acceptance",
      ]),
      signedDocumentId: id.optional(),
      remarks: text,
      checklistTemplateId: id.optional(),
    })
    .strict(),
  "verify-requirement": z
    .object({
      requirementId: id,
      status: z.enum(["uploaded", "verified", "rejected"]),
      documentId: id,
      remarks: text,
    })
    .strict(),
  "initiate-onboarding": z
    .object({ templateId: id, tasks: z.array(task).min(1).max(100) })
    .strict(),
  "update-task": z
    .object({
      taskId: id,
      status: z.enum([
        "not_started",
        "in_progress",
        "blocked",
        "completed",
        "not_applicable",
      ]),
      remarks: text,
      documentId: id.optional(),
    })
    .strict(),
  "confirm-joining": z.object({ joinedOn: date, remarks: text }).strict(),
  "complete-onboarding": z.object({ remarks: text }).strict(),
  "convert-employee": z
    .object({
      mode: z.enum(["create", "link"]),
      confirmed: z.literal(true),
      employeeId: id.optional(),
      empCode: text,
      classification: z.enum(["FTE", "ICS", "Intern"]),
      mappingReason: text,
      nric: z.string().trim().min(3).max(50),
      contractEndDate: date.optional(),
    })
    .strict(),
  comment: z.object({ comment: text }).strict(),
};
export const ACTION_SCHEMAS = schemas;
export type WorkflowAction = keyof typeof schemas;
export const ACTION_RULES: Record<
  WorkflowAction,
  { stage: number[]; role: (typeof RESPONSIBILITIES)[number] }
> = {
  "submit-application": { stage: [1], role: "hr" },
  "complete-screening": { stage: [2], role: "hr" },
  "submit-hod-review": { stage: [3], role: "hod" },
  "request-reschedule": { stage: [4], role: "hr" },
  "acknowledge-interview": { stage: [4], role: "hr" },
  "send-invitation": { stage: [4], role: "hr" },
  "confirm-invitation": { stage: [4], role: "hr" },
  "record-assessments": { stage: [5], role: "hr" },
  "record-reminder": { stage: [5, 6], role: "hr" },
  "submit-evaluation": { stage: [6], role: "interviewer" },
  "decide-interview": { stage: [6], role: "hod" },
  reactivate: { stage: [6], role: "hr" },
  "submit-recommendation": { stage: [7], role: "hod" },
  "check-recommendation": { stage: [7], role: "hr" },
  "approve-recommendation": { stage: [7], role: "ceo" },
  "prepare-offer": { stage: [8], role: "hr" },
  "revise-offer": { stage: [8, 9], role: "hr" },
  "submit-offer": { stage: [8], role: "hr" },
  "approve-offer": { stage: [8], role: "signatory" },
  "issue-offer": { stage: [8], role: "hr" },
  "record-acceptance": { stage: [9], role: "hr" },
  "verify-requirement": { stage: [9], role: "hr" },
  "initiate-onboarding": { stage: [9], role: "hr" },
  "update-task": { stage: [10], role: "onboarding" },
  "confirm-joining": { stage: [10], role: "hr" },
  "complete-onboarding": { stage: [10], role: "hr" },
  "convert-employee": { stage: [11], role: "hr" },
  comment: { stage: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], role: "hr" },
};
export function validateTransition(
  stage: number,
  status: string,
  outcome: string | null,
  action: WorkflowAction,
) {
  if (!ACTION_RULES[action].stage.includes(stage))
    throw new RecruitmentValidationError(
      "Action is not valid at the current stage",
    );
  if (outcome && !(outcome === "kiv" && action === "reactivate"))
    throw new RecruitmentValidationError(
      "Application is closed; only KIV can be reactivated",
    );
  if (status === "kiv" && action !== "reactivate")
    throw new RecruitmentValidationError("Reactivate KIV before continuing");
}
export function validateRecruitmentDocument(
  bytes: Buffer,
  name: string,
  mime: string,
  kind: string,
) {
  if (
    !bytes.length ||
    bytes.length > 5 * 1024 * 1024 ||
    !name ||
    name.length > 200 ||
    /[\x00-\x1f/\\]/.test(name)
  )
    throw new RecruitmentValidationError("Invalid file or size (maximum 5 MB)");
  const pdf =
    mime === "application/pdf" &&
    /\.pdf$/i.test(name) &&
    bytes.subarray(0, 5).toString() === "%PDF-" &&
    bytes.subarray(-1024).includes(Buffer.from("%%EOF"));
  const png =
    mime === "image/png" &&
    /\.png$/i.test(name) &&
    bytes
      .subarray(0, 8)
      .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
    bytes.includes(Buffer.from("IEND"));
  const jpg =
    mime === "image/jpeg" &&
    /\.jpe?g$/i.test(name) &&
    bytes[0] === 255 &&
    bytes[1] === 216 &&
    bytes[2] === 255 &&
    bytes.at(-2) === 255 &&
    bytes.at(-1) === 217;
  const doc =
    mime === "application/msword" &&
    /\.doc$/i.test(name) &&
    bytes
      .subarray(0, 8)
      .equals(Buffer.from([208, 207, 17, 224, 161, 177, 26, 225])) &&
    bytes.includes(Buffer.from("WordDocument", "utf16le"));
  const docx =
    mime ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document" &&
    /\.docx$/i.test(name) &&
    bytes.subarray(0, 4).equals(Buffer.from([80, 75, 3, 4])) &&
    bytes.includes(Buffer.from("[Content_Types].xml")) &&
    bytes.includes(Buffer.from("word/document.xml")) &&
    !bytes.includes(Buffer.from("vbaProject"));
  if (
    ["offer_pdf", "signed_offer"].includes(kind)
      ? !pdf
      : !(pdf || png || jpg || doc || docx)
  )
    throw new RecruitmentValidationError(
      "File content, extension and MIME must match an allowed document type; offers must be PDF",
    );
}
