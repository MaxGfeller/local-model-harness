import assert from "node:assert/strict";
import { test } from "node:test";
import { runTask } from "../bench/run.js";
import type { Task } from "../bench/scenario.js";

// Exercise the real streaming provider and session without a model or network.
function reply(delta: object, finish: string) {
  const frame = {
    id: "sample",
    object: "chat.completion.chunk",
    model: "test",
    choices: [{ index: 0, delta, finish_reason: finish }],
    usage: {
      prompt_tokens: 150,
      completion_tokens: 24,
      prompt_tokens_details: { cached_tokens: 40 },
    },
  };
  return new Response("data: " + JSON.stringify(frame) + "\n\ndata: [DONE]\n\n", {
    headers: { "content-type": "text/event-stream" },
  });
}

const fixture: Task = {
  id: "test",
  files: { "index.js": "export function run(x) { return x; }" },
  turns: [
    { prompt: "Double x", checks: [["hidden double", 3, 6]] },
    { prompt: "Keep the existing behavior", checks: [["hidden second", 7, 14]] },
  ],
};

const config = { model: "test", provider: "ollama" as const, timeoutSeconds: 5 };

test("runs a scripted edit and grades both turns without exposing hidden checks", async (t) => {
  const prompts: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: unknown, init: RequestInit) => {
    prompts.push(String(init.body));
    if (prompts.length > 1) return reply({ content: "Done" }, "stop");
    return reply(
      {
        tool_calls: [
          {
            index: 0,
            id: "change",
            type: "function",
            function: {
              name: "editFile",
              arguments: JSON.stringify({
                filePath: "index.js",
                oldString: "return x;",
                newString: "return x * 2;",
              }),
            },
          },
        ],
      },
      "tool_calls",
    );
  });

  const result = await runTask(fixture, config);
  assert.equal(result.status, "pass");
  assert.deepEqual(result.changed, ["index.js"]);
  assert.equal(result.calls.length, 3);
  assert.equal(result.uncached, 330);
  assert.equal(result.output, 72);
  assert.deepEqual(
    result.turns.map((turn) => turn.passed),
    [1, 1],
  );
  assert.doesNotMatch(prompts.join(""), /hidden double|hidden second/);
  assert.match(prompts.at(-1)!, /Double x/);
});

test("a confident answer with no working change fails in a fresh workspace", async (t) => {
  t.mock.method(globalThis, "fetch", async () => reply({ content: "Done" }, "stop"));
  const result = await runTask(fixture, config);
  assert.equal(result.status, "fail");
  assert.equal(result.turns[0]?.passed, 0);
  assert.deepEqual(result.changed, []);
});

test("the same scripted read sends a smaller page to the model in compact mode", async (t) => {
  const task: Task = {
    id: "large-read",
    files: {
      "index.js": "export function run() { return 42; }",
      "log.txt": "entry\n".repeat(500) + "last row",
    },
    turns: [{ prompt: "Check log.txt", checks: [["unchanged", null, 42]] }],
  };
  const prompts: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: unknown, init: RequestInit) => {
    prompts.push(String(init.body));
    if (prompts.length % 2 === 0) return reply({ content: "Done" }, "stop");
    return reply(
      {
        tool_calls: [
          {
            index: 0,
            id: "read",
            type: "function",
            function: { name: "readFile", arguments: JSON.stringify({ filePath: "log.txt" }) },
          },
        ],
      },
      "tool_calls",
    );
  });
  const standard = await runTask(task, { ...config, toolOutput: "standard" });
  const compact = await runTask(task, { ...config, toolOutput: "compact" });
  assert.equal(standard.status, "pass");
  assert.equal(compact.status, "pass");
  assert.equal(prompts[0], prompts[2]);
  assert.match(prompts[1]!, /last row/);
  assert.doesNotMatch(prompts[3]!, /last row/);
  assert.match(prompts[3]!, /offset=121/);
  assert.ok(compact.actions[0]!.resultBytes! < standard.actions[0]!.resultBytes! / 2);
});

test("hosted inference uses the selected per-call limit", async (t) => {
  const { outputLimit } = await import("../src/model.js");
  assert.throws(() => outputLimit("-1"));
  const previous = process.env;
  process.env = { ...previous, HARNESS_MAX_OUTPUT_TOKENS: "8192", OPENROUTER_API_KEY: "fake" };
  t.after(() => { process.env = previous; });
  let limit = 0;
  t.mock.method(globalThis, "fetch", async (_url: unknown, init: RequestInit) => {
    limit = JSON.parse(String(init.body)).max_tokens;
    return reply({ content: "Done" }, "stop");
  });
  const hosted = { ...config, provider: "openrouter" as const };
  await runTask(fixture, hosted);
  assert.equal(limit, 4096);
  await runTask(fixture, { ...hosted, maxOutputTokens: outputLimit() });
  assert.equal(limit, 8192);
});

