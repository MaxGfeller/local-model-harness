import assert from "node:assert/strict";
import { test } from "node:test";
import { strandsReminder, reminder, type Decision } from "../src/strands.js";
import { simulateReadableStream, wrapLanguageModel } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { createFixtureSession, createSession, createTerminalSession } from "../src/agent.js";
import { defaultProfile, fixtureProfile } from "../src/profile.js";
import { Evidence, hasTarget, sendTurn } from "../src/verification.js";

function scripted(names: string[], inputs: unknown[] = []) {
  return new MockLanguageModelV3({
    doStream: names.map((name, i) => ({
      stream: simulateReadableStream({
        chunks: [
          ...(name && name !== "length" ? [{
            type: "tool-call" as const, toolCallId: String(i), toolName: name,
            input: JSON.stringify(inputs[i] ?? { command: "check" }),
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

test("one verification reminder reuses messages and the original budget", async () => {
  for (const budget of [3, 4]) {
    const model = scripted(["bash", "", "verify", ""]);
    const session = createTerminalSession(model, async () => ({
      exitCode: 0, stdout: "", stderr: "",
    }), budget, "verify");
    const evidence = new Evidence();
    const steps = [];
    for await (const event of sendTurn(session, "Update", evidence, undefined, "verify")) {
      if (event.type === "error") throw event.error;
      if (event.type === "step.start") steps.push(event.stepNumber);
    }
    assert.deepEqual(steps, budget === 3 ? [1, 2] : [1, 2, 3, 4]);
    assert.equal(evidence.reminded, budget === 4);
    assert.equal(evidence.status, budget === 3 ? "none" : "passed");
    if (budget === 4) assert.match(JSON.stringify(model.doStreamCalls[2]?.prompt), /Update.*Harness reminder/);
  }
});

test("only a successful check after the last potential mutation counts", () => {
  const evidence = new Evidence();
  function done(toolName: string, exitCode: number) {
    evidence.observe({ type: "tool.done", toolName, toolCallId: toolName, output: { exitCode } });
  }
  done("verify", 0);
  done("readFile", 0);
  assert.equal(evidence.status, "passed");
  done("editFile", 0);
  assert.equal(evidence.status, "none");
  done("verify", 124);
  assert.equal(evidence.status, "failed");
  evidence.observe({ type: "tool.error", toolCallId: "no", toolName: "verify", error: "ToolDeniedError: denied" });
  assert.equal(evidence.declined, true);
});

test("review is a single bounded second pass on an unchanged baseline prompt", async () => {
  const model = scripted(["bash", "", ...Array(7).fill("bash")]);
  const execute = async () => ({ exitCode: 0, stdout: "", stderr: "" });
  const session = createTerminalSession(model, execute, 500, "review");
  const control = createTerminalSession(model, execute, 500, "baseline");
  assert.equal(session.agent.systemPrompt, control.agent.systemPrompt);
  assert.deepEqual(Object.keys(session.agent.tools!), Object.keys(control.agent.tools!));
  const evidence = new Evidence();
  for await (const event of sendTurn(session, "Fix it", evidence, undefined, "review")) {
    if (event.type === "error") throw event.error;
  }
  assert.equal(model.doStreamCalls.length, 8);
  assert.equal(evidence.reminded, true);
  assert.match(JSON.stringify(model.doStreamCalls[2]?.prompt), /counterexample/);
});

test("only an explicit length stop triggers one recovery within the remaining budget", async () => {
  for (const variant of ["baseline", "recover", "literal", "consumer", "lean"] as const) {
    for (const budget of [2, 3]) {
      const model = scripted(["length", "length", ""]);
      const session = createTerminalSession(model, async () => assert.fail("unexpected execution"), budget, variant);
      const evidence = new Evidence();
      for await (const event of sendTurn(session, "Fix it", evidence, undefined, variant)) {
        if (event.type === "error") throw event.error;
      }
      const retry = variant !== "baseline" && budget === 3;
      assert.equal(evidence.reminded, retry);
      assert.equal(model.doStreamCalls.length, retry ? 2 : 1);
      if (retry) assert.match(JSON.stringify(model.doStreamCalls[1]?.prompt), /Fix it.*output limit/);
    }
  }
});

test("recovery respects cancellation and normal completion", async () => {
  for (const reason of ["length", ""]) {
    const model = scripted([reason]);
    const controller = new AbortController();
    const session = createTerminalSession(model, async () => assert.fail(), 500, "recover");
    const evidence = new Evidence();
    for await (const event of sendTurn(session, "Fix it", evidence, controller.signal, "recover")) {
      if (event.type === "step.done" && reason === "length") controller.abort();
    }
    assert.equal(evidence.reminded, false);
  }
});

test("a continuation reports a single turn with both calls counted", async () => {
  const model = scripted(["length", ""]);
  const session = createTerminalSession(model, async () => assert.fail(), 500, "recover");
  const events = [];
  for await (const event of sendTurn(session, "Fix", new Evidence(), undefined, "recover")) {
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
  const session = createSession(".", model, () => false, 500, "recover");
  const evidence = new Evidence();
  for await (const event of sendTurn(session, "Check", evidence, undefined, "recover")) {
    if (event.type === "error") throw event.error;
  }
  assert.equal(evidence.declined, true);
  assert.equal(evidence.reminded, false);
});

test("the default changes no initial tools or instructions in either environment", () => {
  assert.equal(defaultProfile, "split");
  const model = scripted([]);
  const run = async () => ({ exitCode: 0, stdout: "", stderr: "" });
  for (const make of [
    (variant: "split" | "recover" | "baseline" | "literal" | "consumer" | "crosscheck") => createTerminalSession(model, run, 500, variant),
    (variant: "split" | "recover" | "baseline" | "literal" | "consumer" | "crosscheck") => createSession(".", model, () => false, 500, variant),
  ]) {
    const original = make("baseline").agent;
    const candidate: typeof original = make(defaultProfile).agent;
    assert.equal(candidate.systemPrompt, original.systemPrompt);
    assert.deepEqual(Object.keys(candidate.tools!), Object.keys(original.tools!));
    assert.equal(candidate.maxSteps, original.maxSteps);

    const literal = make("literal").agent;
    assert.deepEqual(Object.keys(literal.tools!), Object.keys(original.tools!));
    assert.ok(literal.systemPrompt?.startsWith(original.systemPrompt!));
    assert.match(literal.systemPrompt!, /Check the saved artifact/);
    const crosscheck = make("crosscheck").agent;
    assert.deepEqual(Object.keys(crosscheck.tools!), Object.keys(original.tools!));
    assert.match(crosscheck.systemPrompt!, /independent calculation/);
    const consumer = make("consumer").agent;
    assert.deepEqual(Object.keys(consumer.tools!), Object.keys(original.tools!));
    assert.match(consumer.systemPrompt!, /intended permissions/);
  }
});

test("progress allows separated cutoffs but stops on consecutive ones or an exhausted budget", async () => {
  for (const { script, budget, retries } of [
    { script: ["length", "length"], budget: 20, retries: 1 },
    { script: ["length", "bash", "length"], budget: 4, retries: 1 },
    { script: ["length", "bash", "length", "bash", ""], budget: 5, retries: 2 },
    { script: ["length", "bash", "length", "bash", "length", "bash", "length"], budget: 500, retries: 3 },
  ]) {
    const model = scripted(script);
    const session = createTerminalSession(model, async () => ({
      exitCode: 1, stdout: "", stderr: "check failed",
    }), budget, "progress");
    const evidence = new Evidence();
    const steps = [];
    const turns = [];
    for await (const event of sendTurn(session, "Fix it", evidence, undefined, "progress")) {
      if (event.type === "error") throw event.error;
      if (event.type === "step.start") steps.push(event.stepNumber);
      if (event.type === "turn.start" || event.type === "turn.done" || event.type === "done") turns.push(event.type);
      if (event.type === "turn.done") assert.equal(event.usage.outputTokens, script.length);
      if (event.type === "done") assert.equal(event.totalUsage.inputTokens, script.length);
    }
    assert.equal(evidence.continuations, retries);
    assert.deepEqual(steps, script.map((_, i) => i + 1));
    assert.deepEqual(turns, ["turn.start", "done", "turn.done"]);
    if (retries > 1) assert.match(JSON.stringify(model.doStreamCalls[3]?.prompt), /Fix it.*check failed.*again/);
  }
});

test("an execution-only task can recover a premature stop once without changing chat", async () => {
  for (const requireAction of [false, true]) {
    for (const responds of [false, true]) {
      const model = scripted(responds ? ["", "bash", ""] : ["", ""]);
      let calls = 0;
      const session = createTerminalSession(model, async () => {
        calls++;
        return { exitCode: 0, stdout: "ok", stderr: "" };
      }, 500, "careful");
      const evidence = new Evidence();
      for await (const event of sendTurn(session, "Fix", evidence, undefined, "careful", { requireAction })) {
        if (event.type === "error") throw event.error;
      }
      assert.equal(calls, Number(requireAction && responds));
      assert.equal(evidence.continuations, Number(requireAction));
      assert.equal(model.doStreamCalls.length, requireAction ? (responds ? 3 : 2) : 1);
    }
  }
});

test("elastic switches budgets only after a length stop and resets on the next turn", async () => {
  const initial = scripted(["", "length", ""]);
  const recoveryModel = scripted(["bash", ""]);
  const session = createTerminalSession(initial, async () => ({
    exitCode: 0, stdout: "", stderr: "",
  }), 5, "elastic");
  for (const prompt of ["Ask", "Change", "Follow up"]) {
    const events = sendTurn(session, prompt, new Evidence(), undefined, "elastic", { recoveryModel });
    for await (const event of events) {
      if (event.type === "error") throw event.error;
    }
  }
  assert.equal(initial.doStreamCalls.length, 3);
  assert.equal(recoveryModel.doStreamCalls.length, 2);
  assert.match(JSON.stringify(recoveryModel.doStreamCalls[0]?.prompt), /Change.*output limit/);
  assert.match(JSON.stringify(initial.doStreamCalls[2]?.prompt), /Follow up/);
});

test("targets adds one instruction only for explicit bounds and preserves step limits", async () => {
  for (const prompt of ["At least 75%", "within `1e-10`", "at most 2500 bytes", "<32,000 lines", "n ≥ 2"]) {
    assert.ok(hasTarget(prompt));
  }
  for (const prompt of ["Python 3.12", "under /app", "for 2 files", "at most 15 seconds"]) {
    const model = scripted(["length", ""]);
    const session = createTerminalSession(model, async () => assert.fail(), 3, "targets");
    for await (const event of sendTurn(session, prompt, new Evidence(), undefined, "targets")) {
      if (event.type === "error") throw event.error;
    }
    assert.equal(model.doStreamCalls.length, 2);
    const history = JSON.stringify(model.doStreamCalls[1]?.prompt);
    assert.equal(history.split("pass/fail assertion").length, prompt.startsWith("at most") ? 2 : 1);
  }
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
  }), 13, "recover");
  for await (const event of sendTurn(session, "secret task", new Evidence(), undefined, "recover")) {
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

test("split only diverges on a second truncation and shares the remaining budget", async () => {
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
    const session = createTerminalSession(model, run, budget, "split");
    const evidence = new Evidence();
    const steps = [];
    for await (const event of sendTurn(session, "Implement it", evidence, undefined, "split")) {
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

test("audit checks saved work once, within the original step budget", async () => {
  for (const { script, budget, auditAt, calls } of [
    { script: [""], budget: 500, auditAt: null, calls: 1 },
    { script: ["bash", ""], budget: 3, auditAt: null, calls: 2 },
    { script: ["bash", "", "bash", ""], budget: 4, auditAt: 2, calls: 4 },
    { script: ["bash", "length", "", "length"], budget: 500, auditAt: 3, calls: 4 },
    { script: ["bash", "length", "length", ""], budget: 500, auditAt: null, calls: 4 },
    { script: ["bash", "", ...Array(9).fill("bash")], budget: 500, auditAt: 2, calls: 10 },
  ]) {
    const model = scripted(script);
    const run = async () => ({ exitCode: 0, stdout: "saved", stderr: "" });
    const session = createTerminalSession(model, run, budget, "audit");
    assert.equal(session.agent.systemPrompt, createTerminalSession(model, run, budget, "split").agent.systemPrompt);
    const evidence = new Evidence();
    const steps = [];
    let completions = 0;
    for await (const event of sendTurn(session, "Implement it", evidence, undefined, "audit")) {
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
    assert.equal(prompts.findIndex(p => p.includes("Audit the saved solution")), auditAt ?? -1);
    if (auditAt !== null) assert.match(prompts[auditAt]!, /Implement it.*saved.*Test at least two/);
  }
});

test("audit respects denial and cancellation before sending a second request", async () => {
  for (const cancel of [false, true]) {
    const model = scripted(["bash", ""]);
    const abort = new AbortController();
    const session = createTerminalSession(model, async () => {
      if (!cancel) throw new Error("ToolDeniedError: denied");
      return { exitCode: 0, stdout: "saved", stderr: "" };
    }, 500, "audit");
    const evidence = new Evidence();
    for await (const event of sendTurn(session, "Fix", evidence, abort.signal, "audit")) {
      if (event.type === "error") throw event.error;
      if (cancel && event.type === "step.done" && event.stepNumber === 2) abort.abort();
    }
    assert.equal(evidence.declined, !cancel);
    assert.equal(evidence.auditing, false);
    assert.equal(model.doStreamCalls.length, 2);
  }
});

test("thorough combines the initial precision prompt with exactly one audit", async () => {
  for (const variant of ["precision", "thorough"] as const) {
    const model = scripted(["bash", "", ""]);
    const run = async () => ({ exitCode: 0, stdout: "saved", stderr: "" });
    const session = createTerminalSession(model, run, 4, variant);
    assert.match(session.agent.systemPrompt!, /representation boundaries/);
    assert.match(createSession(".", model, () => false, 4, variant).agent.systemPrompt!, /representation boundaries/);
    const evidence = new Evidence();
    for await (const event of sendTurn(session, "Implement", evidence, undefined, variant)) {
      if (event.type === "error") throw event.error;
    }
    assert.equal(evidence.auditing, variant === "thorough");
    assert.equal(model.doStreamCalls.length, variant === "thorough" ? 3 : 2);
    if (evidence.auditing) assert.match(JSON.stringify(model.doStreamCalls[2]?.prompt), /Audit the saved solution/);
  }
});

test("matrix keeps the split tools and skips the extra audit", async () => {
  const run = async () => ({ exitCode: 0, stdout: "ok", stderr: "" });
  const standard = createTerminalSession(scripted([]), run, 4, "split").agent;
  const model = scripted(["bash", ""]);
  const session = createTerminalSession(model, run, 4, "matrix");
  assert.deepEqual(Object.keys(session.agent.tools!), Object.keys(standard.tools!));
  assert.match(session.agent.systemPrompt!, /expected output pairs/);
  const evidence = new Evidence();
  for await (const event of sendTurn(session, "Change an API", evidence, undefined, "matrix")) {
    if (event.type === "error") throw event.error;
  }
  assert.equal(evidence.auditing, false);
  assert.equal(model.doStreamCalls.length, 2);
});

test("downstream adds one caller-focused review to the matrix prompt", async () => {
  const model = scripted(["bash", "", "bash", ""]);
  const run = async () => ({ exitCode: 0, stdout: "patched", stderr: "" });
  const session = createTerminalSession(model, run, 4, "downstream");
  const initial = createTerminalSession(model, run, 4, "matrix");
  assert.equal(session.agent.systemPrompt, initial.agent.systemPrompt);
  const evidence = new Evidence();
  for await (const event of sendTurn(session, "Update the API", evidence, undefined, "downstream")) {
    if (event.type === "error") throw event.error;
  }
  assert.equal(evidence.continuations, 1);
  assert.equal(model.doStreamCalls.length, 4);
  assert.match(JSON.stringify(model.doStreamCalls[2]?.prompt), /Update the API.*patched.*downstream user/);
});

test("adaptive reviews work once with the same tools and history, and skips chat", async () => {
  const run = async () => ({ exitCode: 0, stdout: "saved", stderr: "" });
  for (const worked of [false, true]) {
    const model = scripted(worked ? ["bash", "", "bash", ""] : [""]);
    const session = createTerminalSession(model, run, 10, "adaptive");
    assert.match(session.agent.systemPrompt!, /predict concrete outcomes/);
    assert.deepEqual(Object.keys(session.agent.tools!), ["bash"]);
    const evidence = new Evidence();
    for await (const event of sendTurn(session, "Task", evidence, undefined, "adaptive")) {
      if (event.type === "error") throw event.error;
    }
    assert.equal(evidence.continuations, worked ? 1 : 0);
    assert.equal(model.doStreamCalls.length, worked ? 4 : 1);
    if (worked) assert.match(JSON.stringify(model.doStreamCalls[2]?.prompt), /Task.*saved.*counterexample/);
  }
});

test("file-only profiles keep legacy defaults and never grant a shell", () => {
  assert.equal(fixtureProfile(), "baseline");
  assert.throws(() => fixtureProfile("tools"), /File-only/);
  assert.equal(fixtureProfile("adaptive"), "adaptive");
  const session = createFixtureSession(".", scripted([]));
  assert.equal(session.agent.tools?.bash, undefined);
  assert.doesNotMatch(session.agent.systemPrompt!, /predict concrete/);
});

test("checked skips review only for a fully covered plan on the saved work", async () => {
  for (const covers of [[1, 2], [1]]) {
    const model = scripted(["plan", "bash", "verify", "", ""], [
      { criteria: ["Valid output", "Failed input"] }, { command: "edit" }, { command: "test", covers },
    ]);
    const calls: string[] = [];
    const session = createTerminalSession(model, async (command) => {
      calls.push(command);
      return { exitCode: 0, stderr: "", stdout: "" };
    }, 12, "checked");
    const evidence = new Evidence();
    for await (const event of sendTurn(session, "Implement", evidence, undefined, "checked")) {
      if (event.type === "error") throw event.error;
    }
    assert.deepEqual(calls, ["edit", "test"]);
    assert.equal(evidence.criteria.checked, covers.length);
    assert.equal(evidence.auditing, covers.length < 2);
    if (evidence.auditing) {
      const reminder = JSON.stringify(model.doStreamCalls[4]?.prompt.at(-1));
      assert.match(reminder, /Failed input/);
      assert.doesNotMatch(reminder, /Valid output/);
    }
  }
});

test("adaptive distinguishes a timeout and a repeated failure from command output", async () => {
  const model = scripted(["bash", "bash", "bash", "", ""]);
  const codes = [1, 1, 124];
  const session = createTerminalSession(model, async () => ({
    exitCode: codes.shift()!, stdout: "", stderr: "original",
  }), 10, "adaptive");
  const outputs = [];
  for await (const event of sendTurn(session, "Work", new Evidence(), undefined, "adaptive")) {
    if (event.type === "tool.done") outputs.push(event.output as { hint?: string; stderr: string });
    if (event.type === "error") throw event.error;
  }
  assert.equal(outputs[0]?.hint, undefined);
  assert.match(outputs[1]?.hint ?? "", /failed twice/);
  assert.match(outputs[2]?.hint ?? "", /timeout/);
  assert.deepEqual(outputs.map(o => o.stderr), ["original", "original", "original"]);
});
