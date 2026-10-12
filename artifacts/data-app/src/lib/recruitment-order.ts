/** Sort references without changing records, including when an API is older. */
function referenceKey(reference: string) {
  // Keep whitespace and hyphen normalization aligned with the server SQL.
  const normalized = reference
    .replace(/[ \t\n\r\f\v\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\u00ad\u200b-\u200f\u2060\ufeff]/g, "")
    .replace(/[\u2010-\u2015\u2212\ufe58\ufe63\uff0d]/g, "-")
    .toUpperCase();
  const group = /^HR-RRF-RET(-|$)/.test(normalized)
    ? 0
    : /^HR-RRF(-|$)/.test(normalized) ? 1 : 2;
  const numbers = normalized.match(/[0-9]+(?:-[0-9]+)*$/)?.[0]
    .split("-").map((number) => BigInt(number));
  return { group, numbers };
}

export function compareRecruitmentReferences(
  a: { rrfNo: string; id: number },
  b: { rrfNo: string; id: number },
): number {
  const left = referenceKey(a.rrfNo);
  const right = referenceKey(b.rrfNo);
  if (left.group !== right.group) return left.group - right.group;
  if (left.numbers && right.numbers) {
    for (let i = 0; i < Math.min(left.numbers.length, right.numbers.length); i++) {
      if (left.numbers[i] !== right.numbers[i]) {
        return left.numbers[i] < right.numbers[i] ? -1 : 1;
      }
    }
    if (left.numbers.length !== right.numbers.length) {
      return left.numbers.length - right.numbers.length;
    }
  } else if (left.numbers || right.numbers) {
    return left.numbers ? -1 : 1;
  }
  if (a.rrfNo !== b.rrfNo) return a.rrfNo < b.rrfNo ? -1 : 1;
  return a.id - b.id;
}