test("an interrupted streamed command cannot reach the runner or be replayed on recovery", async (t) => {
  const { createModel } = await import("../src/model.js");
  const { createTerminalSession } = await import("../src/agent.js");
  const { Evidence, sendTurn } = await import("../src/verification.js");
  const requests: string[] = [];
  const commands: string[] = [];

  t.mock.method(globalThis, "fetch", async (_url: unknown, init: RequestInit) => {
    requests.push(String(init.body));
    if (requests.length > 3) return reply({ content: "Done" }, "stop");
    // The SDK returns malformed JSON as a tool error and can keep going.
    // A later response cutoff with no tool call must use the harness fallback.
    if (requests.length === 2) return reply({ content: "Checking the" }, "length");
    const partial = requests.length === 1;
    const args = partial ? '{"command":"unfinished' : JSON.stringify({ command: "pwd" });
    return reply({
      tool_calls: [{
        index: 0,
        id: "call-" + requests.length,
        type: "function",
        function: { name: "bash", arguments: args },
      }],
    }, partial ? "length" : "tool_calls");
  });

  const model = createModel("ollama", "test");
  const session = createTerminalSession(model, async (command) => {
    commands.push(command);
    return { stdout: "/app", stderr: "", exitCode: 0 };
  }, 5);
  const evidence = new Evidence();
  for await (const event of sendTurn(session, "Check the directory", evidence)) {
    if (event.type === "error") throw event.error;
    if (event.type === "done") assert.equal(event.result, "complete");
  }
  assert.deepEqual(commands, ["pwd"]);
  assert.equal(requests.length, 4);
  assert.match(requests[1]!, /Invalid input for tool bash/);
  assert.match(requests[2]!, /output limit/);
  assert.equal(evidence.reminded, true);
});

test("provider-default streaming exposes repetitive reasoning and preserves the next action", async t => {
  const { createModel } = await import("../src/model.js");
  const { createTerminalSession } = await import("../src/agent.js");
  const { LoopDetector } = await import("../src/loop-detector.js");
  const detector = new LoopDetector();
  const alerts = [];
  let requests = 0;
  let commands = 0;
  t.mock.method(globalThis, "fetch", async (_url: unknown, init: RequestInit) => {
    assert.equal("max_tokens" in JSON.parse(String(init.body)), false);
    if (++requests > 1) return reply({ content: "Done" }, "stop");
    return reply({
      reasoning: "A repeated simulated thought. ".repeat(40),
      tool_calls: [{
        index: 0, id: "check", type: "function",
        function: { name: "bash", arguments: JSON.stringify({ command: "test -f result" }) },
      }],
    }, "tool_calls");
  });
  const model = createModel("openrouter", "test", {
    maxOutputTokens: null, gateway: { baseURL: "https://example.invalid", apiKey: "fake" },
  });
  const session = createTerminalSession(model, async () => {
    commands++;
    return { exitCode: 0, stdout: "", stderr: "" };
  }, 4);
  for await (const event of session.send("check")) {
    if (event.type === "error") throw event.error;
    const kind = detector.observe(event);
    if (kind) alerts.push(kind);
  }
  assert.deepEqual(alerts, ["reasoning"]);
  assert.equal(commands, 1);
  assert.equal(requests, 2);
});

test("a literal NUL in a command is recoverable before it reaches the runner", async t => {
  const { createModel } = await import("../src/model.js");
  const { createTerminalSession } = await import("../src/agent.js");
  const requests: string[] = [];
  const commands: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: unknown, init: RequestInit) => {
    requests.push(String(init.body));
    if (requests.length > 2) return reply({ content: "Done" }, "stop");
    const command = requests.length === 1 ? "printf 'a\0b'" : "printf 'a\\0b'";
    return reply({ tool_calls: [{
      index: 0, id: "command-" + requests.length, type: "function",
      function: { name: "bash", arguments: JSON.stringify({ command }) },
    }] }, "tool_calls");
  });
  const session = createTerminalSession(createModel("ollama", "test"), async command => {
    commands.push(command);
    return { exitCode: 0, stdout: "", stderr: "" };
  }, 3);
  for await (const event of session.send("Check binary input")) {
    if (event.type === "error") throw event.error;
  }
  assert.match(requests[1]!, /literal NUL/);
  assert.deepEqual(commands, ["printf 'a\\0b'"]);
});
