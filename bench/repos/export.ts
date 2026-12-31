import { existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

export interface RepositoryTask {
  id: string;
  repository: string;
  revision: string;
  commits?: number;
  cohort: "development" | "holdout";
  packages: string[];
  tests: string[];
  request: string;
}

export async function repositoryTasks(): Promise<RepositoryTask[]> {
  return JSON.parse(await readFile("bench/repos/tasks.json", "utf8"));
}

// Select cohorts offline, before downloading snapshots or starting Harbor.
export async function repositoryIds(cohort?: string, selected?: string[]) {
  if (cohort !== undefined && cohort !== "development" && cohort !== "holdout") {
    throw new Error("Use --cohort development or holdout.");
  }
  const tasks = await repositoryTasks();
  const ids = tasks.filter(t => !cohort || t.cohort === cohort).map(t => t.id);
  for (const name of selected ?? []) {
    if (!ids.includes(name)) throw new Error("Unknown repository task for this selection: " + name);
  }
  return selected?.length ? selected : ids;
}

// Pin an upstream change and its starting revision. Never copy a checkout, credentials,
// repository history or the upstream solution into the agent's build context.
async function exportTask(task: RepositoryTask, target: string) {
  const cache = resolve("bench-results/upstream", task.id);
  await mkdir(cache, { recursive: true });
  function git(...args: string[]) {
    return execFileSync("git", args, { cwd: cache, encoding: "utf8", stdio: "pipe" }).trim();
  }
  // Reinitializing a populated cache rewrites config and races with parallel rounds.
  if (!existsSync(join(cache, "HEAD"))) git("init", "--bare", "--quiet");
  const fix = task.revision;
  const count = task.commits ?? 1;
  const ref = "refs/tasks/" + fix;
  if (!git("for-each-ref", "--format=%(objectname)", ref)) {
    git("fetch", "--quiet", "--no-tags", "--depth=" + (count + 1),
      "https://github.com/" + task.repository + ".git", fix + ":" + ref);
  }
  const parent = git("rev-parse", fix + "~" + count);

  const directory = resolve(target, task.id);
  for (const name of ["environment", "solution", "tests"]) await mkdir(join(directory, name), { recursive: true });
  const write = (name: string, content: string) => writeFile(join(directory, name), content);
  function archive(name: string, revision: string, ...paths: string[]) {
    git("archive", "--format=tar", "--output=" + join(directory, name), revision, "--", ...paths);
  }

  archive("environment/base.tar", parent);
  archive("solution/packages.tar", fix, ...task.packages);
  // Restore the unmodified project around the candidate source. Only the
  // test tree comes from the later revision, including its helper files.
  archive("tests/project.tar", parent, ".", ":!tests", ...task.packages.map(p => ":!" + p));
  archive("tests/tests.tar", fix, "tests");

  const node = task.tests[0]!.endsWith(".js");
  const runner = node ? "jest --config '{}' --runInBand --runTestsByPath" : "python -m pytest -q";
  const existing = new Set(git("ls-tree", "-r", "--name-only", parent, "tests").split("\n"));
  const publicTests = task.tests.filter(name => existing.has(name));
  const dockerfile = await readFile("bench/repos/" + (node ? "node" : "python") + ".Dockerfile", "utf8");
  await write("environment/Dockerfile", dockerfile + "ADD base.tar /app/\n");
  await write("environment/docker-compose.yaml", "services:\n  main:\n    network_mode: none\n");
  await write("task.toml", `schema_version = "1.4"
[metadata]
category = "software-engineering"
[agent]
timeout_sec = 900
[verifier]
timeout_sec = 120
[environment]
cpus = 1
memory_mb = 1536
`);
  await write("instruction.md", [
    "Work in the existing " + task.repository + " checkout in /app.",
    task.request,
    "Only changes under " + task.packages.join(" and ") + " are submitted. Keep existing behavior outside this request.",
    "Run the relevant tests and check the new behavior. The environment is offline. Public tests can be run with:",
    runner + " " + publicTests.join(" "),
  ].join("\n\n") + "\n");

  await write("solution/solve.sh", `#!/bin/bash
set -eu
cd /app
rm -rf -- ${task.packages.join(" ")}
tar -xf /solution/packages.tar
`);
  await write("tests/test.sh", `#!/bin/bash
set -eu
mkdir -p /logs/verifier
echo 0 >/logs/verifier/reward.txt
grade=$(mktemp -d)
cd "$grade"
tar -xf /tests/project.tar
tar -xf /tests/tests.tar
cd /app
` + task.packages.map(p => `cp -a --parents ${p} "$grade"\n`).join("") + `cd "$grade"
export PYTHONPATH="$PWD/src:$PWD"
if timeout 105 ${runner} ${task.tests.join(" ")}; then
  echo 1 >/logs/verifier/reward.txt
fi
`);
}

export async function exportRepositories(target: string, selected?: string[]) {
  const ids = await repositoryIds(undefined, selected);
  for (const task of await repositoryTasks()) {
    if (ids.includes(task.id)) await exportTask(task, target);
  }
}
