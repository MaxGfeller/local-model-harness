import { createHash } from "node:crypto";
import type { SessionEvent } from "@openharness/core";

export type LoopKind = "reasoning" | "text" | "tools";

// Sample at fixed character offsets so network chunk boundaries cannot
// change the outcome. Keep at most four copies of the longest period.
class RepeatedText {
  private tail = "";
  private flagged = false;

  push(delta: string) {
    if (this.flagged) return false;
    for (let i = 0; i < delta.length; i++) {
      this.tail += delta.charAt(i);
      if (this.tail.length < 512 || this.tail.length % 64) continue;
      this.tail = this.tail.slice(-1536);
      for (let period = 1; period * 4 <= this.tail.length; period++) {
        const span = Math.max(512, 4 * period);
        // A periodic suffix matches itself shifted by one period.
        const suffix = this.tail.slice(-span);
        if (suffix.slice(period) === suffix.slice(0, -period)) {
          this.flagged = true;
          return true;
        }
      }
    }
    return false;
  }
}

function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

/** One observer per user turn. Never expose model text or tool contents in alerts. */
export class LoopDetector {
  private reasoning = new RepeatedText();
  private text = new RepeatedText();
  private pending = new Map<string, string>();
  private recent: string[] = [];
  private repeating = false;

  observe(event: SessionEvent): LoopKind | undefined {
    switch (event.type) {
      case "step.start":
        this.reasoning = new RepeatedText();
        this.text = new RepeatedText();
        break;
      case "reasoning.delta":
        if (this.reasoning.push(event.text)) return "reasoning";
        break;
      case "text.delta":
        if (this.text.push(event.text)) return "text";
        break;
      case "tool.start":
        this.pending.set(event.toolCallId, digest([event.toolName, event.input]));
        break;
      case "tool.done":
      case "tool.error": {
        const input = this.pending.get(event.toolCallId);
        this.pending.delete(event.toolCallId);
        if (!input) return;
        const value = event.type === "tool.done" ? event.output : event.error;
        return this.recordTool(digest([input, event.type, value]));
      }
    }
  }

  // A failing test followed by a different edit is useful progress. Require
  // four exact cycles of both actions and outcomes, including alternating calls.
  private recordTool(key: string): LoopKind | undefined {
    this.recent.push(key);
    if (this.recent.length > 12) this.recent.shift();
    const repeated = [1, 2, 3].some(period => {
      const cycle = this.recent.slice(-4 * period);
      return cycle.length === 4 * period && cycle.every((v, i) => v === cycle[i % period]);
    });
    const alert = repeated && !this.repeating;
    this.repeating = repeated;
    if (alert) return "tools";
  }
}
