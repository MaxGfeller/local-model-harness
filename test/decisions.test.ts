import assert from "node:assert/strict";
import { test } from "node:test";
import { compare } from "../bench/decisions/alongside.js";
import { csv, replayRows } from "../bench/decisions/export.js";
import { fixtures } from "../bench/decisions/fixtures.js";
import { summarize, type Replay } from "../bench/decisions/replay.js";
import { windows } from "../bench/decisions/traces.js";

const step = { type: "step.done", reason: "tool-calls", usage: { outputTokens: 10 } } as const;
const action = (content: string) => [
  { type: "tool.start", id: "i", tool: "bash", args: JSON.stringify({ command: content }) },
  { type: "tool.done", id: "i", result: JSON.stringify({ exitCode: 0, stdout: content }) },
  step,
] as const;

test("decision windows exclude future actions, terminal steps and earlier blocks", () => {
  const events = [...action("early"), ...Array(4).fill(step), ...action("later"), ...Array(4).fill(step)];
  const first = windows("build", events, 100);
  assert.equal(first.length, 1);
  assert.equal(first[0]?.remaining, 50);
  assert.equal(first[0]?.hasResults, true);
  const empty = windows("build", [...events.slice(0, 7), ...Array(6).fill(step)]);
  assert.equal(empty[1]?.hasResults, false);
  assert.match(first[0]!.state, /early/);
  assert.doesNotMatch(first[0]!.state, /later/);
  const extended = windows("build", [...events, step]);
  assert.equal(extended[0]?.state, first[0]?.state);
  assert.equal(extended[1]?.remaining, undefined);
  assert.doesNotMatch(extended[1]!.state, /early/);
  assert.match(extended[1]!.state, /later/);
  assert.equal(windows("build", [step]).length, 0);
});

test("partial tool JSON, errors and cutoffs stay bounded", () => {
  const [sample] = windows("build", [
    { type: "tool.start", tool: "bash", id: "a", args: "{...".repeat(1000) },
    { type: "tool.error", id: "a", error: "timeout" },
    step, step, step, step, { ...step, reason: "length" }, step,
  ]);
  assert.match(sample!.state, /timeout/);
  assert.match(sample!.state, /cut off/);
  assert.ok(sample!.state.length < 250);
});

test("one warning per eligible trajectory and only metered failed suffixes count", () => {
  const trials: Replay["trials"] = [
    { id: "p", grade: "pass", task: "x", output: 140 },
    { id: "f", grade: "fail", task: "x", output: 140 },
    { id: "u", grade: "unknown", task: "x", output: 140 },
    { id: "m", grade: "fail", task: "x", output: undefined },
    { id: "short", grade: "pass", task: "x", output: 20 },
  ];
  const rows = trials.slice(0, 4).flatMap(t => [5, 10].map(step => ({
    id: t.id, step, remaining: t.output && t.output - 10 * step, score: step === 5 ? 0.8 : 0.9, ms: step, tokens: 100,
  })));
  const data = { trials, rows, model: "test", firstMs: 1000,
    loaded: { size: 1, size_vram: 1, digest: "fake", context_length: 512 } };
  const report = summarize(data, 0.8);
  assert.equal(report.passes, 1);
  assert.equal(report.passesFlagged, 1);
  assert.equal(report.failuresFlagged, 2);
  assert.equal(report.meteredFailures, 1);
  assert.equal(report.potentialSavings, 90);
  assert.equal(summarize(data, 0.85).potentialSavings, 40);
  assert.equal(report.p95, 10);
  const exported = csv(replayRows(data));
  assert.match(exported, /test,m,5,fail,,,,0.8,,100,5.000/);
  assert.equal(exported.split("\n").length, rows.length + 1);
  assert.throws(() => csv([{ field: "bad,field" }]));
});

test("each synthetic stall has a matched progress control", () => {
  assert.equal(fixtures.length, 24);
  for (let i = 0; i < fixtures.length; i += 2) {
    const a = fixtures[i]!;
    const b = fixtures[i + 1]!;
    assert.equal(a.state.split("\n")[0], b.state.split("\n")[0]);
    assert.notEqual(a.stalled, b.stalled);
    assert.equal(a.state.split("\n").length, 6);
  }
});

test("ranking gives ties half credit and reversal checks the same threshold", () => {
  const rows = [0.8, 0.8, 0.3].map((score, i) => ({
    id: String(i), step: 0, expected: i === 0, score, reversed: 0.9, ms: 20, tokens: 200,
  }));
  const report = summarize({
    rows, trials: [], model: "test", firstMs: 0,
    loaded: { size: 1, size_vram: 1, digest: "fake", context_length: 512 },
  }, 0.8);
  assert.equal(report.fixtures.auc, 0.75);
  assert.equal(report.orderFlips, 1);
  assert.equal(report.fixtures.falseAlerts, 1);
});

test("queued decisions increase cycle time even when decode rate is unchanged", () => {
  const memory = { size: 10, size_vram: 10, context_length: 512, digest: "fake" };
  const chat = { index: 0, ttft: 100, count: 96, rate: 24, cached: 0, wall: 4100, cycleMs: 4100, decisions: [] };
  const summary = compare({
    model: "test", alone: memory, judge: memory, together: undefined, checks: [false],
    rows: [
      { ...chat, mode: "before" }, { ...chat, mode: "idle" },
      { ...chat, mode: "active", cycleMs: 9100, decisions: [{ ms: 9000, startedDuring: true, finishedDuring: false }] },
      { ...chat, mode: "after" },
    ],
  });
  assert.equal(summary.coResident, false);
  assert.equal(summary.finishedDuring, 0);
  assert.equal(summary.startedDuring, 1);
  assert.equal(summary.percentChange, 0);
  assert.equal(summary.activeCycle - summary.soloWall, 5000);
});
