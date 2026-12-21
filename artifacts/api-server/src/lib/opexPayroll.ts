import { timingSafeEqual } from "node:crypto";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db, fteIcsCeoRounds, fteIcsCycles, usersTable } from "@workspace/db";
import type { FteSummary } from "@workspace/db/fte-ics";

/* ── FTE & ICS payroll → Admin System OPEX ─────────────────────────────
   The Admin System's OPEX module records one cost per company per month for
   FTE & ICS payroll (category O10, Internal staff cost). It pulls the totals
   of every CEO-approved company report from here, hourly and whenever an OPEX
   Admin asks, and files each one once (by its reference). HRMS keeps no state
   about it: an approved report never changes, so the same answer is safe to
   give any number of times.

   The amount is Total Cost + HRDF of the approved company report: salary,
   additions (overtime, allowances), less deductions, plus the employer's EPF,
   SOCSO, EIS and PCB, plus HRDF (Jason, 21 Dec 2026).

   Authorization: `Authorization: Bearer <OPEX_PAYROLL_SECRET>`, the same
   value the Admin System holds as HRMS_PAYROLL_KEY. Off until it is set.
   Totals only: no employee names or lines leave HRMS. */

const MIN_SECRET_LENGTH = 32;

/** Why the secret can't be used, or null. */
export function opexSecretProblem(secret: string | undefined): string | null {
  if (!secret) return "OPEX_PAYROLL_SECRET is not set.";
  if (secret.length < MIN_SECRET_LENGTH) return `OPEX_PAYROLL_SECRET must be at least ${MIN_SECRET_LENGTH} characters.`;
  if (/:\/\/|^www\.|\s/i.test(secret)) return "OPEX_PAYROLL_SECRET looks like a URL or contains spaces. Set it to a random value.";
  return null;
}

/** Does this Authorization header carry the OPEX secret? */
export function isOpexBearer(header: string | undefined, secret = process.env.OPEX_PAYROLL_SECRET): boolean {
  if (!secret || opexSecretProblem(secret) || !header) return false;
  const match = /^Bearer (.+)$/.exec(header);
  if (!match) return false;
  const given = Buffer.from(match[1]);
  const expected = Buffer.from(secret);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export interface OpexPayrollTotal {
  /** FTE-LSB-2026-12: one per company and month, the Admin System's key. */
  reference: string;
  company: string;
  /** YYYY-MM, the payroll month. */
  month: string;
  /** The company report the CEO approved (1, or more after rejections). */
  round: number;
  approvedAt: string;
  approvedBy: string;
  employees: number;
  /** Total Cost + HRDF, in sen: the figure OPEX records. */
  amountSen: number;
  /** What the amount is made of, in sen, for the record's remarks. */
  parts: {
    totSalSen: number;
    additionsSen: number;
    deductionsSen: number;
    employerEpfSen: number;
    employerSocsoSen: number;
    employerEisSen: number;
    employerPcbSen: number;
    totalCostSen: number;
    hrdfSen: number;
  };
}

export function toOpexTotal(
  cycle: { reference: string; company: string; period: string },
  round: { round: number; totals: FteSummary; decidedAt: Date | null },
  approvedBy: string,
): OpexPayrollTotal {
  const f = round.totals.figures;
  return {
    reference: cycle.reference,
    company: cycle.company,
    month: cycle.period,
    round: round.round,
    approvedAt: (round.decidedAt ?? new Date(0)).toISOString(),
    approvedBy,
    employees: round.totals.pax,
    amountSen: round.totals.costWithHrdf,
    parts: {
      totSalSen: f.totSal,
      additionsSen: f.additions,
      deductionsSen: f.deductions,
      employerEpfSen: f.emplyrEpf,
      employerSocsoSen: f.emplyrSocso,
      employerEisSen: f.emplyrEis,
      employerPcbSen: f.emplyrPcb,
      totalCostSen: f.totalCost,
      hrdfSen: f.hrdf,
    },
  };
}

/** Every CEO-approved FTE & ICS company report, oldest month first. */
export async function opexPayrollSnapshot(): Promise<{ version: 1; generatedAt: string; payrolls: OpexPayrollTotal[] }> {
  const rows = await db
    .select({
      reference: fteIcsCycles.reference,
      company: fteIcsCycles.company,
      period: fteIcsCycles.period,
      round: fteIcsCeoRounds.round,
      totals: fteIcsCeoRounds.totals,
      decidedAt: fteIcsCeoRounds.decidedAt,
      decidedBy: fteIcsCeoRounds.decidedBy,
    })
    .from(fteIcsCycles)
    .innerJoin(
      fteIcsCeoRounds,
      and(eq(fteIcsCeoRounds.cycleId, fteIcsCycles.id), eq(fteIcsCeoRounds.round, fteIcsCycles.round)),
    )
    .where(and(eq(fteIcsCycles.status, "approved"), eq(fteIcsCeoRounds.decision, "approved")))
    .orderBy(asc(fteIcsCycles.period), asc(fteIcsCycles.company));
  const ids = [...new Set(rows.map((r) => r.decidedBy).filter((x): x is number => !!x))];
  const people = ids.length
    ? await db
        .select({ id: usersTable.id, firstName: usersTable.firstName, lastName: usersTable.lastName, email: usersTable.email })
        .from(usersTable)
        .where(inArray(usersTable.id, ids))
    : [];
  const names = new Map(people.map((p) => [p.id, [p.firstName, p.lastName].filter(Boolean).join(" ") || p.email]));
  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    payrolls: rows.map((r) => toOpexTotal(r, r, r.decidedBy ? (names.get(r.decidedBy) ?? "") : "")),
  };
}
