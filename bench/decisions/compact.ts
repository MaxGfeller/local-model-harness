import type { ModelMessage } from "ai";

// Replay experiment only. Preserve the request, arguments, tool call/result
// pairing, failures, stderr and the two most recent observations. Never change
// the source capture. Compaction at any other step would also affect caching.
export function compactReviewHistory(messages: ModelMessage[]): ModelMessage[] {
  const copy = structuredClone(messages);
  let recent = 0;
  for (let i = copy.length - 1; i >= 0; i--) {
    const message = copy[i]!;
    if (message.role !== "tool") continue;
    for (let j = message.content.length - 1; j >= 0; j--) {
      const part = message.content[j]!;
      if (part.type !== "tool-result" || ++recent <= 2) continue;
      if (part.toolName !== "bash" || part.output.type !== "json") continue;
      const value = part.output.value;
      if (!value || typeof value !== "object" || Array.isArray(value) || value.exitCode !== 0) continue;
      const text = value.stdout;
      if (typeof text !== "string" || text.length <= 1024) continue;
      value.stdout = text.slice(0, 256) + "\n[older output shortened, read the file again if needed]\n" + text.slice(-512);
    }
  }
  return copy;
}
