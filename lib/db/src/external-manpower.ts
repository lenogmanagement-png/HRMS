import { z } from "zod/v4";

/**
 * External manpower: people working through the company who are not on the
 * HRMS employee register (contract, freelance and other outside hires). This
 * table is the master copy that other systems read from.
 */
export const CONTRACT_TERMS = ["CTR", "Freelance", "Others"] as const;
export const MANPOWER_LEVELS = ["Executive", "Non Executive"] as const;
export type ContractTerm = (typeof CONTRACT_TERMS)[number];
export type ManpowerLevel = (typeof MANPOWER_LEVELS)[number];

const text = z.string().trim().max(250);
const money = z.number().finite().min(0).max(100_000_000);
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date.")
  .nullable();

export const projectLocationInputSchema = z
  .object({
    name: text.min(1, "Name is required."),
    remark: z.string().trim().max(4000),
  })
  .strict();

export const externalManpowerInputSchema = z
  .object({
    name: text.min(1, "Name is required."),
    projectLocationId: z.number().int().positive().nullable(),
    contractPic: text,
    contractTerm: z.enum(CONTRACT_TERMS),
    icNumber: text,
    // Only used when the IC number is not a Malaysian NRIC (e.g. a passport);
    // an NRIC carries the birth date, so the age is worked out from it.
    age: z.number().int().min(0).max(120).nullable(),
    phone: text,
    position: text,
    level: z.enum(MANPOWER_LEVELS),
    basicSalary: money,
    // EPF, SOCSO and EIS are the employer's contributions on the basic salary
    // (Lenog's cost on top of it), not the employee's deductions.
    basicEpf: money,
    basicSocso: money,
    basicEis: money,
    otherAllowances: money,
    contractStartDate: isoDate,
    contractEndDate: isoDate,
    remark: z.string().trim().max(4000),
  })
  .strict()
  .refine(
    (p) =>
      !p.contractStartDate ||
      !p.contractEndDate ||
      p.contractEndDate >= p.contractStartDate,
    {
      message: "Contract end date cannot be before the start date.",
      path: ["contractEndDate"],
    },
  );

/* ─── One-time import of ODOS's existing manpower ─────────────────────────
   The file ODOS exports: one record per person, with the ODOS placement ids
   merged into it. ODOS has no contract term or level, so the super admin
   picks a default for each at upload. Money may come as a string or a number;
   EPF, SOCSO, EIS and allowances may be missing (then 0). */
const importMoney = z
  .union([z.number(), z.string().trim()])
  .nullish()
  .transform((v) => (v == null || v === "" ? 0 : Number(v)));
const importText = z
  .string()
  .nullish()
  .transform((v) => (v ?? "").trim());
export const odosImportRecordSchema = z.object({
  odosManpowerIds: z.array(z.number().int().positive()).min(1),
  name: z.string().trim().min(1, "Name is required."),
  icNumber: importText,
  phone: importText,
  position: importText,
  attachedTo: z
    .string()
    .nullish()
    .transform((v) => v?.trim() || null),
  contractPic: importText,
  basicSalary: importMoney,
  basicEpf: importMoney,
  basicSocso: importMoney,
  basicEis: importMoney,
  otherAllowances: importMoney,
  contractStartDate: z
    .string()
    .nullish()
    .transform((v) => v || null),
  contractEndDate: z
    .string()
    .nullish()
    .transform((v) => v || null),
  remark: importText,
});
export const odosImportSchema = z.object({
  defaults: z
    .object({
      contractTerm: z.enum(CONTRACT_TERMS),
      level: z.enum(MANPOWER_LEVELS),
    })
    .strict(),
  records: z.array(z.unknown()).min(1).max(5000),
});
export type OdosImportRecord = z.infer<typeof odosImportRecordSchema>;
export interface OdosImportResult {
  created: number;
  skipped: number;
  locationsCreated: number;
}

export type ProjectLocationInput = z.infer<typeof projectLocationInputSchema>;
export type ExternalManpowerInput = z.infer<typeof externalManpowerInputSchema>;

export interface ProjectLocation extends ProjectLocationInput {
  id: number;
  version: number;
}

// Money comes back from Postgres numeric columns as strings.
export interface ExternalManpower extends Omit<
  ExternalManpowerInput,
  "basicSalary" | "basicEpf" | "basicSocso" | "basicEis" | "otherAllowances"
