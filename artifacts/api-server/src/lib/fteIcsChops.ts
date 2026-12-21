import { PAYROLL_COMPANY_CHOP } from "@workspace/db/freelance-payroll";

/* Company chops stamped on the FTE & ICS Prepared by and Reviewed by boxes.
   LSB uses the Lenog Sdn Bhd chop the IC payroll already uses. LPS has none
   stored yet, so its reports carry no chop rather than another company's. */
const CHOPS: Record<string, string | null> = {
  LSB: PAYROLL_COMPANY_CHOP,
  LPS: null,
};

export const fteCompanyChop = (company: string): string | null => CHOPS[company] ?? null;
