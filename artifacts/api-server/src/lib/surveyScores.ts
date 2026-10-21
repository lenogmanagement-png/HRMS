import { sql } from "drizzle-orm";
/** Aggregate original questionnaire answers before rounding. Legacy-only rounds
 * retain their stored index; originals are never reconstructed from that index. */
export function surveyEsiSql(alias: "r" | "resp" | "" = "") {
  const prefix = alias ? `${alias}.` : "";
  const entries = `jsonb_each(COALESCE(${prefix}section_answers,'{}'::jsonb)) AS answer`;
  const original = "answer.key ~ '^esi_[abcd][0-9]{2}$'";
  const valid = `SUM((SELECT count(*) FROM ${entries} WHERE ${original} AND answer.value IN ('1'::jsonb,'3'::jsonb,'5'::jsonb)))`;
  const agree = `SUM((SELECT count(*) FROM ${entries} WHERE ${original} AND answer.value = '5'::jsonb))`;
  return sql.raw(
    `CASE WHEN ${valid} > 0 THEN (${agree} * 5.0 / ${valid}) ELSE AVG(${prefix}esi_score) FILTER (WHERE ${prefix}esi_score BETWEEN 0 AND 5) END`,
  );
}

/** SQL aliases are constrained constants, never request input. */
export function surveyParticipationSql(alias: "r" | "resp" | "" = "") {
  const p = alias ? `${alias}.` : "";
  return sql.raw(`count(*) FILTER (WHERE ${p}esi_score BETWEEN 0 AND 5)::int AS esi_responses,
 CASE WHEN count(${p}id) = count(${p}employee_id) THEN count(DISTINCT ${p}employee_id)::int ELSE NULL END AS unique_respondents`);
}
