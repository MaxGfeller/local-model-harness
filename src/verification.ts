import { Agent, Session, type SessionEvent, type TokenUsage } from "@openharness/core";
import { auditsChanges, profile, recoversCutoff, splitsWrites, type Profile } from "./profile.js";
import { Criteria } from "./criteria.js";
import { bashTool, type RunCommand } from "./bash.js";

export function verificationTool(run: RunCommand) {
  return {
    ...bashTool(run),
    description:
      "Run a Bash test or assertion on the current solution. Use a command that exits nonzero if a requirement fails.",
  };
}

export const checkInstructions =
  "After your last change, use verify to test the requested behavior and edge cases. Check the exit status, fix failures and recheck. Briefly report what was tested.";

export class Evidence {
  status: "none" | "passed" | "failed" = "none";
  readonly criteria = new Criteria();
  private readonly pendingChecks = new Set<string>();
  checks = 0;
  continuations = 0;
  get reminded() { return this.continuations > 0; }
  worked = false;
  declined = false;
  auditing = false;

  observe(event: SessionEvent) {
    if (event.type === "tool.start" && event.toolName === "verify") this.pendingChecks.add(event.toolCallId);
    if (event.type === "tool.error" && event.error.includes("ToolDeniedError")) this.declined = true;
    if (event.type !== "tool.done" && event.type !== "tool.error") return;
    if (event.type === "tool.done" && event.toolName === "plan") {
      this.pendingChecks.clear();
      this.criteria.replace(event.output);
    }
    if (event.toolName === "verify") {
      this.checks++;
      // A late result from a check started before a write is stale.
      if (this.pendingChecks.delete(event.toolCallId))
        this.criteria.record(event.type === "tool.done" ? event.output : undefined);
      const success = event.type === "tool.done" && (event.output as { exitCode: number }).exitCode === 0;
      this.status = success ? "passed" : "failed";
    } else if (["bash", "editFile", "writeFile", "deleteFile"].includes(event.toolName)) {
      // A general command can change files even if it eventually fails.
      this.worked = true;
      this.criteria.invalidate();
      this.pendingChecks.clear();
      this.status = "none";
    }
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

export const auditReminder = [
  "Audit the saved solution against the original request and any referenced specifications.",
  "Read the implementation. Look for assumptions about valid inputs at representation boundaries.",
  "Consider unusual but legal names, inherited properties, byte vs character offsets, split input, ordering and transitive effects where applicable.",
  "Use the actual interfaces to run discriminating assertions. Test at least two different risks.",
  "Fix only demonstrated defects. Re-run checks, then summarize briefly.",
].join(" ");

// Retain the conversation, but check a new prediction from the caller's
// perspective so the review can catch assumptions shared by earlier tests.
const downstreamReminder = [
  "Review your saved changes as a downstream user. From the request, predict a result your previous checks did not cover.",
  "Test combinations across public entry points. Where applicable, compare implicit defaults to explicitly passing the default, true or false, then changing and restoring a setting.",
  "Check inherited behavior. For copying or persistence, round-trip a subclass with both ordinary and slotted attributes.",
  "Use executable assertions and short timeouts for probes. Repair only demonstrated defects. Recheck and summarize.",
].join(" ");

// Ask for a new prediction before running probes. A reviewer repeating the
// original checks can reproduce the same mistaken assumption as the author.
export const adaptiveReminder = [
  "Compare the saved work with the original request. Identify an important requirement or assumption your checks did not establish.",
  "Predict a counterexample from a caller's perspective. Exercise the actual interface with a discriminating check.",
  "Repair only demonstrated defects, repeat relevant checks and summarize briefly.",
].join(" ");

function reviewPrompt(variant: Profile, evidence: Evidence) {
  if (variant === "checked") return adaptiveReminder + evidence.criteria.reminder(true);
  if (variant === "tracked") return adaptiveReminder + evidence.criteria.reminder();
  if (variant === "adaptive") {
    return adaptiveReminder + " Use at most eight steps. Group quick checks and leave time to recheck any repair.";
  }
  if (variant === "downstream") return downstreamReminder;
  return auditReminder;
}

export const splitReminder =
  "Two replies were cut off. Use the next tool call to save ONE small self-contained part now. " +
  "Keep every command under 500 tokens. Build up the solution across commands, then test and finish briefly.";

// Never replay partial JSON. Each retry starts from the last saved state
// and spends steps from the original turn budget.
function continuation(
  variant: Profile, evidence: Evidence, result: string, reason: string | undefined,
  toolReturned: boolean, remaining: number, hasVerify: boolean,
) {
  // An audit is terminal. Repeated cutoffs retain the smaller-write cap.
  if (evidence.auditing) return;
  if (auditsChanges(variant) && evidence.worked && result === "complete" && evidence.continuations < 2) {
    if (variant === "checked" && evidence.criteria.complete) return;
    evidence.auditing = true;
    const reminder = reviewPrompt(variant, evidence);
    return { maxSteps: Math.min(remaining, 8), reminder };
  }
  const first = !evidence.reminded;
  if (recoversCutoff(variant) && result === "stopped" && reason === "length") {
    // A truncated tool request may never execute. Earlier work in this
    // turn suffices, but a chat-only answer should not trigger a write.
    if (splitsWrites(variant) && evidence.worked && evidence.continuations === 1) {
      return { maxSteps: Math.min(remaining, 8), reminder: splitReminder };
    }
    if (!first && (!["progress", "careful", "elastic", "bounded"].includes(variant) || !toolReturned || evidence.continuations >= 3)) return;
    return {
      maxSteps: remaining,
      reminder: first
        ? "Your last response hit the output limit. Check what was actually saved. Continue the original task with short tool calls. Split long writes into small chunks, run the checks, then finish briefly."
        : "Output limit reached again. Use one short command now to isolate the failure or save a small fix. Check the result before continuing.",
    };
  }
  if (!first || result !== "complete" || !evidence.worked) return;
  if (variant === "review") {
    return {
      maxSteps: Math.min(remaining, 6),
      reminder: "Review the actual solution against the original request. Find a small counterexample that the existing checks missed, focusing on edge cases and exact constraints. Test it. Only change code for a demonstrated problem, then rerun the check. Stop after one review and summarize briefly.",
    };
  }
  if (hasVerify && evidence.status !== "passed") {
    return {
      maxSteps: remaining,
      reminder: "Harness reminder: no passing verify result covers the final changes. " +
        "Check the original requirements with a targeted test, repair any failure, or explain why verification is unavailable.",
    };
  }
}

// Do not extract task-specific answers or treat every number as a target.
// This only selects a general strategy for prompts with measurable bounds.
export function hasTarget(text: string) {
  return /(?:[<>≤≥]=?|\b(?:at least|at most|less than|more than|no more than|under|within|up to))\s*[`$]?\d|\btolerance\b/i.test(text);
}

const targetReminder =
  "Turn each measurable requirement into a pass/fail assertion. Test all bounds together " +
  "on the saved result. Keep the best valid version while improving unmet targets. " +
  "If a bound remains unmet or untested, say which one.";

/** Keep one public turn, one approval policy and one shared step budget. */
export async function* sendTurn(
  session: Session,
  prompt: string,
  evidence: Evidence,
  signal?: AbortSignal,
  variant: Profile = profile(),
  // Only execution tasks require action. A chat question can be answered directly.
  { requireAction = false, recoveryModel }: {
    requireAction?: boolean;
    recoveryModel?: Agent["model"];
  } = {},
): AsyncGenerator<SessionEvent> {
  if (variant === "targets" && hasTarget(prompt)) {
    prompt += "\n\nHarness reminder: " + targetReminder;
  }
  const { agent } = session;
  let current = session;
  let model = agent.model;
  let attemptedTool = false;
  let steps = 0;
  let total: TokenUsage | undefined;
  let turn: Extract<SessionEvent, { type: "turn.done" }> | undefined;
  while (true) {
    let done: Extract<SessionEvent, { type: "done" }> | undefined;
    let finishReason: string | undefined;
    let failed = false;
    let toolReturned = false;
    let turnFinished = false;
    const offset = steps;
    for await (const event of current.send(prompt, { signal })) {
      evidence.observe(event);
      if (event.type === "turn.start" && current !== session) continue;
      if (event.type === "tool.start" || event.type === "tool.error") attemptedTool = true;
      if (event.type === "tool.done") toolReturned = attemptedTool = true;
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
      if (requireAction && !attemptedTool && !evidence.reminded && done.result === "complete" && finishReason === "stop") {
        next = {
          maxSteps: remaining,
          reminder: "No command ran. If the task is actionable, use a tool now to perform it and check the result. Otherwise explain the blocker.",
        };
      } else {
        next = continuation(variant, evidence, done.result, finishReason, toolReturned, remaining, !!agent.tools?.verify);
      }
    }
    if (!next) {
      if (done) yield done;
      if (turn) yield turn;
      return;
    }
    // Escalate only the remaining calls of this turn after a real cutoff.
    // Preserve the initial model settings for subsequent user requests.
    if (variant === "elastic" && finishReason === "length" && recoveryModel) model = recoveryModel;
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
