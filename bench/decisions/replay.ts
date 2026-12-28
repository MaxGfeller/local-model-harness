import { fixtures, reviewed } from "./fixtures.js";
import { decide, resident } from "./ollama.js";
import type { Trial } from "./traces.js";

export interface Observation {
  id: string;
  step: number;
  expected?: boolean;
  remaining?: number;
  score: number;
  ms: number;
  tokens: number;
}

export async function replay(model: string, trials: Trial[]) {
  const first = await decide(model, fixtures[0]!.state);
  const loaded = await resident(model);
  const rows: Observation[] = [];
  for (const f of fixtures) {
    rows.push({ id: f.id, step: 0, expected: f.stalled, ...await decide(model, f.state) });
  }
  for (const t of trials) {
    for (const { step, state, remaining } of t.windows) {
      const expected = reviewed.get(`${t.id}@${step}`);
      const decision = await decide(model, state);
      if (decision.tokens > loaded.context_length) throw new Error(`Oversize input at ${t.id}@${step}`);
      rows.push({ id: t.id, step, expected, remaining, ...decision });
      if (rows.length % 100 === 0) console.log(model, rows.length, "decisions");
    }
  }
  const metadata = trials.map(({ id, task, grade, output }) => ({ id, task, grade, output }));
  return { model, loaded, firstMs: first.ms, trials: metadata, rows };
}

export type Replay = Awaited<ReturnType<typeof replay>>;

export function percentile(values: number[], p: number) {
  return values.slice().sort((a, b) => a - b)[Math.ceil(p * values.length) - 1];
}

function classification(rows: Observation[], threshold: number) {
  const positive = rows.filter(r => r.expected === true);
  const negative = rows.filter(r => r.expected === false);
  const warns = (row: Observation) => row.score >= threshold;
  return {
    hits: positive.filter(warns).length, positives: positive.length,
    falseAlerts: negative.filter(warns).length, negatives: negative.length,
  };
}

export function summarize({ trials, rows }: Replay, threshold: number) {
  const real = rows.filter(row => row.step > 0);
  const eligible = new Set(real.map(row => row.id));
  const passes = trials.filter(t => t.grade === "pass" && eligible.has(t.id));
  const failures = trials.filter(t => t.grade === "fail" && eligible.has(t.id));
  // Never double count overlapping suffixes. A successful run would be put
  // at risk even if the warning correctly spotted a temporary plateau.
  const first = new Map<string, Observation>();
  for (const row of real) {
    if (row.score >= threshold && !first.has(row.id)) first.set(row.id, row);
  }
  const metered = failures.filter(t => t.output !== undefined);
  const latency = (real.length ? real : rows).map(row => row.ms);
  return {
    threshold,
    fixtures: classification(rows.filter(row => row.step === 0), threshold),
    reviewed: classification(real, threshold),
    trials: trials.length, eligible: eligible.size, windows: real.length,
    passes: passes.length, passesFlagged: passes.filter(t => first.has(t.id)).length,
    failures: failures.length, failuresFlagged: failures.filter(t => first.has(t.id)).length,
    meteredFailures: metered.length,
    failedOutput: metered.reduce((sum, t) => sum + t.output!, 0),
    potentialSavings: metered.reduce((sum, t) => sum + (first.get(t.id)?.remaining ?? 0), 0),
    p50: percentile(latency, 0.5), p95: percentile(latency, 0.95),
    maxTokens: Math.max(...rows.map(row => row.tokens)),
  };
}
