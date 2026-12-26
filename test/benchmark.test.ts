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
