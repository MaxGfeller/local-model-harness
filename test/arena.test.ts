import { claimAttempt, planAttempt } from "../bench/arena/queue.js";
import { paired } from "../bench/arena/compare.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tasks, taskName } from "../bench/arena/tasks.js";
import { summarize, type Outcome } from "../bench/arena/results.js";
import { recordEvent } from "../bench/arena/trace.js";

test("arena refuses wildcards, inherited keys and unreviewed tasks", () => {
  assert.equal(new Set(tasks).size, 78);
  for (const input of ["", "constructor", "fix-*", "unknown"]) {
    assert.throws(() => taskName(input));
  }
});

test("comparison only aggregates tasks scored by every agent and validates checksums", () => {
  const base: Outcome = {
    arm: "local", task: "fix-git", checksum: "v1", job: "a", trial: "b",
    reason: "pass", score: 1, error: "", calls: 3, lengthStops: 1, requestErrors: 0,
    output: 30, cached: 10, uncached: 20, input: 30, reasoning: 10, usd: 0.1, elapsedMs: 1500,
  };
  const other: Outcome = { ...base, arm: "pi", reason: "timeout", score: 0, usd: null };
  const result = summarize([base, other, { ...base, task: "regex-log" }], ["local", "pi"]);
  assert.deepEqual(result.map(r => [r.matched, r.solved, r.measured, r.usd]),
    [[1, 1, 0, null], [1, 0, 0, null]]);
  const completePair = summarize([
    base, other, { ...base, task: "regex-log" },
    { ...other, task: "regex-log", usd: 0.2, output: 45 },
  ], ["local", "pi"]);
  assert.deepEqual(completePair.map(r => [r.matched, r.measured, r.generated, r.usd]),
    [[2, 1, 30, 0.1], [2, 1, 45, 0.2]]);
  const split = summarize([
    base, other, { ...base, task: "regex-log", score: 0 },
    { ...other, task: "regex-log", score: 1 }, { ...base, task: "compile-compcert" },
  ], ["local", "pi"]);
  assert.equal(split[0]?.beatLocal, undefined);
  assert.equal(split[1]?.beatLocal, 1);
  assert.equal(split[1]?.lostToLocal, 1);
  assert.equal(summarize([base, { ...other, score: null }], ["local", "pi"])[0]?.matched, 0);
  assert.throws(() => summarize([base, base], ["local"]));
  assert.throws(() => summarize([base, { ...other, checksum: "v2" }], ["local", "pi"]));
});

test("isolated traces omit reasoning and bound and redact tool output", (t) => {
  const root = mkdtempSync(join(tmpdir(), "trace-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, "trace");
  recordEvent(path, { type: "reasoning.delta", text: "internal reasoning" }, 0);
  recordEvent(path, {
    type: "tool.done", toolName: "bash", toolCallId: "1",
    output: "Bearer private-token " + "x".repeat(20000) + " important error",
  }, 1);
  const text = readFileSync(path, "utf8");
  assert.ok(text.length < 13000);
  assert.match(text, /important error/);
  assert.doesNotMatch(text, /private-token|internal reasoning/);
});

test("paired comparison counts regressions and reports metric-specific coverage", () => {
  const row: Outcome = {
    arm: "local", task: "fix-git", checksum: "a", job: "a", trial: "b",
    reason: "pass", score: 1, error: "", calls: 3, lengthStops: 0, requestErrors: 0,
    output: 30, cached: 10, uncached: 20, input: 30, reasoning: 10, usd: 0.1, elapsedMs: 1500,
  };
  const other = { ...row, task: "regex-log" as const };
  const report = paired(
    [row, { ...other, score: 0 }, { ...row, task: "query-optimize" }],
    [{ ...row, score: 0, usd: null }, { ...other, usd: 0.2 }],
  );
  assert.deepEqual(report.wins, ["regex-log"]);
  assert.deepEqual(report.losses, ["fix-git"]);
  assert.deepEqual(report.missing, ["query-optimize"]);
  assert.deepEqual(report.metrics.at(-1), { key: "usd", matched: 1, control: 0.1, candidate: 0.2 });
  assert.throws(() => paired([row], [{ ...row, checksum: "new" }]));
  assert.throws(() => paired([row, row], []));
  assert.equal(paired([], []).metrics[0]?.control, null);
});

test("overlapping workers claim one planned attempt and only retry unscored jobs explicitly", t => {
  const root = mkdtempSync(join(tmpdir(), "queue-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const plan = (index: number, score?: number | null, retry = false) =>
    planAttempt("pi", "fix-git", index, score, retry);
  const first = plan(0);
  const queued = plan(0);
  assert.equal(claimAttempt(root, first[0]!.job), true);
  assert.equal(claimAttempt(root, queued[0]!.job), false);
  assert.deepEqual(plan(1), []);
  assert.deepEqual(plan(1, 0, true), []);
  assert.deepEqual(plan(1, 1, true), []);
  assert.equal(plan(1, null, true)[0]?.job, "pi-fix-git-2");
  assert.throws(() => claimAttempt(join(root, "missing"), "job"), /ENOENT/);
});
