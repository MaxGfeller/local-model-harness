import assert from "node:assert/strict";
import { test } from "node:test";
import { strandsReminder, reminder, type Decision } from "../src/strands.js";
import { simulateReadableStream, wrapLanguageModel } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { createFixtureSession, createSession, createTerminalSession } from "../src/agent.js";
import { Evidence, finalReminder, sendTurn } from "../src/verification.js";

function scripted(names: string[], command = "check") {
  return new MockLanguageModelV3({
    doStream: names.map((name, i) => ({
      stream: simulateReadableStream({
        chunks: [
          ...(name && name !== "length" ? [{
            type: "tool-call" as const, toolCallId: String(i), toolName: name,
            input: JSON.stringify({ command }),
          }] : []),
          {
            type: "finish",
            finishReason: { unified: name === "length" ? "length" : name ? "tool-calls" : "stop", raw: undefined },
            usage: {
              inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
              outputTokens: { total: 1, text: 1, reasoning: 0 },
            },
          },
        ],
      }),
    })),
  });
}

test("recovery respects cancellation and normal completion", async () => {
  for (const reason of ["length", ""]) {
    const model = scripted([reason]);
    const controller = new AbortController();
    const session = createTerminalSession(model, async () => assert.fail(), 500);
    const evidence = new Evidence();
    for await (const event of sendTurn(session, "Fix it", evidence, controller.signal)) {
      if (event.type === "step.done" && reason === "length") controller.abort();
    }
    assert.equal(evidence.reminded, false);
  }
});

test("a continuation reports a single turn with both calls counted", async () => {
  const model = scripted(["length", ""]);
  const session = createTerminalSession(model, async () => assert.fail(), 500);
  const events = [];
  for await (const event of sendTurn(session, "Fix", new Evidence())) {
    if (event.type === "turn.done" || event.type === "turn.start" || event.type === "done") {
      events.push(event.type);
      if (event.type === "turn.done") assert.equal(event.usage.outputTokens, 2);
      if (event.type === "done") {
        assert.equal(event.result, "complete");
        assert.equal(event.totalUsage.inputTokens, 2);
      }
    }
  }
  assert.deepEqual(events, ["turn.start", "done", "turn.done"]);
});

test("declining a real OpenHarness approval suppresses recovery", async () => {
  const model = scripted(["bash", "length"]);
  const session = createSession(".", model, () => false, 500);
  const evidence = new Evidence();
  for await (const event of sendTurn(session, "Check", evidence)) {
    if (event.type === "error") throw event.error;
  }
  assert.equal(evidence.declined, true);
  assert.equal(evidence.reminded, false);
});

test("elastic switches budgets only after a length stop and resets on the next turn", async () => {
  const initial = scripted(["", "length", ""]);
  const recoveryModel = scripted(["bash", "", "", ""]);
  const session = createTerminalSession(initial, async () => ({
    exitCode: 0, stdout: "", stderr: "",
  }), 5);
  const completed: number[] = [];
  for (const prompt of ["Ask", "Change", "Follow up"]) {
    const events = sendTurn(session, prompt, new Evidence(), undefined, { recoveryModel });
    for await (const event of events) {
      if (event.type === "error") throw event.error;
      if (event.type === "turn.done") completed.push(event.turnNumber);
    }
  }
  assert.deepEqual(completed, [1, 2, 3]);
  assert.equal(initial.doStreamCalls.length, 3);
  assert.equal(recoveryModel.doStreamCalls.length, 3);
  assert.match(JSON.stringify(recoveryModel.doStreamCalls[0]?.prompt), /Change.*output limit/);
  assert.match(JSON.stringify(initial.doStreamCalls[2]?.prompt), /Follow up/);
});

test("Strands sees only the latest tool block and inserts one stable advisory at threshold", async () => {
  const base = scripted([...Array(12).fill("bash"), ""]);
  const states: string[] = [];
  const decisions: Decision[] = [];
  const model = wrapLanguageModel({
    model: base,
    middleware: strandsReminder("example", 0.8, async state => {
      states.push(state);
      return states.length === 1 ? 0.79 : 0.8;
    }, d => decisions.push(d)),
  });
  let count = 0;
  const session = createTerminalSession(model, async () => ({
    exitCode: 1, stdout: "result-" + ++count, stderr: "token=private",
  }), 13);
  for await (const event of sendTurn(session, "secret task", new Evidence())) {
    if (event.type === "error") throw event.error;
  }
  assert.deepEqual(decisions.map(d => [d.step, d.sent]), [[5, false], [10, true]]);
  assert.match(states[1]!, /6[.] bash check -> exit 1 result-6/);
  assert.doesNotMatch(states[1]!, /private|secret task|result-5/);
  assert.equal(count, 12);
  base.doStreamCalls.forEach(({ prompt }, i) => {
    const notes = prompt.filter(m => JSON.stringify(m).includes(reminder));
    assert.equal(notes.length, Number(i >= 10));
    if (notes.length) assert.equal(prompt.indexOf(notes[0]!), base.doStreamCalls[9]!.prompt.length + 2);
  });
});

