import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Decision } from "../../src/strands.js";
import { cap } from "../arena/gateway.js";
import { outcome, readCalls } from "../arena/results.js";
import type { Task } from "../arena/tasks.js";

// Agent timeouts at the pinned Terminal-Bench revision. Only scale the
// agent phase. The verifier gets the original environment and deadline.
export const deadlines = {
  "adaptive-rejection-sampler": 900,
  "write-compressor": 900,
  "largest-eigenval": 900,
  "cancel-async-tasks": 900,
  "schemelike-metacircular-eval": 2400,
  "regex-chess": 3600,
  "path-tracing": 1800,
  "winning-avg-corewars": 3600,
} as const satisfies Partial<Record<Task, number>>;

export const thresholds = { control: null, strict: 0.8, sensitive: 0.65 } as const;
export const arms = Object.keys(thresholds) as (keyof typeof thresholds)[];
export const seconds = 240;

export function plan(tasks: string[], repeat: number) {
  if (!Number.isInteger(repeat) || repeat < 1 || repeat > 20) throw new Error("Use 1–20 repeats.");
  if (!tasks.length || new Set(tasks).size !== tasks.length) throw new Error("Expected distinct tasks.");
  const selected = tasks.map(task => {
    if (!Object.hasOwn(deadlines, task)) throw new Error("Unknown study task " + task);
    return task as keyof typeof deadlines;
  });
  // Keep concurrent trials close in time, rotating start order across tasks and rounds.
  return Array.from({ length: repeat }, (_, i) => selected.flatMap((task, j) =>
    arms.map((_, k) => {
      const arm = arms[(i + j + k) % arms.length]!;
      return { task, arm, round: i + 1, job: [arm, task, i + 1].join("-") };
    }))).flat();
}

export function readTrial(dir: string, trial: ReturnType<typeof plan>[number]) {
  const { job, task, round, arm } = trial;
  const result = outcome(dir, job, "local", task);
  if (!result) return;
  const calls = readCalls(dir, job);
  if (calls.some(call => call.limit !== cap)) throw new Error("Unexpected output limit in " + job);
  const file = join(dir, job, result.trial, "verifier", "ctrf.json");
  const checks = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")).results?.summary : null;
  const log = join(dir, job + ".decisions");
  const decisions: Decision[] = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map(line => JSON.parse(line)) : [];
  const sent = decisions.find(d => d.sent);
  const delivered = calls.findIndex(c => c.reminder && c.status === 200);
  if (decisions.filter(d => d.sent).length > 1 || (arm === "control" && decisions.length) ||
      (!sent && delivered >= 0)) throw new Error("Inconsistent reminders in " + job);
  return {
    task, round, arm, checksum: result.checksum, score: result.score,
    tests: Number(checks?.tests ?? 0), passed: Number(checks?.passed ?? 0),
    reason: result.reason, error: result.error, calls: result.calls,
    requestErrors: result.requestErrors, output: result.output, uncached: result.uncached,
    elapsedMs: result.elapsedMs, usd: result.usd,
    knownUsd: Number(calls.reduce((sum, call) => sum + (call.usd ?? 0), 0).toFixed(9)),
    decisions: decisions.length, judgeErrors: decisions.filter(d => d.score === null).length,
    judgeMs: decisions.reduce((sum, d) => sum + d.ms, 0),
    peak: decisions.length ? Math.max(...decisions.map(d => d.score ?? 0)) : null,
    reminderStep: sent?.step ?? null, deliveredCall: delivered < 0 ? null : delivered + 1,
  };
}

export type Trial = NonNullable<ReturnType<typeof readTrial>>;

export function analyze(rows: Trial[]) {
  const groups = new Map<string, Trial[]>();
  for (const row of rows) {
    const key = row.task + "-" + row.round;
    const group = groups.get(key) ?? [];
    if (group.some(r => r.arm === row.arm || r.checksum !== row.checksum))
      throw new Error("Duplicate arm or mismatched task in " + key);
    group.push(row);
    groups.set(key, group);
  }
  // Include verifier-backed timeouts. An infrastructure zero without any
  // tests would otherwise look like an agent failure and distort the pair.
  const complete = [...groups.values()].filter(group =>
    group.length === arms.length && group.every(r => r.score !== null && r.tests > 0));
  const matched = complete.flat();
  const metered = complete.filter(group => group.every(r =>
    r.output != null && r.uncached != null && r.usd != null && r.elapsedMs != null)).flat();
  const summary = arms.map(arm => {
    const eligible = matched.filter(r => r.arm === arm);
    const measured = metered.filter(r => r.arm === arm);
    const diff = complete.map(group => group.find(r => r.arm === arm)!.score! -
      group.find(r => r.arm === "control")!.score!);
    const sum = (field: "output" | "uncached" | "usd" | "elapsedMs") =>
      measured.length ? Number(measured.reduce((n, r) => n + r[field]!, 0).toFixed(6)) : null;
    return {
      arm, matched: eligible.length, solved: eligible.filter(r => r.score === 1).length,
      wins: diff.filter(n => n > 0).length, losses: diff.filter(n => n < 0).length,
      reminded: eligible.filter(r => r.deliveredCall != null).length,
      judgeErrors: eligible.reduce((n, r) => n + r.judgeErrors, 0),
      measured: measured.length, generated: sum("output"), uncached: sum("uncached"),
      agentMs: sum("elapsedMs"), usd: sum("usd"),
    };
  });
  return { summary, trials: rows.map(row => ({ ...row, included: matched.includes(row) })) };
}