> {
  id: number;
  odosManpowerIds: number[];
  basicSalary: string;
  basicEpf: string;
  basicSocso: string;
  basicEis: string;
  otherAllowances: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  /** Termination: null while employed (see TERMINATION_REASONS below). */
  lastWorkingDay: string | null;
  terminationReason: TerminationReason | null;
  terminationNote: string;
  terminatedAt: string | null;
  /** Start of the current engagement when the person was rehired, else null. */
  rehiredOn: string | null;
}

export interface ExternalManpowerData {
  manpower: ExternalManpower[];
  locations: ProjectLocation[];
}

/**
 * Birth date from a 12-digit Malaysian NRIC (YYMMDD-PB-###G), or null when the
 * number isn't one. The century is the one that keeps the person from being
 * born in the future.
 */
export function birthDateFromNric(ic: string, today = new Date()): Date | null {
  const digits = ic.replace(/[\s-]/g, "");
  if (!/^\d{12}$/.test(digits)) return null;
  const yy = Number(digits.slice(0, 2));
  const mm = Number(digits.slice(2, 4));
  const dd = Number(digits.slice(4, 6));
  const century = 2000 + yy > today.getFullYear() ? 1900 : 2000;
  const birth = new Date(century + yy, mm - 1, dd);
  if (birth.getMonth() !== mm - 1 || birth.getDate() !== dd) return null;
  return birth;
}

export function ageOn(birth: Date, today = new Date()): number {
  let age = today.getFullYear() - birth.getFullYear();
  if (
    today.getMonth() < birth.getMonth() ||
    (today.getMonth() === birth.getMonth() && today.getDate() < birth.getDate())
  )
    age--;
  return age;
}

/** Age from the NRIC when there is one, otherwise the age keyed in. */
export function manpowerAge(
  p: Pick<ExternalManpowerInput, "icNumber" | "age">,
  today = new Date(),
): number | null {
  const birth = birthDateFromNric(p.icNumber, today);
  return birth ? ageOn(birth, today) : p.age;
}

export const submissionMonthSchema = z
  .string()
  .regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/, "Use a valid month (YYYY-MM).");
export function monthKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}
export function defaultSubmissionMonths(today = new Date()) {
  return {
    from: monthKey(new Date(today.getFullYear(), today.getMonth() - 1, 1)),
    to: monthKey(today),
  };
}
export function submissionMonths(from: string, to: string): string[] {
  if (
    !submissionMonthSchema.safeParse(from).success ||
    !submissionMonthSchema.safeParse(to).success ||
    from > to
  )
    return [];
  const start = Number(from.slice(0, 4)) * 12 + Number(from.slice(5)) - 1;
  const end = Number(to.slice(0, 4)) * 12 + Number(to.slice(5)) - 1;
  // Bound the table and server response to a practical range.
  if (end - start >= 60) return [];
  return Array.from({ length: end - start + 1 }, (_, i) => {
    const value = start + i;
    return `${Math.floor(value / 12)}-${String((value % 12) + 1).padStart(2, "0")}`;
  });
}
export type SubmissionPerson = Pick<
  ExternalManpower,
  "id" | "name" | "contractStartDate" | "contractEndDate"
> & { contractIds: number[]; lastWorkingDay?: string | null };

/** A person may belong to several ODOS contracts; location is not a contract. */
export function submissionContractKeys(person: {
  contractIds?: number[] | null;
}): string[] {
  return person.contractIds?.length
    ? [...new Set(person.contractIds)].map(String)
    : ["unassigned"];
}
export function submissionApplicable(
  person: Pick<SubmissionPerson, "contractStartDate" | "contractEndDate"> & {
    lastWorkingDay?: string | null;
  },
  month: string,
): boolean {
  return (
    (!person.contractStartDate ||
      person.contractStartDate.slice(0, 7) <= month) &&
    (!person.contractEndDate || person.contractEndDate.slice(0, 7) >= month) &&
    // A terminated person owes documents up to the month of their last
    // working day, and nothing after it.
    (!person.lastWorkingDay || person.lastWorkingDay.slice(0, 7) >= month)
  );
}
export const SUBMISSION_STATUSES = [
  "Not Available",
  "Pending",
  "Received",
  "Returned",
  "Approved",
] as const;
export type SubmissionStatus = (typeof SUBMISSION_STATUSES)[number];
export const submissionStatusSchema = z.enum(SUBMISSION_STATUSES);
export function submissionComplete(submission?: {
  status: SubmissionStatus;
}): boolean {
  return submission?.status === "Approved";
}
export interface DocumentSubmission {
  manpowerId: number;
  month: string;
  status: SubmissionStatus;
  version: number;
  updatedAt: string;
}
export interface DocumentSubmissionData {
  manpower: SubmissionPerson[];
  contracts: { id: number; name: string }[];
  submissions: DocumentSubmission[];
}

