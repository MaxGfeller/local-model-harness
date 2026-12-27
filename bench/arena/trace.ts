import { appendFileSync } from "node:fs";
import type { SessionEvent } from "@openharness/core";

// Only the isolated comparison opts into content traces. Keep diagnostics on
// the host so timeouts retain evidence and the task cannot see the trace.
function excerpt(value: unknown) {
  const text = (typeof value === "string" ? value : JSON.stringify(value)) ?? "";
  const clean = text
    .replace(/\b(?:sk-|ghp_|github_pat_|AKIA)[\w-]{12,}/g, "[redacted]")
    .replace(/(bearer\s+|(?:password|api_key|token)\s*[=:]\s*)[^\s"']+/gi, "$1[redacted]");
  return clean.length <= 12000 ? clean : clean.slice(0, 4000) + "\n…\n" + clean.slice(-8000);
}

export function recordEvent(path: string, event: SessionEvent, atMs: number) {
  function log(fields: object) {
    const row = { atMs: Math.round(atMs), type: event.type, ...fields };
    appendFileSync(path, JSON.stringify(row) + "\n", { mode: 0o600 });
  }
  switch (event.type) {
    case "tool.start":
      return log({ id: event.toolCallId, tool: event.toolName, args: excerpt(event.input) });
    case "tool.done":
      return log({ id: event.toolCallId, result: excerpt(event.output) });
    case "tool.error":
      return log({ id: event.toolCallId, error: excerpt(event.error) });
    case "step.done":
      return log({ step: event.stepNumber, usage: event.usage, reason: event.finishReason });
    case "text.done":
      return log({ text: excerpt(event.text) });
    case "done":
      return log({ result: event.result });
  }
}
