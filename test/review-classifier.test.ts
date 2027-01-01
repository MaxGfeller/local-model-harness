import assert from "node:assert/strict";
import { test } from "node:test";
import { classify, ReviewTrace } from "../src/review-classifier.js";
import { historicalCounts } from "../bench/decisions/work-baseline.js";
import { cases } from "../bench/decisions/work-fixtures.js";

test("review input uses only bounded, completed actions and the visible T3 request", () => {
  const trace = new ReviewTrace();
  const action = { toolName: "editFile", input: { filePath: "/Users/private/project/src/file.ts",
    oldString: "token=very-secret", newString: "z".repeat(3000) } };
  trace.observe({ type: "tool.start", toolCallId: "a", ...action });
  trace.observe({ type: "tool.start", toolCallId: "b", toolName: "writeFile", input: { content: "pending" } });
  trace.observe({ type: "tool.start", toolCallId: "c", toolName: "writeFile", input: { content: "failed" } });
  trace.observe({ type: "tool.done", toolCallId: "c", toolName: "writeFile", output: { error: "missing" } });
  trace.observe({ type: "tool.done", toolCallId: "a", toolName: "editFile", output: { response: "unrelated" } });
  const state = trace.state("<t3_code_instructions>hidden</t3_code_instructions><user_request>Save</user_request>");
  assert.match(state, /Save.*file.ts.*redacted/);
  assert.doesNotMatch(state, /private|hidden|pending|failed|secret|unrelated|z{110}/);
  assert.equal(trace.hasActivity, true);
});

test("classify uses only local System One and rejects malformed judge output", async () => {
  for (const [choice, score] of [["sensitive", 0.6], ["constructor", 1], ["bogus", 0.9], ["localized", 2]] as const) {
    const result = classify("test", undefined, async (url, options) => {
      assert.equal(url, "http://127.0.0.1:11434/v1/systemone");
      assert.equal(options?.redirect, "error");
      assert.equal(JSON.parse(String(options?.body)).model, "strands-decider");
      return Response.json({ answers: { work: { choice, probabilities: { [choice]: score } } } });
    });
    if (choice === "sensitive") assert.equal((await result).kind, choice);
    else await assert.rejects(result, /Invalid/);
  }
});

test("replay keeps the historical controls separate from runtime classification", () => {
  const ids = new Set<string>();
  for (const [id, , , ...actions] of cases) {
    assert.ok(!ids.has(id));
    ids.add(id);
    const result = historicalCounts(actions, 1);
    if (["auth-read", "note", "unapplied"].includes(id)) assert.equal(result.hybrid, 0);
    if (["transport", "delete-doc"].includes(id)) assert.equal(result.hybrid, 2);
    if (["failing", "examples", "guide-test"].includes(id)) assert.equal(result.hybrid, 1);
  }
});
