import assert from "node:assert/strict";
import { test } from "node:test";
import type { ModelMessage } from "ai";
import { compactReviewHistory } from "../bench/decisions/compact.js";

test("review compaction keeps errors, IDs, instructions and the last two results", () => {
  const stdout = "a".repeat(2000);
  const messages: ModelMessage[] = [
    { role: "user", content: stdout },
    { role: "tool", content: [0, 1, 0, 0].map((exitCode, index) => ({
      type: "tool-result", toolCallId: String(index), toolName: "bash",
      output: { type: "json", value: { exitCode, stdout, stderr: "diagnostics" } },
    })) },
  ];
  const [request, tools] = compactReviewHistory(messages);
  assert.deepEqual(request, messages[0]);
  const original = messages[1]!;
  assert.ok(tools?.role === "tool" && original.role === "tool");
  assert.deepEqual(tools.content.slice(1), original.content.slice(1));
  assert.match(JSON.stringify(tools.content[0]), /shortened.*diagnostics/);
  assert.match(JSON.stringify(tools.content[0]), /"toolCallId":"0"/);
  assert.doesNotMatch(JSON.stringify(original), /shortened/);
});
