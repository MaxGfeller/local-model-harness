import { Agent, Session, type SessionEvent } from "@openharness/core";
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

/** One optional follow-up after a premature finish. Reuse history, the
 * approval callback and only the unused portion of the original step budget. */
export async function* sendTurn(
  session: Session,
  prompt: string,
  evidence: Evidence,
  signal?: AbortSignal,
  review = false,
): AsyncGenerator<SessionEvent> {
  let steps = 0;
  let complete = false;
  for await (const event of session.send(prompt, { signal })) {
    evidence.observe(event);
    if (event.type === "step.start") steps++;
    if (event.type === "done") complete = event.result === "complete";
    yield event;
  }

  const { agent } = session;
  const remaining = agent.maxSteps - steps;
  if (!complete || remaining < 2 || signal?.aborted || evidence.declined || !evidence.worked) return;
  if (!review && (!agent.tools?.verify || evidence.status === "passed")) return;

  evidence.reminded = true;
  const followUp = new Session({
    agent: new Agent({
      name: agent.name, model: agent.model, tools: agent.tools, approve: agent.approve,
      maxSteps: review ? Math.min(remaining, 6) : remaining, instructions: false, systemPrompt: agent.systemPrompt,
    }),
  });
  followUp.messages = session.messages;
  const reminder = review
    ? "Review the actual solution against the original request. Find a small counterexample that the existing checks missed, focusing on edge cases and exact constraints. Test it. Only change code for a demonstrated problem, then rerun the check. Stop after one review and summarize briefly."
    : "Harness reminder: no passing verify result covers the final changes. " +
    "Check the original requirements with a targeted test, repair any failure, or explain why verification is unavailable.";
  for await (const event of followUp.send(reminder, { signal })) {
    evidence.observe(event);
    if (event.type === "step.start" || event.type === "step.done") {
      yield { ...event, stepNumber: steps + event.stepNumber };
    } else {
      yield event;
    }
  }
  session.messages = followUp.messages;
}
