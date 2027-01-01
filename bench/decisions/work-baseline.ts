import type { Action } from "./work-fixtures.js";

// Frozen controls from the pre-Strands classification study. Only the
// historical benchmark consumes these reconstructed, completed actions.
function changedLines(before: string, after: string) {
  const a = before.split("\n");
  const b = after.split("\n");
  let start = 0;
  while (start < a.length && a[start] === b[start]) start++;
  while (a.length > start && b.length > start && a.at(-1) === b.at(-1)) {
    a.pop();
    b.pop();
  }
  return Math.max(a.length, b.length) - start;
}

export function historicalCounts(actions: Action[], strands: number) {
  let lines = 0;
  let deleted = false;
  let edited = false;
  let docs = false;
  let commands = false;
  for (const { toolName, input, output } of actions) {
    if (output && "error" in output && output.error) continue;
    if (toolName === "bash") commands = true;
    if (toolName === "deleteFile") deleted = true;
    if (toolName !== "editFile" && toolName !== "writeFile") continue;
    const args = input as Record<string, string>;
    if (/\.(?:txt|md|markdown|rst)$/i.test(args.filePath ?? "")) {
      docs = true;
      continue;
    }
    edited = true;
    lines += changedLines(args.oldString ?? "", args.newString ?? args.content ?? "");
  }
  const shortcut = deleted ? "substantial" : commands || edited ? null
    : docs ? "documentation" : "exploration";
  return { heuristic: deleted || lines >= 6 ? 2 : 0, hybrid: deleted ? 2 : shortcut ? 0 : strands, shortcut };
}
