import { sql, type SQLWrapper } from "drizzle-orm";

/**
 * Open/Delayed requests come first. Within each priority group, RET references
 * precede standard RRF references, then other legacy formats.
 * Compare the full numeric path: 011, 011-1, 011-2, 012 (regardless of padding).
 * Numeric arrays avoid integer overflow; unmatched references follow numbered ones.
 * The original reference and row id break ties without dropping reused numbers.
 */
export function recruitmentReferenceOrder(
  reference: SQLWrapper,
  id: SQLWrapper,
  status: SQLWrapper,
) {
  return [
    // Overdue requests remain Open in storage; include legacy Delayed records.
    sql`CASE WHEN ${status} IN ('open', 'delayed') THEN 0 ELSE 1 END ASC`,
    sql`CASE
      WHEN upper(trim(${reference})) ~ '^HR-RRF-RET(-|$)' THEN 0
      WHEN upper(trim(${reference})) ~ '^HR-RRF(-|$)' THEN 1
      ELSE 2
    END ASC`,
    sql`string_to_array(
      substring(trim(${reference}) from '[0-9]+(?:-[0-9]+)*$'),
      '-'
    )::numeric[] ASC NULLS LAST`,
    sql`${reference} ASC`,
    sql`${id} ASC`,
  ];
}
