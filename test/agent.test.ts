import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { simulateReadableStream } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { createSession } from "../src/agent.js";

test("OpenHarness runs tools, respects denied changes and remembers prior turns", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "agent-"));
  t.after(() => rm(root, { recursive: true, force: true }));

  // Script two turns through the actual agent loop without requiring a running model.
  const steps = [
    { toolName: "writeFile", input: { filePath: "note", content: "hello" } },
    { toolName: "readFile", input: { filePath: "note" } },
    null,
    { toolName: "deleteFile", input: { filePath: "note" } },
    null,
  ];
  const model = new MockLanguageModelV3({
    doStream: steps.map((call, index) => ({
      stream: simulateReadableStream({
        chunks: [
          ...(call
            ? [
                {
                  type: "tool-call" as const,
                  toolCallId: String(index),
                  toolName: call.toolName,
                  input: JSON.stringify(call.input),
                },
              ]
            : []),
          {
            type: "finish",
            finishReason: { unified: call ? "tool-calls" : "stop", raw: undefined },
            usage: {
              inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
              outputTokens: { total: 1, text: 1, reasoning: 0 },
            },
          },
        ],
      }),
    })),
  });
  const prompts: string[] = [];
  const session = createSession(root, model, ({ toolName }) => {
    prompts.push(toolName);
    return toolName === "writeFile";
  });

  const results: string[] = [];
  for (const prompt of ["Write a note and read it back", "Delete it"]) {
    for await (const event of session.send(prompt)) {
      if (event.type === "error") throw event.error;
      if (event.type === "tool.done" || event.type === "tool.error") {
        results.push(`${event.toolName} ${event.type}`);
      }
    }
  }
  assert.deepEqual(prompts, ["writeFile", "deleteFile"]);
  assert.deepEqual(results, ["writeFile tool.done", "readFile tool.done", "deleteFile tool.error"]);
  assert.equal(await readFile(join(root, "note"), "utf8"), "hello");
  assert.equal(
    model.doStreamCalls[3]?.prompt.filter((message) => message.role === "user").length,
    2,
  );
});
