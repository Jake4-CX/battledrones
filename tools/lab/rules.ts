/** When a run's question is answered (TEST-LAB.md "Questions"). */

/** One rule: of a run's results, at least `min` and at most `max` are so. */
export interface Rule<R> {
  /** What is counted, as the page says it: "matches ended within 65 minutes". */
  what: string;
  is(result: R): boolean;
  min?: number;
  max?: number;
}

export type Answer = "yes" | "no" | "open";

/**
 * Is it settled, with `left` results still to come? Yes when every rule holds
 * whatever they are, no when one can't hold any more. A run without a rule, or
 * without a single result, answers nothing.
 */
export function settle<R>(rules: readonly Rule<R>[], results: readonly R[], left: number): Answer {
  if (!rules.length || !results.length) return "open";
  let all: Answer = "yes";
  for (const r of rules) {
    const n = results.filter((x) => r.is(x)).length;
    const min = r.min ?? 0, max = r.max ?? Infinity;
    if (n > max || n + left < min) return "no";
    if (n < min || n + left > max) all = "open";
  }
  return all;
}