/** The three-column CSV exported by ODOS, validated before any import writes. */
export const odosContractExportSchema = z
  .array(
    z
      .object({
        "Contract ID": z.coerce.number().int().positive().max(2147483647),
        "Contract Name": z.string().trim().min(1).max(1000),
        "Assigned Manpower IDs": z
          .string()
          .transform((value, ctx): unknown => {
            try {
              return JSON.parse(value);
            } catch {
              ctx.addIssue({
                code: "custom",
                message: "Assigned Manpower IDs must be a JSON array of IDs.",
              });
              return z.NEVER;
            }
          })
          .pipe(
            z.array(z.number().int().positive().max(2147483647)).max(50000),
          ),
      })
      .transform((row) => ({
        id: row["Contract ID"],
        name: row["Contract Name"],
        odosManpowerIds: [...new Set(row["Assigned Manpower IDs"])],
      })),
  )
  .min(1)
  .max(10000)
  .superRefine((records, ctx) => {
    const seen = new Set<number>();
    records.forEach((record, index) => {
      if (seen.has(record.id))
        ctx.addIssue({
          code: "custom",
          path: [index, "Contract ID"],
          message: "Duplicate contract ID.",
        });
      seen.add(record.id);
    });
  });

/** Reject older location-based payloads before they enter the tracker cache. */
export const documentSubmissionDataSchema = z.object({
  contracts: z.array(
    z.object({ id: z.number().int().positive(), name: z.string() }),
  ),
  manpower: z.array(
    z.object({
      id: z.number().int().positive(),
      name: z.string(),
      contractIds: z.array(z.number().int().positive()),
      contractStartDate: z.string().nullable(),
      contractEndDate: z.string().nullable(),
      // Months after the last working day are N/A. Optional so an older
      // server's answer still parses.
      lastWorkingDay: z.string().nullable().optional(),
    }),
  ),
  submissions: z.array(
    z.object({
      manpowerId: z.number().int().positive(),
      month: submissionMonthSchema,
      status: submissionStatusSchema,
      version: z.number().int().positive(),
      updatedAt: z.string(),
    }),
  ),
});

/* ─── Termination (Jason, 2026-12-14) ─────────────────────────────────────
   A person is terminated, never deleted: the record, its monthly document
   history and ODOS's placements all stay. Delete is kept for records created
   by mistake. Status is derived from the last working day against today in
   Malaysia, so a termination recorded in advance takes effect by itself.

   ODOS receives the termination on the ordinary upsert and keeps the person
   on every contract for every month up to the last working day, then drops
   them from the month after. */

export const TERMINATION_REASONS = [
  { code: "resignation", label: "Resignation", attrition: true },
  {
    code: "terminated_by_company",
    label: "Terminated by company (misconduct or performance)",
    attrition: true,
  },
  { code: "absconded", label: "Absconded or abandoned work", attrition: true },
  { code: "end_of_contract", label: "End of contract, not renewed", attrition: false },
  {
    code: "client_demobilisation",
    label: "Client demobilisation or project ended",
    attrition: false,
  },
  { code: "death", label: "Death", attrition: false },
  { code: "other", label: "Other (note required)", attrition: true },
] as const;
export type TerminationReason = (typeof TERMINATION_REASONS)[number]["code"];
const REASON_CODES = TERMINATION_REASONS.map((r) => r.code) as [
  TerminationReason,
  ...TerminationReason[],
];
export const terminationReasonSchema = z.enum(REASON_CODES);
export function terminationReasonLabel(code: string | null | undefined): string {
  return TERMINATION_REASONS.find((r) => r.code === code)?.label ?? code ?? "";
}
/** Whether a reason counts against attrition, as for internal employees. */
export function isAttritionReason(code: string | null | undefined): boolean {
  return TERMINATION_REASONS.find((r) => r.code === code)?.attrition ?? true;
}

export type ManpowerStatus = "Active" | "Leaving" | "Terminated";
export const MANPOWER_STATUSES: readonly ManpowerStatus[] = [
  "Active",
  "Leaving",
  "Terminated",
];

/** Today in Malaysia, YYYY-MM-DD: the day a termination takes effect. */
export function todayMyt(now = new Date()): string {
  return now.toLocaleDateString("en-CA", { timeZone: "Asia/Kuala_Lumpur" });
}

/** Days from `from` to `to` (both YYYY-MM-DD); negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  return Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000,
  );
}

/**
 * Active: no termination. Leaving: terminated, last working day today or
 * later (notice period). Terminated: the last working day has passed.
 */
