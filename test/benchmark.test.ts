import { marathon, marathonSolution } from "../bench/marathon.js";
import { compare, completedPrefix } from "../bench/report.js";
import { measure, totals, type Call } from "../bench/metrics.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { projects } from "../bench/projects/index.js";
import { tasksFor } from "../bench/scenario.js";
import { verify } from "../bench/verify.js";

for (const project of projects) {
  test(`${project.name} requires work at every stage and all reference solutions pass`, async () => {
    const tasks = tasksFor(project);
    for (const [i, stage] of project.stages.entries()) {
      const { files, turns } = tasks[i]!;
      const { checks } = turns[0]!;
      const before = await verify(files, checks);
      assert.ok(before.failures.length > 0, stage.id);
      assert.equal((await verify(files, checks.slice(0, -stage.checks.length))).failures.length, 0);
      const after = await verify({ ...files, ...stage.solution }, checks);
      assert.deepEqual(after.failures, [], stage.id);
    }
  });
}

test("guest code cannot import host modules or run forever", async () => {
  for (const source of [
    'import fs from "node:fs"; export function run() { return 1; }',
    "export function run() { while (true) {} }",
  ]) {
    const grade = await verify({ "index.js": source }, [["isolation", {}, 1]]);
    assert.equal(grade.passed, 0);
  }
});

test("stream traces distinguish cached input, output, reasoning and unknown counters", async () => {
  const calls: Call[] = [];
  const stream = measure(calls).createStreamExtractor();
  stream.processChunk({ provider: "example", choices: [{ delta: { reasoning: "private" } }] });
  stream.processChunk({
    usage: {
      prompt_tokens: 100,
      prompt_tokens_details: { cached_tokens: 78 },
      completion_tokens: 15,
      completion_tokens_details: { reasoning_tokens: 7 },
      cost: 0.01,
    },
  });
  stream.processChunk({ choices: [{ finish_reason: "length" }] });
  assert.equal(calls[0]?.finishReason, "length");
  stream.buildMetadata();
  assert.deepEqual(totals(calls), {
    input: 100,
    cached: 78,
    uncached: 22,
    output: 15,
    reasoning: 7,
    usd: 0.01,
  });
  assert.ok(!JSON.stringify(calls).includes("private"));
  assert.equal(totals([...calls, {}]).uncached, null);
});

test("a later interrupted call leaves completed usage available without private content", () => {
  const journal: string[] = [];
  const extractor = measure([], call => journal.push(JSON.stringify(call)));
  const first = extractor.createStreamExtractor();
  first.processChunk({ choices: [{ delta: { content: "private" } }], usage: { cost: 0.02 } });
  first.buildMetadata();
  const pending = extractor.createStreamExtractor();
  pending.processChunk({ choices: [{ delta: { reasoning: "private" } }] });
  assert.equal(journal.length, 1);
  assert.doesNotMatch(journal[0]!, /private/);
  assert.equal(JSON.parse(journal[0]!).usd, 0.02);
  assert.equal(totals(journal.map(line => JSON.parse(line))).uncached, null);
});

test("resuming keeps ordinary failures and paired timing excludes regressions", () => {
  const row = (task: string, status: string, elapsedMs: number) => ({
    task,
    status,
    elapsedMs,
    peakRss: 0,
    retries: 0,
    turns: [],
    actions: [],
    calls: [],
    changed: [],
    firstActionMs: undefined,
    firstChangeMs: undefined,
    error: undefined,
    toolErrors: 0,
    ...totals([]),
  });
  const before = {
    config: { provider: "openrouter" as const, model: "test", timeoutSeconds: 10 },
    fingerprint: "suite",
    revision: "test",
    planned: 3,
    results: [row("a", "fail", 4), row("b", "pass", 15), row("c", "pass", 55)],
  };
  const partial = { ...before, results: [row("a", "fail", 4), row("b", "error", 1)] };
  assert.deepEqual(completedPrefix(partial, "suite", ["a", "b", "c"]), before.results.slice(0, 1));
  assert.throws(() => completedPrefix(partial, "changed", ["a", "b", "c"]));
  assert.throws(() => compare(partial, before));
  const after = {
    ...before,
    results: [row("a", "pass", 9), row("b", "pass", 18), row("c", "timeout", 1)],
  };
  assert.deepEqual(compare(before, after), {
    gains: ["a"],
    regressions: ["c"],
    pairedPasses: 1,
    medianDeltaMs: 3,
  });
});

test("warehouse integration exercises two independent packages in one conversation", async () => {
  const task = marathon();
  assert.equal(task.turns.length, 11);
  const checks = task.turns.at(-1)!.checks;
  const solution = marathonSolution();
  assert.deepEqual((await verify(solution, checks)).failures, []);
  const withoutIntegration = { ...solution, "index.js": task.files["index.js"]! };
  assert.equal((await verify(withoutIntegration, checks)).failures.length, 4);
});
