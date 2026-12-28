import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { budgets, cap, requestLimit, type Budget } from "./arena/gateway.js";
import { outcome, readCalls } from "./arena/results.js";
import type { Task } from "./arena/tasks.js";
import { extendedLimit } from "../src/model.js";

// Original agent deadlines at the pinned Terminal-Bench revision. Scale
// only the agent phase to a common 450s, leaving verification unchanged.
export const deadlines = {
  "write-compressor": 900,
  "polyglot-rust-c": 900,
  "cancel-async-tasks": 900,
  "regex-chess": 3600,
} as const satisfies Partial<Record<Task, number>>;
export type Sample = keyof typeof deadlines;
export const seconds = 450;

export interface Trial {
  task: Sample;
  round: number;
  budget: Budget;
  job: string;
}

export function plan(tasks: string[], repeat: number): Trial[] {
  if (!Number.isSafeInteger(repeat) || repeat < 1 || repeat > 20) throw new Error("Use 1–20 repeats.");
  if (!tasks.length || new Set(tasks).size !== tasks.length) throw new Error("Expected distinct tasks.");
  const trials: Trial[] = [];
  for (const task of tasks) {
    if (!Object.hasOwn(deadlines, task)) throw new Error("Unknown budget task " + task);
  }
  // Rotate start order across tasks and repeats to spread warm-cache effects.
  for (let round = 1; round <= repeat; round++) {
    for (let slot = 0; slot < budgets.length; slot++) {
      tasks.forEach((task, index) => {
        const budget = budgets[(slot + index + round - 1) % budgets.length]!;
        trials.push({ task: task as Sample, round, budget, job: [budget, task, round].join("-") });
      });
    }
  }
  return trials;
}

export function readTrial(root: string, trial: Trial) {
  const { task, job, budget } = trial;
  const result = outcome(root, job, "local", task);
  if (!result) return;
  const calls = readCalls(root, job);
  let expected: number | null = requestLimit(budget, cap) ?? null;
  for (const call of calls) {
    if (call.limit !== expected) throw new Error("Unexpected outgoing budget in " + job);
    if (budget === "elastic" && call.finishReason === "length") expected = extendedLimit;
  }
  const path = join(root, job + ".loops");
  const alerts = existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean)
    .map(line => JSON.parse(line).loop as string) : [];
  const { arm, trial: id, ...metrics } = result;
  // A zero returned before pytest ran can reflect dependency failures.
  // Retain the raw reward and make the missing verifier evidence visible.
  const report = join(root, job, id, "verifier", "ctrf.json");
  const checks = existsSync(report) ? JSON.parse(readFileSync(report, "utf8")).results?.summary : null;
  return {
    tests: checks?.tests as number | undefined,
    passed: checks?.passed as number | undefined,
    ...trial, ...metrics,
    longest: result.output == null ? null : Math.max(...calls.map(c => c.output!)),
    over4096: calls.filter(c => (c.output ?? 0) > cap).length,
    expanded: calls.filter(c => c.limit === extendedLimit).length,
    loopAlerts: alerts.length, loopKinds: [...new Set(alerts)].join("+"),
    knownUsd: Number(calls.reduce((sum, c) => sum + (c.usd ?? 0), 0).toFixed(10)),
    unpriced: calls.filter(c => c.usd == null).length,
  };
}
export type Row = NonNullable<ReturnType<typeof readTrial>>;

// All four selected tasks use pytest. Their setup scripts can return a zero
// before running any tests, e.g. when dependency downloads are unavailable.
export function graded(row: Row) {
  return row.score != null && (row.tests ?? 0) > 0;
}

export function summarizeBudgets(rows: Row[]) {
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const key = row.task + "/" + row.round;
    const group = groups.get(key) ?? [];
    if (group.some(r => r.budget === row.budget || r.checksum !== row.checksum))
      throw new Error("Duplicate policy or mismatched task in " + key);
    group.push(row);
    groups.set(key, group);
  }
  const scored = [...groups.values()].filter(group =>
    group.length === budgets.length && group.every(graded));
  const measured = scored.filter(group => group.every(r =>
    r.output != null && r.reasoning != null && r.uncached != null && r.usd != null && r.elapsedMs != null));
  return budgets.map(budget => {
    const paired = scored.map(group => group.find(r => r.budget === budget)!);
    const fixed = scored.map(group => group.find(r => r.budget === "fixed")!);
    const complete = measured.flat().filter(r => r.budget === budget);
    function sum(key: "output" | "reasoning" | "uncached" | "elapsedMs" | "usd") {
      return complete.length ? Number(complete.reduce((n, r) => n + r[key]!, 0).toFixed(8)) : null;
    }
    return {
      budget, scored: paired.length, solved: paired.filter(r => r.score === 1).length,
      wins: paired.filter((r, i) => r.score === 1 && fixed[i]!.score === 0).length,
      losses: paired.filter((r, i) => r.score === 0 && fixed[i]!.score === 1).length,
      cutoffs: paired.reduce((n, r) => n + r.lengthStops, 0),
      loops: paired.filter(r => r.loopAlerts > 0).length,
      loopPasses: paired.filter(r => r.loopAlerts > 0 && r.score === 1).length,
      timeouts: paired.filter(r => r.error === "AgentTimeoutError").length,
      measured: complete.length, output: sum("output"), reasoning: sum("reasoning"),
      uncached: sum("uncached"), elapsedMs: sum("elapsedMs"), usd: sum("usd"),
    };
  });
}
