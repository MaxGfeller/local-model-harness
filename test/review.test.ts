import assert from "node:assert/strict";
import { test } from "node:test";
import { reviewRows, summary } from "../bench/decisions/review-report.js";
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

function trials(reviewed: boolean) {
  return Array.from({ length: 8 }, (_, i) => ({
    task_name: "task-" + i,
    task_checksum: "sum-" + i,
    agent_info: { name: "local-model-harness", model_info: { name: "glimmer", provider: "openrouter" } },
    agent_result: { metadata: {
      maxSteps: 500, maxOutputTokens: 4096, elapsedMs: 1500, commands: 1,
      calls: Number(reviewed), output: 100, uncached: 40, usd: null,
      review: { policy: "weak", reminder: reviewed ? "verify" : undefined },
    } },
    verifier_result: { rewards: { reward: Number(i > 0) } },
    reward_valid: true, exception_info: null,
  }));
}

test("paired summaries preserve both directions and missing costs", () => {
  const after = trials(true);
  after[0]!.verifier_result.rewards.reward = 1;
  after[1]!.verifier_result.rewards.reward = 0;
  const records = reviewRows("1", "weak", trials(false), after.reverse());
  const reports = summary([...records, ...records.map(r => ({ ...r, limit: 2048 }))]);
  assert.equal(reports.length, 2);
  assert.equal(reports[0]!.gains, 1);
  assert.equal(reports[0]!.losses, 1);
  assert.equal(reports[0]!.extraUsd, undefined);
  assert.equal(reports[0]!.extraOutput, 800);
});

test("skipping a restored solution cannot silently change its score or spend tokens", () => {
  const after = trials(false);
  assert.equal(reviewRows("1", "weak", trials(false), after)[0]!.extraUsd, 0);
  after[0]!.verifier_result.rewards.reward = 1;
  assert.throws(() => reviewRows("1", "weak", trials(false), after), /did not reproduce/);
  after[0]!.agent_result.metadata.calls = 1;
  assert.throws(() => reviewRows("1", "weak", trials(false), after), /call count/);
});

test("cutoff policies skip completed attempts and unrelated stops", async () => {
  const unexpected = async () => { throw new Error("unexpected call"); };
  const stopped = { ...snapshot, result: "stopped" };
  for (const policy of ["split", "salvage"]) {
    assert.equal((await planReview(policy, snapshot, 8, unexpected)).reminder, undefined);
    assert.equal((await planReview(policy, stopped, 8, unexpected)).reminder, undefined);
  }
  const cut = { ...stopped, repeatedCutoff: true };
  const fixed = await planReview("split", cut, 8, unexpected);
  assert.match(fixed.reminder!, /under 500 tokens/);
  const guided = await planReview("salvage", cut, 8, answer("resume"));
  assert.match(guided.reminder!, /Keep saved work/);
  assert.ok(guided.reminder!.endsWith(fixed.reminder!));
  assert.match((await planReview("salvage", cut, 8, answer("restart"))).reminder!, /smallest missing/);
});

test("the hard suite pairs exactly four distinct tasks independently of the original eight", () => {
  const four = trials(false).slice(0,4);
  assert.equal(reviewRows("1", "weak", four, four, 4).length,4);
  assert.throws(() => reviewRows("1","weak",four,four), /eight|8/);
  const repeated = [...four.slice(1),four[1]!];
  assert.throws(() => reviewRows("1","weak",repeated,repeated,4), /unique/);
});

test("both audit arms ask for identical checks with a different conversation history", async () => {
  const retained = await planReview("audit", snapshot, 8);
  const fresh = await planReview("independent", snapshot, 8);
  assert.equal(retained.freshContext, false);
  assert.equal(fresh.freshContext, true);
  assert.ok(fresh.reminder!.endsWith(retained.reminder!));
  assert.ok(fresh.reminder!.includes(snapshot.instruction));
  assert.doesNotMatch(fresh.reminder!, /everything passed|private/);
  assert.equal((await planReview("independent", snapshot, 1)).reminder, undefined);
});

test("the interaction check extends the retained audit only on completed work", async () => {
  const audit = await planReview("audit", snapshot, 8);
  const interactions = await planReview("interactions", snapshot, 8);
  assert.ok(interactions.reminder!.startsWith(audit.reminder!));
  assert.match(interactions.reminder!, /rules interact.*without piping/);
  assert.ok(!interactions.freshContext);
  const stopped = { ...snapshot, result: "stopped" };
  assert.equal((await planReview("interactions", stopped, 8)).reminder, undefined);
});

test("adaptive replay compares one or two risks only on completed solutions", async () => {
  for (const policy of ["adaptive", "paired"]) {
    const plan = await planReview(policy, snapshot, 8);
    assert.match(plan.reminder!, policy === "adaptive" ? /counterexample/ : /two untested risks/);
    assert.ok(!plan.freshContext);
    assert.equal((await planReview(policy, snapshot, 1)).reminder, undefined);
    assert.equal((await planReview(policy, { ...snapshot, result: "stopped" }, 8)).reminder, undefined);
  }
});

test("a review cap is distinct from an unfinished implementation or spent turn", async () => {
  const capped = { ...snapshot, result: "max_steps", reviewed: true };
  assert.match((await planReview("audit", capped, 8)).reminder!, /Audit the saved/);
  assert.equal((await planReview("audit", { ...capped, reviewed: false }, 8)).reminder, undefined);
  assert.equal((await planReview("audit", capped, 1)).reminder, undefined);
  assert.equal((await planReview("audit", { ...capped, result: "stopped" }, 8)).reminder, undefined);
});

test("the second check keeps history and requires an independent prediction", async () => {
  const result = await planReview("challenge", snapshot, 8);
  assert.match(result.reminder!, /existing callers/);
  assert.match(result.reminder!, /independently predicted/);
  assert.ok(!result.freshContext);
  assert.equal((await planReview("challenge", snapshot, 1)).reminder, undefined);
});