export function manpowerStatus(
  p: { lastWorkingDay?: string | null },
  today = todayMyt(),
): ManpowerStatus {
  if (!p.lastWorkingDay) return "Active";
  return p.lastWorkingDay >= today ? "Leaving" : "Terminated";
}

/**
 * Still Active, but the contract end date has passed with no decision
 * recorded (Jason, 2026-12-14: list these for HR, never terminate them
 * automatically; renewal paperwork is often merely late).
 */
export function contractEndedNoDecision(
  p: { lastWorkingDay?: string | null; contractEndDate?: string | null },
  today = todayMyt(),
): boolean {
  return !p.lastWorkingDay && !!p.contractEndDate && p.contractEndDate < today;
}

/** A backdated last working day older than this asks for a second look. */
export const BACKDATE_WARNING_DAYS = 31;
/** How far ahead a notice period may run. */
export const MAX_NOTICE_DAYS = 366;

const isoDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date.")
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, "Use a valid date.");

const terminationFields = {
  lastWorkingDay: isoDay,
  reason: terminationReasonSchema,
  note: z.string().trim().max(500),
};
const noteForOther = <T extends { reason: TerminationReason; note: string }>(t: T) =>
  t.reason !== "other" || t.note.length > 0;
const NOTE_FOR_OTHER = {
  message: "Add a note when the reason is Other.",
  path: ["note"],
};

/** Terminate one or many people with the same date and reason. */
export const terminateInputSchema = z
  .object({
    people: z
      .array(
        z
          .object({
            id: z.number().int().positive().max(2147483647),
            version: z.number().int().positive(),
          })
          .strict(),
      )
      .min(1, "Choose at least one person.")
      .max(500, "Terminate at most 500 people at once."),
    ...terminationFields,
  })
  .strict()
  .refine(noteForOther, NOTE_FOR_OTHER);
export type TerminateInput = z.infer<typeof terminateInputSchema>;

/** Correct the date, reason or note of a recorded termination. */
export const editTerminationInputSchema = z
  .object({ version: z.number().int().positive(), ...terminationFields })
  .strict()
  .refine(noteForOther, NOTE_FOR_OTHER);

/** Undo a termination made by mistake. */
export const undoTerminationInputSchema = z
  .object({
    version: z.number().int().positive(),
    reason: z.string().trim().min(1, "Say why the termination is undone.").max(500),
  })
  .strict();

/** Bring a terminated person back on a new engagement. */
export const rehireInputSchema = z
  .object({
    version: z.number().int().positive(),
    startDate: isoDay,
    contractEndDate: isoDay.nullable(),
    note: z.string().trim().max(500),
  })
  .strict()
  .refine((r) => !r.contractEndDate || r.contractEndDate >= r.startDate, {
    message: "Contract end date cannot be before the start date.",
    path: ["contractEndDate"],
  });

/** Delete a record created by mistake (super admin only). */
export const deleteManpowerInputSchema = z
  .object({
    version: z.number().int().positive(),
    reason: z.string().trim().min(1, "Say why this record is deleted.").max(500),
  })
  .strict();

/**
 * Why `lastWorkingDay` can't be used for this person, or null. The date may
 * be in the past (late paperwork is normal; the screen warns past
 * BACKDATE_WARNING_DAYS) or ahead for a notice period, but not before the
 * engagement began.
 */
export function lastWorkingDayProblem(
  p: { contractStartDate?: string | null; rehiredOn?: string | null; name?: string },
  lastWorkingDay: string,
  today = todayMyt(),
): string | null {
  const who = p.name ? `${p.name}: ` : "";
  const start = p.rehiredOn ?? p.contractStartDate;
  if (start && lastWorkingDay < start)
    return `${who}the last working day cannot be before the ${p.rehiredOn ? "rehire" : "contract start"} date (${start}).`;
  if (daysBetween(today, lastWorkingDay) > MAX_NOTICE_DAYS)
    return `${who}the last working day cannot be more than a year ahead.`;
  return null;
}

/** One line of a person's termination history. */
export const MANPOWER_EVENT_ACTIONS = [
  "terminated",
  "termination_edited",
  "termination_undone",
  "rehired",
  "deleted",
] as const;
export type ManpowerEventAction = (typeof MANPOWER_EVENT_ACTIONS)[number];
export interface ManpowerEvent {
  id: number;
  manpowerId: number;
  personName: string;
  action: ManpowerEventAction;
  reason: string;
  note: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  actorName: string;
  createdAt: string;
}
