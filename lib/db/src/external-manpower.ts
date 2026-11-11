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
> & { contractIds: number[] };

/** A person may belong to several ODOS contracts; location is not a contract. */
export function submissionContractKeys(person: {
  contractIds?: number[] | null;
}): string[] {
  return person.contractIds?.length
    ? [...new Set(person.contractIds)].map(String)
    : ["unassigned"];
}
export function submissionApplicable(
  person: Pick<SubmissionPerson, "contractStartDate" | "contractEndDate">,
  month: string,
): boolean {
  return (
    (!person.contractStartDate ||
      person.contractStartDate.slice(0, 7) <= month) &&
    (!person.contractEndDate || person.contractEndDate.slice(0, 7) >= month)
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
