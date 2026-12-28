import { appendFileSync } from "node:fs";
import type { SessionEvent } from "@openharness/core";

import { excerpt } from "../../src/progress.js";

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
