import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { MockLanguageModelV3 } from "ai/test";
import {
  createFixtureSession,
  createSession,
  createTerminalSession,
  stepLimit,
} from "../src/agent.js";
import { hostBash } from "../src/bash.js";

test("interactive Bash starts in the project, returns failures, and limits output", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "shell-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, "input.txt"), "test");
  const run = hostBash(dir);
  assert.deepEqual(await run("cat input.txt; printf error >&2; exit 7", 1000), {
    exitCode: 7,
    stdout: "test",
    stderr: "error",
  });
  const long = await run("printf '%20000s' a; echo END", 1000);
  assert.match(long.stdout, /truncated/);
  assert.ok(long.stdout.endsWith("END\n"));
  assert.ok(long.stdout.length < 12500);
});

test("timeout and cancellation stop child processes", async () => {
  const run = hostBash(".");
  const timeout = await run("sleep 20 | cat", 100);
  assert.equal(timeout.exitCode, 124);
  const controller = new AbortController();
  const work = run("sleep 20", 10000, controller.signal);
  controller.abort();
  assert.match((await work).stderr, /cancelled/);
});

test("automatic approvals never expose host Bash or host files to terminal tasks", async () => {
  const model = new MockLanguageModelV3();
  const { agent } = createSession(".", model, () => false);
  assert.ok(agent.tools?.bash);
  assert.equal(
    await agent.approve!({ toolName: "bash", toolCallId: "1", input: { command: "pwd" } }),
    false,
  );
  assert.equal(createFixtureSession(".", model).agent.tools?.bash, undefined);
  const isolated = createTerminalSession(
    model,
    async () => ({ stdout: "", stderr: "", exitCode: 0 }),
    600,
  );
  assert.deepEqual(Object.keys(isolated.agent.tools!), ["bash"]);
  assert.equal(isolated.agent.maxSteps, 600);
  assert.equal(stepLimit("500"), 500);
  assert.equal(stepLimit("unlimited"), Infinity);
  assert.throws(() => stepLimit("0"));
});

test("host reads are automatic and commands and file mutations require approval", async () => {
  const requested: string[] = [];
  const { agent } = createSession(".", new MockLanguageModelV3(), (call) => {
    requested.push(call.toolName);
    return false;
  });
  assert.match(agent.systemPrompt!, /predict concrete outcomes/);
  for (const toolName of ["readFile", "listFiles", "writeFile", "editFile", "deleteFile", "bash"]) {
    assert.ok(agent.tools?.[toolName]);
    const allowed = await agent.approve!({ toolName, toolCallId: "1", input: {} });
    assert.equal(allowed, ["readFile", "listFiles"].includes(toolName));
  }
  assert.deepEqual(requested, ["writeFile", "editFile", "deleteFile", "bash"]);
});
