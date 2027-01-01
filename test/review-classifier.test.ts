import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recordShadow } from "../src/review-shadow.js";
import { test } from "node:test";
import { classify, comparePolicies, ReviewTrace } from "../src/review-classifier.js";
import { Evidence } from "../src/verification.js";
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
  assert.equal(trace.shortcut(), undefined);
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

test("shortcuts cannot change the production heuristic and allow for shell writes", async () => {
  const decide = async () => ({ kind: "localized" as const, score: 0.8, ms: 10 });
  const ids = new Set<string>();
  for (const [id, , prompt, ...actions] of cases) {
    assert.ok(!ids.has(id));
    ids.add(id);
    const trace = new ReviewTrace();
    const evidence = new Evidence();
    for (const [i, { toolName, input, output = {} }] of actions.entries()) {
      for (const observer of [trace, evidence]) {
        observer.observe({ type: "tool.start", toolCallId: String(i), toolName, input });
        observer.observe({ type: "tool.done", toolCallId: String(i), toolName, output });
      }
    }
    const result = await comparePolicies(trace, prompt, evidence.substantial, undefined, decide);
    assert.equal(result.strands, 1);
    assert.equal(result.heuristic, evidence.substantial ? 2 : 0);
    if (["auth-read", "note", "unapplied"].includes(id)) assert.equal(result.hybrid, 0);
    if (["transport", "delete-doc"].includes(id)) assert.equal(result.hybrid, 2);
    if (["failing", "examples", "guide-test"].includes(id)) assert.equal(result.hybrid, 1);
  }
});

test("shadow log contains decisions and sanitized failures only", async t => {
  const dir = await mkdtemp(join(tmpdir(), "scope-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const trace = new ReviewTrace();
  await recordShadow(trace, "private request", false, dir, async () => ({
    kind: "exploration", score: 0.7, ms: 1, heuristic: 0, strands: 0, hybrid: 0, shortcut: "exploration",
  }));
  await recordShadow(trace, "private request", true, dir, async () => { throw new Error("private error"); });
  const file = join(dir, "review-shadow.jsonl");
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  const log = await readFile(file, "utf8");
  assert.doesNotMatch(log, /private/);
  const rows = log.trim().split("\n").map(row => JSON.parse(row));
  assert.equal(rows[0].kind, "exploration");
  assert.equal(rows[1].unavailable, true);
  assert.equal(rows[1].heuristic, 2);
});
