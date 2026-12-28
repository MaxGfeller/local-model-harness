import assert from "node:assert/strict";
import { test } from "node:test";
import { budgets } from "../bench/arena/gateway.js";
import { deadlines, plan, summarizeBudgets, type Row } from "../bench/budget.js";

test("the budget sample rotates each policy through each task exactly once per repeat", () => {
  const trials = plan(Object.keys(deadlines), 2);
  assert.equal(new Set(trials.map(t => t.job)).size, 32);
  assert.deepEqual(trials.slice(0, 4).map(t => t.budget), budgets);
  assert.notEqual(trials[0]?.budget, trials[16]?.budget);
  for (const task of Object.keys(deadlines)) for (const round of [1, 2]) {
    const four = trials.filter(t => t.task === task && t.round === round);
    assert.deepEqual(new Set(four.map(t => t.budget)), new Set(budgets));
  }
  assert.throws(() => plan(["*"], 1));
  assert.throws(() => plan(["write-compressor"], 0));
});

test("an incomplete quartet cannot improve scores or reduce comparative cost", () => {
  const rows = plan(["write-compressor"], 3).map((trial): Row => ({
    ...trial, passed: 1, tests: 1, checksum: "same", score: 1, elapsedMs: 10, output: 10, reasoning: 4,
    input: 7, uncached: 2, cached: 5, reason: "pass", error: "", calls: 1, usd: 1,
    lengthStops: 0, requestErrors: 0, longest: 10, over4096: 0, expanded: 0,
    loopAlerts: 0, loopKinds: "", knownUsd: 1, unpriced: 0,
  }));
  rows[1]!.score = null;
  rows[4]!.usd = null;
  const failed = rows.find(row => row.round === 3 && row.budget === "fixed")!;
  failed.score = 0;
  failed.loopAlerts = 2;
  const summary = summarizeBudgets(rows);
  assert.deepEqual(summary.map(r => [r.scored, r.measured, r.usd]), Array(4).fill([2, 1, 1]));
  assert.deepEqual(summary.map(r => [r.solved, r.loops]), [[1, 1], [2, 0], [2, 0], [2, 0]]);
  assert.deepEqual(summary.map(r => [r.wins, r.losses]), [[0, 0], [1, 0], [1, 0], [1, 0]]);
  assert.throws(() => summarizeBudgets([...rows, rows[0]!]));
  // Even a numeric zero can be a setup failure. Exclude the entire task-round.
  rows[8]!.tests = undefined;
  assert.ok(summarizeBudgets(rows).every(r => r.scored === 1 && r.measured === 0 && r.usd === null));
  rows[0]!.checksum = "changed";
  assert.throws(() => summarizeBudgets(rows));
});
