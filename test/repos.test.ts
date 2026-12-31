import assert from "node:assert/strict";
import { test } from "node:test";
import { exportRepositories, repositoryIds, repositoryTasks } from "../bench/repos/export.js";

test("repository tasks freeze independent development and holdout projects", async () => {
  const tasks = await repositoryTasks();
  assert.equal(tasks.length, 8);
  assert.equal(new Set(tasks.map(t => t.repository)).size, tasks.length);
  assert.equal(new Set(tasks.map(t => t.id)).size, tasks.length);
  assert.equal(tasks.filter(t => t.cohort === "holdout").length, 4);
  for (const task of tasks) {
    assert.match(task.revision, /^[a-f0-9]{40}$/);
    assert.ok(task.packages.length && task.tests.length);
    for (const path of [...task.packages, ...task.tests]) {
      assert.match(path, /^[a-zA-Z0-9_][a-zA-Z0-9_./-]*$/);
      assert.ok(!path.includes(".."));
    }
    assert.ok(task.tests.every(path => path.startsWith("tests/")));
    assert.ok(task.packages.every(path => !path.startsWith("tests")));
  }
});

test("unknown repository requests fail before fetching any tasks", async () => {
  await assert.rejects(exportRepositories("unused", ["click", "unknown"]), /Unknown repository/);
});

test("cohort filters cannot silently cross the holdout boundary", async () => {
  const development = await repositoryIds("development");
  const holdout = await repositoryIds("holdout");
  assert.deepEqual([...development, ...holdout].sort(), (await repositoryIds()).sort());
  await assert.rejects(repositoryIds("development", holdout), /Unknown repository/);
  await assert.rejects(repositoryIds("train"), /cohort/);
  assert.deepEqual(await repositoryIds("holdout", ["rich"]), ["rich"]);
});

test("the coding suite includes every local terminal task exactly once", async () => {
  const { codingIds } = await import("../bench/coding.js");
  const ids = await codingIds();
  assert.equal(ids.length, 20);
  assert.equal(new Set(ids).size, 20);
  for (const task of ["warehouse", "build-cache", "importer", "attrs"]) assert.ok(ids.includes(task));
  await assert.rejects(codingIds(["sheet/journey"]), /Unknown coding task/);
});
