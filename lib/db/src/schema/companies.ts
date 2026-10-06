import {
  pgTable,
  serial,
  text,
  integer,
  timestamp,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

/**
 * The legal entities the group operates through.
 *
 * A workspace-level register rather than an HRMS one, which is why it is
 * managed under System: a recruitment request is the first thing to name a
 * company, but a contract, an offer letter and a payroll run all belong to one
 * too, and each of those growing its own free-text "company" box is exactly
 * how `contractAttachedTo` ended up unjoinable. Anything that needs to say
 * "which entity" points at this table by id, so a rename reaches every record
 * at once.
 *
 * Deliberately a table and not a string union: registering a new entity is an
 * administrative act, not a deployment.
 */
export const companiesTable = pgTable("companies", {
  id: serial("id").primaryKey(),
  /** The registered legal name. Unique — two entities cannot share one. */
  name: text("name").notNull().unique(),
  /**
   * A short form for the places the legal name does not fit: a table cell, a
   * chart axis, a badge. Optional, and readers fall back to the name.
   */
  code: text("code"),
  /** SSM / companies-registry number. Free text — formats vary by country. */
  registrationNo: text("registration_no"),
  /**
   * Retired rather than deleted once anything references it, the same rule
   * `hrms_departments` follows: recruitment requests point at this row, and
   * removing it would either fail on the foreign key or orphan history. An
   * inactive company stays readable on the records that already name it and
   * drops out of the pickers for new ones.
   */
  active: integer("active").notNull().default(1),
  /** Display order in pickers; the register controls it without a code change. */
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/**
 * An optional text box: trimmed, and an empty one means "not set" rather than
 * an empty string. `companyLabel` falls back to the name on a null code, and a
 * stored "" would make a cleared box read as a code that renders as nothing.
 */
const optionalText = z
  .string()
  .trim()
  .transform((value) => value || null)
  .nullish();

export const insertCompanySchema = createInsertSchema(companiesTable, {
  // Trimmed before the length check, so "   " is rejected rather than stored
  // as a nameless row that shows up blank in every picker. Trimming also
  // stops "Acme" and "Acme " registering as two entities — the unique
  // constraint compares the stored text, and would not catch that pair.
  name: z.string().trim().min(1, "Company name is required"),
  code: optionalText,
  registrationNo: optionalText,
})
  .omit({ id: true, createdAt: true, updatedAt: true })
  .partial({
    code: true,
    registrationNo: true,
    active: true,
    sortOrder: true,
  });

export type Company = typeof companiesTable.$inferSelect;
export type InsertCompany = z.infer<typeof insertCompanySchema>;

/** What to show for a company: the short code where there is one, else the name. */
export function companyLabel(
  company: { name: string; code: string | null } | null | undefined,
): string | null {
  if (!company) return null;
  return company.code || company.name;
}
