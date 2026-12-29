import assert from "node:assert/strict";
import { test } from "node:test";
import { planReview, reviewState, type Snapshot } from "../bench/decisions/review.js";

const snapshot: Snapshot = {
  result: "complete", instruction: "Implement and test", steps: 6,
  messages: [
    { role: "assistant", content: [
      { type: "reasoning", text: "private" },
      { type: "tool-call", toolCallId: "a", toolName: "bash", input: { command: "x".repeat(9000) + " && node test" } },
    ] },
    { role: "tool", content: [
      { type: "tool-result", toolCallId: "a", toolName: "bash", output: { type: "text", value: "assertion failed" } },
    ] },
    { role: "assistant", content: "everything passed" },
  ],
};

test("Strands sees bounded check evidence without self assessments or reasoning", () => {
  const state = reviewState(snapshot);
  assert.ok(state.length < 6600);
  assert.match(state, /Implement and test/);
  assert.match(state, /node test/);
  assert.match(state, /assertion failed/);
  assert.doesNotMatch(state, /private|everything passed/);
});

const answer = (choice: string) => async () => ({
  answers: { review: { choice, probabilities: { [choice]: 0.75 } } },
  usage: { input_tokens: 123 },
});

test("control, non-completions and exhausted budgets never ask the judge", async () => {
  const unexpected = async () => { throw new Error("unexpected call"); };
  assert.equal((await planReview("control", snapshot, 20, unexpected)).reminder, undefined);
  assert.equal((await planReview("weak", snapshot, 1, unexpected)).reminder, undefined);
  assert.equal((await planReview("route", { ...snapshot, result: "stopped" }, 20, unexpected)).reminder, undefined);
});

test("the gate only changes whether the same generic review runs", async () => {
  const always = await planReview("always", snapshot, 10);
  const selected = await planReview("weak", snapshot, 10, answer("review"));
  assert.ok(always.reminder);
  assert.equal(selected.reminder, always.reminder);
  assert.equal(selected.judgeTokens, 123);
  assert.equal((await planReview("weak", snapshot, 10, answer("sufficient"))).reminder, undefined);
});

test("routing selects a fixed verification method, rejecting unexpected judge text", async () => {
  const routed = await planReview("route", snapshot, 10, answer("differential"));
  assert.match(routed.reminder!, /brute-force/);
  await assert.rejects(planReview("route", snapshot, 10, answer("arbitrary")), /Invalid Strands/);
});

test("tuned gate preserves the raw Strands verdict at the lower decision boundary", async () => {
  const judge = (score: number) => async () => ({
    answers: { review: { choice: "sufficient", probabilities: { review: score, sufficient: 1 - score } } },
  });
  assert.equal((await planReview("tuned", snapshot, 9, judge(0.299))).reminder, undefined);
  const decision = await planReview("tuned", snapshot, 9, judge(0.30));
  assert.equal(decision.choice, "sufficient");
  assert.equal(decision.reminder, (await planReview("always", snapshot, 9)).reminder);
  await assert.rejects(planReview("tuned", snapshot, 9, answer("sufficient")), /Missing/);
});
