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
