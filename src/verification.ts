import { Agent, Session, type SessionEvent, type TokenUsage } from "@openharness/core";
import { profile, type Profile } from "./profile.js";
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
  checks = 0;
  reminded = false;
  worked = false;
  declined = false;

  observe(event: SessionEvent) {
    if (event.type === "tool.error" && event.error.includes("ToolDeniedError")) this.declined = true;
    if (event.type !== "tool.done" && event.type !== "tool.error") return;
    if (event.toolName === "verify") {
      this.checks++;
      const success = event.type === "tool.done" && (event.output as { exitCode: number }).exitCode === 0;
      this.status = success ? "passed" : "failed";
    } else if (["bash", "editFile", "writeFile", "deleteFile"].includes(event.toolName)) {
      // A general command can change files even if it eventually fails.
      this.worked = true;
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

/** One optional follow-up after a premature finish. Reuse history, the
 * approval callback and only the unused portion of the original step budget. */
export async function* sendTurn(
  session: Session,
  prompt: string,
  evidence: Evidence,
  signal?: AbortSignal,
  variant: Profile = profile(),
): AsyncGenerator<SessionEvent> {
  let steps = 0;
  let done: Extract<SessionEvent, { type: "done" }> | undefined;
  let turn: Extract<SessionEvent, { type: "turn.done" }> | undefined;
  let finishReason: string | undefined;
  let failed = false;
  for await (const event of session.send(prompt, { signal })) {
    evidence.observe(event);
    if (event.type === "step.start") steps++;
    if (event.type === "step.done") finishReason = event.finishReason;
    if (event.type === "error") failed = true;
    if (event.type === "done") done = event;
    else if (event.type === "turn.done") turn = event;
    else yield event;
  }

  const { agent } = session;
  const remaining = agent.maxSteps - steps;
  if (!done || !turn || remaining < 2 || failed || signal?.aborted || evidence.declined) {
    if (done) yield done;
    if (turn) yield turn;
    return;
  }
  const { result } = done;

  // A generic stop can also mean interruption. Only a confirmed output
  // cutoff warrants recovery. Ask for fresh tool calls, never replay a fragment.
  let reminder: string;
  let maxSteps = remaining;
  if ((variant === "recover" || variant === "literal") && result === "stopped" && finishReason === "length") {
    reminder = "Your last response hit the output limit. Check what was actually saved. Continue the original task with short tool calls. Split long writes into small chunks, run the checks, then finish briefly.";
  } else if (result === "complete" && evidence.worked && variant === "review") {
    maxSteps = Math.min(remaining, 6);
    reminder = "Review the actual solution against the original request. Find a small counterexample that the existing checks missed, focusing on edge cases and exact constraints. Test it. Only change code for a demonstrated problem, then rerun the check. Stop after one review and summarize briefly.";
  } else if (result === "complete" && evidence.worked && agent.tools?.verify && evidence.status !== "passed") {
    reminder = "Harness reminder: no passing verify result covers the final changes. " +
      "Check the original requirements with a targeted test, repair any failure, or explain why verification is unavailable.";
  } else {
    yield done;
    yield turn;
    return;
  }

  evidence.reminded = true;
  const followUp = new Session({
    agent: new Agent({
      name: agent.name,
      model: agent.model,
      tools: agent.tools,
      approve: agent.approve,
      maxSteps,
      instructions: false,
      systemPrompt: agent.systemPrompt,
    }),
  });
  followUp.messages = session.messages;
  for await (const event of followUp.send(reminder, { signal })) {
    evidence.observe(event);
    if (event.type === "turn.start") continue;
    if (event.type === "done") {
      session.messages = followUp.messages;
      yield { ...event, totalUsage: combinedUsage(done.totalUsage, event.totalUsage) };
    } else if (event.type === "turn.done") {
      yield { ...turn, usage: combinedUsage(turn.usage, event.usage) };
    } else if (event.type === "step.start" || event.type === "step.done") {
      yield { ...event, stepNumber: steps + event.stepNumber };
    } else {
      yield event;
    }
  }
}
