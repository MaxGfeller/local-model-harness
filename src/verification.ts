import { Agent, Session, type SessionEvent, type TokenUsage } from "@openharness/core";

/** State is scoped to a single user turn, including its follow-ups. */
export class Evidence {
  continuations = 0;
  get reminded() { return this.continuations > 0; }
  worked = false;
  declined = false;
  review?: "caller" | "final";
  get auditing() { return this.review !== undefined; }

  observe(event: SessionEvent) {
    if (event.type === "tool.error" && event.error.includes("ToolDeniedError")) this.declined = true;
    if (event.type !== "tool.done" && event.type !== "tool.error") return;
    // Even a failing shell command may have modified the workspace.
    if (["bash", "editFile", "writeFile", "deleteFile"].includes(event.toolName)) this.worked = true;
  }
}

// The UI and worker must see just one completed turn, even if the harness
// sends a second message. Preserve unknown token counters as unknown.
function combinedUsage(first: TokenUsage, second: TokenUsage): TokenUsage {
  function sum(a?: number, b?: number) {
    return a == null || b == null ? undefined : a + b;
  }
  return {
    inputTokens: sum(first.inputTokens, second.inputTokens),
    outputTokens: sum(first.outputTokens, second.outputTokens),
    totalTokens: sum(first.totalTokens, second.totalTokens),
  };
}

// Ask for a new prediction before running probes. A reviewer repeating the
// original checks can reproduce the same mistaken assumption as the author.
export const reviewReminder = [
  "Compare the saved work with the original request. Identify an important requirement or assumption your checks did not establish.",
  "Predict a counterexample from a caller's perspective. Exercise the actual interface with a discriminating check.",
  "Repair only demonstrated defects, repeat relevant checks and summarize briefly.",
].join(" ");

export const finalReminder = [
  "Audit the saved solution against the original request and any referenced specifications.",
  "Read the implementation. Look for assumptions about valid inputs at representation boundaries.",
  "Consider unusual but legal names, inherited properties, byte vs character offsets, split input, ordering and transitive effects where applicable.",
  "Use the actual interfaces to run discriminating assertions. Test at least two different risks.",
  "Fix only demonstrated defects. Re-run checks, then summarize briefly.",
].join(" ");

export const splitReminder =
  "Two replies were cut off. Use the next tool call to save ONE small self-contained part now. " +
  "Keep every command under 500 tokens. Build up the solution across commands, then test and finish briefly.";

// Never replay partial JSON. Each retry starts from the last saved state
// and spends steps from the original turn budget.
function continuation(
  evidence: Evidence, result: string, reason: string | undefined, remaining: number, canReview: boolean,
) {
  // The caller check can spend its last step on an edit. Give the final
  // check a chance to catch incomplete repairs, still within the turn limit.
  if (evidence.review === "caller" && (result === "complete" || result === "max_steps")) {
    evidence.review = "final";
    return { maxSteps: Math.min(remaining, 8), reminder: finalReminder };
  }
  if (evidence.auditing || evidence.continuations >= 2) return;
  if (result === "stopped" && reason === "length") {
    if (!evidence.reminded) {
      return {
        maxSteps: remaining,
        reminder: "Your last response hit the output limit. Check what was actually saved. Continue the original task with short tool calls. Split long writes into small chunks, run the checks, then finish briefly.",
      };
    }
    if (evidence.worked) return { maxSteps: Math.min(remaining, 8), reminder: splitReminder };
  }
  if (canReview && evidence.worked && result === "complete") {
    evidence.review = "caller";
    return { maxSteps: Math.min(remaining, 8), reminder: reviewReminder };
  }
}

/** Keep one public turn, one approval policy and one shared step budget. */
export async function* sendTurn(
  session: Session,
  prompt: string,
  evidence: Evidence,
  signal?: AbortSignal,
  // Paired benchmarks save the workspace before review and replay it separately.
  { captureBeforeReview = false, recoveryModel }: {
    captureBeforeReview?: boolean;
    recoveryModel?: Agent["model"];
  } = {},
): AsyncGenerator<SessionEvent> {
  const { agent } = session;
  let current = session;
  let model = agent.model;
  let steps = 0;
  let total: TokenUsage | undefined;
  let turn: Extract<SessionEvent, { type: "turn.done" }> | undefined;
  while (true) {
    let done: Extract<SessionEvent, { type: "done" }> | undefined;
    let finishReason: string | undefined;
    let failed = false;
    let turnFinished = false;
    const offset = steps;
    for await (const event of current.send(prompt, { signal })) {
      evidence.observe(event);
      if (event.type === "turn.start" && current !== session) continue;
      if (event.type === "error") failed = true;
      if (event.type === "step.start" || event.type === "step.done") {
        if (event.type === "step.start") steps++;
        else finishReason = event.finishReason;
        yield { ...event, stepNumber: offset + event.stepNumber };
      } else if (event.type === "done") {
        total = total ? combinedUsage(total, event.totalUsage) : event.totalUsage;
        done = { ...event, totalUsage: total };
      } else if (event.type === "turn.done") {
        turnFinished = true;
        turn = turn ? { ...turn, usage: combinedUsage(turn.usage, event.usage) } : event;
      } else yield event;
    }
    if (current !== session) session.messages = current.messages;
    const remaining = agent.maxSteps - steps;
    let next;
    if (done && turnFinished && remaining >= 2 && !failed && !signal?.aborted && !evidence.declined) {
      const canReview = !!agent.tools?.bash && !captureBeforeReview;
      next = continuation(evidence, done.result, finishReason, remaining, canReview);
    }
    if (!next) {
      if (done) yield done;
      if (turn) yield turn;
      return;
    }
    // Escalate only the remaining calls of this turn after a real cutoff.
    // Preserve the initial model settings for subsequent user requests.
    if (finishReason === "length" && recoveryModel) model = recoveryModel;
    evidence.continuations++;
    prompt = next.reminder;
    current = new Session({
      agent: new Agent({
        name: agent.name,
        model,
        tools: agent.tools,
        approve: agent.approve,
        maxSteps: next.maxSteps,
        instructions: false,
        systemPrompt: agent.systemPrompt,
      }),
    });
    current.messages = session.messages;
  }
}
