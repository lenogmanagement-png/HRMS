import { sql, type SQLWrapper } from "drizzle-orm";

/**
 * Order RRF lists by their trailing reference number, regardless of padding.
 * Numeric avoids integer overflow; unmatched references follow numbered ones.
 * The original reference and row id break ties without dropping reused numbers.
 */
export function recruitmentReferenceOrder(reference: SQLWrapper, id: SQLWrapper) {
  return [
    sql`substring(trim(${reference}) from '[0-9]+$')::numeric ASC NULLS LAST`,
    sql`${reference} ASC`,
    sql`${id} ASC`,
  ];
}