test("a failed local decision leaves Glimmer free to finish", async () => {
  const base = scripted([...Array(5).fill("bash"), ""]);
  const decisions: Decision[] = [];
  const model = wrapLanguageModel({
    model: base,
    middleware: strandsReminder("task", 0.8, async () => { throw new Error("offline"); }, d => decisions.push(d)),
  });
  const session = createTerminalSession(model, async () => ({ exitCode: 0, stdout: "", stderr: "" }), 6);
  for await (const event of session.send("work")) if (event.type === "error") throw event.error;
  assert.equal(decisions[0]?.score, null);
  assert.equal(base.doStreamCalls.length, 6);
  assert.ok(!JSON.stringify(base.doStreamCalls).includes(reminder));
});

test("small-write recovery follows a second truncation and shares the remaining budget", async () => {
  for (const { script, budget, expectedCalls, continuations } of [
    { script: ["length", ""], budget: 50, expectedCalls: 2, continuations: 1 },
    { script: ["length", "length", ""], budget: 3, expectedCalls: 2, continuations: 1 },
    { script: ["length", "length"], budget: 50, expectedCalls: 2, continuations: 1 },
    { script: ["bash", "length", "length", "length"], budget: 50, expectedCalls: 4, continuations: 2 },
    { script: ["bash", "length", "length", "bash", ""], budget: 5, expectedCalls: 5, continuations: 2 },
    { script: ["length", "bash", "length", ...Array(9).fill("bash")], budget: 50, expectedCalls: 11, continuations: 2 },
  ]) {
    const model = scripted(script);
    const run = async () => ({ exitCode: 0, stdout: "saved", stderr: "" });
    const session = createTerminalSession(model, run, budget);
    const evidence = new Evidence();
    const steps = [];
    for await (const event of sendTurn(session, "Implement it", evidence)) {
      if (event.type === "error") throw event.error;
      if (event.type === "step.start") steps.push(event.stepNumber);
      if (event.type === "done") assert.equal(event.totalUsage.outputTokens, expectedCalls);
    }
    assert.equal(evidence.continuations, continuations);
    assert.deepEqual(steps, Array.from({ length: expectedCalls }, (_, i) => i + 1));
    assert.match(JSON.stringify(model.doStreamCalls[script.indexOf("length") + 1]?.prompt), /Implement it.*output limit/);
    if (continuations === 2) assert.match(JSON.stringify(model.doStreamCalls.at(-1)?.prompt), /under 500 tokens/);
  }
});

test("checks share the original step budget and stop after two reviews", async () => {
  for (const { script, budget, auditAt, calls } of [
    { script: [""], budget: 500, auditAt: null, calls: 1 },
    { script: ["bash", ""], budget: 3, auditAt: null, calls: 2 },
    { script: ["bash", "", "bash", ""], budget: 4, auditAt: 2, calls: 4 },
    { script: ["bash", "length", "", "length"], budget: 500, auditAt: 3, calls: 4 },
    { script: ["bash", "length", "length", ""], budget: 500, auditAt: null, calls: 4 },
    { script: ["bash", "", ...Array(17).fill("bash")], budget: 500, auditAt: 2, calls: 18 },
  ]) {
    const model = scripted(script);
    const run = async () => ({ exitCode: 0, stdout: "saved", stderr: "" });
    const session = createTerminalSession(model, run, budget);
    const evidence = new Evidence();
    const steps = [];
    let completions = 0;
    for await (const event of sendTurn(session, "Implement it", evidence)) {
      if (event.type === "error") throw event.error;
      if (event.type === "step.start") steps.push(event.stepNumber);
      if (event.type === "done") {
        completions++;
        assert.equal(event.totalUsage.outputTokens, calls);
      }
    }
    assert.equal(completions, 1);
    assert.deepEqual(steps, Array.from({ length: calls }, (_, i) => i + 1));
    assert.equal(evidence.auditing, auditAt !== null);
    const prompts = model.doStreamCalls.map(call => JSON.stringify(call.prompt));
    assert.equal(prompts.findIndex(p => p.includes("Compare the saved work")), auditAt ?? -1);
    if (calls === 18) {
      assert.equal(evidence.review, "final");
      assert.deepEqual(model.doStreamCalls[10]?.prompt.at(-1)?.content, [{ type: "text", text: finalReminder }]);
    }
    if (auditAt !== null) assert.match(prompts[auditAt]!, /Implement it.*saved.*counterexample/);
  }
});

