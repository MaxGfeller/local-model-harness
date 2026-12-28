import assert from "node:assert/strict";
import { test } from "node:test";
import { analyze, plan, type Trial } from "../bench/decisions/study.js";

test("Strands pairs rotate start order across tasks and repeats", () => {
  const jobs = plan(["write-compressor", "regex-chess"], 2);
  assert.equal(new Set(jobs.map(j => j.job)).size, 12);
  assert.deepEqual(jobs.slice(0, 3).map(j => j.arm), ["control", "strict", "sensitive"]);
  assert.equal(jobs[3]?.arm, "strict");
  assert.equal(jobs[6]?.arm, "strict");
  assert.throws(() => plan(["*"], 1));
  assert.throws(() => plan(["write-compressor", "write-compressor"], 1));
});

test("keep matched verifier scores distinct from complete token metrics", () => {
  const rows: Trial[] = plan(["write-compressor"], 3).map(trial => ({
    ...trial, checksum: "commit", score: Number(trial.arm === "strict"),
    tests: trial.round === 3 && trial.arm === "control" ? 0 : 2, passed: 0,
    reason: "verifier", error: "", calls: 12, requestErrors: 0, elapsedMs: 50, usd: 0.1, knownUsd: 0.1,
    output: trial.round === 1 && trial.arm === "sensitive" ? null : 15, uncached: 40,
    decisions: 0, judgeErrors: 0, judgeMs: 0, peak: null, reminderStep: null, deliveredCall: null,
  }));
  const { summary, trials } = analyze(rows);
  assert.equal(trials.filter(t => t.included).length, 6);
  assert.equal(summary[1]?.wins, 2);
  assert.equal(summary[0]?.measured, 1);
  assert.equal(summary[1]?.generated, 15);
  assert.throws(() => analyze([...rows, rows[0]!]));
  assert.throws(() => analyze([{ ...rows[0]!, checksum: "other" }, ...rows.slice(1)]));
});
