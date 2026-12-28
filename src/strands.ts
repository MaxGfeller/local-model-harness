import type { LanguageModelMiddleware } from "ai";
import { actionLabel, describe, excerpt, progressState, stepLabel } from "./progress.js";

type Transform = NonNullable<LanguageModelMiddleware["transformParams"]>;
type Prompt = Parameters<Transform>[0]["params"]["prompt"];

export const reminder = "Harness progress check: recent attempts may be repeating. " +
  "Identify the unmet requirement and test a different hypothesis with a small check. " +
  "Preserve working results. If checks already pass, finish normally.";

export interface Decision {
  step: number;
  score: number | null;
  ms: number;
  sent: boolean;
}

type Judge = (state: string, signal: AbortSignal) => Promise<number>;

// Inspect the prompt about to be dispatched. A streamed step.done event can
// arrive after the SDK has already scheduled the next generation.
function recentSteps(prompt: Prompt, step: number) {
  let start = prompt.length;
  let count = 0;
  while (start && count < 5) {
    if (prompt[--start]!.role === "assistant") count++;
  }
  const labels = new Map<string, string>();
  const steps: string[][] = [];
  for (const message of prompt.slice(start)) {
    if (message.role === "assistant") {
      steps.push([]);
      for (const part of message.content) {
        if (part.type === "tool-call") labels.set(part.toolCallId, actionLabel(part.toolName, excerpt(part.input)));
      }
    }
    if (message.role !== "tool") continue;
    for (const part of message.content) {
      if (part.type !== "tool-result" || part.output.type === "execution-denied") continue;
      const action = labels.get(part.toolCallId) ?? part.toolName;
      const value = excerpt(part.output.value);
      steps.at(-1)?.push(describe(action, part.output.type.startsWith("error")
        ? { type: "tool.error", error: value }
        : { type: "tool.done", result: value }));
    }
  }
  if (!steps.some(actions => actions.length)) return;
  return steps.map((actions, i) => stepLabel(step - steps.length + i + 1, actions.join(" | ")));
}

/** One instance per execution. Only a fixed advisory can enter the prompt.
 * A slow or unavailable judge must never block the agent from finishing. */
export function strandsReminder(task: string, threshold: number, judge: Judge,
  record: (decision: Decision) => void): LanguageModelMiddleware {
  if (!(threshold > 0 && threshold <= 1)) throw new Error("Invalid Strands threshold");
  let lastChecked = 0;
  let insertion: number | undefined;
  return {
    specificationVersion: "v3",
    async transformParams({ params }) {
      const { prompt } = params;
      const step = prompt.filter(m => m.role === "assistant").length;
      if (insertion === undefined && step > lastChecked && step % 5 === 0) {
        lastChecked = step;
        const steps = recentSteps(prompt, step);
        if (steps) {
          const start = performance.now();
          let score = null;
          try {
            const timeout = AbortSignal.timeout(5_000);
            const signal = params.abortSignal ? AbortSignal.any([timeout, params.abortSignal]) : timeout;
            const result = await judge(progressState(task, steps), signal);
            if (result >= 0 && result <= 1 && Number.isFinite(result)) score = result;
          } catch {
            params.abortSignal?.throwIfAborted();
          }
          const sent = score !== null && score >= threshold;
          record({ step, score, ms: Math.round(performance.now() - start), sent });
          if (sent) insertion = prompt.length;
        }
      }
      if (insertion === undefined) return params;
      // The SDK reconstructs history on each request. Keep the note in the
      // original position, never between a tool call and its result.
      const messages = prompt.slice();
      messages.splice(insertion, 0, { role: "user", content: [{ type: "text", text: reminder }] });
      return { ...params, prompt: messages };
    },
  };
}
