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
  // Normalize formatting throughout the sort key, not just at the edges:
  // an embedded invisible space or a Unicode hyphen also breaks group/suffix
  // matching. Keep this consistent with the listing's client-side comparator.
  // Stored references and the original-reference/id tie-breakers stay intact.
  const whitespace = " \t\n\r\f\v\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\u00ad\u200b\u200c\u200d\u200e\u200f\u2060\ufeff";
  const hyphens = "\u2010\u2011\u2012\u2013\u2014\u2015\u2212\ufe58\ufe63\uff0d";
  const sortReference = sql`translate(
    translate(${reference}, ${whitespace}, ''),
    ${hyphens}, ${"-".repeat(hyphens.length)}
  )`;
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
