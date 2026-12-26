import assert from "node:assert/strict";
import { test } from "node:test";
import { compareJobs } from "../bench/harbor-report.js";

function trial(score: number, ms: number) {
  return {
    task_name: "example",
    task_checksum: "abc",
    reward_valid: true,
    exception_info: null,
    agent_info: { name: "local-model-harness", model_info: { name: "model", provider: "ollama" } },
    verifier_result: { rewards: { reward: score } },
    agent_result: {
      metadata: {
        maxSteps: 500,
        elapsedMs: ms,
        commands: 4,
        output: 200,
        uncached: null,
        usd: null,
      },
    },
  };
}

test("Harbor reports average over repeats and keep failures out of solved times", () => {
  const before = [trial(1, 800), trial(0, 100)];
  const after = [trial(1, 200), trial(1, 400)];
  const result = compareJobs(before, after);
  assert.deepEqual(result.byTask, [
    { task: "example", before: 0.5, after: 1, beforeSolvedMs: 800, afterSolvedMs: 300 },
  ]);
  assert.equal(result.averages.after.usd, null);
  assert.throws(() => compareJobs(before, [after[0]!]));
  assert.throws(() => compareJobs(before, [after[0]!, { ...after[1]!, task_checksum: "new" }]));
});