test("audit respects denial and cancellation before sending a second request", async () => {
  for (const cancel of [false, true]) {
    const model = scripted(["bash", ""]);
    const abort = new AbortController();
    const session = createTerminalSession(model, async () => {
      if (!cancel) throw new Error("ToolDeniedError: denied");
      return { exitCode: 0, stdout: "saved", stderr: "" };
    }, 500);
    const evidence = new Evidence();
    for await (const event of sendTurn(session, "Fix", evidence, abort.signal)) {
      if (event.type === "error") throw event.error;
      if (cancel && event.type === "step.done" && event.stepNumber === 2) abort.abort();
    }
    assert.equal(evidence.declined, !cancel);
    assert.equal(evidence.auditing, false);
    assert.equal(model.doStreamCalls.length, 2);
  }
});

test("requests with and without explicit specs use the same caller review", async () => {
  for (const request of ["Follow docs/spec.md", "Improve error messages"]) {
    const model = scripted(["bash", "", "", ""]);
    const session = createTerminalSession(model, async () => ({
      exitCode: 0, stdout: "Follow README.md", stderr: "",
    }), 8);
    assert.match(session.agent.systemPrompt!, /predict concrete outcomes/);
    for await (const event of sendTurn(session, request, new Evidence())) {
      if (event.type === "error") throw event.error;
    }
    assert.match(JSON.stringify(model.doStreamCalls[2]?.prompt.at(-1)), /counterexample/);
    assert.deepEqual(model.doStreamCalls[3]?.prompt.at(-1)?.content, [{ type: "text", text: finalReminder }]);
    assert.equal(model.doStreamCalls.length, 4);
  }
});

test("paired captures stop before the automatic review", async () => {
  const model = scripted(["bash", ""]);
  const session = createTerminalSession(model, async () => ({ exitCode: 0, stdout: "", stderr: "" }));
  const evidence = new Evidence();
  for await (const event of sendTurn(session, "Implement", evidence, undefined, { captureBeforeReview: true })) {
    if (event.type === "error") throw event.error;
  }
  assert.equal(evidence.worked, true);
  assert.equal(evidence.auditing, false);
  assert.equal(model.doStreamCalls.length, 2);
});

test("file-only sessions cannot start an executable review after a write", async () => {
  const model = scripted([""]);
  const session = createFixtureSession(".", model);
  const evidence = new Evidence();
  evidence.observe({ type: "tool.done", toolName: "writeFile", toolCallId: "1", output: {} });
  for await (const event of sendTurn(session, "Update", evidence)) {
    if (event.type === "error") throw event.error;
  }
  assert.equal(evidence.worked, true);
  assert.equal(evidence.auditing, false);
  assert.equal(model.doStreamCalls.length, 1);
});

test("approval denial inside a review suppresses the final check", async () => {
  const model = scripted(["bash", "", "bash", ""]);
  let commands = 0;
  const session = createTerminalSession(model, async () => {
    if (++commands === 2) throw new Error("ToolDeniedError: denied");
    return { exitCode: 0, stdout: "saved", stderr: "" };
  });
  const evidence = new Evidence();
  for await (const event of sendTurn(session, "Update", evidence)) {
    if (event.type === "error") throw event.error;
  }
  assert.ok(evidence.declined);
  assert.equal(evidence.review, "caller");
  assert.equal(model.doStreamCalls.length, 4);
});

test("Strands sees the original request after recovery and only classifies once", async t => {
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, options: RequestInit) => {
    requests.push(JSON.parse(String(options.body)).state);
    return Response.json({ answers: { work: { choice: "localized", probabilities: { localized: 1 } } } });
  });
  const model = scripted(["bash", "length", "", "", ""], "true");
  const session = createSession(".", model, () => true, 5);
  const evidence = new Evidence();
  for await (const event of sendTurn(session, "Original request", evidence)) {
    if (event.type === "error") throw event.error;
    if (event.type === "done") assert.equal(event.result, "complete");
  }
  assert.equal(requests.length, 1);
  assert.equal(JSON.parse(requests[0]!).request, "Original request");
  assert.match(requests[0]!, /exit 0 true/);
  assert.equal(model.doStreamCalls.length, 5);
  assert.equal(evidence.review, "summary");
  assert.doesNotMatch(JSON.stringify(session.messages), /Strands|Audit the saved solution/);
});
