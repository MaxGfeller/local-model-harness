import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { exportProjects } from "../bench/export-projects.js";
import { projects } from "../bench/projects/index.js";
import { marathon } from "../bench/marathon.js";
import { tasksFor } from "../bench/scenario.js";
import { verify } from "../bench/verify.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { compareJobs, poolRevisions } from "../bench/harbor-report.js";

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
        route: "same",
        toolOutput: "standard",
        toolResultBytes: 2400,
        input: 3000,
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
  for (const row of after) row.agent_result.metadata.toolOutput = "compact";
  before[0]!.agent_result.metadata.toolResultBytes = 2600;
  const result = compareJobs(before, after);
  assert.equal(result.changes[0]?.toolBytes, -100);
  assert.equal(result.changes[0]?.uncached, null);
  assert.equal(result.averages.after.policy, "compact");
  assert.throws(() => compareJobs(before, [after[0]!, before[1]!]), /Mixed/);
  assert.deepEqual(result.byTask, [
    { task: "example", before: 0.5, after: 1, beforeSolvedMs: 800, afterSolvedMs: 300 },
  ]);
  assert.equal(result.averages.after.usd, null);
  assert.equal(result.averages.after.toolBytes, 2400);
  assert.equal(result.averages.after.input, 3000);
  const rerouted = trial(1, 500);
  rerouted.agent_result.metadata.route = "different";
  assert.throws(() => compareJobs(before, [after[0]!, rerouted]), /route/);
  assert.throws(() => compareJobs(before, [after[0]!]));
  assert.throws(() => compareJobs(before, [after[0]!, { ...after[1]!, task_checksum: "new" }]));
});

test("Harbor project images contain only initial code and every final check stays external", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "harbor-export-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await exportProjects(root);
  const cases = [
    ...projects.map((project) => ({ name: project.name, task: tasksFor(project).at(-1)! })),
    { name: "warehouse", task: marathon() },
  ];
  for (const { name, task } of cases) {
    const dir = join(root, name);
    const checks = JSON.parse(await readFile(join(dir, "tests/cases.json"), "utf8"));
    assert.deepEqual(checks, task.turns.at(-1)!.checks);
    const image = join(dir, "environment");
    const paths = await readdir(image, { recursive: true, withFileTypes: true });
    for (const path of paths.filter((file) => file.isFile())) {
      const key = relative(image, join(path.parentPath, path.name));
      if (["Dockerfile", "docker-compose.yaml", "package.json"].includes(key)) continue;
      assert.equal(await readFile(join(image, key), "utf8"), task.files[key]);
    }
    const solution = JSON.parse(await readFile(join(dir, "solution/files.json"), "utf8"));
    assert.deepEqual((await verify(solution, checks)).failures, []);
    assert.ok((await verify(task.files, checks)).failures.length > 0);
  }
});

test("report compares revisions and output limits but rejects a mixture within a job", () => {
  const base = trial(1, 500);
  const experiment = {
    ...base,
    agent_result: { metadata: { ...base.agent_result.metadata, profile: "tools", maxOutputTokens: 8192, lengthStops: 2, reminded: true } },
  };
  const report = compareJobs([base], [experiment]);
  assert.equal(report.averages.before.revision, "baseline");
  assert.equal(report.averages.after.revision, "tools");
  const current = { ...experiment, agent_result: { metadata: {
    ...experiment.agent_result.metadata, revision: "abcd123",
  } } };
  assert.equal(compareJobs([base], [current]).averages.after.revision, "abcd123");
  assert.throws(() => compareJobs([base, base], [experiment, current]), /Mixed revisions/);
  assert.equal(report.averages.after.maxOutputTokens, 8192);
  assert.equal(report.averages.before.lengthStops, null);
  assert.equal(report.averages.after.lengthStops, 2);
  assert.equal(report.averages.after.followUpRate, 1);
  assert.throws(() => compareJobs([base, base], [experiment, base]), /Mixed output/);
});

test("pooling keeps repetitions and rejects duplicate or partial results", () => {
  function attempt(id: string, profile: string, task: string) {
    const sample = trial(1, 200);
    const metadata = { ...sample.agent_result.metadata, profile };
    return { ...sample, task_name: task, trial_name: id, agent_result: { metadata } };
  }
  const a = attempt("one", "split", "a");
  const b = attempt("two", "split", "b");
  const other = [attempt("three", "matrix", "a"), attempt("four", "matrix", "b")];
  const [before, after] = poolRevisions([[a], other, [b]]);
  assert.equal(compareJobs(before!, after!).averages.after.trials, 2);
  assert.throws(() => compareJobs([a], after!), /repetitions/);
  assert.throws(() => poolRevisions([[a], [a]]), /repeated trial/);
  const replay = { ...a, agent_result: { metadata: { ...a.agent_result.metadata, review: {} } } };
  assert.throws(() => poolRevisions([[replay]]), /replay/);
});
