import { classify, reviews, ReviewTrace } from "./review-classifier.js";
import { LoopDetector, type LoopKind } from "./loop-detector.js";
import { Agent, Session, type SessionEvent, type TokenUsage } from "@openharness/core";

/** State is scoped to a single user turn, including its follow-ups. */
export class Evidence {
  continuations = 0;
  get reminded() { return this.continuations > 0; }
  worked = false;
  declined = false;
  review?: "caller" | "final" | "summary";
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

const scope = "Review only the requested change. Use existing evidence first. Read files only to resolve a specific uncertainty. " +
  "Do not modify anything or investigate unrelated issues. Report any incidental findings separately. Keep findings brief.";
const callerCheck = "Check the saved change from a caller's perspective. Look for a concrete counterexample to the requested behavior. " + scope;
const requirementsCheck = "Audit the saved solution against the original request. Identify any missing requirement or unverified claim. " + scope;
const summary = "Give the user one concise final answer to their original request. Lead with what you implemented, " +
  "where it changed and how it behaves. Use the implementation reply as a draft and correct it using the review evidence. " +
  "Briefly state actual checks and outstanding issues, including any unfinished review. Separate unrelated findings if any. " +
  "Omit audit verdicts, review transcripts and empty sections. Do not call tools.";

type Policy = "interactive" | "benchmark" | "none";

// Interactive checks share one budget. Reserve a response even if a check
// ends on a tool call. Keep the historical Harbor experiment reproducible.
function continuation(
  evidence: Evidence, result: string, reason: string | undefined, remaining: number, policy: Policy, checks: number,
) {
  const truncated = result === "stopped" && reason === "length";
  if (evidence.auditing) {
    if (result !== "complete" && result !== "max_steps" && !truncated) return;
    if (policy === "interactive") {
      if (evidence.review === "caller" && checks === 2 && remaining >= 2) {
        evidence.review = "final";
        return { maxSteps: remaining - 1, reminder: requirementsCheck };
      }
      if (evidence.review !== "summary") {
        evidence.review = "summary";
        return { maxSteps: 1, reminder: summary };
      }
    } else if (evidence.review === "caller" && remaining >= 2 && !truncated) {
      evidence.review = "final";
      return { maxSteps: Math.min(remaining, 8), reminder: finalReminder };
    }
    return;
  }
  if (remaining < 2) return;
  if (truncated && evidence.continuations < 2) {
    if (!evidence.reminded) {
      return {
        maxSteps: remaining,
        reminder: "Your last response hit the output limit. Check what was actually saved. Continue the original task with short tool calls. Split long writes into small chunks, run the checks, then finish briefly.",
      };
    }
    if (evidence.worked) return { maxSteps: policy === "interactive" ? remaining : Math.min(remaining, 8), reminder: splitReminder };
  }
  if (result !== "complete") return;
  if (policy === "interactive" && checks > 0) {
    evidence.review = "caller";
    return { maxSteps: Math.max(1, remaining - checks), reminder: callerCheck };
  }
  if (policy === "benchmark" && evidence.continuations < 2 && evidence.worked) {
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
  { captureBeforeReview = false, recoveryModel, onLoop }: {
    captureBeforeReview?: boolean;
    recoveryModel?: Agent["model"];
    onLoop?: (kind: LoopKind) => void | Promise<void>;
  } = {},
): AsyncGenerator<SessionEvent> {
  const { agent } = session;
  const policy: Policy = captureBeforeReview || !agent.tools?.bash ? "none"
    : agent.tools.readFile ? "interactive" : "benchmark";
  const originalPrompt = prompt;
  const trace = policy === "interactive" ? new ReviewTrace() : undefined;
  const detector = onLoop && new LoopDetector();
  let checks = 0;
  const unfinished: string[] = [];
  const draft: SessionEvent[] = [];
  let baseline: Session["messages"] | undefined;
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
    let answered = false;
    const offset = steps;
    for await (const event of current.send(prompt, { signal })) {
      // Detect loops live, including in drafts and internal reviews.
      const loop = detector?.observe(event);
      if (loop && !signal?.aborted) await onLoop?.(loop);
      evidence.observe(event);
      if (!evidence.auditing) trace?.observe(event);
      if (event.type === "turn.start" && current !== session) continue;
      // A step after a change can be progress before another tool or the
      // implementation draft. Publish only one answer, even for tool-free reviews.
      if (trace && (event.type === "text.delta" || event.type === "text.done")) {
        if (evidence.review === "caller" || evidence.review === "final") continue;
        if (evidence.review === "summary") {
          if (event.text.trim()) answered = true;
        } else if (trace.hasActivity && !evidence.declined && agent.maxSteps - steps >= 2) {
          draft.push(event);
          continue;
        }
      }
      if (!evidence.auditing && draft.length && (event.type === "tool.start" || event.type === "error" ||
          (event.type === "step.done" && event.finishReason !== "stop"))) {
        yield* draft.splice(0);
      }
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
    if (baseline && evidence.review === "final") {
      // Both reviewers start at the same saved solution. Join their evidence
      // only for the summary, without duplicating the original conversation.
      session.messages = [...session.messages, ...current.messages.slice(baseline.length)];
    } else if (current !== session) session.messages = current.messages;
    const remaining = agent.maxSteps - steps;
    if (baseline && (evidence.review === "caller" || evidence.review === "final")) {
      if (done?.result !== "complete") unfinished.push(evidence.review === "caller" ? "caller check" : "requirements check");
      if (evidence.review === "caller" && checks === 2 && remaining < 2) unfinished.push("requirements check");
    }
    let next;
    if (done && turnFinished && !failed && !signal?.aborted && !evidence.declined) {
      // Classify once, after implementation and any cutoff recovery. Preserve
      // the completed answer if Ollama fails, without guessing a review count.
      if (!evidence.auditing && trace?.hasActivity && done.result === "complete" && remaining >= 2) {
        try {
          const { kind } = await classify(trace.state(originalPrompt), signal);
          checks = reviews[kind];
        } catch {
          if (!signal?.aborted) {
            yield* draft.splice(0);
            yield { type: "text.delta", text: "\n\nAutomatic review skipped. Check that local Ollama is running " +
              "at 127.0.0.1:11434 and run `ollama pull strands-decider`." };
          }
        }
      }
      if (remaining >= 1 && !signal?.aborted) {
        next = continuation(evidence, done.result, finishReason, remaining, policy, checks);
      }
    }
    if (!next) {
      if (!signal?.aborted && !answered) {
        yield* draft;
        if (baseline) yield { type: "text.delta", text: "\n\nNo final review summary was available." };
      }
      if (done) yield done;
      if (turn) yield turn;
      return;
    }
    // Escalate only the remaining calls of this turn after a real cutoff.
    // Preserve the initial model settings for subsequent user requests.
    if (finishReason === "length" && recoveryModel) model = recoveryModel;
    evidence.continuations++;
    prompt = next.reminder;
    let tools = agent.tools;
    if (policy === "interactive" && evidence.auditing) {
      baseline ??= session.messages;
      if (evidence.review === "summary" && unfinished.length) {
        prompt += " The following checks did not finish: " + unfinished.join(", ") + ".";
      }
      tools = evidence.review === "summary" ? {} : {
        readFile: agent.tools!.readFile!, listFiles: agent.tools!.listFiles!,
      };
    }
    current = new Session({
      agent: new Agent({
        name: agent.name,
        model,
        tools,
        approve: agent.approve,
        maxSteps: next.maxSteps,
        instructions: false,
        systemPrompt: agent.systemPrompt,
      }),
    });
    current.messages = baseline && evidence.review === "final" ? baseline : session.messages;
  }
}
