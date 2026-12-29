import { compareJobs, type Trial } from "../harbor-report.js";
import type { Review } from "./review.js";

export function reviewRows(round: string, policy: string, before: Trial[], after: Trial[], expectedTasks = 8) {
  compareJobs(before, after);
  if (new Set(before.map(t => t.task_name)).size !== expectedTasks || before.length !== expectedTasks)
    throw new Error(`Expected ${expectedTasks} unique tasks.`);
  return before.map(b => {
    const a = after.find(t => t.task_name === b.task_name)!;
    const source = b.agent_result.metadata;
    const delta = a.agent_result.metadata as typeof source & { review: Review };
    const review = delta.review;
    if (source.maxOutputTokens !== delta.maxOutputTokens || review?.policy !== policy)
      throw new Error("Mismatched policy or token limits.");
    const start = b.verifier_result.rewards.reward;
    const end = a.verifier_result.rewards.reward;
    if (typeof delta.calls !== "number" || !!review.reminder !== (delta.calls > 0))
      throw new Error("Unexpected review call count for " + a.trial_name);
    if (!review.reminder && start !== end)
      throw new Error("Unchanged workspace did not reproduce " + a.trial_name);
    // Skip means no billable inference. Missing usage on a real call is unknown.
    return {
      round, task: b.task_name, checksum: b.task_checksum, limit: source.maxOutputTokens,
      base: b.trial_name, initial: start, output: source.output, uncached: source.uncached,
      usd: source.usd, ms: source.elapsedMs, stops: source.lengthStops,
      policy, trial: a.trial_name, choice: review.choice,
      probability: review.choice ? review.probabilities?.[review.choice] : undefined,
      reviewScore: review.probabilities?.review,
      judgeMs: review.judgeMs, judgeTokens: review.judgeTokens,
      reviewed: Number(!!review.reminder), final: end,
      extraOutput: delta.calls ? delta.output : 0, extraUncached: delta.calls ? delta.uncached : 0,
      extraUsd: delta.calls ? delta.usd : 0, extraMs: delta.elapsedMs,
    };
  });
}

type Pair = ReturnType<typeof reviewRows>[number];

// A policy's cost includes its own copy of the original attempt. The bill
// for the study itself shares the original across all policies.
export function summary(records: Pair[]) {
  const groups = new Map<string, Pair[]>();
  for (const record of records) {
    const key = record.limit + "/" + record.policy;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(record);
  }
  return Array.from(groups.values(), pairs => {
    function total(field: keyof Pair) {
      let n = 0;
      for (const pair of pairs) {
        const value = pair[field];
        if (typeof value !== "number") return null;
        n += value;
      }
      return n;
    }
    const first = pairs[0]!;
    return {
      limit: first.limit, policy: first.policy, attempts: pairs.length,
      baseline: total("initial"), solved: total("final"),
      gains: pairs.filter(r => r.final > r.initial).length,
      losses: pairs.filter(r => r.final < r.initial).length,
      reviews: total("reviewed"), extraOutput: total("extraOutput"),
      extraUncached: total("extraUncached"),
      originalUsd: total("usd")?.toFixed(4), extraUsd: total("extraUsd")?.toFixed(4),
      extraSecondsPerTask: Number((total("extraMs")! / 1000 / pairs.length).toFixed(2)),
    };
  });
}
