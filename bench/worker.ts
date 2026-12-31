import { wrapLanguageModel } from "ai";
import { strandsReminder } from "../src/strands.js";
import { compactReviewHistory } from "./decisions/compact.js";
import { loadSnapshot, planReview } from "./decisions/review.js";
import { decide } from "./decisions/ollama.js";
import { LoopDetector } from "../src/loop-detector.js";
import { appendFileSync, writeFileSync } from "node:fs";
import { recordEvent } from "./arena/trace.js";
import { createInterface } from "node:readline";
import { createTerminalSession, stepLimit } from "../src/agent.js";
import { containerSource, projectContext, withContext } from "../src/context.js";
import { Evidence, sendTurn } from "../src/verification.js";
import { settings, profile } from "../src/profile.js";
import { toolOutput } from "../src/tool-output.js";
import type { RunCommand } from "../src/bash.js";
import { createModel, defaultModel, extendedLimit, outputLimit, parseProvider } from "../src/model.js";
import { measure, totals, type Call } from "./metrics.js";

// Only JSON lines go to Harbor. Model output never becomes a protocol message.
const input = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
async function receive() {
  const line = await input.next();
  if (line.done) throw new Error("Harbor disconnected");
  return JSON.parse(line.value);
}
function send(message: unknown) {
  process.stdout.write(JSON.stringify(message) + "\n");
}

const provider = parseProvider(process.env.HARNESS_PROVIDER ?? "openrouter");
const name = process.env.HARNESS_MODEL || defaultModel(provider);
const calls: Call[] = [];
const actions: { atMs: number; elapsedMs: number; exitCode: number }[] = [];
const providerLimit = process.env.HARNESS_PROVIDER_LIMIT === "1";
// Harbor can stop the worker while a long command is running. Save completed
// calls separately so an interrupted run still has a lower bound on usage.
// Never treat this partial journal as the final, fully metered trial report.
const trace = process.env.HARNESS_ARENA_TRACE;
const modelOptions = {
  maxOutputTokens: providerLimit ? null : undefined,
  gateway: process.env.HARNESS_ARENA_URL && process.env.HARNESS_ARENA_TOKEN
    ? { baseURL: process.env.HARNESS_ARENA_URL, apiKey: process.env.HARNESS_ARENA_TOKEN }
    : undefined,
  route: process.env.HARNESS_ROUTE || undefined,
  metadataExtractor: measure(calls, trace ? call => {
    appendFileSync(trace + ".usage", JSON.stringify(call) + "\n", { mode: 0o600 });
  } : undefined),
};
const base = createModel(provider, name, modelOptions);
const decisionLog = process.env.HARNESS_STRANDS_LOG;
const model = decisionLog ? wrapLanguageModel({
  model: base,
  middleware: strandsReminder(
    process.env.HARNESS_STRANDS_TASK ?? "",
    Number(process.env.HARNESS_STRANDS_THRESHOLD),
    async (state, signal) => (await decide("strands-decider", state, false, signal)).score,
    decision => appendFileSync(decisionLog, JSON.stringify(decision) + "\n", { mode: 0o600 }),
  ),
}) : base;
const { instruction } = await receive();
const start = performance.now();

// A model step may contain several commands. Keep responses ordered and
// execute mutations sequentially inside the same trial.
let queue = Promise.resolve();
const run: RunCommand = (command, timeoutMs) => {
  const result = queue.then(async () => {
    const began = performance.now();
    send({ type: "bash", command, timeoutMs });
    const response = await receive();
    actions.push({
      atMs: Math.round(began - start),
      elapsedMs: Math.round(performance.now() - began),
      exitCode: response.exitCode,
    });
    return response;
  });
  queue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
};

const variant = profile();
const recoveryModel = variant === "elastic" && provider === "openrouter" && outputLimit() < extendedLimit
  ? createModel(provider, name, { ...modelOptions, maxOutputTokens: extendedLimit })
  : undefined;
const context = settings[variant].preload
  ? await projectContext(containerSource(run), instruction)
  : "";
