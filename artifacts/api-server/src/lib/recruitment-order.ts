import { sql, type SQLWrapper } from "drizzle-orm";

/**
 * RET references precede standard RRF references, then other legacy formats,
 * regardless of request status, date or company.
 * Compare the full numeric path: 011, 011-1, 011-2, 012 (regardless of padding).
 * Numeric arrays avoid integer overflow; unmatched references follow numbered ones.
 * The original reference and row id break ties without dropping reused numbers.
 */
export function recruitmentReferenceOrder(
  reference: SQLWrapper,
  id: SQLWrapper,
) {
  // Imported references can carry tabs, line breaks, non-breaking spaces or
  // invisible copy/paste characters at their edges. PostgreSQL trim() only
  // removes ordinary spaces, leaving an otherwise numbered reference unmatched.
  // Normalize the sort key only; keep the stored reference and tie-breakers.
  const sortReference = sql`btrim(${reference}, ${" \t\n\r\f\v\u00a0\u200b\ufeff"})`;
  return [
    sql`CASE
      WHEN upper(${sortReference}) ~ '^HR-RRF-RET(-|$)' THEN 0
      WHEN upper(${sortReference}) ~ '^HR-RRF(-|$)' THEN 1
      ELSE 2
    END ASC`,
    sql`string_to_array(
      substring(${sortReference} from '[0-9]+(?:-[0-9]+)*$'),
      '-'
    )::numeric[] ASC NULLS LAST`,
    sql`${reference} ASC`,
    sql`${id} ASC`,
  ];
}
