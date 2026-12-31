import assert from "node:assert/strict";
import { test } from "node:test";
import { Evidence } from "../src/verification.js";

test("criteria are bounded, per turn, and are never accepted as work", () => {
  const evidence = new Evidence();
  function plan(criteria: string[]) {
    evidence.observe({ type: "tool.done", toolCallId: "p", toolName: "plan", output: { criteria } });
  }
  plan(["Keep order", "Preserve old output on failure"]);
  assert.equal(evidence.criteria.count, 2);
  assert.equal(evidence.worked, false);
  plan(["x".repeat(161)]);
  assert.equal(evidence.criteria.count, 2);
  plan(["New\\nrequirement"]);
  assert.doesNotMatch(evidence.criteria.reminder(), /Keep order/);
  assert.equal(new Evidence().criteria.count, 0);
});

test("failed checks, plan changes and later edits invalidate coverage", () => {
  const e = new Evidence();
  const begin = () => e.observe({ type: "tool.start", toolCallId: "v", toolName: "verify", input: {} });
  const finish = (exitCode = 0) => e.observe({
    type: "tool.done", toolName: "verify", toolCallId: "v", output: { covers: [1, 1, 9], exitCode },
  });
  e.criteria.replace({ criteria: ["test"] });
  begin();
  finish();
  assert.equal(e.criteria.complete, true);
  begin();
  finish(1);
  assert.equal(e.criteria.complete, false);
  begin();
  e.observe({ type: "tool.done", toolName: "editFile", toolCallId: "w", output: {} });
  finish();
  assert.equal(e.criteria.complete, false);
  begin();
  finish();
  e.criteria.replace({ criteria: ["other"] });
  assert.equal(e.criteria.complete, false);
});