const retrievalCommands = actions.length;
const snapshot = process.env.HARNESS_REPLAY_SESSION
  ? loadSnapshot(process.env.HARNESS_REPLAY_SESSION)
  : undefined;
const remaining = stepLimit() - (snapshot?.steps ?? 0);
const review = snapshot ? await planReview(process.env.HARNESS_LOCAL_STUDY!, snapshot, remaining) : undefined;
const session = createTerminalSession(model, run, review ? Math.max(1, Math.min(8, remaining)) : stepLimit(), variant);
if (snapshot && !review?.freshContext) {
  session.messages = review?.compactHistory ? compactReviewHistory(snapshot.messages) : snapshot.messages;
}
const evidence = new Evidence();
const loopLog = process.env.HARNESS_LOOP_LOG;
const detector = loopLog ? new LoopDetector() : undefined;
let result = snapshot?.result ?? "incomplete";
let error: string | undefined;
let toolResultBytes = 0;
const toolCalls: Record<string, number> = Object.create(null);
let toolErrors = 0;
// Avoid the SDK logging request bodies to the subprocess pipe.
console.error = () => {};
try {
  // Re-grade skipped reviews unchanged, with no extra model call.
  const events = review && !review.reminder ? [] : sendTurn(
    session, review?.reminder ?? withContext(instruction, context), evidence, undefined, variant,
    { requireAction: settings[variant].prompt === "careful", recoveryModel },
  );
  for await (const event of events) {
    // Flush immediately so Harbor timeouts retain evidence of a loop.
    const loop = detector?.observe(event);
    if (loop && loopLog) {
      const alert = { loop, step: calls.length, atMs: Math.round(performance.now() - start) };
      appendFileSync(loopLog, JSON.stringify(alert) + "\n");
    }
    if (trace) {
      recordEvent(trace, event, performance.now() - start);
    }
    // Measure the actual serialized results, including errors.
    if (event.type === "tool.done" || event.type === "tool.error") {
      const value = event.type === "tool.done" ? event.output : event.error;
      toolCalls[event.toolName] = (toolCalls[event.toolName] ?? 0) + 1;
      if (event.type === "tool.error" || (value as { error?: unknown })?.error) toolErrors++;
      toolResultBytes += Buffer.byteLength(JSON.stringify(value) ?? "");
    }
    if (event.type === "error") error = event.error.message;
    if (event.type === "done") result = event.result;
  }
} catch (cause) {
  error = String(cause);
}
// Only the local paired benchmark records full conversation state. The
// verifier has not run and its files are not accessible to the agent.
if (process.env.HARNESS_SAVE_SESSION && !error) {
  writeFileSync(process.env.HARNESS_SAVE_SESSION, JSON.stringify({
    instruction, result, steps: calls.length,
    messages: session.messages.map(message => message.role === "assistant" && Array.isArray(message.content)
      ? { role: message.role, content: message.content.filter(part => part.type !== "reasoning") }
      : message),
  }), { mode: 0o600 });
}
send({
  type: "finish",
  error: error?.slice(0, 240),
  calls,
  actions,
  stats: {
    ...totals(calls),
    review,
    profile: variant,
    maxOutputTokens: provider === "openrouter" && !providerLimit ? outputLimit() : null,
    recoveryMaxOutputTokens: recoveryModel ? extendedLimit : undefined,
    lengthStops: calls.filter((call) => call.finishReason === "length").length,
    checks: evidence.checks,
    checkStatus: evidence.status,
    reminded: evidence.reminded,
    reviewKind: evidence.reviewKind,
    continuations: evidence.continuations,
    retrievalCommands,
    contextBytes: Buffer.byteLength(context),
    toolCalls,
    toolErrors,
    toolResultBytes,
    toolOutput: toolOutput(),
    route: process.env.HARNESS_ROUTE || null,
    result,
    maxSteps: stepLimit(),
    calls: calls.length,
    commands: actions.length,
    failedCommands: actions.filter((a) => a.exitCode !== 0).length,
    elapsedMs: Math.round(performance.now() - start),
    firstActionMs: actions[0]?.atMs,
  },
});
