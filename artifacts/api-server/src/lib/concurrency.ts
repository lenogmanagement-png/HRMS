/**
 * Returns a runner that lets at most `limit` tasks run at the same time;
 * the rest wait in call order. Each runner has its own budget.
 */
export function limitConcurrency(limit: number) {
  if (!Number.isInteger(limit) || limit < 1)
    throw new RangeError("limit must be a positive integer");
  let active = 0;
  const waiting: (() => void)[] = [];
  return async function run<T>(task: () => Promise<T>): Promise<T> {
    if (active < limit) active++;
    else await new Promise<void>((resume) => waiting.push(resume));
    try {
      return await task();
    } finally {
      // Hand the slot straight to the next waiting task, if any.
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  };
}
